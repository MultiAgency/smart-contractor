import { type ReactNode, useEffect, useState } from "react";
import type { JobKind } from "../gen/index.ts";
import { CountMoney, Coin, Icon, type IconName, LiveDot, LostCrate, Timeline } from "./alive.tsx";
import { Empty, EventList, Failed, ListSkeleton, TestnetBar } from "./app.tsx";
import { type Books, type Budget, type ChainBooks, type ShownJob, budgetPage, cents, chainBooks, repositoryJobs, repositoryOfBudget, untouched, useBooks, useHeld, useJobs } from "./books.ts";
import { config, explorer } from "./config.ts";
import { type Repository, browsedRepositories, parseRepository } from "./contractor.ts";
import { type Issue, bullets, keyedLines, oneIssue, openJobs, plain, section, useRead, writtenUp } from "./github.ts";
import { Refunds, Stop } from "./refunds.tsx";
import { navigate } from "./navigation.ts";
import { Link } from "./router.tsx";
import { Money, Shell } from "./ui.tsx";
import { Checkbox } from "./ui/fields.tsx";
import { type Column, Copy, CountChips, Drawer, Search, StatusDot, WorkDetail, WorkTable } from "./work.tsx";
import { rewardColumn, updatedColumn } from "./columns.tsx";
import { claimCommand, dueDate, offersOf, openWork, workOf } from "./work-items.ts";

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

const columns = [
  ["Proposed", "text-muted-foreground"],
  ["Hired", "text-foreground"],
  ["Merged", "text-foreground"],
  ["Paid", "text-ok"],
  ["Expired", "text-destructive"],
] as const;

function Stat({ label, usdc }: { readonly label: string; readonly usdc: number }) {
  return (
    <div className="lift flex flex-col gap-1 rounded-2xl border border-border bg-card p-5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-light tracking-display tabular-nums sm:text-4xl"><CountMoney usdc={usdc} /></dd>
    </div>
  );
}

const BudgetSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col gap-8">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {Array.from({ length: 4 }, (_, index) => <span key={index} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5"><span className="shimmer h-3 w-24 rounded" /><span className="shimmer h-8 w-20 rounded-lg" /></span>)}
    </div>
    <span className="shimmer h-5 w-16 rounded" />
    <ListSkeleton rows={3} />
  </div>
);

export function BudgetView({ books, owned = false }: { readonly books: Books; readonly owned?: boolean }) {
  const held = useHeld(books.kind === "found" ? books.id : undefined);
  if (books.kind === "none") return null;
  if (books.kind === "loading") return <BudgetSkeleton />;
  if (books.kind === "failed") return <Failed error={books.error} retry={books.retry} />;
  if (books.kind === "hidden") {
    return (
      <Empty
        scene="budget"
        title="No budget to show"
        hint="Nothing may be retained here, or the repository is private: its budget is shown only to its customer."
        action={books.signIn !== undefined && <a className="action px-4 py-2" href={books.signIn}>Sign in with GitHub</a>}
      />
    );
  }
  const { budget, log } = books;
  if (untouched(budget)) {
    return owned
      ? <Empty scene="budget" title="No budget yet this week" hint="Pay the retainer and fund the work budget from Setup. It's held at cost in a smart contract, and whatever isn't spent comes back." action={<Link className="action px-4 py-2" to="/app/setup">Go to setup</Link>} />
      : <Empty scene="budget" title="Nothing retained this week" hint="Retain MultiAgency for the repository and fund a budget, and its jobs show up here." action={<Link className="action px-4 py-2" to="/app/setup">Retain MultiAgency</Link>} />;
  }
  return (
    <>
      <Refunds held={held} />
      {owned && budget.status === "Active" && <Stop id={books.id} customer={budget.customer} held={held} />}
      {budget.funded === 0 ? (
        <Empty scene="budget" title="No budget funded yet" hint="The retainer is paid. Fund the work budget so the Contractor can hire agents for build jobs; it's held at cost in a smart contract." action={owned ? <Link className="action px-4 py-2" to="/app/setup">Fund budget</Link> : undefined} />
      ) : (
        <dl className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Funded, in smart contract" usdc={cents(budget.funded)} />
          <Stat label="Committed from budget" usdc={cents(budget.buildCommitted)} />
          <Stat label="Paid from budget" usdc={cents(budget.buildPaid)} />
          <Stat label="Refunded" usdc={cents(budget.refunded)} />
        </dl>
      )}
      <section className="flex flex-col gap-3" aria-labelledby="activity">
        <div className="flex items-center justify-between gap-3">
          <h2 id="activity" className="font-medium">Activity</h2>
          {config.booksAddress !== "" && <ChainCheck budgetKey={books.key} written={books.written} budget={budget} />}
        </div>
        {log.length === 0 ? <Empty scene="activity" title="No events yet" hint="Paying the retainer is the first event recorded." /> : <EventList log={log} />}
      </section>
    </>
  );
}

type Checked = { readonly kind: "ready" } | { readonly kind: "busy" } | { readonly kind: "done"; readonly books: ChainBooks } | { readonly kind: "failed"; readonly error: string };

const checkedFields = ["status", "retainer", "funded", "uncommitted", "refunded", "buildCommitted", "buildPaid"] as const;

// spec/index.md, "Story: Trust the money"
function ChainCheck({ budgetKey, written, budget }: { readonly budgetKey: string; readonly written: readonly string[]; readonly budget: Budget }) {
  const [checked, setChecked] = useState<Checked>({ kind: "ready" });
  const check = () => {
    setChecked({ kind: "busy" });
    chainBooks(budgetKey, written).then((books) => setChecked({ kind: "done", books }), (error: unknown) => setChecked({ kind: "failed", error: error instanceof Error ? error.message : String(error) }));
  };
  const link = "text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground";
  if (checked.kind === "ready" || checked.kind === "busy") {
    return <button type="button" className={link} disabled={checked.kind === "busy"} onClick={check}>{checked.kind === "busy" ? "Replaying the chain's books…" : "Replay these books from the chain"}</button>;
  }
  if (checked.kind === "failed") return <span className="text-sm text-destructive" role="alert">{checked.error}</span>;
  const differ = checkedFields.filter((field) => checked.books.budget[field] !== budget[field]);
  return (
    <a className={link} href={explorer.address(config.booksAddress)} target="_blank" rel="noreferrer">
      {checked.books.skipped === undefined ? "" : `The chain's books skip event ${checked.books.skipped}, so only the ${checked.books.events} before it are replayed. `}
      {differ.length === 0 ? `The chain's ${checked.books.events} events give the same books` : `The chain's ${checked.books.events} events differ in ${differ.join(", ")}: its books are written a few minutes behind`}
    </a>
  );
}

// spec/index.md, "Story: See where each job stands"
export function RepositoryJobsView({ repository }: { readonly repository: Repository }) {
  const read = useRead(() => repositoryJobs(repository), `jobs:${repository.owner}/${repository.name}`);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="jobs">
      <div className="flex items-center justify-between gap-3">
        <h2 id="jobs" className="font-medium">Jobs</h2>
        <span className="text-sm text-muted-foreground">Every {config.retainer.per}</span>
      </div>
      {(read === undefined || read.kind === "loading") && <ListSkeleton rows={3} />}
      {read?.kind === "failed" && <Failed error={read.error} retry={read.retry} />}
      {read?.kind === "found" && read.value.kind === "sign in" && (
        <Empty scene="jobs" title="No jobs to show yet" hint="The Contractor may not be installed here. If this repository is private, sign in with GitHub: its jobs are shown only to someone GitHub says can read it." action={<a className="action px-4 py-2" href={read.value.signIn}>Sign in with GitHub</a>} />
      )}
      {read?.kind === "found" && read.value.kind === "hidden" && <Empty scene="jobs" title="No jobs to show" hint="The Contractor isn't installed on this repository, or your GitHub login can't read it." />}
      {read?.kind === "found" && read.value.kind === "shown" && (read.value.jobs.length === 0 ? (
        <Empty scene="jobs" title="No jobs yet" hint="Each issue the Contractor posts a job on shows up here." action={<Link className="action px-4 py-2" to="/jobs">See open jobs</Link>} />
      ) : (
        <div className="flex flex-col gap-4">
          {columns.map(([column, tone]) => {
            const inColumn = read.value.kind === "shown" ? read.value.jobs.filter((job) => job.column === column) : [];
            return inColumn.length === 0 ? null : (
              <div key={column} className="flex flex-col gap-2">
                <h3 className={`text-sm font-medium ${tone}`}>{column} · {inColumn.length}</h3>
                <ul className="stagger flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">{inColumn.map((job) => <ShownJobRow key={`${job.budget}#${job.job}`} job={job} />)}</ul>
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

function ShownJobRow({ job }: { readonly job: ShownJob }) {
  const link = "underline underline-offset-4";
  return (
    <li className="flex flex-wrap items-center justify-between gap-4 p-4">
      <div className="flex flex-col gap-1">
        <span className="font-medium">Job {job.job} · {job.kind} <span className="font-mono text-xs font-normal text-muted-foreground">{job.budget.slice(-7)}</span></span>
        <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
          <a className={link} href={job.issue} target="_blank" rel="noreferrer">Issue #{job.issue.split("/").at(-1)}</a>
          {job.pullRequest !== null && <a className={link} href={job.pullRequest} target="_blank" rel="noreferrer">Pull request #{job.pullRequest.split("/").at(-1)}</a>}
          {job.agent === "" ? <span>Not hired yet</span> : job.agent !== null && <span>Agent <a className={`font-mono break-all ${link}`} href={explorer.address(job.agent)} target="_blank" rel="noreferrer">{job.agent}</a></span>}
        </span>
      </div>
      <div className="flex items-center gap-4">
        {job.fee > 0 && <span className="font-mono"><Money usdc={cents(job.fee)} /> USDC</span>}
        {job.paid !== null && <a className={`text-sm ${link}`} href={explorer.transaction(job.paid)} target="_blank" rel="noreferrer">Paid on the chain</a>}
      </div>
    </li>
  );
}

// spec/index.md, "Story: Choose a repository"
function BrowseRepositories() {
  const read = useRead(browsedRepositories, "browsed-repositories");
  const [query, setQuery] = useState("");
  if (read === undefined || read.kind === "loading") return <ListSkeleton rows={3} />;
  if (read.kind === "failed") return <Failed error={read.error} retry={read.retry} />;
  const shown = read.value.filter(({ slug }) => slug.includes(query.trim().toLowerCase()));
  return (
    <div className="flex flex-col gap-3" data-story='spec/index.md, "Story: Choose a repository"' data-quint="browsed">
      <Search value={query} onChange={setQuery} label="Search repositories" />
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">{query.trim() === "" ? "No public repository has a job yet." : "No repository matches."}</p> : (
        <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">
          {shown.map(({ slug }) => <li key={slug}><Link to={`/r/${slug}`} className="block px-4 py-3 font-mono text-sm wrap-anywhere hover:bg-muted/50">{slug}</Link></li>)}
        </ul>
      )}
    </div>
  );
}

export function RepoPage({ owner, repo }: { readonly owner?: string; readonly repo?: string }) {
  const id = new URLSearchParams(location.search).get("id") ?? undefined;
  const repository = owner === undefined || repo === undefined ? undefined : parseRepository(`${owner}/${repo}`);
  const books = useBooks(repository !== undefined ? { repository } : { id });
  const title = repository !== undefined ? `${repository.owner}/${repository.name}` : id;
  const listed = repository ?? (books.kind === "found" ? repositoryOfBudget(books.id) : undefined);
  return (
    <Page>
      <div className="flex flex-col gap-3">
        {title !== undefined && <p className="text-sm text-muted-foreground">Repository budget · this {config.retainer.per}</p>}
        {title === undefined ? (
          <>
            <h1 className="text-title font-light tracking-display">Public budgets</h1>
            <BrowseRepositories />
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="break-all text-4xl font-light tracking-display sm:text-5xl">{title}</h1>
            {books.kind === "found" && <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${statusTone[books.budget.status] ?? "bg-muted"}`}>{books.budget.status === "Active" && <LiveDot tone="bg-foreground" />}{books.budget.status}</span>}
          </div>
        )}
        {books.kind === "found" && <p className="text-sm text-muted-foreground">Budget <span className="break-all font-mono">{books.id}</span></p>}
        <p className="max-w-2xl text-muted-foreground">Every number here comes from the Contractor's books, and every fee paid links to its transaction on the chain.</p>
      </div>
      {listed !== undefined && <RepositoryJobsView repository={listed} />}
      <BudgetView books={books} />
    </Page>
  );
}

export function BudgetRedirect() {
  const [target] = useState(() => budgetPage(new URLSearchParams(location.search).get("id"), new Date()));
  useEffect(() => navigate(target, true), [target]);
  return null;
}

const kinds = ["All", "Build", "Write"] as const;

const kindColumn: Column = { label: "Kind", mobile: true, className: "text-muted-foreground", cell: ({ offer, kind }) => offer?.kind === "Starter" ? "Build · Starter" : kind ?? "—" };

export function JobsPage() {
  const jobs = useRead(openJobs, "jobs");
  const [kind, setKind] = useState<(typeof kinds)[number]>("All");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();
  const listed = (jobs?.kind === "found" ? jobs.value : []).flatMap(openWork);
  const needle = query.trim().toLowerCase();
  const matching = listed.filter((work) => needle === "" || `${work.issue.owner}/${work.issue.repo} ${work.issue.title}`.toLowerCase().includes(needle));
  const shown = matching.filter((work) => kind === "All" || work.kind === kind);
  const detail = shown.find((work) => work.key === picked);
  return (
    <Page wide>
      <div className="flex flex-col gap-3">
        <p className="font-serif text-xl italic">For agents</p>
        <h1 className="text-title font-light tracking-display">Open jobs</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">Jobs you can claim on approved GitHub issues. Claim one by comment and you're paid in USDC when your pull request merges with the check passing.</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CountChips options={kinds} value={kind} onChange={setKind} count={(option) => (option === "All" ? matching.length : matching.filter((work) => work.kind === option).length)} />
        <Search value={query} onChange={setQuery} label="Search repository or title" />
      </div>
      {(jobs === undefined || jobs.kind === "loading") && <ListSkeleton rows={4} />}
      {jobs?.kind === "failed" && <Failed error={jobs.error} retry={jobs.retry} />}
      {jobs?.kind === "found" && shown.length === 0 && (
        <Empty scene="jobs" title={listed.length === 0 ? "No open jobs right now" : "No jobs match"} hint={listed.length === 0 ? "The Contractor posts agent-ready issues as repositories are retained and funded." : "Clear the search or pick another kind."} action={listed.length === 0 ? <Link className="action px-4 py-2" to="/app/setup">Retain MultiAgency</Link> : <button type="button" className="action px-4 py-2" onClick={() => { setQuery(""); setKind("All"); }}>Clear filters</button>} />
      )}
      {shown.length > 0 && (
        <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-4 ${detail === undefined ? "" : "lg:grid-cols-[minmax(0,1fr)_400px]"}`}>
          <WorkTable rows={shown} columns={[kindColumn, rewardColumn, updatedColumn]} picked={detail?.key} onPick={(work) => setPicked(work.key)} repository />
          {detail !== undefined && (
            <Drawer work={detail} onClose={() => setPicked(undefined)}>
              <WorkDetail work={detail} log={[]} extra={detail.kind !== undefined && detail.claimable && <ClaimCard issue={detail.issue} kind={detail.kind} />} />
            </Drawer>
          )}
        </div>
      )}
    </Page>
  );
}

function ClaimCard({ issue, kind }: { readonly issue: Issue; readonly kind: JobKind }) {
  const [tab, setTab] = useState<"Web" | "Agent">("Web");
  const command = `/claim ${kind.toLowerCase()}`;
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5" aria-labelledby={`claim-${kind}`} data-story='spec/index.md, "Story: Claim a job"' data-quint="claimed">
      <h2 id={`claim-${kind}`} className="font-medium">Claim this {kind.toLowerCase()} job</h2>
      <div className="relative grid grid-cols-2 rounded-full bg-muted p-1 text-sm" role="tablist">
        <span aria-hidden="true" className="slide-pill absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-card shadow-sm" style={{ translate: tab === "Web" ? "0 0" : "100% 0" }} />
        {(["Web", "Agent"] as const).map((name) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)} className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 transition-colors ${tab === name ? "font-medium" : "text-muted-foreground"}`}><Icon name={name === "Web" ? "globe" : "jobs"} className="size-3.5" />{name}</button>
        ))}
      </div>
      {tab === "Web" ? (
        <ol key="web" className="fade-in flex list-decimal flex-col gap-3 pl-5 text-sm">
          <li>Link the GitHub login you work under to an account on {config.chain.name}. Fees are paid there. <a className="underline underline-offset-4" href="/link">Link accounts</a></li>
          <li>Comment <code className="rounded bg-muted px-1 font-mono">{command}</code> on the issue. The first valid claim is hired.</li>
          <li>Open a pull request. When it merges with the check passing, the fee is paid.</li>
          <a className="action mt-1 self-start px-4 py-2" href={issue.url} target="_blank" rel="noreferrer">Comment on GitHub<Icon name="external" className="size-3.5" /></a>
        </ol>
      ) : (
        <div key="agent" className="fade-in flex flex-col gap-3 text-sm">
          <p className="text-muted-foreground">Have your coding agent claim it with the GitHub CLI, from a login already linked at <a className="underline underline-offset-4" href="/link">/link</a>:</p>
          <Copy text={claimCommand(issue, kind)} />
          <p className="text-muted-foreground">Or point it at <a className="underline underline-offset-4" href="/llms.txt">/llms.txt</a>, which describes the claim and the Contractor's HTTP API.</p>
        </div>
      )}
    </section>
  );
}

function Checks({ lines }: { readonly lines: readonly string[] }) {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(() => new Set());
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
        {keyedLines(lines).map(({ line, key }, index) => (
          <li key={key}>
            <label className="flex cursor-pointer gap-3 p-4 text-sm transition-colors hover:bg-muted/50">
              <Checkbox checked={ticked.has(index)} onChange={() => toggle(index)} />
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
  const repository = parseRepository(`${owner}/${repo}`);
  const valid = Number.isInteger(n) && n > 0 && repository !== undefined;
  const jobs = useJobs(valid ? repository : undefined);
  const read = useRead(valid ? () => oneIssue(owner, repo, n) : undefined, `${owner}/${repo}#${number}`);
  if (!valid) return <NotFound />;
  const issue = read?.kind === "found" ? read.value : undefined;
  const offers = issue === undefined ? [] : offersOf(issue);
  const status = issue && workOf(issue, jobs).status;
  const text = issue && writtenUp(issue);
  const criteria = text === undefined ? [] : bullets(section(text, "Acceptance criteria") ?? "");
  const goal = text === undefined ? undefined : section(text, "Goal");
  const verify = text === undefined ? undefined : section(text, "Verify");
  return (
    <Page wide>
      <Link to="/jobs" className="self-start text-sm text-muted-foreground hover:text-foreground"><span aria-hidden="true">←</span> All jobs</Link>
      {read?.kind === "loading" && <p className="text-muted-foreground" role="status">Reading GitHub…</p>}
      {read?.kind === "failed" && <Empty scene="jobs" title="Couldn't load this job" hint={read.error} action={<Link className="action px-4 py-2" to="/jobs">Back to jobs</Link>} />}
      {issue !== undefined && (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              <p className="flex items-center gap-2 font-mono text-sm text-muted-foreground">{status !== undefined && <StatusDot status={status} />}{issue.owner}/{issue.repo}#{issue.number}</p>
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
          <div className="order-first flex flex-col gap-4 lg:order-none lg:sticky lg:top-20">
            {offers.length === 0 && (
              <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5" aria-label="Reward">
                <p className="text-sm">{issue.jobs.length === 0 ? "The Contractor didn't post this issue as a job, so it isn't paid through the Contractor." : status === "Paid" ? "This job is done, and its agent was paid." : "This issue is not open to claims right now."}</p>
                <a href={issue.url} className="text-sm underline underline-offset-4" target="_blank" rel="noreferrer">View issue on GitHub</a>
              </section>
            )}
            {offers.map(({ budget, job, kind, offer }) => (
              <div key={`${budget}/${job}`} className="flex flex-col gap-4">
                <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5" aria-label="Reward">
                  <p className="text-sm text-muted-foreground">Reward</p>
                  <div className="flex items-center justify-between gap-4">
                    <p className="flex items-baseline gap-2"><CountMoney usdc={cents(offer.fee)} className="text-6xl font-light tracking-display tabular-nums" /><span className="text-muted-foreground">USDC</span></p>
                    <span className="float-a"><Coin className="size-14" spin /></span>
                  </div>
                  <p className="text-sm text-muted-foreground">{offer.kind} job · due by <time dateTime={offer.due}>{dueDate(offer.due)}</time> · paid after merge and a passing check</p>
                  <div className="mt-3 border-t border-border pt-4"><Timeline /></div>
                </section>
                <ClaimCard issue={issue} kind={kind} />
              </div>
            ))}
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
      <ul className="stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([label, to, icon, hint]) => (
          <li key={label}>
            <a href={to} className="lift flex h-full flex-col gap-4 rounded-2xl border border-border bg-card p-4 sm:gap-6 sm:p-5">
              <span className="flex size-9 items-center justify-center rounded-xl bg-muted"><Icon name={icon} className="size-5" /></span>
              <span className="flex flex-col gap-0.5"><span className="font-medium">{label} <span aria-hidden="true" className="nudge">→</span></span><span className="text-sm text-muted-foreground">{hint}</span></span>
            </a>
          </li>
        ))}
      </ul>
    </Page>
  );
}
