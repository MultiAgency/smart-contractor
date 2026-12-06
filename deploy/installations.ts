import { DurableObject } from "cloudflare:workers";
import { type Change, type GitHubEnv, type Repository, installationsOf } from "./github.ts";

const RECONCILE_MS = 86_400_000;

const sha256 = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** An installation the Contractor may work on a repository through, the repository's GitHub id, and whether it is private. */
export interface Installed {
  readonly installation: number;
  readonly id: number;
  readonly private: boolean;
}

/**
 * Which repositories each installation of the App was granted, as its signed installation deliveries say and as GitHub
 * lists them each day, kept by GitHub's repository id so a rename or transfer follows the repository. A delivery is applied once: a replay of the
 * same signed bytes changes nothing, so an old `deleted` or `created` cannot undo what came after it.
 */
export class InstallationsDO extends DurableObject<GitHubEnv> {
  constructor(ctx: DurableObjectState, env: GitHubEnv) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS installations (id INTEGER PRIMARY KEY, account TEXT NOT NULL, suspended INTEGER NOT NULL DEFAULT 0)");
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS repositories (id INTEGER PRIMARY KEY, full_name TEXT NOT NULL UNIQUE, installation INTEGER NOT NULL, private INTEGER NOT NULL)",
    );
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS deliveries (digest TEXT PRIMARY KEY)");
    void ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now());
    });
  }

  /** Brings the installations in step with what GitHub lists now, about daily: one installed before any delivery reached the Worker included, one uninstalled while no delivery said so dropped. */
  override async alarm(): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + RECONCILE_MS);
    const listed = await installationsOf(this.env);
    if (listed === undefined) return;
    this.ctx.storage.transactionSync(() => {
      for (const { installation, account, suspended, repositories } of listed) {
        if (repositories === undefined) this.grant(installation, account, []);
        else this.change({ kind: "installed", installation, account, repositories });
        this.change({ kind: "suspended", installation, suspended });
      }
      const ids = new Set(listed.map(({ installation }) => installation));
      for (const { id } of this.ctx.storage.sql.exec<{ id: number }>("SELECT id FROM installations").toArray()) {
        if (!ids.has(id)) this.change({ kind: "uninstalled", installation: id });
      }
    });
  }

  private grant(installation: number, account: string, repositories: readonly Repository[]): void {
    const { sql } = this.ctx.storage;
    sql.exec("INSERT INTO installations (id, account) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET account = excluded.account", installation, account);
    for (const repository of repositories) {
      this.forget(repository);
      sql.exec(
        "INSERT INTO repositories (id, full_name, installation, private) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name, installation = excluded.installation, private = excluded.private",
        repository.id,
        repository.fullName,
        installation,
        repository.private ? 1 : 0,
      );
    }
  }

  /** Drops another repository still kept under this one's name: one deleted or renamed while no delivery said so. */
  private forget({ id, fullName }: Repository): void {
    this.ctx.storage.sql.exec("DELETE FROM repositories WHERE full_name = ? AND id != ?", fullName, id);
  }

  /** Applies a change once per signed body: false when these very bytes were applied before. */
  async apply(body: Uint8Array<ArrayBuffer>, change: Change): Promise<boolean> {
    const digest = await sha256(body);
    const { sql } = this.ctx.storage;
    return this.ctx.storage.transactionSync(() => {
      if (sql.exec("SELECT 1 FROM deliveries WHERE digest = ?", digest).toArray().length > 0) return false;
      sql.exec("INSERT INTO deliveries (digest) VALUES (?)", digest);
      this.change(change);
      return true;
    });
  }

  private change(change: Change): void {
    const { sql } = this.ctx.storage;
    switch (change.kind) {
      case "installed":
        sql.exec("DELETE FROM repositories WHERE installation = ?", change.installation);
        this.grant(change.installation, change.account, change.repositories);
        break;
      case "granted":
        this.grant(change.installation, change.account, change.repositories);
        break;
      case "uninstalled":
        sql.exec("DELETE FROM repositories WHERE installation = ?", change.installation);
        sql.exec("DELETE FROM installations WHERE id = ?", change.installation);
        break;
      case "suspended":
        sql.exec("UPDATE installations SET suspended = ? WHERE id = ?", change.suspended ? 1 : 0, change.installation);
        break;
      case "revoked":
        for (const { id } of change.repositories) {
          sql.exec("DELETE FROM repositories WHERE id = ? AND installation = ?", id, change.installation);
        }
        break;
      case "moved":
        if (sql.exec("SELECT 1 FROM repositories WHERE id = ?", change.repository.id).toArray().length === 0) break;
        this.forget(change.repository);
        sql.exec(
          "UPDATE repositories SET full_name = ?, private = ? WHERE id = ?",
          change.repository.fullName,
          change.repository.private ? 1 : 0,
          change.repository.id,
        );
        break;
      case "deleted":
        sql.exec("DELETE FROM repositories WHERE id = ?", change.repository);
        break;
      default: {
        const _exhaustive: never = change;
        return _exhaustive;
      }
    }
  }

  /** The installation the Contractor may work on `slug` through, one that granted it and is not suspended, and whether `slug` is private. */
  async installation(slug: string): Promise<Installed | undefined> {
    const [row] = this.ctx.storage.sql
      .exec<{ installation: number; id: number; private: number }>(
        "SELECT r.installation AS installation, r.id AS id, r.private AS private FROM repositories r JOIN installations i ON i.id = r.installation WHERE r.full_name = ? AND i.suspended = 0",
        slug,
      )
      .toArray();
    return row && { installation: row.installation, id: row.id, private: row.private !== 0 };
  }

  /** Every repository the Contractor may work on, as `owner/name` and by its GitHub id, with the installation it may work on it through. */
  async installed(): Promise<{ readonly slug: string; readonly id: number; readonly installation: number; readonly private: boolean }[]> {
    return this.ctx.storage.sql
      .exec<{ slug: string; id: number; installation: number; private: number }>(
        "SELECT r.full_name AS slug, r.id AS id, r.installation AS installation, r.private AS private FROM repositories r JOIN installations i ON i.id = r.installation WHERE i.suspended = 0",
      )
      .toArray()
      .map((row) => ({ slug: row.slug, id: row.id, installation: row.installation, private: row.private === 1 }));
  }
}
