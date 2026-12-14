// spec/balance/account.md, "Story: Reach a repository's account over HTTP"
import { DurableObject } from "cloudflare:workers";
import { Effect, Exit, Layer, ManagedRuntime } from "effect";
import { type Account, type Event, enabled } from "../gen/balance__account.ts";
import { Accounts, type Histories, accountsIn } from "../src/accounts.vibe";
import type { Kept } from "../src/app.vibe";
import { type Caller, clock, payer } from "../src/sign-in.auth.vibe";
import { logError } from "./logged.ts";
import { type Answer, type Holder, PAYMENTS_TABLE, PaymentDesk, type PaymentsEnv, type Retained, type RetainerVetting, floored, notRetainer } from "./payments.ts";
import { type Held, RETAINER_CENTS } from "./retainer.ts";
import { onChain } from "./storage.ts";

const OWN = "";

const ACCOUNT_TABLES = [
  "CREATE TABLE IF NOT EXISTS account_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, by_role TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS account_clock (id INTEGER PRIMARY KEY CHECK (id = 0), origin_ms INTEGER NOT NULL)",
  PAYMENTS_TABLE,
];

export type AccountEnv = PaymentsEnv & RetainerVetting & { readonly DAY_LENGTH_MS: string };

class AccountStore implements Histories {
  constructor(private readonly storage: DurableObjectStorage) {}

  read() {
    return Effect.sync(() =>
      this.storage.sql
        .exec<{ event: string; by_role: string }>("SELECT event, by_role FROM account_events ORDER BY seq ASC")
        .toArray()
        .map((row): Kept => ({ event: JSON.parse(row.event) as unknown, by: row.by_role })),
    );
  }

  append(_id: string, { event, by }: Kept) {
    return Effect.sync(() =>
      this.storage.transactionSync(() => {
        this.storage.sql.exec("INSERT OR IGNORE INTO account_clock (id, origin_ms) VALUES (0, ?)", Date.now());
        this.storage.sql.exec("INSERT INTO account_events (event, by_role) VALUES (?, ?)", JSON.stringify(event), by);
      }),
    );
  }

  origin(): number | undefined {
    const [stored] = this.storage.sql.exec<{ origin_ms: number }>("SELECT origin_ms FROM account_clock WHERE id = 0").toArray();
    return stored?.origin_ms;
  }
}

export class RepositoryAccountDO extends DurableObject<AccountEnv> {
  private readonly dayMs: number;
  private readonly store: AccountStore;
  private readonly desk: PaymentDesk;
  private readonly accounts: ManagedRuntime.ManagedRuntime<Accounts, never>;

  constructor(ctx: DurableObjectState, env: AccountEnv) {
    super(ctx, env);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    onChain(ctx, env.CHAIN, ACCOUNT_TABLES);
    this.store = new AccountStore(ctx.storage);
    this.desk = new PaymentDesk(ctx.storage, env);
    this.accounts = ManagedRuntime.make(Layer.effect(Accounts, accountsIn(this.store)));
  }

  private current(): Promise<Account> {
    return this.accounts.runPromise(Accounts.use((accounts) => accounts.get(OWN)));
  }

  private async send(event: Event, caller: Caller<"Customer" | "Contractor">): Promise<{ readonly status: number; readonly error?: string }> {
    const sent = await this.accounts.runPromiseExit(Accounts.use((accounts) => accounts.send(OWN, event, caller)));
    return Exit.isSuccess(sent) ? { status: 200 } : { status: 409, error: `${event.type} is not allowed for this account now` };
  }

  // spec/balance/account.md, "Time passes"
  private async settle(): Promise<Account> {
    const account = await this.current();
    const origin = this.store.origin();
    const days = origin === undefined ? 0 : Math.floor((Date.now() - origin) / this.dayMs) - account.now;
    if (days <= 0) return account;
    await this.send({ type: "tick", days }, clock);
    return this.current();
  }

  private async shown(): Promise<{ readonly account: Account }> {
    const account: Account = JSON.parse(JSON.stringify(await this.current()));
    return { account };
  }

  // spec/balance/account.md, "An account is read at one address, by anyone if its repository is public, otherwise only by who can read the repository and the Contractor"
  async read(): Promise<Account> {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.settle();
      return (await this.shown()).account;
    });
  }

  // spec/balance/account.md, "Only a linked admin of the repository retains its current window, once, and that retainer is the window's allowance for write and starter jobs"
  async retain(held: Held, repository: Retained | undefined): Promise<Answer> {
    return floored(() => this.ctx.blockConcurrencyWhile(() => this.desk.take(held, repository, this.holder())));
  }

  private holder(): Holder {
    const retaining = (held: Held): Event => ({ type: "retain", amount: RETAINER_CENTS, who: held.payer });
    return {
      vetted: (held, repository) => notRetainer(this.env, repository, held.payer),
      refusal: async (held) => (enabled(await this.settle(), retaining(held), "Customer") ? undefined : `retain is not allowed for this account's current window from ${held.payer}`),
      record: async (held) => {
        await this.settle();
        return this.send(retaining(held), payer(held.payer));
      },
      taken: () => this.shown(),
      shown: () => this.shown(),
      failed: (what, about) => logError(what, { account: this.ctx.id.name, ...about }),
    };
  }
}
