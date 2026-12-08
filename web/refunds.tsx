import { useState } from "react";
import { present } from "../src/present.ts";
import { config } from "./config.ts";
import { type Held, confirming, payBack, recordStop, signStop } from "./contractor.ts";
import { type Read } from "./github.ts";
import { errorText } from "./errors.ts";
import { type StepState, type Transaction, Button, Step, Steps, WalletConnectButton } from "./ui.tsx";
import type { Via } from "./wallet.ts";

// spec/index.md, "Story: Get back what is not spent"
export function Stop({ id, customer, held }: { readonly id: string; readonly customer: string; readonly held: Read<Held> | undefined }) {
  const [state, setState] = useState<StepState>({ kind: "ready" });
  const [stoppedIn, setStoppedIn] = useState<string>();
  const account = held?.kind === "found" && held.value.active ? held.value.account : undefined;
  if (account === undefined && stoppedIn === undefined) return null;
  const stopNow = async (via?: Via) => {
    const signed: Transaction[] = stoppedIn === undefined ? [] : [{ label: "Stop the budget", id: stoppedIn }];
    setState({ kind: "busy", doing: stoppedIn === undefined ? "Sign the stop in the wallet that funded the budget" : "Recording the stop" });
    try {
      let transaction = stoppedIn;
      if (transaction === undefined) {
        const { walletFor } = await import("./wallet.ts");
        const wallet = await walletFor(via);
        transaction = await signStop(wallet, id, present(account, "the account that funded the budget"), customer);
        setStoppedIn(transaction);
        signed.push({ label: "Stop the budget", id: transaction });
      }
      setState({ kind: "busy", doing: confirming });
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
          <span className="flex flex-wrap gap-2">
            <Button disabled={state.kind === "busy"} onClick={() => void stopNow()}>{stoppedIn === undefined ? "Sign the stop in your wallet" : "Record the stop again"}</Button>
            {stoppedIn === undefined && <WalletConnectButton disabled={state.kind === "busy"} onClick={() => void stopNow("walletconnect")}>Sign with a phone or app wallet</WalletConnectButton>}
          </span>
        </Step>
      </Steps>
    </section>
  );
}

// spec/index.md, "Nobody has to ask for what is not spent"
export function Refunds({ held }: { readonly held: Read<Held> | undefined }) {
  const [state, setState] = useState<StepState>({ kind: "ready" });
  if (held?.kind !== "found" || (held.value.calls.length === 0 && state.kind === "ready")) return null;
  const { calls } = held.value;
  const payBackNow = async (via?: Via) => {
    const signed: Transaction[] = [];
    setState({ kind: "busy", doing: "Sign each call in your wallet" });
    try {
      const { walletFor } = await import("./wallet.ts");
      const wallet = await walletFor(via);
      await payBack(wallet, calls, (call, transactionId) => signed.push({ label: call.label, id: transactionId }));
      setState({ kind: "done", transactions: signed });
    } catch (error) {
      setState({ kind: "failed", error: errorText(error), transactions: signed });
    }
  };
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5" aria-labelledby="refunds">
      <h2 id="refunds" className="font-medium">The budget owes the customer money back</h2>
      <p className="text-sm text-muted-foreground">The Contractor asks for it on its own. If it hasn't yet, any wallet on {config.chain.name} can: it is paid only to the budget's customer.</p>
      <Steps>
        <Step n={1} title={calls.map((call) => call.label).join(", ")} state={state} outcome={<p className="text-sm">Done: the customer was paid back.</p>}>
          <span className="flex flex-wrap gap-2">
            <Button disabled={state.kind === "busy"} onClick={() => void payBackNow()}>
              {calls.length === 1 ? "Sign the call in your wallet" : `Sign the ${calls.length} calls in your wallet`}
            </Button>
            <WalletConnectButton disabled={state.kind === "busy"} onClick={() => void payBackNow("walletconnect")}>Sign with a phone or app wallet</WalletConnectButton>
          </span>
        </Step>
      </Steps>
    </section>
  );
}
