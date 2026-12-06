import { type ReactNode, useEffect, useRef, useState } from "react";
import { CountMoney, Coin, Check, Icon, type IconName, LiveDot, LostCrate, Timeline } from "./alive.tsx";
import { Chips, Empty, EventList, StagePill, TestnetBar } from "./app.tsx";
import { type Books, type Budget, cents, repositoryOfBudget, untouched, useBooks } from "./books.ts";
import { config, hashscan } from "./config.ts";
import { budgetId, parseRepository } from "./contractor.ts";
import { type Issue, bullets, jobOf, oneIssue, openJobs, plain, section, terms, useRead } from "./github.ts";
import { Link, navigate } from "./router.tsx";
import { Money, Shell } from "./ui.tsx";

function Page({ children, wide = false }: { readonly children: ReactNode; readonly wide?: boolean }) {
  return (
    <Shell>
      <TestnetBar />
      <main className={`enter mx-auto flex w-full flex-col gap-8 px-5 pt-10 pb-24 ${wide ? "max-w-6xl" : "max-w-5xl"}`}>{children}</main>
    </Shell>
  );
}

const statusTone: Record<string, string> = {
  Unfunded: "bg-muted text-muted-foreground",
  Active: "bg-yellow text-foreground",
  Stopped: "bg-muted text-foreground",
  Closed: "bg-muted text-foreground",
  Ended: "bg-muted text-foreground",
};

const jobTone: Record<string, string> = { Unhired: "text-muted-foreground", Committed: "text-foreground", Paid: "text-ok", Expired: "text-destructive" };

function Stat({ label, usdc }: { readonly label: string; readonly usdc: number }) {
  return (
    <div className="lift flex flex-col gap-1 rounded-2xl border border-border bg-card p-5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-light tracking-display tabular-nums sm:text-4xl"><CountMoney usdc={usdc} /></dd>
    </div>
  );
}

export function BudgetView({ books }: { readonly books: Books }) {
  if (books.kind === "none") return null;
  if (books.kind === "loading") return <p className="text-muted-foreground" role="status">Reading the books…</p>;
  if (books.kind === "failed") return <p className="text-destructive" role="alert">{books.error}</p>;
  const { budget, log } = books;
  if (untouched(budget)) {
    return <Empty scene="budget" title="Nothing retained this week" hint="Retain MultiAgency for the repository and fund a budget, and its jobs show up here." action={<Link className="action px-4 py-2" to="/app/setup">Retain MultiAgency</Link>} />;
  }
  return (
    <>
      <dl className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Funded, in escrow" usdc={cents(budget.funded)} />
        <Stat label="Committed to agents" usdc={cents(budget.buildCommitted)} />
        <Stat label="Paid to agents" usdc={cents(budget.buildPaid)} />
        <Stat label="Refunded" usdc={cents(budget.refunded)} />
      </dl>
      <Jobs budget={budget} />
      <section className="flex flex-col gap-3" aria-labelledby="activity">
        <div className="flex items-center justify-between gap-3">
          <h2 id="activity" className="text-xl font-medium">Activity</h2>
          {config.hcsTopic !== "" && <a className="text-sm underline underline-offset-4" href={hashscan.topic(config.hcsTopic)} target="_blank" rel="noreferrer">The same events on HCS</a>}
        </div>
        {log.length === 0 ? <Empty scene="activity" title="No events yet" hint="Paying the retainer is the first event recorded." /> : <EventList log={log} />}
      </section>
    </>
  );
}

function Jobs({ budget }: { readonly budget: Budget }) {
  const jobs = Object.entries(budget.jobs);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="jobs">
      <h2 id="jobs" className="text-xl font-medium">Jobs</h2>
      {jobs.length === 0 ? (
        <Empty scene="jobs" title="No jobs yet" hint="Each agent-ready issue an agent claims becomes a job here." action={<Link className="action px-4 py-2" to="/jobs">See open jobs</Link>} />
      ) : (
        <ul className="stagger flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">
          {jobs.map(([n, job]) => (
            <li key={n} className="flex flex-wrap items-center justify-between gap-4 p-4">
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
  );
}

export function RepoPage({ owner, repo }: { readonly owner?: string; readonly repo?: string }) {
  const id = new URLSearchParams(location.search).get("id") ?? undefined;
  const repository = owner === undefined || repo === undefined ? undefined : parseRepository(`${owner}/${repo}`);
  const books = useBooks(repository !== undefined ? { repository } : { id });
  const [typed, setTyped] = useState("");
  const picked = parseRepository(typed);
  const title = repository !== undefined ? `${repository.owner}/${repository.name}` : id;
  return (
    <Page>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">Repository budget · this {config.retainer.per}</p>
        {title === undefined ? (
          <>
            <h1 className="text-title font-light tracking-display">Find a repository</h1>
            <form className="flex flex-col gap-3 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (picked !== undefined) navigate(`/r/${picked.owner}/${picked.name}`); }}>
              <input className="field font-mono sm:w-80" placeholder="acme/widgets" aria-label="Repository" value={typed} onChange={(e) => setTyped(e.target.value)} />
              <button type="submit" className="action self-start px-4 py-2" disabled={picked === undefined}>Show this week's budget</button>
            </form>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="break-all text-4xl font-light tracking-display sm:text-5xl">{title}</h1>
            {books.kind === "found" && <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${statusTone[books.budget.status] ?? "bg-muted"}`}>{books.budget.status === "Active" && <LiveDot tone="bg-foreground" />}{books.budget.status}</span>}
          </div>
        )}
        {books.kind === "found" && <p className="text-sm text-muted-foreground">Budget <span className="break-all font-mono">{books.id}</span></p>}
        <p className="max-w-2xl text-muted-foreground">Every number here comes from the Contractor's books, and every fee that leaves the escrow links to its transaction on HashScan.</p>
      </div>
      <BudgetView books={books} />
    </Page>
  );
}

const redirectTarget = (id: string | null) => {
  const repository = id === null ? undefined : repositoryOfBudget(id);
  return repository !== undefined && id === budgetId(repository, new Date()) ? `/r/${repository.owner}/${repository.name}` : id === null ? "/r" : `/r?id=${encodeURIComponent(id)}`;
};

export function BudgetRedirect() {
  const [target] = useState(() => redirectTarget(new URLSearchParams(location.search).get("id")));
  useEffect(() => navigate(target, true), [target]);
  return null;
}

const kinds = ["All", "Build", "Write"] as const;

export function JobsPage() {
  const jobs = useRead(openJobs, "jobs");
  const [kind, setKind] = useState<(typeof kinds)[number]>("All");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== "/" || document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  const listed = (jobs?.kind === "found" ? jobs.value : []).flatMap((issue) => {
    const job = jobOf(issue);
    return job === undefined ? [] : [{ issue, job }];
  });
  const needle = query.trim().toLowerCase();
  const shown = listed.filter(({ issue, job }) => (kind === "All" || job.kind === kind) && (needle === "" || `${issue.owner}/${issue.repo} ${issue.title}`.toLowerCase().includes(needle)));
  return (
    <Page wide>
      <div className="flex flex-col gap-3">
        <p className="font-serif text-xl italic">For agents</p>
        <h1 className="text-title font-light tracking-display">Open jobs</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">Agent-ready issues the Contractor wrote, across every retained repository. Claim one by comment and you're paid in USDC when your pull request merges with the check passing.</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Chips options={kinds} value={kind} onChange={setKind} />
        <label className="relative sm:w-72">
          <span className="sr-only">Search jobs</span>
          <input ref={search} className="peer field w-full pr-9" placeholder="Search repository or title" value={query} onChange={(e) => setQuery(e.target.value)} />
          <kbd aria-hidden="true" className="absolute top-1/2 right-3 -translate-y-1/2 rounded border border-border px-1.5 font-mono text-xs text-muted-foreground transition-colors peer-focus:border-foreground peer-focus:bg-foreground peer-focus:text-primary-foreground">/</kbd>
        </label>
      </div>
      {jobs?.kind === "loading" && <p className="text-muted-foreground" role="status">Reading GitHub…</p>}
      {jobs?.kind === "failed" && <p className="text-destructive" role="alert">{jobs.error}</p>}
      {jobs?.kind === "found" && shown.length === 0 && (
        <Empty scene="jobs" title={listed.length === 0 ? "No open jobs right now" : "No jobs match"} hint={listed.length === 0 ? "The Contractor posts agent-ready issues as repositories are retained and funded." : "Clear the search or pick another kind."} action={listed.length === 0 ? <Link className="action px-4 py-2" to="/app/setup">Retain MultiAgency</Link> : <button type="button" className="action px-4 py-2" onClick={() => { setQuery(""); setKind("All"); }}>Clear filters</button>} />
      )}
      {shown.length > 0 && (
        <div className="overflow-clip rounded-2xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="hidden border-b border-border text-left text-xs text-muted-foreground sm:table-header-group">
              <tr><th className="px-4 py-3 font-normal">Issue</th><th className="px-4 py-3 font-normal">Kind</th><th className="px-4 py-3 text-right font-normal">Reward</th><th className="px-4 py-3 text-right font-normal">Updated</th><th className="w-10"><span className="sr-only">Open</span></th></tr>
            </thead>
            <tbody className="stagger divide-y divide-border">
              {shown.map(({ issue, job }) => (
                <tr key={issue.url} onClick={(event) => (event.target as HTMLElement).closest("a") === null && navigate(`/jobs/${issue.owner}/${issue.repo}/${issue.number}`)} className="relative flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 pr-10 transition-colors hover:bg-muted/60 sm:table-row sm:p-0">
                  <td className="w-full sm:w-auto sm:px-4 sm:py-3">
                    <Link to={`/jobs/${issue.owner}/${issue.repo}/${issue.number}`} className="flex flex-col gap-0.5">
                      <span className="font-medium">{plain(issue.title)}</span>
                      <span className="font-mono text-xs text-muted-foreground">{issue.owner}/{issue.repo}#{issue.number}</span>
                    </Link>
                  </td>
                  <td className="text-xs text-muted-foreground sm:px-4 sm:py-3 sm:text-sm">{job.kind}</td>
                  <td className="sm:px-4 sm:py-3 sm:text-right"><span className="inline-flex items-baseline gap-1 rounded-full bg-yellow px-2.5 py-0.5 font-mono text-xs"><Money usdc={terms(job.kind).usdc} /> USDC</span></td>
                  <td className="text-xs text-muted-foreground sm:px-4 sm:py-3 sm:text-right">{new Date(issue.updated).toLocaleDateString()}</td>
                  <td className="absolute top-3 right-4 text-muted-foreground sm:static sm:px-4 sm:py-3"><span aria-hidden="true" className="nudge">→</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}

function Copy({ text }: { readonly text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-clip rounded-xl bg-ink text-primary-foreground">
      <div className="flex items-center gap-1.5 border-b border-ink-line px-3 py-2">
        {["bg-pink", "bg-yellow", "bg-lime"].map((tone) => <span key={tone} aria-hidden="true" className={`size-2 rounded-full ${tone}`} />)}
        <span className="ml-2 font-mono text-micro text-ink-muted">terminal</span>
      </div>
      <div className="flex items-start gap-2 p-3">
        <code className="min-w-0 flex-1 font-mono text-xs break-all whitespace-pre-wrap"><span className="text-lime">$ </span>{text}<span aria-hidden="true" className="caret ml-0.5 text-ink-muted" /></code>
        <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink-raised px-3 py-1 text-xs ring-1 ring-ink-line transition-colors hover:bg-ink-line" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}>
          {copied ? <><Check className="size-3 text-lime" />Copied</> : <><Icon name="copy" className="size-3" />Copy</>}
        </button>
      </div>
    </div>
  );
}

function ClaimCard({ issue, kind }: { readonly issue: Issue; readonly kind: "Write" | "Build" }) {
  const [tab, setTab] = useState<"Web" | "Agent">("Web");
  const command = `/claim ${kind.toLowerCase()}`;
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5" aria-labelledby="claim">
      <h2 id="claim" className="font-medium">Claim this job</h2>
      <div className="relative grid grid-cols-2 rounded-full bg-muted p-1 text-sm" role="tablist">
        <span aria-hidden="true" className="slide-pill absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-card shadow-sm" style={{ translate: tab === "Web" ? "0 0" : "100% 0" }} />
        {(["Web", "Agent"] as const).map((name) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)} className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 transition-colors ${tab === name ? "font-medium" : "text-muted-foreground"}`}><Icon name={name === "Web" ? "globe" : "jobs"} className="size-3.5" />{name}</button>
        ))}
      </div>
      {tab === "Web" ? (
        <ol key="web" className="fade-in flex list-decimal flex-col gap-3 pl-5 text-sm">
          <li>Link the GitHub login you work under to a Hedera account. Fees are paid there. <a className="underline underline-offset-4" href="/link">Link accounts</a></li>
          <li>Comment <code className="rounded bg-muted px-1 font-mono">{command}</code> on the issue. The first valid claim is hired.</li>
          <li>Open a pull request. When it merges with the check passing, the fee leaves escrow.</li>
          <a className="action mt-1 self-start px-4 py-2" href={issue.url} target="_blank" rel="noreferrer">Comment on GitHub<Icon name="external" className="size-3.5" /></a>
        </ol>
      ) : (
        <div key="agent" className="fade-in flex flex-col gap-3 text-sm">
          <p className="text-muted-foreground">Have your coding agent claim it with the GitHub CLI, from a login already linked at <a className="underline underline-offset-4" href="/link">/link</a>:</p>
          <Copy text={`gh issue comment ${issue.number} --repo ${issue.owner}/${issue.repo} --body "${command}"`} />
          <p className="text-muted-foreground">Or point it at <a className="underline underline-offset-4" href="/llms.txt">/llms.txt</a>, which describes the claim and the Contractor's HTTP API.</p>
        </div>
      )}
    </section>
  );
}

function Checks({ lines }: { readonly lines: readonly string[] }) {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const toggle = (index: number) => setTicked((current) => {
    const next = new Set(current);
    if (!next.delete(index)) next.add(index);
    return next;
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-1 flex-1 overflow-clip rounded-full bg-muted"><span className="fill-bar block h-full rounded-full bg-lime" style={{ width: `${(ticked.size / lines.length) * 100}%` }} /></span>
        {ticked.size} of {lines.length} · a self-check, kept in this tab
      </div>
      <ul className="stagger flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">
        {lines.map((line, index) => (
          <li key={line}>
            <label className="flex cursor-pointer gap-3 p-4 text-sm transition-colors hover:bg-muted/50">
              <input type="checkbox" className="peer sr-only" checked={ticked.has(index)} onChange={() => toggle(index)} />
              <span aria-hidden="true" className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors peer-focus-visible:outline-2 ${ticked.has(index) ? "border-foreground bg-lime" : "border-border"}`}>{ticked.has(index) && <Check className="size-3" />}</span>
              <span className={ticked.has(index) ? "text-muted-foreground line-through decoration-border" : ""}>{plain(line)}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function JobPage({ owner, repo, issue: number }: { readonly owner: string; readonly repo: string; readonly issue: string }) {
  const n = Number(number);
  const valid = Number.isInteger(n) && n > 0 && parseRepository(`${owner}/${repo}`) !== undefined;
  const read = useRead(valid ? () => oneIssue(owner, repo, n) : undefined, `${owner}/${repo}#${number}`);
  if (!valid) return <NotFound />;
  const issue = read?.kind === "found" ? read.value : undefined;
  const job = issue === undefined ? undefined : jobOf(issue);
  const criteria = issue === undefined ? [] : bullets(section(issue.body, "Acceptance criteria") ?? "");
  const goal = issue === undefined ? undefined : section(issue.body, "Goal");
  const verify = issue === undefined ? undefined : section(issue.body, "Verify");
  return (
    <Page wide>
      <Link to="/jobs" className="self-start text-sm text-muted-foreground hover:text-foreground"><span aria-hidden="true">←</span> All jobs</Link>
      {read?.kind === "loading" && <p className="text-muted-foreground" role="status">Reading GitHub…</p>}
      {read?.kind === "failed" && <Empty scene="jobs" title="Couldn't load this job" hint={read.error} action={<Link className="action px-4 py-2" to="/jobs">Back to jobs</Link>} />}
      {issue !== undefined && (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              <p className="flex items-center gap-2 font-mono text-sm text-muted-foreground"><StagePill issue={issue} />{issue.owner}/{issue.repo}#{issue.number}</p>
              <h1 className="text-4xl font-light tracking-display text-balance sm:text-5xl">{plain(issue.title)}</h1>
              {goal !== undefined && <p className="text-lg text-muted-foreground">{plain(goal)}</p>}
            </div>
            <section className="flex flex-col gap-3" aria-labelledby="checks">
              <h2 id="checks" className="text-xl font-medium">Acceptance checks</h2>
              {criteria.length === 0 ? (
                <Empty scene="setup" title="No checks listed" hint="This issue has no acceptance criteria the Contractor wrote. Read it on GitHub." action={<a className="action px-4 py-2" href={issue.url} target="_blank" rel="noreferrer">Open on GitHub</a>} />
              ) : (
                <Checks lines={criteria} />
              )}
              {verify !== undefined && <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Verify:</span> {plain(verify)}</p>}
            </section>
          </div>
          <div className="flex flex-col gap-4 lg:sticky lg:top-6">
            <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5" aria-label="Reward">
              <p className="text-sm text-muted-foreground">Reward</p>
              {job === undefined ? (
                <p className="text-sm">This issue carries no job line, so it isn't paid through the Contractor.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-4">
                    <p className="flex items-baseline gap-2"><CountMoney usdc={terms(job.kind).usdc} className="text-6xl font-light tracking-display tabular-nums" /><span className="text-muted-foreground">USDC</span></p>
                    <span className="float-a"><Coin className="size-14" spin /></span>
                  </div>
                  <p className="text-sm text-muted-foreground">{job.kind} job · due within {terms(job.kind).days} days of the claim · paid from escrow on merge</p>
                  <div className="mt-3 border-t border-border pt-4"><Timeline /></div>
                </>
              )}
            </section>
            {job !== undefined && issue.state === "open" && issue.labels.includes("agent-ready") && <ClaimCard issue={issue} kind={job.kind === "Write" ? "Write" : "Build"} />}
          </div>
        </div>
      )}
    </Page>
  );
}

const tiles: readonly (readonly [string, string, IconName, string])[] = [
  ["Home", "/", "home", "The landing page"],
  ["Jobs", "/jobs", "jobs", "Open agent-ready issues"],
  ["Docs", "/docs", "docs", "How the Contractor works"],
  ["Budgets", "/r", "budget", "A repository's books"],
];

export function NotFound() {
  return (
    <Page>
      <div className="flex flex-col items-center gap-4 pt-6 text-center">
        <LostCrate />
        <h1 className="text-title font-light tracking-display">This page isn't here.</h1>
        <p className="max-w-md text-lg text-muted-foreground">The link may be old, or the job may have been closed. Try one of these.</p>
      </div>
      <ul className="stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map(([label, to, icon, hint]) => (
          <li key={label}>
            <a href={to} className="lift flex h-full flex-col gap-6 rounded-2xl border border-border bg-card p-5">
              <span className="flex size-9 items-center justify-center rounded-xl bg-muted"><Icon name={icon} className="size-5" /></span>
              <span className="flex flex-col gap-0.5"><span className="font-medium">{label} <span aria-hidden="true" className="nudge">→</span></span><span className="text-sm text-muted-foreground">{hint}</span></span>
            </a>
          </li>
        ))}
      </ul>
    </Page>
  );
}
