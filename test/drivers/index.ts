import { Effect, ManagedRuntime } from "effect";
import type { Driver } from "../../gen/index.conformance.ts";
import type { PersonId, Role } from "../../gen/index.ts";
import { Budgets, BudgetsMemory } from "../../src/app.vibe";
import { signedIn } from "../../src/sign-in.auth.vibe";

let budgets = ManagedRuntime.make(BudgetsMemory);
const refused = () => Effect.succeed("refused" as const);

const personOf = (input: unknown): PersonId => {
  const who = typeof input === "object" && input !== null ? (input as { who?: unknown }).who : undefined;
  return typeof who === "string" ? who : "";
};

const receive = (id: string, input: unknown, by: unknown) =>
  budgets.runPromise(
    Budgets.use((o) => o.dispatch(id, input, signedIn(by as Role, personOf(input)))).pipe(
      Effect.as("accepted" as const),
      Effect.catchTags({ Rejected: refused, NotAnEvent: refused }),
    ),
  );

export const driver: Driver & AsyncDisposable = {
  reset: async () => {
    await budgets.dispose();
    budgets = ManagedRuntime.make(BudgetsMemory);
  },
  dispatch: receive,
  receive,
  observe: (id) => budgets.runPromise(Budgets.use((o) => o.get(id))),
  [Symbol.asyncDispose]: () => budgets.dispose(),
};
