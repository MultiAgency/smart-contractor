// spec/balance/account.md, "Story: Reach a repository's account over HTTP"
import { DurableObject } from "cloudflare:workers";
import { Effect, Layer, ManagedRuntime } from "effect";
import type { Account } from "../gen/balance__account.ts";
import { Accounts, type Histories, accountsIn } from "../src/accounts.vibe";
import type { Kept } from "../src/app.vibe";
import { onChain } from "./storage.ts";

const OWN = "";

const ACCOUNT_TABLES = ["CREATE TABLE IF NOT EXISTS account_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, by_role TEXT NOT NULL)"];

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
    return Effect.sync(() => {
      this.storage.sql.exec("INSERT INTO account_events (event, by_role) VALUES (?, ?)", JSON.stringify(event), by);
    });
  }
}

export class RepositoryAccountDO extends DurableObject<{ readonly CHAIN: string }> {
  private readonly accounts: ManagedRuntime.ManagedRuntime<Accounts, never>;

  constructor(ctx: DurableObjectState, env: { readonly CHAIN: string }) {
    super(ctx, env);
    onChain(ctx, env.CHAIN, ACCOUNT_TABLES);
    this.accounts = ManagedRuntime.make(Layer.effect(Accounts, accountsIn(new AccountStore(ctx.storage))));
  }

  // spec/balance/account.md, "An account is read at one address, by anyone if its repository is public, otherwise only by who can read the repository and the Contractor"
  async read(): Promise<Account> {
    const account: Account = JSON.parse(JSON.stringify(await this.accounts.runPromise(Accounts.use((accounts) => accounts.get(OWN)))));
    return account;
  }
}
