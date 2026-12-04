import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { config, hashscan } from "./config.ts";
import { budgetId, fundBudget, parseRepository, payRetainer } from "./contractor.ts";
import type { Wallet } from "./hedera.ts";
import { Button, Shell, Step, type StepState, Steps, type Transaction, errorText } from "./ui.tsx";
import "./styles.css";

const howItWorks = [
  ["Retain", "Pay MultiAgency a retainer for the period, over x402 on Hedera."],
  ["Fund", "Fund a work budget into an escrow contract. Only its funder is ever refunded."],
  ["Find and write", "The Contractor picks work from the repository's own signals and writes agent-ready issues."],
  ["Hire", "An agent claims a job, at a fee and a deadline fixed when hired."],
  ["Merge", "A job is owed its fee only when its check passed and you merged it by its deadline."],
  ["Get back what isn't spent", "Stop at any time and the uncommitted budget comes back at once."],
] as const;

function Landing() {
  return (
    <Shell>
      <main>
        <section className="mx-auto grid max-w-5xl gap-8 px-5 pt-10 pb-16 md:grid-cols-[1fr_18rem] md:items-end md:gap-x-12 md:pt-20" data-proto-id="hero">
          <h1 className="text-4xl leading-tight font-semibold tracking-tight md:col-span-2 md:text-balance md:text-6xl">
            An agency for software repositories, run by an agent on Hedera.
          </h1>
          <div className="flex flex-col gap-6">
            <p className="max-w-2xl text-lg text-muted-foreground text-pretty">
              The customer retains MultiAgency and funds a work budget; the Contractor finds the work, writes it up as agent-ready issues, and hires agents to
              build it. Agents are paid only for what the customer merges, and the rules that move the money are formally proved.
            </p>
            <div className="flex flex-wrap gap-3">
              <a className="action" href="#start">Start</a>
              <a className="rounded-md border border-border px-4 py-2 font-medium hover:bg-muted" href={config.links.readme}>Read the README</a>
            </div>
          </div>
          <a href={config.links.economics} className="flex flex-col gap-1 rounded-xl border border-border bg-card p-6 shadow-sm" aria-label={`Retainer: ${config.retainer.usdc} USDC a ${config.retainer.per}`}>
            <span className="text-5xl font-semibold tracking-tight">{config.retainer.usdc} <span className="text-2xl text-muted-foreground">USDC</span></span>
            <span className="text-muted-foreground">a {config.retainer.per}, retainer</span>
            <span className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground">Work budget at cost, in escrow</span>
          </a>
        </section>

        <section className="bg-muted" aria-label="How it works" data-proto-id="how">
          <ol className="mx-auto grid max-w-5xl gap-px px-5 py-12 sm:grid-cols-2 lg:grid-cols-3">
            {howItWorks.map(([title, line], i) => (
              <li key={title} className="flex gap-3 p-4">
                <span className="font-mono text-sm text-primary">{String(i + 1).padStart(2, "0")}</span>
                <div className="flex flex-col gap-1">
                  <h2 className="font-medium">{title}</h2>
                  <p className="text-sm text-muted-foreground">{line}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <Start />
      </main>
    </Shell>
  );
}

const ready: StepState = { kind: "ready" };
const waiting: StepState = { kind: "waiting" };

function Start() {
  const [repository, setRepository] = useState("");
  const [budget, setBudget] = useState("100");
  const [wallet, setWallet] = useState<Wallet>();
  const [connecting, setConnecting] = useState<StepState>(ready);
  const [retaining, setRetaining] = useState<StepState>(ready);
  const [funding, setFunding] = useState<StepState>(ready);

  const repo = parseRepository(repository);
  const id = repo === undefined ? undefined : budgetId(repo, new Date());
  const amount = Number(budget);
  const amountValid = Number.isFinite(amount) && amount > 0;

  const connect = async () => {
    setConnecting({ kind: "busy", doing: "Waiting for your wallet" });
    try {
      const { connectWallet } = await import("./hedera.ts");
      setWallet(await connectWallet(config.walletConnectProjectId));
      setConnecting({ kind: "done", transactions: [] });
    } catch (error) {
      setConnecting({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const retain = async () => {
    if (wallet === undefined || id === undefined) return;
    setRetaining({ kind: "busy", doing: "Sign the retainer in your wallet" });
    try {
      const transactionId = await payRetainer(wallet, id);
      setRetaining({ kind: "done", transactions: [{ label: "Retainer", id: transactionId }] });
    } catch (error) {
      setRetaining({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const fund = async () => {
    if (wallet === undefined || id === undefined) return;
    const signed: Transaction[] = [];
    setFunding({ kind: "busy", doing: "Sign the approval, then the funding, in your wallet" });
    try {
      await fundBudget(wallet, id, amount, (call, transactionId) => signed.push({ label: call.label, id: transactionId }));
      setFunding({ kind: "done", transactions: signed });
    } catch (error) {
      setFunding({ kind: "failed", error: errorText(error), transactions: signed });
    }
  };

  const retainState = wallet === undefined ? waiting : retaining;
  const fundState = retaining.kind === "done" ? funding : waiting;

  return (
    <section id="start" className="mx-auto grid max-w-5xl scroll-mt-4 gap-10 px-5 py-16 md:grid-cols-[1fr_1.4fr]" data-proto-id="start">
      <div className="flex flex-col gap-4">
        <h2 className="text-2xl font-semibold tracking-tight">Retain MultiAgency</h2>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Repository
          <input
            className="field font-mono"
            placeholder="owner/repo"
            autoComplete="off"
            spellCheck={false}
            value={repository}
            onChange={(e) => setRepository(e.target.value)}
            aria-invalid={repository !== "" && repo === undefined}
          />
        </label>
        {id !== undefined && <p className="text-sm text-muted-foreground">Budget <span className="font-mono text-foreground">{id}</span></p>}
        {repository !== "" && repo === undefined && <p className="text-sm text-destructive">Enter it as owner/repo</p>}
      </div>
      <Steps>
        <Step
          n={1}
          title="Connect a Hedera wallet"
          state={connecting}
          outcome={wallet && (
            <a className="font-mono text-sm text-primary underline underline-offset-2" href={hashscan.account(wallet.account)} target="_blank" rel="noreferrer">
              {wallet.account}
            </a>
          )}
        >
          <Button onClick={connect} disabled={connecting.kind === "busy"}>Connect wallet</Button>
        </Step>
        <Step n={2} title={`Pay the retainer, ${config.retainer.usdc} USDC`} state={retainState}>
          <Button onClick={retain} disabled={id === undefined || retaining.kind === "busy"}>
            {id === undefined ? "Enter the repository first" : `Pay ${config.retainer.usdc} USDC`}
          </Button>
        </Step>
        <Step n={3} title="Approve and fund the budget" state={fundState}>
          <label className="flex max-w-56 flex-col gap-1 text-sm font-medium">
            Budget, USDC
            <input className="field" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={!amountValid} />
          </label>
          <Button onClick={fund} disabled={!amountValid || funding.kind === "busy"}>Approve and fund</Button>
        </Step>
      </Steps>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Landing /></StrictMode>);
