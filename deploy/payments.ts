// spec/index.md, "Story: Pay the retainer"
import { Effect } from "effect";
import { type GitHubEnv, installationToken, isAdmin } from "./github.ts";
import { logError } from "./logged.ts";
import { type Held, type PaymentIdentity, type RetainerEnv, collect, credited, refusedOutright, settlementOf } from "./retainer.ts";

export interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

export interface Retained {
  readonly slug: string;
  readonly id: number;
  readonly installation: number;
}

export interface Transfer {
  readonly transaction: string;
  readonly payer: string;
}

export const PAYMENTS_TABLE = "CREATE TABLE IF NOT EXISTS payments (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, held TEXT NOT NULL, answer TEXT)";

export const UNCONFIRMED: Answer = {
  status: 503,
  body: { error: "payment_unconfirmed", message: "The payment may still go through. Retry with the same payment: it is never charged twice." },
  headers: {},
};

export type RetainerVetting = Pick<GitHubEnv, "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY" | "GITHUB_API"> & { readonly LINKS: { getByName(name: string): { users(account: string): Promise<readonly string[]> } } };

export type PaymentsEnv = RetainerEnv & { readonly PAYMENTS: { getByName(name: string): { credit(transfer: Transfer): Promise<void> } } };

export interface Holder {
  vetted(held: Held, repository: Retained | undefined): Promise<Answer | undefined>;
  refusal(held: Held): Promise<string | undefined>;
  record(held: Held): Promise<{ readonly status: number; readonly error?: string }>;
  taken(held: Held, repository: Retained | undefined): Promise<Record<string, unknown>>;
  shown(held: Held): Promise<Record<string, unknown>>;
  failed(what: string, about: Readonly<Record<string, unknown>>): void;
}

export class PaymentDesk {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly env: PaymentsEnv,
  ) {}

  payment({ transaction, fingerprint }: PaymentIdentity): { answer: string | null } | undefined {
    const [row] = this.storage.sql
      .exec<{ fingerprint: string; answer: string | null }>("SELECT fingerprint, answer FROM payments WHERE transaction_id = ?", transaction)
      .toArray();
    if (row === undefined) return undefined;
    if (row.fingerprint !== fingerprint) throw new Error(`payment ${transaction} is recorded with other signed bytes`);
    return { answer: row.answer };
  }

  unconfirmed(): readonly { readonly held: Held; readonly repository: Retained | undefined }[] {
    return this.storage.sql
      .exec<{ held: string }>("SELECT held FROM payments WHERE answer IS NULL ORDER BY rowid")
      .toArray()
      .map((row) => JSON.parse(row.held) as { held: Held; repository: Retained | undefined });
  }

  private hold(held: Held, repository: Retained | undefined): void {
    this.storage.sql.exec("INSERT INTO payments (transaction_id, fingerprint, held, answer) VALUES (?, ?, ?, NULL)", held.identity.transaction, held.identity.fingerprint, JSON.stringify({ held, repository }));
  }

  private settledBy({ transaction }: PaymentIdentity, settlement: string): void {
    this.storage.sql.exec("UPDATE payments SET held = json_set(held, '$.settlement', ?) WHERE transaction_id = ? AND json_extract(held, '$.settlement') IS NULL", settlement, transaction);
  }

  private settlement({ transaction }: PaymentIdentity): string | undefined {
    const [row] = this.storage.sql.exec<{ settlement: string | null }>("SELECT json_extract(held, '$.settlement') AS settlement FROM payments WHERE transaction_id = ?", transaction).toArray();
    return row?.settlement ?? undefined;
  }

  private release({ transaction }: PaymentIdentity): void {
    this.storage.sql.exec("DELETE FROM payments WHERE transaction_id = ? AND answer IS NULL", transaction);
  }

  private settled({ transaction }: PaymentIdentity, answer: Answer): Answer {
    this.storage.sql.exec("UPDATE payments SET answer = ? WHERE transaction_id = ?", JSON.stringify(answer), transaction);
    return answer;
  }

  private landed(held: Held, holder: Holder, attempts = 6): Promise<string | false | undefined> {
    return credited(this.env, held, attempts, this.settlement(held.identity)).catch((error: unknown) => {
      holder.failed("retainer", { transaction: held.identity.transaction, failure: error });
      return undefined;
    });
  }

  // spec/index.md, "Only a customer pays a retainer, a positive amount, and only the budget's customer once there is one"
  async take(held: Held, repository: Retained | undefined, holder: Holder): Promise<Answer> {
    const seen = this.payment(held.identity);
    if (seen?.answer) return JSON.parse(seen.answer) as Answer;
    const refused = seen === undefined ? await holder.vetted(held, repository) : undefined;
    if (refused !== undefined) return refused;
    if (seen === undefined) {
      for (const earlier of this.unconfirmed().filter((unconfirmed) => unconfirmed.held.payer === held.payer)) {
        const paid = await this.landed(earlier.held, holder);
        if (paid === undefined) return UNCONFIRMED;
        if (paid) await this.taking(earlier.held, earlier.repository, true, holder);
        else this.release(earlier.held.identity);
      }
    }
    return this.taking(held, repository, seen !== undefined, holder);
  }

  async confirm(holder: Holder): Promise<boolean> {
    for (const earlier of this.unconfirmed()) {
      try {
        const paid = await this.landed(earlier.held, holder, 1);
        if (paid) await this.taking(earlier.held, earlier.repository, true, holder);
        else if (paid === false) this.release(earlier.held.identity);
      } catch (error) {
        holder.failed("retainer", { transaction: earlier.held.identity.transaction, failure: error });
      }
    }
    return this.unconfirmed().length === 0;
  }

  private async taking(held: Held, repository: Retained | undefined, seen: boolean, holder: Holder): Promise<Answer> {
    const error = await holder.refusal(held);
    if (error !== undefined) {
      if (seen) {
        const paid = await this.landed(held, holder);
        if (paid === undefined) return UNCONFIRMED;
        if (paid) return this.paidButRefused(held, paid, error, {}, holder);
        this.release(held.identity);
      }
      return { status: 409, body: { ok: false, error, ...(await holder.shown(held)) }, headers: {} };
    }
    if (!seen) this.hold(held, repository);
    const settlement = await collect(this.env, held).catch((failure: unknown) => {
      holder.failed("settle", { transaction: held.identity.transaction, failure });
      return undefined;
    });
    const settled = settlementOf(settlement);
    if (settled !== undefined) this.settledBy(held.identity, settled);
    const refused = !seen && refusedOutright(settlement);
    const transaction = refused ? false : await this.landed(held, holder);
    if (transaction === undefined) return UNCONFIRMED;
    if (!transaction) {
      if (!refused) this.release(held.identity);
      if (settlement === undefined || settlement.success) return { status: 502, body: { error: "facilitator_unavailable" }, headers: {} };
      const failure = { error: settlement.errorReason, message: settlement.errorMessage ?? "The payment could not be collected." };
      return { status: settlement.response.status, body: failure, headers: settlement.headers };
    }
    const headers = settlement?.success ? settlement.headers : {};
    const outcome = await holder.record(held);
    if (outcome.status === 200) {
      await this.env.PAYMENTS.getByName("payments")
        .credit({ transaction, payer: held.payer })
        .catch((failure: unknown) => holder.failed("credit", { transaction, failure }));
      return this.settled(held.identity, { status: 200, body: { ok: true, transaction, ...(await holder.taken(held, repository)) }, headers });
    }
    if (outcome.status !== 409) throw new Error(`retain paid but answered ${outcome.status}: ${outcome.error}`);
    return this.paidButRefused(held, transaction, outcome.error ?? "", headers, holder);
  }

  private async paidButRefused(held: Held, transaction: string, error: string, headers: Record<string, string>, holder: Holder): Promise<Answer> {
    holder.failed("retain", { transaction, failure: `paid but refused: ${error}` });
    return this.settled(held.identity, { status: 409, body: { ok: false, error, snapshot: await holder.shown(held), transaction }, headers });
  }
}

export const NOT_RETAINER: Answer = {
  status: 403,
  body: {
    ok: false,
    error:
      "only an admin of a repository the App is installed on, paying from an account linked to their GitHub login at /link, retains the Contractor for it. Nothing was charged: an admin may retry the same payment",
  },
  headers: {},
};

export const REFUSAL_FLOOR_MS = 2_000;

// spec/index.md, "Only a customer pays a retainer, a positive amount, and only the budget's customer once there is one"
export const notRetainer = async (env: RetainerVetting, repository: Retained | undefined, payer: string): Promise<Answer | undefined> => {
  const users = repository === undefined ? [] : await env.LINKS.getByName("links").users(payer);
  const admin = await anAdmin(env, repository, users);
  return admin === "unconfigured" ? GITHUB_NOT_CONFIGURED : admin ? undefined : NOT_RETAINER;
};

export const GITHUB_NOT_CONFIGURED: Answer = { status: 503, body: { error: "github_not_configured" }, headers: {} };

export const anAdmin = async (env: RetainerVetting, repository: Retained | undefined, users: readonly string[]): Promise<boolean | "unconfigured"> => {
  if (repository === undefined || users.length === 0) return false;
  const minted = await installationToken(env, repository.installation);
  if (minted.kind === "unconfigured") return "unconfigured";
  if (minted.kind === "refused") return false;
  for (const user of users) {
    const admin = await isAdmin(env, minted.token, repository.slug, user).catch((error: unknown) => {
      logError("github", { repository: repository.slug, failure: error });
      return false;
    });
    if (admin) return true;
  }
  return false;
};

export const notBefore = (floor: number): Promise<void> => Effect.runPromise(Effect.sleep(`${Math.max(0, floor - Date.now())} millis`));

export const floored = async (work: () => Promise<Answer>): Promise<Answer> => {
  const floor = Date.now() + REFUSAL_FLOOR_MS;
  const answer = await work();
  if (answer === NOT_RETAINER) await notBefore(floor);
  return answer;
};
