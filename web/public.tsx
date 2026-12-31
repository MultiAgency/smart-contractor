import { type ReactNode, useEffect, useState } from "react";
import type { JobKind } from "../gen/index.ts";
import { CountMoney, Coin, Icon, type IconName, LiveDot, LostCrate, Timeline } from "./alive.tsx";
import { Empty, EventList, Failed, ListSkeleton, TestnetBar } from "./app.tsx";
import Proof from "./proof.tsx";
import { type Books, type Budget, type ChainBooks, type ShownJob, budgetPage, cents, chainBooks, jobsByBudget, repositoryOfBudget, untouched, useBooks, useHeld, useJobs } from "./books.ts";
import { config, explorer } from "./config.ts";
import { type Repository, browsedRepositories, parseRepository } from "./contractor.ts";
import { type Issue, bullets, keyedLines, oneIssue, openJobs, plain, repositoryIssues, section, useRead, writtenUp } from "./github.ts";
import { Refunds, Stop } from "./refunds.tsx";
import { navigate } from "./navigation.ts";
import { Link } from "./router.tsx";
import { Money, Shell } from "./ui.tsx";
import { Checkbox, Input } from "./ui/fields.tsx";
import { type Column, Copy, CountChips, Drawer, Search, StatusDot, WorkDetail, WorkTable } from "./work.tsx";
import { rewardColumn, updatedColumn } from "./columns.tsx";
import { claimCommand, dueDate, jobPath, offersOf, openWork, workOf, onHold } from "./work-items.ts";

function Page({ children, wide = false, setup }: { readonly children: ReactNode; readonly wide?: boolean; readonly setup?: string }) {
  return (
    <Shell setup={setup}>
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
  ["Paid", "text-foreground"],
  ["Expired", "text-destructive"],
] as const;

function Stat({ label, usdc }: { readonly label: string; readonly usdc: number }) {
  return (
    <div className="lift flex flex-col gap-1 rounded-2xl border border-border bg-card p-5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-normal tracking-display tabular-nums sm:text-4xl"><CountMoney usdc={usdc} /></dd>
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

export function BudgetView({ books, owned = false, setup = "/app/setup" }: { readonly books: Books; readonly owned?: boolean; readonly setup?: string }) {
  const held = useHeld(books.kind === "found" ? books.id : undefined);
  if (books.kind === "none") return null;
  if (books.kind === "loading") return <BudgetSkeleton />;
  if (books.kind === "failed") return <Failed error={books.error} retry={books.retry} action="Retry budget" />;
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
      ? <Empty scene="budget" title="No budget yet this week" hint="Pay the weekly fee and fund the work budget from Setup. It's held at cost in a smart contract, and whatever isn't spent comes back." action={<Link className="action px-4 py-2" to="/app/setup">Go to setup</Link>} />
      : <Empty scene="budget" title={`Nothing retained for week ${books.id.slice(-7)}`} hint="Preview the work for this repository before paying the weekly fee." action={<Link className="action px-4 py-2" to={setup}>Preview work</Link>} />;
  }
  return (
    <>
      <Refunds held={held} />
      {budget.funded === 0 ? (
        <Empty scene="budget" title="No budget funded yet" hint="The weekly fee is paid. Fund the work budget so the Contractor can hire agents for build jobs; it's held at cost in a smart contract." action={owned ? <Link className="action px-4 py-2" to="/app/setup">Fund budget</Link> : undefined} />
      ) : (
        <dl className="stagger grid grid-cols-2 gap-3 *:first:col-span-2 md:grid-cols-5 md:*:first:col-span-1">
          <Stat label="Available" usdc={cents(budget.uncommitted)} />
          <Stat label="Funded" usdc={cents(budget.funded)} />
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
        {log.length === 0 ? <Empty scene="activity" title="No events yet" hint="Paying the weekly fee is the first event recorded." /> : <EventList log={log} />}
      </section>
      {owned && budget.status === "Active" && <Stop key={books.id} id={books.id} customer={budget.customer} held={held} />}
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
  const [revision, setRevision] = useState(0);
  const read = useJobs(repository, revision);
  const issues = useRead(() => repositoryIssues(repository.owner, repository.name), `titles:${repository.owner}/${repository.name}:${revision}`);
  const titles = new Map(issues?.kind === "found" ? issues.value.map((row) => [row.url.toLowerCase(), row.title]) : []);
  return <JobHistory read={read} titles={titles} refresh={() => setRevision((n) => n + 1)} />;
}

function JobHistory({ read, issue, titles, refresh }: { readonly read: ReturnType<typeof useJobs>; readonly issue?: string; readonly titles?: ReadonlyMap<string, string>; readonly refresh?: () => void }) {
  const [week, setWeek] = useState("");
  const rows = read?.kind === "found" && read.value.kind === "shown" ? read.value.jobs.filter((job) => issue === undefined || job.issue.toLowerCase() === issue.toLowerCase()) : [];
  const weeks = [...new Set(rows.map((job) => job.budget.slice(-7)))].sort().reverse();
  const chosen = weeks.includes(week) ? week : "";
  const shown = rows.filter((job) => chosen === "" || job.budget.slice(-7) === chosen);
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="jobs" data-story='spec/index.md, "Story: See where each job stands"' data-quint="jobsShown">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="jobs" className="text-xl font-medium">{issue === undefined ? "Job history" : "Job status"}</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {weeks.length > 1 && <select className="rounded-lg border border-border bg-card px-3 py-2" value={chosen} onChange={(event) => setWeek(event.target.value)} aria-label="Filter by week">
            <option value="">All weeks</option>
            {weeks.map((period) => <option value={period} key={period}>Week {period}</option>)}
          </select>}
          {issue === undefined && read?.kind === "found" && read.value.kind === "shown" && <button type="button" className="underline underline-offset-4" onClick={refresh}>Refresh status</button>}
        </div>
      </div>
      {(read === undefined || read.kind === "loading") && <ListSkeleton rows={3} />}
      {read?.kind === "failed" && <Failed error={read.error} retry={read.retry} action="Retry history" />}
      {read?.kind === "found" && read.value.kind === "sign in" && (
        <Empty scene="jobs" title="No jobs to show yet" hint="The Contractor may not be installed here. If this repository is private, sign in with GitHub: its jobs are shown only to someone GitHub says can read it." action={<a className="action px-4 py-2" href={read.value.signIn}>Sign in with GitHub</a>} />
      )}
      {read?.kind === "found" && read.value.kind === "hidden" && <Empty scene="jobs" title="No jobs to show" hint="The Contractor isn't installed on this repository, or your GitHub login can't read it." />}
      {read?.kind === "found" && read.value.kind === "shown" && (shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No jobs recorded here yet.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {columns.map(([column, tone]) => {
            const inColumn = shown.filter((job) => job.column === column);
            return inColumn.length === 0 ? null : (
              <div key={column} className="flex flex-col gap-2">
                <h3 className={`text-sm font-medium ${tone}`}>{column} · {inColumn.length}</h3>
                <ul className="stagger flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">{inColumn.map((job) => <ShownJobRow key={`${job.budget}#${job.job}`} job={job} title={titles?.get(job.issue.toLowerCase())} />)}</ul>
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

export function ShownJobRow({ job, title }: { readonly job: ShownJob; readonly title?: string }) {
  const path = jobPath(job.issue);
  const link = "underline underline-offset-4";
  return (
    <li className="flex flex-wrap items-center justify-between gap-4 p-4">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2 wrap-anywhere">
        <div className="flex flex-wrap items-baseline gap-2 font-medium">
          <a className={link} href={job.issue} target="_blank" rel="noreferrer">Issue #{job.issue.split("/").at(-1)}</a>
          {title !== undefined && <span>{plain(title)}</span>}
        </div>
        <span className="text-sm text-muted-foreground">{job.kind} · Week {job.budget.slice(-7)} · Job {job.job}</span>
        {job.status === "Committed" && !job.pullRequest && job.due && <time className="text-sm" dateTime={job.due}>Merge by {dueDate(job.due)}</time>}
        {job.status === "Expired" && <p className="text-sm">No fee was paid: the job expired before the customer’s merge and a passing check both counted.</p>}
        {job.status === "Committed" && !job.pullRequest && !job.due && <p className="text-sm">Check the hiring comment on GitHub for the merge deadline.</p>}
        <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
          {path !== undefined && title !== undefined && <Link className={link} to={path}>Job details</Link>}
          {job.pullRequest && <a className={link} href={job.pullRequest} target="_blank" rel="noreferrer">Pull request #{job.pullRequest.split("/").at(-1)}</a>}
          {job.agent === "" ? <span>Not hired yet</span> : job.agent !== null && <span>Payout wallet <a className={`break-all font-mono ${link}`} href={explorer.address(job.agent)} target="_blank" rel="noreferrer">{job.agent}</a></span>}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {job.fee > 0 && <span className="font-mono"><Money usdc={cents(job.fee)} /> USDC</span>}
        {job.paid && <a className={`text-sm ${link}`} href={explorer.transaction(job.paid)} target="_blank" rel="noreferrer">Paid on the chain</a>}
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
  const setup = listed === undefined ? "/app/setup" : `/app/setup#repository=${listed.owner}/${listed.name}`;
  return (
    <Page setup={setup}>
      <div className="flex flex-col gap-3">
        {title !== undefined && <p className="text-sm text-muted-foreground">Repository budget · {id === undefined ? `this ${config.retainer.per}` : `week ${id.slice(-7)}`}</p>}
        {title === undefined ? (
          <>
            <h1 className="text-title font-normal tracking-display">Public budgets</h1>
            <BrowseRepositories />
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="break-all text-4xl font-normal tracking-display sm:text-5xl">{title}</h1>
            {books.kind === "found" && <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${statusTone[books.budget.status] ?? "bg-muted"}`}>{books.budget.status === "Active" && <LiveDot tone="bg-foreground" />}{books.budget.status}</span>}
          </div>
        )}
        {books.kind === "found" && <p className="text-sm text-muted-foreground">Budget <span className="break-all font-mono">{books.id}</span></p>}
        <p className="max-w-2xl text-muted-foreground">Each budget covers one week. Job history includes previous weeks and links to payment receipts.</p>
      </div>
      <BudgetView books={books} setup={setup} />
      {listed !== undefined && <RepositoryJobsView key={setup} repository={listed} />}
    </Page>
  );
}

export function BudgetRedirect() {
  const [target] = useState(() => budgetPage(new URLSearchParams(location.search).get("id"), new Date()));
  useEffect(() => navigate(target, true), [target]);
  return null;
}

const kinds = ["All", "Build", "Write"] as const;

const kindColumn: Column = { label: "Kind", mobile: true, className: "text-muted-foreground", cell: ({ kind }) => kind ?? "—" };

function ResumeJob() {
  const [value, setValue] = useState("");
  const path = jobPath(value);
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); if (path !== undefined) navigate(path); }}>
      <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm font-medium">
        Already hired? Paste your GitHub issue link or a claim comment URL
        <Input placeholder="https://github.com/owner/repo/issues/123" value={value} onChange={(event) => setValue(event.target.value)} aria-invalid={value !== "" && path === undefined} />
        {value !== "" && path === undefined && <span className="text-destructive">Use a GitHub issue link or owner/repo/number.</span>}
      </label>
      <button type="submit" className="ghost px-4 py-2" disabled={path === undefined}>Resume job</button>
    </form>
  );
}

export function JobsPage() {
  const [previous, setPrevious] = useState<{ readonly asOf: number; readonly rows: readonly Issue[] }>();
  const jobs = useRead(async () => ({ rows: await openJobs(), asOf: Date.now() }), `jobs:${previous?.asOf}`);
  const snapshot = jobs?.kind === "found" ? jobs.value : previous;
  const [kind, setKind] = useState<(typeof kinds)[number]>(() => kinds.find((name) => name === sessionStorage.getItem("jobs.kind")) ?? "All");
  const [query, setQuery] = useState(() => sessionStorage.getItem("jobs.search") ?? "");
  const choose = (value: typeof kind) => { setKind(value); sessionStorage.setItem("jobs.kind", value); };
  const search = (value: string) => { setQuery(value); sessionStorage.setItem("jobs.search", value); };
  const [picked, setPicked] = useState<string>();
  const listed = (snapshot?.rows ?? []).flatMap(openWork);
  const needle = query.trim().toLowerCase();
  const matching = listed.filter((work) => needle === "" || `${work.issue.owner}/${work.issue.repo} ${work.issue.title}`.toLowerCase().includes(needle));
  const shown = matching.filter((work) => kind === "All" || work.kind === kind);
  const detail = shown.find((work) => work.key === picked);
  return (
    <Page wide>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-accent">For contributors</p>
          <p className="flex flex-wrap gap-5 text-sm">
            <a className="underline underline-offset-4" href="/link">Link payout wallet</a>
            {jobs?.kind === "found" && <button className="underline underline-offset-4" type="button" onClick={() => setPrevious(jobs.value)}>Refresh jobs</button>}
          </p>
        </div>
        <h1 className="text-title font-normal tracking-display">Open jobs</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">Claim an issue on GitHub. Open the pull request from the account hired for the job. You earn USDC when checks pass and the customer merges it by the deadline.</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CountChips options={kinds} value={kind} onChange={choose} count={snapshot !== undefined ? (option) => (option === "All" ? matching.length : matching.filter((work) => work.kind === option).length) : undefined} />
        <Search value={query} onChange={search} label="Search repository or title" />
      </div>
      <ResumeJob />
      {snapshot === undefined && jobs?.kind !== "failed" && <ListSkeleton rows={4} />}
      {snapshot !== undefined && jobs?.kind !== "found" && <p role="status" className="text-sm text-muted-foreground">Last updated {new Date(snapshot.asOf).toLocaleString()}. Availability may have changed.</p>}
      {jobs?.kind === "failed" && <Failed error={jobs.error} retry={jobs.retry} action="Retry jobs" />}
      {snapshot !== undefined && shown.length === 0 && (
        <Empty scene="jobs" title={listed.length === 0 ? jobs?.kind === "found" ? "No open jobs right now" : "No open jobs at last check" : "No jobs match"} hint={listed.length === 0 ? "Get ready for the next opening. Learn the claim command and link the wallet where you want to be paid." : "Clear the search or pick another kind."} action={listed.length === 0 ? <a className="action px-4 py-2" href="/docs#claim-a-job">Learn how to claim</a> : <button type="button" className="action px-4 py-2" onClick={() => { search(""); choose("All"); }}>Clear filters</button>} />
      )}
      {snapshot !== undefined && listed.length === 0 && <Proof title="Recently paid" hint="This is what a job looks like once it's merged." />}
      {shown.length > 0 && (
        <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-4 ${detail === undefined ? "" : "lg:grid-cols-[minmax(0,1fr)_400px]"}`}>
          <WorkTable rows={shown} columns={[kindColumn, rewardColumn, updatedColumn]} picked={detail?.key} onPick={(work) => setPicked(work.key)} repository />
          {detail !== undefined && (
            <Drawer work={detail} onClose={() => setPicked(undefined)}>
              <WorkDetail work={detail} log={[]} extra={detail.kind !== undefined && detail.claimable && <ClaimCard key={detail.key} issue={detail.issue} kind={detail.kind} />} />
            </Drawer>
          )}
        </div>
      )}
    </Page>
  );
}

const Hired = ({ issue, kind }: { readonly issue: Issue; readonly kind: JobKind }) => (
  <>
    <p>Open the pull request from the GitHub account that claimed this job. Put <code>Closes #{issue.number}</code> in the pull request description.{kind === "Write" && <> Add the issue as <code className="break-all">issues/&lt;short-name&gt;.md</code> with the title on the first line.</>}</p>
    <p>Payment requires a passing check and a customer merge by the deadline.</p>
  </>
);

function ClaimCard({ issue, kind, detail = false }: { readonly issue: Issue; readonly kind: JobKind; readonly detail?: boolean }) {
  const [tab, setTab] = useState<"GitHub" | "CLI">("GitHub");
  const back = `/link?job=${issue.owner}/${issue.repo}/${issue.number}`;
  const command = `/claim ${kind.toLowerCase()}`;
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5" aria-labelledby={`claim-${kind}`} data-story='spec/index.md, "Story: Claim a job"' data-quint="claimed">
      <h2 id={`claim-${kind}`} className="font-medium">Claim this {kind.toLowerCase()} job</h2>
      <div className="relative grid grid-cols-2 rounded-full bg-muted p-1 text-sm" role="group" aria-label="Claim method">
        <span aria-hidden="true" className="slide-pill absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-card shadow-sm" style={{ translate: tab === "GitHub" ? "0 0" : "100% 0" }} />
        {(["GitHub", "CLI"] as const).map((name) => (
          <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)} className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 transition-colors ${tab === name ? "font-medium" : "text-muted-foreground"}`}><Icon name={name === "GitHub" ? "globe" : "jobs"} className="size-3.5" />{name}</button>
        ))}
      </div>
      {tab === "GitHub" ? (
        <ol key="web" className="fade-in flex list-decimal flex-col gap-3 pl-5 text-sm">
          <li><a className="font-medium underline underline-offset-4" href={back}>Link accounts</a> to receive USDC on {config.chain.name}. Use the same GitHub login for the claim.</li>
          <li>Post <code className="rounded bg-muted px-1 font-mono">{command}</code> on issue #{issue.number}. Wait for the Contractor’s hiring reply before starting.</li>
          <li className="flex list-none flex-wrap gap-2"><Copy text={command} dark={false} /><a className="action px-4 py-2" href={issue.url} target="_blank" rel="noreferrer">Comment on GitHub<Icon name="external" className="size-3.5" /></a></li>
        </ol>
      ) : (
        <div key="agent" className="fade-in flex flex-col gap-3 text-sm">
          <p>Run this from the <a className="underline underline-offset-4" href={back}>linked GitHub account</a>. Wait for the hiring reply before starting.</p>
          <Copy text={claimCommand(issue, kind)} />
          <a className="underline underline-offset-4" href="/llms.txt">Agent API guide</a>
        </div>
      )}
      <div className="flex flex-col gap-2 border-t border-border pt-3 text-sm">
        <p className="font-medium">After you’re hired</p>
        <Hired issue={issue} kind={kind} />
        {detail ? <p>Choose Refresh status above to check your claim.</p> : <a className="self-start underline underline-offset-4" href={`/jobs/${issue.owner}/${issue.repo}/${issue.number}`}>Check claim status</a>}
      </div>
    </section>
  );
}

function Checks({ issue, lines }: { readonly issue: string; readonly lines: readonly string[] }) {
  const items = keyedLines(lines);
  const stored = (key: string) => `checks.${issue}.${key}`;
  const [ticked, setTicked] = useState(() => new Set(items.filter(({ key }) => sessionStorage.getItem(stored(key)) === "yes").map(({ key }) => key)));
  const toggle = (key: string) => {
    const next = new Set(ticked);
    if (next.delete(key)) sessionStorage.removeItem(stored(key));
    else {
      next.add(key);
      sessionStorage.setItem(stored(key), "yes");
    }
    setTicked(next);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-1 flex-1 overflow-clip rounded-full bg-muted"><span className="fill-bar block h-full rounded-full bg-ok" style={{ width: `${(ticked.size / lines.length) * 100}%` }} /></span>
        {ticked.size} of {lines.length} · a self-check, kept in this tab
      </div>
      <ul className="stagger flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">
        {items.map(({ line, key }) => (
          <li key={key}>
            <label className="flex cursor-pointer gap-3 p-4 text-sm transition-colors hover:bg-muted/50">
              <Checkbox checked={ticked.has(key)} onChange={() => toggle(key)} />
              <span className={ticked.has(key) ? "text-muted-foreground line-through decoration-border" : ""}>{plain(line)}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function JobPage({ owner, repo, issue: number }: { readonly owner: string; readonly repo: string; readonly issue: string }) {
  const [revision, setRevision] = useState(0);
  const n = Number(number);
  const repository = parseRepository(`${owner}/${repo}`);
  const valid = Number.isSafeInteger(n) && n > 0 && repository !== undefined;
  const read = useRead(valid ? () => oneIssue(owner, repo, n) : undefined, `${owner}/${repo}#${number}:${revision}`);
  const history = useJobs(valid ? repository : undefined, revision);
  if (!valid) return <NotFound />;
  const issue = read?.kind === "found" ? read.value : undefined;
  const standings = history?.kind === "found" && history.value.kind === "shown"
    ? history.value.jobs.filter((row) => row.issue.toLowerCase() === issue?.url.toLowerCase()) : undefined;
  const jobs = jobsByBudget(standings ?? []);
  const offers = issue === undefined ? [] : offersOf(issue).filter((line) => workOf(issue, jobs, line).claimable);
  const status = issue && issue.jobs.length > 0 && standings ? workOf(issue, jobs).status : undefined;
  const showHistory = offers.length === 0 || issue?.jobs.length !== offers.length || standings?.some((row) => row.status !== "Unhired");
  const text = issue && writtenUp(issue);
  const criteria = text === undefined ? [] : bullets(section(text, "Acceptance criteria") ?? "");
  const goal = text === undefined ? undefined : section(text, "Goal");
  const verify = text === undefined ? undefined : section(text, "Verify");
  return (
    <Page wide>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link to="/jobs" className="text-muted-foreground hover:text-foreground"><span aria-hidden="true">←</span> All jobs</Link>
        <button type="button" className="ghost px-4 py-2" data-story='spec/index.md, "Story: See where each job stands"' data-quint="jobsShown" disabled={read?.kind === "loading"} onClick={() => setRevision((n) => n + 1)}>Refresh status</button>
      </div>
      {read?.kind === "loading" && <p className="text-muted-foreground" role="status">Reading GitHub…</p>}
      {read?.kind === "failed" && <>
        <Failed error={read.error} retry={read.retry} action="Retry job" />
        <Link className="underline underline-offset-4" to={`/r/${repository.owner}/${repository.name}`}>Check job history and repository access</Link>
      </>}
      {issue !== undefined && (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 wrap-anywhere lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
          <div className="contents">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {status && <StatusDot status={status} />}
                <a className="self-start font-mono text-sm text-muted-foreground underline underline-offset-4" href={issue.url} target="_blank" rel="noreferrer">{issue.owner}/{issue.repo}#{issue.number}</a>
              </div>
              <h1 className="text-4xl font-normal tracking-display text-balance sm:text-5xl">{plain(issue.title)}</h1>
              {goal !== undefined && <p className="text-lg text-muted-foreground">{plain(goal)}</p>}
            </div>
            <section className="order-last flex flex-col gap-3 lg:col-start-1 lg:row-start-2" aria-labelledby="checks">
              <h2 id="checks" className="text-xl font-medium">Acceptance checks</h2>
              {criteria.length === 0 ? (
                <Empty scene="setup" title="No checks listed" hint="This issue has no acceptance criteria the Contractor wrote. Read it on GitHub." action={<a className="action px-4 py-2" href={issue.url} target="_blank" rel="noreferrer">Open on GitHub</a>} />
              ) : (
                <Checks key={issue.url} issue={issue.url} lines={criteria} />
              )}
              {verify !== undefined && <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Verify:</span> {plain(verify)}</p>}
            </section>
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {issue.jobs.length === 0 && standings?.length === 0
              ? <p className="text-sm">This issue has no paid job posted by the Contractor.</p>
              : showHistory && <JobHistory read={history} issue={issue.url} />}
            {standings?.filter((row) => row.status === "Committed").map((row) => (
              <section key={`${row.budget}/${row.job}`} className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5 text-sm" aria-label="Getting paid" data-story='spec/index.md, "Story: Check and merge"'>
                <h2 className="font-medium">If you were hired</h2>
                <Hired issue={issue} kind={row.kind} />
              </section>
            ))}
            {status === "On hold" && <p className="text-sm">{onHold}</p>}
            {offers.map(({ budget, job, kind, offer }) => (
              <div key={`${budget}/${job}`} className="flex flex-col gap-4">
                <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5" aria-label="Reward">
                  <p className="text-sm text-muted-foreground">Reward</p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-baseline gap-2"><CountMoney usdc={cents(offer.fee)} className="text-6xl font-normal tracking-display tabular-nums" /><span className="text-muted-foreground">USDC</span></p>
                    <span className="pop hidden min-[375px]:block"><Coin className="size-14" /></span>
                  </div>
                  <p className="text-sm text-muted-foreground">{offer.kind} job · merge by <time dateTime={offer.due}>{dueDate(offer.due)}</time> · paid after a passing check and merge</p>
                  <div className="mt-3 border-t border-border pt-4"><Timeline /></div>
                </section>
                <ClaimCard detail issue={issue} kind={kind} />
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
        <h1 className="text-title font-normal tracking-display">This page isn't here.</h1>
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
