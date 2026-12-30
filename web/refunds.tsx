import { useState } from "react";
import { present } from "../src/present.ts";
import { config } from "./config.ts";
import { type Held, confirming, payBack, recordStop, signStop } from "./contractor.ts";
import { type Read } from "./github.ts";
import { errorText } from "./errors.ts";
import { useWallet } from "./wallets.ts";
import { WalletProvider } from "./wallet-provider.tsx";
import { type StepState, type Transaction, Button, Step, Steps } from "./ui.tsx";

// spec/index.md, "Story: Get back what is not spent"
export function Stop({ id, customer, held }: { readonly id: string; readonly customer: string; readonly held: Read<Held> | undefined }) {
  const [stoppedIn, setStoppedIn] = useState<string>();
  const account = held?.kind === "found" && held.value.active ? held.value.account : undefined;
  if (account === undefined && stoppedIn === undefined) return null;
  return <WalletProvider><StopBudget id={id} customer={customer} account={account} stoppedIn={stoppedIn} setStoppedIn={setStoppedIn} /></WalletProvider>;
}

interface Stopping {
  readonly id: string;
  readonly customer: string;
  readonly account: string | undefined;
  readonly stoppedIn: string | undefined;
  readonly setStoppedIn: (transaction: string) => void;
}

function StopBudget({ id, customer, account, stoppedIn, setStoppedIn }: Stopping) {
  const { wallet, connecting, connect } = useWallet();
  const [state, setState] = useState<StepState>({ kind: "ready" });
  const stopNow = async () => {
    const signed: Transaction[] = stoppedIn === undefined ? [] : [{ label: "Stop the budget", id: stoppedIn }];
    setState({ kind: "busy", doing: stoppedIn === undefined ? "Sign the stop in the wallet that funded the budget" : "Recording the stop" });
    try {
      let transaction = stoppedIn;
      if (transaction === undefined) {
        transaction = await signStop(present(wallet, "a connected wallet"), id, present(account, "the account that funded the budget"), customer);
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
    <details className="rounded-2xl border border-border bg-card p-5" data-story='spec/index.md, "Story: Get back what is not spent"' data-quint="stop">
      <summary className="cursor-pointer font-medium">Stop this budget</summary>
      <p className="my-4 text-sm text-muted-foreground">Stopping prevents new hires and returns uncommitted USDC to the funding wallet. Jobs already hired can still be paid on merge.</p>
      <Steps>
        <Step n={1} title="Confirm with the funding wallet" state={wallet === undefined && stoppedIn === undefined ? connecting : state} outcome={<p className="text-sm">Budget stopped. Uncommitted USDC has returned to your wallet.</p>}>
          {wallet === undefined && stoppedIn === undefined
            ? <Button disabled={connecting.kind === "busy"} onClick={connect}>Connect your wallet</Button>
            : wallet !== undefined && wallet.account !== customer && stoppedIn === undefined
              ? <p className="break-all text-sm">Use the wallet that funded this budget — {customer}</p>
              : <button type="button" className="ghost px-4 py-2 whitespace-normal" disabled={state.kind === "busy"} onClick={() => void stopNow()}>{stoppedIn === undefined ? "Sign the stop in your wallet" : "Record the stop again"}</button>}
        </Step>
      </Steps>
    </details>
  );
}

// spec/index.md, "Nobody has to ask for what is not spent"
export function Refunds({ held }: { readonly held: Read<Held> | undefined }) {
  const [shown, setShown] = useState(false);
  if (held?.kind !== "found" || (held.value.calls.length === 0 && !shown)) return null;
  return <WalletProvider><PayBack calls={held.value.calls} onStarted={() => setShown(true)} /></WalletProvider>;
}

function PayBack({ calls, onStarted }: { readonly calls: Held["calls"]; readonly onStarted: () => void }) {
  const { wallet, connecting, connect } = useWallet();
  const [state, setState] = useState<StepState>({ kind: "ready" });
  const payBackNow = async () => {
    onStarted();
    const signed: Transaction[] = [];
    setState({ kind: "busy", doing: "Sign each call in your wallet" });
    try {
      await payBack(present(wallet, "a connected wallet"), calls, (call, transactionId) => signed.push({ label: call.label, id: transactionId }));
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
        <Step n={1} title={calls.map((call) => call.label).join(", ")} state={wallet === undefined ? connecting : state} outcome={<p className="text-sm">Done: the customer was paid back.</p>}>
          {wallet === undefined
            ? <Button disabled={connecting.kind === "busy"} onClick={connect}>Connect your wallet</Button>
            : (
              <Button disabled={state.kind === "busy"} onClick={() => void payBackNow()}>
                {calls.length === 1 ? "Sign the call in your wallet" : `Sign the ${calls.length} calls in your wallet`}
              </Button>
            )}
        </Step>
      </Steps>
    </section>
  );
}
