import { useState } from "react";
import { config } from "./config.ts";
import { dueRefundCalls, payBack } from "./contractor.ts";
import { useRead } from "./github.ts";
import { type StepState, type Transaction, Button, Step, Steps, errorText } from "./ui.tsx";

// spec/index.md, "Nobody has to ask for what is not spent"
/** What the escrow owes budget `id`'s customer and nobody has asked it for yet, with the calls to sign for it: any wallet may sign them, and the escrow pays only the customer. */
export function Refunds({ id }: { readonly id: string }) {
  const due = useRead(() => dueRefundCalls(id), `refunds:${id}`);
  const [state, setState] = useState<StepState>({ kind: "ready" });
  if (due?.kind !== "found" || config.walletConnectProjectId === "" || (due.value.length === 0 && state.kind === "ready")) return null;
  const calls = due.value;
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
      <h2 id="refunds" className="font-medium">The escrow owes the customer money back</h2>
      <p className="text-sm text-muted-foreground">The Contractor asks the escrow for it on its own. If it hasn't yet, any Hedera wallet can: the escrow pays only the budget's customer.</p>
      <Steps>
        <Step n={1} title={calls.map((call) => call.label).join(", ")} state={state} outcome={<p className="text-sm">Done: the escrow paid the customer back.</p>}>
          <Button disabled={state.kind === "busy"} onClick={() => void payBackNow()}>
            {calls.length === 1 ? "Sign the call in your wallet" : `Sign the ${calls.length} calls in your wallet`}
          </Button>
        </Step>
      </Steps>
    </section>
  );
}
