import { useState } from "react";
import { present } from "../src/present.ts";
import { config } from "./config.ts";
import { type Held, payBack, recordStop, signStop } from "./contractor.ts";
import { type Read } from "./github.ts";
import { errorText } from "./errors.ts";
import { type StepState, type Transaction, Button, Step, Steps } from "./ui.tsx";

// spec/index.md, "Story: Get back what is not spent"
export function Stop({ id, customer, held }: { readonly id: string; readonly customer: string; readonly held: Read<Held> | undefined }) {
  const [state, setState] = useState<StepState>({ kind: "ready" });
  const [stoppedIn, setStoppedIn] = useState<string>();
  const account = held?.kind === "found" && held.value.active ? held.value.account : undefined;
  if (config.walletConnectProjectId === "" || (account === undefined && stoppedIn === undefined)) return null;
  const stopNow = async () => {
    const signed: Transaction[] = stoppedIn === undefined ? [] : [{ label: "Stop the budget", id: stoppedIn }];
    setState({ kind: "busy", doing: stoppedIn === undefined ? "Sign the stop in the wallet that funded the budget" : "Recording the stop" });
    try {
      let transaction = stoppedIn;
      if (transaction === undefined) {
        const { connectWallet, restoreWallet } = await import("./hedera.ts");
        const wallet = (await restoreWallet(config.walletConnectProjectId)) ?? (await connectWallet(config.walletConnectProjectId));
        transaction = await signStop(wallet, id, present(account, "the account that funded the budget"), customer);
        setStoppedIn(transaction);
        signed.push({ label: "Stop the budget", id: transaction });
      }
      await recordStop(id, transaction);
      setState({ kind: "done", transactions: signed });
    } catch (error) {
      setState({ kind: "failed", error: errorText(error), transactions: signed });
    }
  };
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5" aria-labelledby="stop">
      <h2 id="stop" className="font-medium">Stop the budget</h2>
      <p className="text-sm text-muted-foreground">Nothing more is hired, and what no job holds comes back to the wallet that funded it at once. Jobs already hired are still paid on merge.</p>
      <Steps>
        <Step n={1} title="Stop the budget" state={state} outcome={<p className="text-sm">Done: the budget is stopped and what no job held is back in your wallet.</p>}>
          <Button disabled={state.kind === "busy"} onClick={() => void stopNow()}>{stoppedIn === undefined ? "Sign the stop in your wallet" : "Record the stop again"}</Button>
        </Step>
      </Steps>
    </section>
  );
}

// spec/index.md, "Nobody has to ask for what is not spent"
export function Refunds({ held }: { readonly held: Read<Held> | undefined }) {
  const [state, setState] = useState<StepState>({ kind: "ready" });
  if (held?.kind !== "found" || config.walletConnectProjectId === "" || (held.value.calls.length === 0 && state.kind === "ready")) return null;
  const { calls } = held.value;
  const payBackNow = async () => {
    const signed: Transaction[] = [];
    setState({ kind: "busy", doing: "Sign each call in your wallet" });
    try {
      const { connectWallet, restoreWallet } = await import("./hedera.ts");
      const wallet = (await restoreWallet(config.walletConnectProjectId)) ?? (await connectWallet(config.walletConnectProjectId));
      await payBack(wallet, calls, (call, transactionId) => signed.push({ label: call.label, id: transactionId }));
      setState({ kind: "done", transactions: signed });
    } catch (error) {
      setState({ kind: "failed", error: errorText(error), transactions: signed });
    }
  };
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5" aria-labelledby="refunds">
      <h2 id="refunds" className="font-medium">The budget owes the customer money back</h2>
      <p className="text-sm text-muted-foreground">The Contractor asks for it on its own. If it hasn't yet, any Hedera wallet can: it is paid only to the budget's customer.</p>
      <Steps>
        <Step n={1} title={calls.map((call) => call.label).join(", ")} state={state} outcome={<p className="text-sm">Done: the customer was paid back.</p>}>
          <Button disabled={state.kind === "busy"} onClick={() => void payBackNow()}>
            {calls.length === 1 ? "Sign the call in your wallet" : `Sign the ${calls.length} calls in your wallet`}
          </Button>
        </Step>
      </Steps>
    </section>
  );
}
