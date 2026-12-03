// How `pnpm check` reaches the Contractor's budgets to compare them with spec/index.md (SPEC.md, "Conformance"): every
// journey, malformed inputs and random walks over two budgets at once, each trace with fresh budgets. The driver is the
// host here: it signs the caller in as the person each event names, as a host would from the caller's session.
import { Effect, ManagedRuntime } from "effect";
import type { Driver } from "../../gen/index.conformance.ts";
import type { PersonId, Role } from "../../gen/index.ts";
import { Budgets, BudgetsMemory } from "../../src/app.vibe";
import { signedIn } from "../../src/sign-in.auth.vibe";

let budgets = ManagedRuntime.make(BudgetsMemory);
const refused = () => Effect.succeed("refused" as const);

/** The person an input names, as the session that sent it would. */
const personOf = (input: unknown): PersonId => {
  const who = typeof input === "object" && input !== null ? (input as { who?: unknown }).who : undefined;
  return typeof who === "string" ? who : "";
};

/** What the budgets did with `input` from `by`, as the network would send it: any failure but a refusal stays a failure. */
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
