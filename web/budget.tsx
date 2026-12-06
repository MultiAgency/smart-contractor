import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { config, hashscan } from "./config.ts";
import { budgetId, parseRepository } from "./contractor.ts";
import { Money, Shell } from "./ui.tsx";
import "./styles.css";

interface Job {
  readonly kind: string;
  readonly status: string;
  readonly agent: string;
  readonly fee: number;
  readonly deadline: number;
  readonly passed: boolean;
  readonly merged: boolean;
  readonly tx: string;
}

interface Budget {
  readonly status: string;
  readonly customer: string;
  readonly retainer: number;
  readonly funded: number;
  readonly uncommitted: number;
  readonly refunded: number;
  readonly periodEnd: number;
  readonly jobs: Record<string, Job>;
  readonly buildCommitted: number;
  readonly buildPaid: number;
}

interface Sent {
  readonly event: { readonly type: string; readonly amount?: number; readonly fee?: number; readonly job?: number; readonly tx?: string; readonly who?: string };
  readonly by: string;
}

type Read = { readonly kind: "loading" } | { readonly kind: "found"; readonly budget: Budget; readonly log: readonly Sent[] } | { readonly kind: "failed"; readonly error: string };

const cents = (value: number) => value / 100;

const statusTone: Record<string, string> = {
  Unfunded: "bg-muted text-muted-foreground",
  Active: "bg-lime text-foreground",
  Stopped: "bg-muted text-foreground",
  Closed: "bg-muted text-foreground",
  Ended: "bg-muted text-foreground",
};

const jobTone: Record<string, string> = {
  Unhired: "text-muted-foreground",
  Committed: "text-foreground",
  Paid: "text-ok",
  Expired: "text-destructive",
};

function describe({ event, by }: Sent): string {
  const usdc = (value: number | undefined) => (value === undefined ? "" : ` ${cents(value).toFixed(2)} USDC`);
  switch (event.type) {
    case "retain":
      return `${by} paid the retainer,${usdc(event.amount)}`;
    case "fund":
      return `${by} funded the budget with${usdc(event.amount)}`;
    case "commit":
      return `${by} hired an agent for job ${event.job} at${usdc(event.fee)}`;
    case "passCheck":
      return `Job ${event.job}'s check passed`;
    case "merge":
      return `Job ${event.job}'s pull request merged`;
    case "release":
      return `Job ${event.job}'s fee left the escrow`;
    case "expire":
      return `Job ${event.job} expired and its fee came back to the budget`;
    case "stop":
      return `${by} stopped the budget; what was uncommitted came back`;
    case "close":
      return `${by} closed the budget`;
    case "endPeriod":
      return "The week ended; what was left came back";
    default:
      return event.type;
  }
}

function Stat({ label, usdc }: { readonly label: string; readonly usdc: number }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-light tracking-display"><Money usdc={usdc} /></dd>
    </div>
  );
}

function BudgetPage() {
  const query = new URLSearchParams(location.search);
  const [id, setId] = useState(query.get("id") ?? "");
  const [repository, setRepository] = useState("");
  const [read, setRead] = useState<Read>({ kind: "loading" });

  useEffect(() => {
    if (id === "") return;
    let live = true;
    setRead({ kind: "loading" });
    fetch(`/api/budgets/${encodeURIComponent(id)}`, { credentials: "same-origin" })
      .then(async (answer) => {
        if (!answer.ok) throw new Error(answer.status === 400 ? "That isn't a budget id" : `The Contractor answered ${answer.status}`);
        const body = (await answer.json()) as { readonly budget: Budget; readonly log: readonly Sent[] };
        if (live) setRead({ kind: "found", budget: body.budget, log: body.log });
      })
      .catch((error: unknown) => live && setRead({ kind: "failed", error: error instanceof Error ? error.message : String(error) }));
    return () => {
      live = false;
    };
  }, [id]);

  const open = () => {
    const repo = parseRepository(repository);
    if (repo === undefined) return;
    const next = budgetId(repo, new Date());
    history.replaceState(null, "", `/budget?id=${encodeURIComponent(next)}`);
    setId(next);
  };

  const jobs = read.kind === "found" ? Object.entries(read.budget.jobs) : [];
  const empty = read.kind === "found" && read.budget.retainer === 0 && read.budget.funded === 0;

  return (
    <Shell>
      <main className="mx-auto flex max-w-5xl flex-col gap-10 px-5 pt-28 pb-24">
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">Budget</p>
          {id === "" ? (
            <form className="flex flex-col gap-3 sm:flex-row" onSubmit={(e) => { e.preventDefault(); open(); }}>
              <input className="field font-mono sm:w-80" placeholder="acme/widgets" aria-label="Repository" value={repository} onChange={(e) => setRepository(e.target.value)} />
              <button type="submit" className="action self-start px-4 py-2" disabled={parseRepository(repository) === undefined}>Show this week's budget</button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="break-all font-mono text-2xl sm:text-3xl">{id}</h1>
              {read.kind === "found" && <span className={`rounded-full px-3 py-1 text-xs font-medium ${statusTone[read.budget.status] ?? "bg-muted"}`}>{read.budget.status}</span>}
            </div>
          )}
          <p className="max-w-2xl text-muted-foreground">Every number here comes from the Contractor's books, and every fee that leaves the escrow links to its transaction on HashScan.</p>
        </div>

        {id !== "" && read.kind === "loading" && <p className="text-muted-foreground" role="status">Reading the books…</p>}
        {read.kind === "failed" && <p className="text-destructive" role="alert">{read.error}</p>}

        {empty && (
          <div className="flex flex-col items-start gap-4 rounded-3xl border border-border bg-card p-8">
            <h2 className="text-2xl font-light tracking-display">Nothing retained for this budget yet</h2>
            <p className="text-muted-foreground">Retain MultiAgency for the repository and fund a budget, and its jobs show up here.</p>
            <a className="action px-4 py-2" href="/#start">Retain MultiAgency</a>
          </div>
        )}

        {read.kind === "found" && !empty && (
          <>
            <dl className="grid grid-cols-2 gap-8 rounded-3xl border border-border bg-card p-8 md:grid-cols-4">
              <Stat label="Funded, in escrow" usdc={cents(read.budget.funded)} />
              <Stat label="Committed to agents" usdc={cents(read.budget.buildCommitted)} />
              <Stat label="Paid to agents" usdc={cents(read.budget.buildPaid)} />
              <Stat label="Refunded" usdc={cents(read.budget.refunded)} />
            </dl>

            <section className="flex flex-col gap-4" aria-labelledby="jobs">
              <h2 id="jobs" className="text-xl font-medium">Jobs</h2>
              {jobs.length === 0 ? (
                <p className="text-muted-foreground">No jobs yet. The Contractor writes agent-ready issues in the repository, and each one an agent claims becomes a job here.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-3xl border border-border bg-card">
                  {jobs.map(([n, job]) => (
                    <li key={n} className="flex flex-wrap items-center justify-between gap-4 p-5">
                      <div className="flex flex-col gap-1">
                        <span className="font-medium">Job {n} · {job.kind}</span>
                        <span className="text-sm text-muted-foreground">
                          {job.agent === "" ? "Not hired yet" : <>Agent <a className="font-mono underline underline-offset-4" href={hashscan.account(job.agent)} target="_blank" rel="noreferrer">{job.agent}</a></>}
                          {job.status === "Committed" && <> · check {job.passed ? "passed" : "pending"} · {job.merged ? "merged" : "not merged"}</>}
                        </span>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="font-mono"><Money usdc={cents(job.fee)} /> USDC</span>
                        <span className={`text-sm font-medium ${jobTone[job.status] ?? ""}`}>{job.status}</span>
                        {job.tx !== "" && <a className="text-sm underline underline-offset-4" href={hashscan.transaction(job.tx)} target="_blank" rel="noreferrer">HashScan</a>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="flex flex-col gap-4" aria-labelledby="activity">
              <h2 id="activity" className="text-xl font-medium">Activity</h2>
              <ol className="flex flex-col gap-2 text-sm">
                {[...read.log].reverse().map((sent, index) => (
                  <li key={index} className="flex flex-wrap items-baseline gap-x-3">
                    <span className="font-mono text-muted-foreground">#{read.log.length - index}</span>
                    <span>{describe(sent)}</span>
                    {sent.event.tx !== undefined && <a className="font-mono underline underline-offset-4" href={hashscan.transaction(sent.event.tx)} target="_blank" rel="noreferrer">{sent.event.tx}</a>}
                  </li>
                ))}
              </ol>
              {config.hcsTopic !== "" && <a className="text-sm underline underline-offset-4" href={hashscan.topic(config.hcsTopic)} target="_blank" rel="noreferrer">The same events on HCS</a>}
            </section>
          </>
        )}
      </main>
    </Shell>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><BudgetPage /></StrictMode>);
