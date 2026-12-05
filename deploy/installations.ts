import { DurableObject } from "cloudflare:workers";
import type { Change, Repository } from "./github.ts";

const sha256 = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Which repositories each installation of the App was granted, as its signed installation deliveries say. A
 * delivery is applied once: a replay of the same signed bytes changes nothing, so an old `deleted` or `created`
 * cannot undo what came after it.
 */
export class InstallationsDO extends DurableObject<Record<string, never>> {
  constructor(ctx: DurableObjectState, env: Record<string, never>) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS installations (id INTEGER PRIMARY KEY, account TEXT NOT NULL, suspended INTEGER NOT NULL DEFAULT 0)");
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS repositories (full_name TEXT PRIMARY KEY, id INTEGER NOT NULL, installation INTEGER NOT NULL)",
    );
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS deliveries (digest TEXT PRIMARY KEY)");
  }

  private grant(installation: number, account: string, repositories: readonly Repository[]): void {
    const { sql } = this.ctx.storage;
    sql.exec("INSERT INTO installations (id, account) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET account = excluded.account", installation, account);
    for (const { id, fullName } of repositories) {
      sql.exec(
        "INSERT INTO repositories (full_name, id, installation) VALUES (?, ?, ?) ON CONFLICT (full_name) DO UPDATE SET id = excluded.id, installation = excluded.installation",
        fullName,
        id,
        installation,
      );
    }
  }

  /** Applies a change once per signed body: false when these very bytes were applied before. */
  async apply(body: Uint8Array<ArrayBuffer>, change: Change): Promise<boolean> {
    const digest = await sha256(body);
    const { sql } = this.ctx.storage;
    return this.ctx.storage.transactionSync(() => {
      if (sql.exec("SELECT 1 FROM deliveries WHERE digest = ?", digest).toArray().length > 0) return false;
      sql.exec("INSERT INTO deliveries (digest) VALUES (?)", digest);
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
          for (const { fullName } of change.repositories) {
            sql.exec("DELETE FROM repositories WHERE full_name = ? AND installation = ?", fullName, change.installation);
          }
          break;
        default: {
          const _exhaustive: never = change;
          return _exhaustive;
        }
      }
      return true;
    });
  }

  /** The installation the Contractor may work on `slug` through: one that granted it and is not suspended. */
  async installation(slug: string): Promise<number | undefined> {
    const [row] = this.ctx.storage.sql
      .exec<{ installation: number }>(
        "SELECT r.installation AS installation FROM repositories r JOIN installations i ON i.id = r.installation WHERE r.full_name = ? AND i.suspended = 0",
        slug,
      )
      .toArray();
    return row?.installation;
  }
}
