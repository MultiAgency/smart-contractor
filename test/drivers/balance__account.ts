import { Effect, ManagedRuntime } from "effect";
import type { Driver } from "../../gen/balance__account.conformance.ts";
import type { Role } from "../../gen/balance__account.ts";
import type { PersonId } from "../../gen/index.ts";
import { Accounts, AccountsMemory } from "../../src/accounts.vibe";
import { signedIn } from "../../src/sign-in.auth.vibe";

let accounts = ManagedRuntime.make(AccountsMemory);
const refused = () => Effect.succeed("refused" as const);

const personOf = (input: unknown): PersonId => {
  const who = typeof input === "object" && input !== null ? (input as { who?: unknown }).who : undefined;
  return typeof who === "string" ? who : "";
};

const receive = (id: string, input: unknown, by: unknown) =>
  accounts.runPromise(
    Accounts.use((o) => o.dispatch(id, input, signedIn(by as Role, personOf(input)))).pipe(
      Effect.as("accepted" as const),
      Effect.catchTags({ Rejected: refused, NotAnEvent: refused }),
    ),
  );

export const driver: Driver & AsyncDisposable = {
  reset: async () => {
    await accounts.dispose();
    accounts = ManagedRuntime.make(AccountsMemory);
  },
  dispatch: receive,
  receive,
  observe: (id) => accounts.runPromise(Accounts.use((o) => o.get(id))),
  [Symbol.asyncDispose]: () => accounts.dispose(),
};
