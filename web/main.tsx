import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { config, hashscan } from "./config.ts";
import { budgetId, budgetStanding, checkoutSignIn, currentBudgetId, fundBudget, githubLink, linkAccount, parseRepository, payRetainer, recordFunding, usdcBalance } from "./contractor.ts";
import type { Wallet } from "./hedera.ts";
import { ClaimThread, Crate, Cursor, FeatureIcon, IssueCard, PaymentSheet, PayoutRow, Shape } from "./art.tsx";
import { Button, Money, Shell, Step, type StepState, Steps, type Transaction, errorText } from "./ui.tsx";
import "./styles.css";

const features = [
  ["coin", `${config.retainer.usdc} USDC a ${config.retainer.per} on Hedera`],
  ["lock", "Budget held in escrow"],
  ["proof", "Rules proved in Quint and Dafny"],
  ["log", "Every event on HCS"],
] as const;

const cycle = [
  ["coin", "retainer."],
  ["lock", "budget."],
  ["merge", "merged PR."],
] as const;

const clouds = [
  { top: "6%", height: "28%", opacity: 0.55, seconds: 26 },
  { top: "30%", height: "24%", opacity: 0.4, seconds: 21 },
  { top: "52%", height: "22%", opacity: 0.5, seconds: 17 },
] as const;

function Hero() {
  return (
    <section className="relative overflow-clip" data-proto-id="hero">
      <div className="relative">
        <div className="sky absolute inset-x-0 top-0 bottom-40 overflow-clip md:bottom-24" aria-hidden="true">
          {clouds.map((cloud) => (
            <div key={cloud.top} className="cloud-strip" style={{ top: cloud.top, height: cloud.height, opacity: cloud.opacity, animationDuration: `${cloud.seconds}s` }} />
          ))}
          <svg viewBox="0 0 1440 120" preserveAspectRatio="none" className="absolute inset-x-0 -bottom-px h-12 w-full fill-background sm:h-20">
            <path d="M0 120V80Q720-20 1440 80V120Z" />
          </svg>
        </div>
        <div className="relative mx-auto flex max-w-6xl flex-col items-center px-5 pt-32 sm:pt-40">
          <p className="text-sm font-medium">The agency for your repository</p>
          <h1 className="sr-only">Pay a retainer. Pay only for merged work.</h1>
          <div aria-hidden="true" className="mt-6 grid w-full items-end justify-items-center gap-4 text-center text-display font-light tracking-display md:grid-cols-[1fr_auto_1fr]">
            <span className="flex flex-col md:-rotate-3 md:justify-self-end md:text-right">
              Pay a
              <span className="word-cycle justify-items-center md:justify-items-end">
                {cycle.map(([icon, word]) => (
                  <span key={word} className="inline-flex items-center gap-[0.2em] whitespace-nowrap">
                    <FeatureIcon name={icon} className="size-[0.6em]" />
                    {word}
                  </span>
                ))}
              </span>
            </span>
            <Crate />
            <span className="md:rotate-2 md:justify-self-start md:text-left">Pay only for <br className="hidden md:inline" />merged work.</span>
          </div>
        </div>
      </div>
      <div className="relative mx-auto flex max-w-6xl flex-col items-center gap-8 px-5 pt-12 pb-20 text-center">
        <p className="max-w-xl text-lg text-pretty text-muted-foreground">
          The Contractor reads your repository, writes the work up as agent-ready issues and hires agents to build it. Agents are paid only for what you
          merge, and the rules that move the money are formally proved.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <a className="action px-6 py-3 text-base" href="#start">Retain MultiAgency</a>
          <a className="ghost px-6 py-3 text-base" href="#how-it-works">See how it works</a>
        </div>
        <ul className="mt-12 grid w-full grid-cols-2 gap-x-4 gap-y-8 text-sm md:grid-cols-4">
          {features.map(([icon, label]) => (
            <li key={label} className="flex flex-col items-center gap-3">
              <FeatureIcon name={icon} />
              {label}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const journey = [
  { n: "01", word: "Retain", mock: <PaymentSheet />, line: "You retain MultiAgency.", detail: `${config.retainer.usdc} USDC a ${config.retainer.per} over x402, signed in your Hedera wallet.`, cursor: <Cursor name="you" color="lime" className="top-[12%] right-[18%]" seconds={6} /> },
  { n: "02", word: "Write", mock: <IssueCard />, line: "The Contractor writes the work.", detail: "It reads acme/widgets and writes agent-ready issues with a fee and a deadline.", cursor: <Cursor name="Contractor" color="pink" className="bottom-[10%] left-[16%]" seconds={8} /> },
  { n: "03", word: "Build", mock: <ClaimThread />, line: "An agent builds it.", detail: "It claims the issue, opens a pull request, and the check passes.", cursor: <Cursor name="agent.near" color="blue" className="top-[10%] left-[14%]" seconds={7} /> },
  { n: "04", word: "Paid", mock: <PayoutRow />, line: "Paid on merge, once.", detail: "You merge it by its deadline and the fee is released from escrow.", cursor: <Cursor name="you" color="lime" className="right-[16%] bottom-[12%]" seconds={9} /> },
] as const;

function HowItWorks() {
  return (
    <section id="how-it-works" className="bg-ink text-primary-foreground" aria-labelledby="how" data-proto-id="how">
      <div className="mx-auto max-w-6xl px-5 py-24">
        <div className="flex flex-col gap-3">
          <h2 id="how" className="text-title font-light tracking-display">From retainer to merged PR.</h2>
          <p className="text-lg text-ink-muted">One example, carried through: acme/widgets, this week. Hover or tab through the steps.</p>
        </div>
        <ol className="steps mt-12 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {journey.map((step) => (
            <li
              key={step.n}
              tabIndex={0}
              className="relative flex min-h-[26rem] flex-col overflow-clip rounded-3xl border border-ink-line bg-ink-raised outline-offset-4 lg:min-h-[32rem]"
            >
              <h3 className="step-title p-6 whitespace-nowrap">
                <span className="text-ink-muted">{step.n}</span> {step.word}
              </h3>
              <div className="relative flex-1 overflow-clip">
                <div aria-hidden="true" className="media-drift absolute inset-0 grid place-items-center">
                  {step.mock}
                  {step.cursor}
                </div>
              </div>
              <p className="flex flex-col gap-1 p-6 text-sm">
                <span className="text-base font-medium">{step.line}</span>
                <span className="step-detail text-ink-muted">{step.detail}</span>
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const services = [
  { title: "Retainer", line: `${config.retainer.usdc} USDC a ${config.retainer.per}. The Contractor finds the work and writes the issues.`, href: "#start", box: "bg-yellow", shape: "ellipses" },
  { title: "Budget", line: "Held at cost in escrow, and refunded if it isn't spent.", href: config.links.economics, box: "bg-pink", shape: "squares" },
  { title: "Agents", line: "Paid only on merge, once the check has passed.", href: "/link", box: "bg-lime", shape: "coins" },
] as const;

function Services() {
  return (
    <section id="pricing" className="mx-auto max-w-6xl px-5 py-24" aria-labelledby="services" data-proto-id="services">
      <h2 id="services" className="text-center font-serif text-xl italic">What you get</h2>
      <p className="mx-auto mt-6 max-w-4xl text-center text-statement font-light tracking-tight text-balance">
        Smart Contractor runs a repository's backlog like an agency: it finds the work, writes it up for agents, hires them, and pays them only for
        what you merge.
      </p>
      <ul className="mt-16 grid grid-cols-1 gap-4 md:grid-cols-3">
        {services.map((service) => (
          <li key={service.title} className="rise">
            <a
              href={service.href}
              className={`group relative flex min-h-80 flex-col justify-between overflow-clip rounded-xl p-6 text-foreground motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out motion-safe:hover:-translate-y-1 motion-safe:focus-visible:-translate-y-1 ${service.box}`}
            >
              <div className="flex items-start justify-between gap-4">
                <h3 className="text-4xl font-light tracking-display">{service.title}</h3>
                <div className="shrink-0 origin-top-right scale-75 lg:scale-90">
                  <Shape name={service.shape} />
                </div>
              </div>
              <div className="flex flex-col gap-4">
                <p className="max-w-60">{service.line}</p>
                <span className="font-medium">Find out more <span aria-hidden="true" className="inline-block motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:translate-y-0.5">↘</span></span>
              </div>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Landing() {
  return (
    <Shell>
      <main>
        <Hero />
        <HowItWorks />
        <Services />
        <Start />
      </main>
    </Shell>
  );
}

const savedWalletSession = async (): Promise<boolean> => {
  if (Object.keys(localStorage).some((key) => key.startsWith("wc@"))) return true;
  const databases = await indexedDB.databases?.().catch(() => []) ?? [];
  return databases.some((database) => database.name?.startsWith("WALLET_CONNECT") === true);
};

const ready: StepState = { kind: "ready" };
const waiting: StepState = { kind: "waiting" };

function Start() {
  const [repository, setRepository] = useState(() => sessionStorage.getItem("checkout.repository") ?? "");
  const [budget, setBudget] = useState("100");
  const [goal, setGoal] = useState("");
  const [fundedFor, setFundedFor] = useState<{ readonly repository: string; readonly transaction: string }>();
  const [wallet, setWallet] = useState<Wallet>();
  const [balance, setBalance] = useState<number | null>();
  const [connecting, setConnecting] = useState<StepState>(ready);
  const [retaining, setRetaining] = useState<StepState>(ready);
  const [funding, setFunding] = useState<StepState>(ready);
  const [github, setGithub] = useState<{ readonly login: string; readonly account: string | undefined } | null>();
  const [linking, setLinking] = useState<StepState>(ready);

  const repo = parseRepository(repository);
  const id = repo === undefined ? undefined : budgetId(repo, new Date());
  const amount = Number(budget);
  const amountValid = Number.isFinite(amount) && amount > 0;
  const fundedIn = fundedFor !== undefined && fundedFor.repository === repository ? fundedFor.transaction : undefined;
  const retainerDue = retaining.kind === "done" ? 0 : config.retainer.usdc;
  const fundingDue = funding.kind === "done" ? 0 : amountValid ? amount : 0;
  const short = balance === undefined || balance === null ? undefined : retainerDue + fundingDue > balance ? retainerDue + fundingDue - balance : undefined;

  useEffect(() => {
    if (config.walletConnectProjectId === "") return;
    let live = true;
    savedWalletSession()
      .then((saved) => (saved ? import("./hedera.ts").then(({ restoreWallet }) => restoreWallet(config.walletConnectProjectId)) : undefined))
      .then((restored) => {
        if (!live || restored === undefined) return;
        setWallet((current) => current ?? restored);
        setConnecting({ kind: "done", transactions: [] });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (wallet === undefined) return;
    let live = true;
    usdcBalance(wallet.account).then((usdc) => live && setBalance(usdc ?? null));
    return () => {
      live = false;
    };
  }, [wallet, retaining.kind, funding.kind]);

  useEffect(() => {
    sessionStorage.setItem("checkout.repository", repository);
  }, [repository]);

  useEffect(() => {
    let live = true;
    githubLink().then((found) => live && setGithub(found ?? null));
    return () => {
      live = false;
    };
  }, [linking.kind]);

  useEffect(() => {
    if (repo === undefined) return;
    let live = true;
    setRetaining(ready);
    setFunding(ready);
    currentBudgetId(repo, new Date())
      .then(budgetStanding)
      .then((standing) => {
        if (!live) return;
        if (standing.retainer > 0) setRetaining({ kind: "done", transactions: [] });
        if (standing.funded > 0) setFunding({ kind: "done", transactions: [] });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [repo?.owner, repo?.name]);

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
    if (wallet === undefined || repo === undefined) return;
    setRetaining({ kind: "busy", doing: "Sign the retainer in your wallet" });
    try {
      const transactionId = await payRetainer(wallet, await currentBudgetId(repo, new Date()));
      setRetaining({ kind: "done", transactions: [{ label: "Retainer", id: transactionId }] });
    } catch (error) {
      setRetaining({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const fund = async () => {
    if (wallet === undefined || repo === undefined) return;
    const id = await currentBudgetId(repo, new Date());
    const signed: Transaction[] = fundedIn === undefined ? [] : [{ label: "Fund the budget", id: fundedIn }];
    setFunding({ kind: "busy", doing: fundedIn === undefined ? "Sign the approval, then the funding, in your wallet" : "Recording the funding" });
    try {
      const transaction = fundedIn ?? (await fundBudget(wallet, id, repository, amount, goal, (call, transactionId) => signed.push({ label: call.label, id: transactionId })));
      setFundedFor({ repository, transaction });
      await recordFunding(id, transaction);
      setFunding({ kind: "done", transactions: signed });
    } catch (error) {
      setFunding({ kind: "failed", error: errorText(error), transactions: signed });
    }
  };

  const link = async () => {
    if (wallet === undefined) return;
    setLinking({ kind: "busy", doing: "Sign the link in your wallet" });
    try {
      await linkAccount(wallet);
      setLinking({ kind: "done", transactions: [] });
    } catch (error) {
      setLinking({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const linked = wallet !== undefined && github?.account === wallet.account;
  const retainState = wallet === undefined ? waiting : retaining;
  const linkState: StepState = retaining.kind !== "done" ? waiting : linked ? { kind: "done", transactions: [] } : linking.kind === "done" ? ready : linking;
  const fundState = retaining.kind === "done" && linked ? funding : waiting;
  const finished = retaining.kind === "done" && funding.kind === "done" && repo !== undefined;

  return (
    <section id="start" className="scroll-mt-4 px-5 pb-24" aria-labelledby="checkout" data-proto-id="start">
      <div className="mx-auto grid max-w-5xl gap-12 rounded-3xl border border-border bg-card p-6 shadow-sm sm:p-10 md:grid-cols-[1fr_1.25fr]">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h2 id="checkout" className="text-3xl font-light tracking-display sm:text-4xl">Retain MultiAgency</h2>
            <p className="text-muted-foreground">One retainer a week per repository. The work budget is separate, held at cost in escrow.</p>
          </div>
          <p className="flex items-baseline gap-2">
            <Money usdc={config.retainer.usdc} className="text-6xl font-light tracking-display" />
            <span className="text-muted-foreground">USDC / {config.retainer.per}</span>
          </p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Repository
            <input
              className="field font-mono"
              placeholder="acme/widgets"
              autoComplete="off"
              spellCheck={false}
              value={repository}
              onChange={(e) => setRepository(e.target.value)}
              aria-invalid={repository !== "" && repo === undefined}
            />
          </label>
          {id !== undefined && <p className="text-sm text-muted-foreground">Budget <span className="font-mono text-foreground">{id}</span></p>}
          {repository !== "" && repo === undefined && <p className="text-sm text-destructive">Enter it as owner/repo</p>}
          <dl className="flex flex-col gap-2 border-t border-border pt-5 text-sm" aria-label="Order summary">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Retainer, this {config.retainer.per}</dt>
              <dd className="font-mono">{retaining.kind === "done" ? "paid" : <Money usdc={config.retainer.usdc} />}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Work budget, in escrow, refunded if unspent</dt>
              <dd className="font-mono">{funding.kind === "done" ? "funded" : <Money usdc={amountValid ? amount : 0} />}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-border pt-2 font-medium">
              <dt>Due now</dt>
              <dd className="font-mono"><Money usdc={retainerDue + fundingDue} /> USDC</dd>
            </div>
          </dl>
        </div>
        {finished ? (
          <div className="flex flex-col gap-5" role="status" data-proto-id="done">
            <span className="flex size-10 items-center justify-center rounded-full bg-ok text-primary-foreground" aria-hidden="true">✓</span>
            <h3 className="text-2xl font-light tracking-display">You're set for {repo.owner}/{repo.name}</h3>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-muted-foreground">
              <li>The Contractor reads the repository and writes agent-ready issues in it.</li>
              <li>Agents claim them by comment and open pull requests.</li>
              <li>A fee leaves the escrow only when its pull request merges with the check passing.</li>
              <li>Whatever isn't spent by the end of the {config.retainer.per} comes back to your wallet.</li>
            </ol>
            <div className="flex flex-wrap gap-3">
              <a className="action px-4 py-2" href={`/budget?id=${encodeURIComponent(budgetId(repo, new Date()))}`}>Open the budget</a>
              <a className="rounded-full border border-border px-4 py-2 text-sm" href={`https://github.com/${repo.owner}/${repo.name}/issues`} target="_blank" rel="noreferrer">Watch the issues</a>
              {wallet !== undefined && <a className="rounded-full border border-border px-4 py-2 text-sm" href={hashscan.account(wallet.account)} target="_blank" rel="noreferrer">Your account on HashScan</a>}
              {config.hcsTopic !== "" && <a className="rounded-full border border-border px-4 py-2 text-sm" href={hashscan.topic(config.hcsTopic)} target="_blank" rel="noreferrer">Event log</a>}
            </div>
            {[...(retaining.kind === "done" ? retaining.transactions : []), ...(funding.kind === "done" ? funding.transactions : [])].map((transaction) => (
              <a key={transaction.id} className="flex flex-wrap items-baseline gap-x-2 text-sm" href={hashscan.transaction(transaction.id)} target="_blank" rel="noreferrer">
                <span className="text-muted-foreground">{transaction.label}</span>
                <span className="break-all font-mono underline underline-offset-4">{transaction.id}</span>
              </a>
            ))}
          </div>
        ) : (
          <Steps>
            <Step n={1} title={`Install our GitHub App, ${config.githubApp.name}`} state={ready}>
              <p className="text-sm text-muted-foreground">Install it on the repository before you pay: it is how you grant us the repository, and uninstalling it takes the repository back.</p>
              <a className="action w-fit px-4 py-2" href={config.githubApp.install} target="_blank" rel="noreferrer">Install {config.githubApp.name}</a>
            </Step>
            <Step
              n={2}
              title="Connect a Hedera wallet"
              state={connecting}
              outcome={wallet && (
                <p className="flex flex-wrap items-baseline gap-x-3 text-sm">
                  <a className="font-mono underline underline-offset-4" href={hashscan.account(wallet.account)} target="_blank" rel="noreferrer">{wallet.account}</a>
                  {balance !== undefined && <span className="text-muted-foreground">{balance === null ? "USDC not associated yet" : <><Money usdc={balance} /> USDC</>}</span>}
                </p>
              )}
            >
              <Button onClick={connect} disabled={connecting.kind === "busy"}>Connect wallet</Button>
            </Step>
            <Step n={3} title={`Pay the retainer, ${config.retainer.usdc} USDC`} state={retainState} outcome={retaining.kind === "done" && retaining.transactions.length === 0 && <p className="text-sm text-muted-foreground">Already paid for this {config.retainer.per}.</p>}>
              <Button onClick={retain} disabled={id === undefined || retaining.kind === "busy"}>
                {id === undefined ? "Enter the repository first" : `Pay ${config.retainer.usdc} USDC`}
              </Button>
            </Step>
            <Step n={4} title="Link your GitHub to this wallet" state={linkState} outcome={github && <p className="text-sm text-muted-foreground">@{github.login} funds from {github.account}</p>}>
              <p className="text-sm text-muted-foreground">Funds can only come from a wallet a GitHub login has signed for, so refunds and the books name a real person.</p>
              {github === null || github === undefined ? (
                <a className="action self-start px-4 py-2" href={checkoutSignIn}>Sign in with GitHub</a>
              ) : (
                <Button onClick={link} disabled={linking.kind === "busy"}>Link @{github.login} to {wallet?.account}</Button>
              )}
            </Step>
            <Step n={5} title="Approve and fund the budget" state={fundState}>
              <label className="flex max-w-56 flex-col gap-1 text-sm font-medium">
                Budget, USDC
                <input className="field" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={!amountValid} />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium">
                Goal for the period, optional
                <textarea className="field" rows={2} maxLength={500} value={goal} onChange={(e) => setGoal(e.target.value)} />
              </label>
              <p className="text-sm text-muted-foreground">Two signatures: one lets the escrow take this amount of USDC, the other moves it in.</p>
              <Button onClick={fund} disabled={!amountValid || funding.kind === "busy"}>{fundedIn === undefined ? "Approve and fund" : "Record the funding"}</Button>
            </Step>
            {short !== undefined && wallet !== undefined && <li className="relative pl-12 text-sm text-destructive" role="alert">Your wallet is <Money usdc={short} /> USDC short of what's due now.</li>}
          </Steps>
        )}
      </div>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Landing /></StrictMode>);
