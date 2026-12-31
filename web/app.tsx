import { type ReactNode, useEffect, useState } from "react";
import { type Books, type Sent, cents, describe, prefetchBooks, useBooks, jobsByBudget, useJobs } from "./books.ts";
import { config, explorer } from "./config.ts";
import { type Repository, parseRepository } from "./contractor.ts";
import { approvedJob, repositoryIssues, useRead } from "./github.ts";
import { useWallet } from "./wallets.ts";
import { WalletProvider } from "./wallet-provider.tsx";
import { CountMoney, CountNumber, Icon, type IconName, LiveDot, Scene, type SceneName } from "./alive.tsx";
import { usePath } from "./navigation.ts";
import { RepositoryPicker } from "./picker.tsx";
import { Link } from "./router.tsx";
import { BudgetView, RepositoryJobsView, ShownJobRow } from "./public.tsx";
import { Setup } from "./setup.tsx";
import { AccountContext, chosenRepository, rememberRepository, useAccount } from "./account.ts";
import { Logo, Menu, Money } from "./ui.tsx";
import { CountChips, Drawer, Search, WorkDetail, WorkTable } from "./work.tsx";
import { agentColumn, checkColumn, rewardColumn, statusColumn, updatedColumn } from "./columns.tsx";
import { isDraft, offersOf, issueWork } from "./work-items.ts";


function selectedRepository() {
  if (location.pathname !== "/app/setup" || !location.hash.startsWith("#repository=")) return undefined;
  const selected = new URLSearchParams(location.hash.slice(1)).get("repository") ?? "";
  const repo = parseRepository(selected);
  return repo === undefined ? undefined : `${repo.owner}/${repo.name}`;
}

function AccountProvider({ children }: { readonly children: ReactNode }) {
  const [repository, setRepository] = useState(() => selectedRepository() ?? chosenRepository());
  const { wallet, connecting, connect, disconnect } = useWallet();

  useEffect(() => {
    rememberRepository(repository);
    const select = () => {
      const selected = selectedRepository();
      if (selected === undefined) return;
      history.replaceState(null, "", location.pathname + location.search);
      setRepository(selected);
    };
    if (selectedRepository() !== undefined) history.replaceState(null, "", location.pathname + location.search);
    window.addEventListener("hashchange", select);
    return () => window.removeEventListener("hashchange", select);
  }, [repository]);

  return <AccountContext value={{ repository, setRepository, repo: parseRepository(repository), wallet, connecting, connect, disconnect }}>{children}</AccountContext>;
}

const nav = [
  ["Overview", "/app", "overview"],
  ["Setup", "/app/setup", "setup"],
  ["Issues", "/app/issues", "issues"],
  ["Budget", "/app/budget", "budget"],
  ["Activity", "/app/activity", "activity"],
  ["Settings", "/app/settings", "settings"],
] as const;

export function TestnetBar() {
  if (!config.chain.testnet) return null;
  return (
    <p className="flex items-center justify-center gap-2 px-4 py-1.5 border-b border-border bg-muted text-center text-xs font-medium" role="note">
      <LiveDot tone="bg-yellow" />
      {config.chain.name} · no real money
    </p>
  );
}

const item = "relative z-10 flex h-9 items-center gap-2.5 rounded-lg px-2.5 transition-colors";

function Nav({ pathname, onPick, rail = false }: { readonly pathname: string; readonly onPick?: () => void; readonly rail?: boolean }) {
  const { repo } = useAccount();
  const active = nav.findIndex(([, to]) => to === pathname);
  const intend = (to: string) => {
    if (repo === undefined) return;
    prefetchBooks(repo);
    if (to === "/app" || to === "/app/issues") void repositoryIssues(repo.owner, repo.name).catch(() => undefined);
  };
  return (
    <nav className="flex flex-col text-sm" aria-label="App">
      <div className="relative flex flex-col gap-0.5">
        {rail && active >= 0 && <span aria-hidden="true" className="slide-pill absolute inset-x-0 top-0 h-9 rounded-lg bg-card shadow-sm ring-1 ring-border" style={{ translate: `0 ${active * 38}px` }} />}
        {nav.map(([label, to, icon]) => {
          const current = pathname === to;
          return (
            <Link key={to} to={to} onClick={onPick} onIntent={() => intend(to)} current={current} className={`${item} ${rail ? "" : "h-11"} ${current ? `font-medium ${rail ? "" : "bg-card shadow-sm ring-1 ring-border"}` : "text-foreground/65 hover:bg-muted/70 hover:text-foreground"}`}>
              <Icon name={icon} className="size-[18px]" />
              {label}
            </Link>
          );
        })}
      </div>
      <p className="mt-6 px-2.5 pb-1 text-xs text-muted-foreground">Public</p>
      <Link to="/jobs" onClick={onPick} className={`${item} ${rail ? "" : "h-11"} text-foreground/65 hover:bg-muted/70 hover:text-foreground`}><Icon name="jobs" className="size-[18px]" />Jobs board</Link>
      <Link to={repo === undefined ? "/r" : `/r/${repo.owner}/${repo.name}`} onClick={onPick} className={`${item} ${rail ? "" : "h-11"} text-foreground/65 hover:bg-muted/70 hover:text-foreground`}><Icon name="globe" className="size-[18px]" />Repository page</Link>
    </nav>
  );
}

function WalletChip() {
  const { wallet, connecting, connect, repo } = useAccount();
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 text-sm">
      {repo !== undefined && <Link to="/app/settings" className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground hover:text-foreground"><span className="truncate font-mono">{repo.owner}/{repo.name}</span><span className="shrink-0 underline underline-offset-4">Switch</span></Link>}
      {wallet === undefined ? (
        <button type="button" className="action w-full px-3 py-2" onClick={() => void connect()} disabled={connecting.kind === "busy"}>
          <Icon name="wallet" />
          {connecting.kind === "busy" ? "Waiting for wallet…" : "Connect wallet"}
        </button>
      ) : (
        <a className="flex items-center gap-2 truncate font-mono" href={explorer.address(wallet.account)} target="_blank" rel="noreferrer">
          <LiveDot />
          {wallet.account}
          <Icon name="external" className="ml-auto size-3.5 text-muted-foreground" />
        </a>
      )}
      {connecting.kind === "failed" && <span className="text-xs text-destructive" role="alert">{connecting.error}</span>}
    </div>
  );
}

function AppShell({ pathname, children }: { readonly pathname: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-dvh flex-col">
      <TestnetBar />
      <div className="flex flex-1">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col justify-between border-r border-border px-3 py-5 md:flex">
          <div className="flex flex-col gap-6">
            <a href="/" className="flex items-center px-2.5"><Logo className="h-5" /></a>
            <Nav pathname={pathname} rail />
          </div>
          {pathname !== "/app/setup" && <WalletChip />}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-background/85 px-4 py-3 backdrop-blur md:hidden">
            <a href="/" className="flex items-center"><Logo /></a>
            <button type="button" className="ghost px-3 py-2" aria-expanded={open} aria-controls="app-menu" onClick={() => setOpen(true)}>
              <Icon name="menu" />
              <span className="sr-only">Open menu</span>
            </button>
          </header>
          {open && (
            <Menu id="app-menu" close={() => setOpen(false)}>
              <div className="sheet-drop absolute inset-x-0 top-0 flex max-h-dvh flex-col gap-6 overflow-y-auto rounded-b-3xl bg-background px-4 pt-3 pb-6 shadow-xl">
                <div className="flex items-center justify-between">
                  <a href="/" className="flex items-center"><Logo /></a>
                  <button type="button" className="ghost px-3 py-2" onClick={() => setOpen(false)}>
                    <Icon name="close" />
                    <span className="sr-only">Close menu</span>
                  </button>
                </div>
                <Nav pathname={pathname} onPick={() => setOpen(false)} />
                {pathname !== "/app/setup" && <WalletChip />}
              </div>
            </Menu>
          )}
          <main key={pathname} className="enter mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-8 sm:py-10">{children}</main>
        </div>
      </div>
    </div>
  );
}

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

export function PageTitle({ title, hint, action }: { readonly title: string; readonly hint?: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 tabIndex={-1} ref={focusHeading} className="text-[28px] leading-tight font-normal tracking-display outline-none">{title}</h1>
        {hint !== undefined && <p className="wrap-anywhere text-sm text-muted-foreground">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function Empty({ scene, title, hint, action }: { readonly scene: SceneName; readonly title: string; readonly hint: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card px-6 pt-10 pb-12 text-center">
      <Scene name={scene} />
      <h2 className="mt-2 font-medium">{title}</h2>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{hint}</p>
      {action !== undefined && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function Failed({ error, retry, action = "Retry" }: { readonly error: string; readonly retry: () => void; readonly action?: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm" role="alert">
      <span className="text-destructive">{error}</span>
      <button type="button" className="font-medium underline underline-offset-4" onClick={retry}>{action}</button>
    </p>
  );
}

export const Updating = ({ on }: { readonly on: boolean }) => (on ? <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status"><LiveDot tone="bg-muted-foreground" />Updating</span> : null);

function Gate({ what }: { readonly what: string }) {
  return (
    <section className="flex w-full flex-col gap-4 rounded-2xl border border-border bg-card p-6">
      <h2 className="text-xl font-medium tracking-display">Choose a repository to see its {what}</h2>
      <RepositoryPicker />
      <Link to="/r" className="ghost self-start px-3 py-1.5 text-sm">Browse public budgets</Link>
    </section>
  );
}

function Card({ title, icon, to, loading = false, children }: { readonly title: string; readonly icon: IconName; readonly to: string; readonly loading?: boolean; readonly children: ReactNode }) {
  return (
    <section className="lift ico-host flex min-h-32 flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:min-h-40" aria-label={title}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <h2 className="flex items-center gap-2 font-medium"><span className="flex size-7 items-center justify-center rounded-lg bg-muted"><Icon name={icon} /></span>{title}</h2>
        <Link to={to} className="text-muted-foreground hover:text-foreground">View<span className="sr-only"> {title}</span> <span aria-hidden="true" className="nudge">→</span></Link>
      </div>
      {loading ? (
        <div aria-hidden="true" className="mt-auto flex flex-col gap-2"><span className="shimmer h-9 w-28 rounded-lg" /><span className="shimmer h-3 w-40 rounded" /></div>
      ) : children}
    </section>
  );
}

const Big = ({ children }: { readonly children: ReactNode }) => <p className="text-4xl font-normal tracking-display tabular-nums sm:text-5xl">{children}</p>;

const Quiet = ({ title, hint }: { readonly title: string; readonly hint: string }) => (
  <p className="mt-auto flex flex-col gap-0.5 text-sm">
    <span className="font-medium">{title}</span>
    <span className="text-muted-foreground">{hint}</span>
  </p>
);

const issuesKey = (repo: Repository) => `${repo.owner}/${repo.name}`;

function nextStep(books: Books, drafts: number): { readonly title: string; readonly hint: string; readonly to: string; readonly action: string } | undefined {
  if (books.kind !== "found") return undefined;
  if (books.budget.retainer === 0) return { title: "Preview this week’s work", hint: "Review suggestions for this repository before paying the weekly fee.", to: "/app/setup", action: "Preview work" };
  if (books.budget.funded === 0) return { title: "Fund the work budget", hint: "Agents can claim the issues you approve once it's funded. What you don't spend comes back.", to: "/app/setup", action: "Fund budget" };
  if (drafts > 0) return { title: `Review ${drafts} ${drafts === 1 ? "draft" : "drafts"}`, hint: "Label a draft agent-ready on GitHub to open it to agents.", to: "/app/issues", action: "Review drafts" };
  return undefined;
}

const example = [
  { title: "Weekly fee", icon: "wallet", big: <Money usdc={config.retainer.usdc} />, name: "Paid this week", hint: "USDC, no automatic renewal" },
  { title: "Budget in smart contract", icon: "budget", big: <Money usdc={1} />, name: "Available, USDC", hint: "What you don't spend comes back" },
  { title: "Issues open for claims", icon: "issues", big: 2, name: "Agent-ready", hint: "Approved by you, open to agents" },
  { title: "In progress", icon: "jobs", big: 1, name: "Job hired", hint: "Waiting for its checks and your merge" },
  { title: "Paid from budget", icon: "coin", big: <Money usdc={0.03} />, name: "Released from budget", hint: "USDC, for three merged jobs" },
  { title: "This week", icon: "activity", big: 4, name: "Days left", hint: "Then what isn't committed comes back" },
] as const satisfies readonly { readonly title: string; readonly icon: IconName; readonly big: ReactNode; readonly name: string; readonly hint: string }[];

function Example() {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="example">
      <h2 id="example" className="flex flex-wrap items-baseline gap-x-2 font-medium">What you'll see <span className="text-sm font-normal text-muted-foreground">Example numbers</span></h2>
      <ul className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {example.map(({ title, icon, big, name, hint }) => (
          <li key={title} className="flex min-h-40 flex-col gap-4 rounded-2xl border border-dashed border-faint p-5">
            <p className="flex items-center gap-2 text-sm font-medium"><span className="flex size-7 items-center justify-center rounded-lg bg-muted"><Icon name={icon} /></span>{title}</p>
            <Big>{big}</Big>
            <Quiet title={name} hint={hint} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Overview() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  const issues = useRead(repo === undefined ? undefined : () => repositoryIssues(repo.owner, repo.name), repo === undefined ? "" : issuesKey(repo));
  if (repo === undefined) return <><PageTitle title="Overview" hint="Your work, budget and payments in one place." /><Gate what="overview" /><Example /></>;
  const budget = books.kind === "found" ? books.budget : undefined;
  const approved = issues?.kind === "found" ? issues.value.filter(approvedJob) : undefined;
  const open = approved?.filter((issue) => offersOf(issue).length > 0).length;
  const building = budget === undefined ? 0 : Object.values(budget.jobs).filter((job) => job.status === "Committed").length;
  const log = books.kind === "found" ? books.log : [];
  const reading = books.kind === "loading";
  const showBudget = reading || (budget !== undefined && (budget.retainer > 0 || budget.funded > 0));
  const drafts = issues?.kind === "found" ? issues.value.filter(isDraft).length : 0;
  const next = nextStep(books, drafts);
  const left = budget === undefined || budget.periodEnd === 0 ? undefined : Math.max(0, budget.periodEnd - budget.now);
  return (
    <>
      <PageTitle title="Overview" hint={<><span className="font-mono text-foreground">{repo.owner}/{repo.name}</span> · this {config.retainer.per}</>} action={<Link className="ghost px-3 py-2" to="/app/settings">Change repository</Link>} />
      {next !== undefined && (
        <Link to={next.to} className="lift ico-host flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-foreground/10 bg-yellow/40 px-5 py-4">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-card"><Icon name="setup" /></span>
          <span className="flex min-w-0 flex-1 flex-col"><span className="text-xs text-muted-foreground">Next step</span><span className="font-medium">{next.title}</span><span className="text-sm text-muted-foreground">{next.hint}</span></span>
          <span className="action px-4 py-2">{next.action} <span aria-hidden="true" className="nudge">→</span></span>
        </Link>
      )}
      {books.kind === "failed" && <Failed error={books.error} retry={books.retry} action="Retry budget" />}
      {books.kind === "hidden" && <BudgetView books={books} owned />}
      {issues?.kind === "failed" && <Failed error={issues.error} retry={issues.retry} action="Retry issues" />}
      <div className="stagger grid grid-cols-1 gap-4 empty:hidden sm:grid-cols-2 lg:grid-cols-3">
        {showBudget && <Card title="Weekly fee" icon="wallet" to="/app/setup" loading={reading}>
          {budget !== undefined && budget.retainer > 0 ? (
            <><Big><CountMoney usdc={cents(budget.retainer)} /></Big><Quiet title="Paid this week" hint="USDC, no automatic renewal" />{books.kind === "found" && books.board !== null && <a className="inline-flex items-center gap-1 self-start text-sm underline underline-offset-4" href={books.board} target="_blank" rel="noreferrer">Your board<Icon name="external" className="size-3" /></a>}</>
          ) : (
            <Quiet title="Not retained yet" hint={`Pay ${config.retainer.price} USDC to start the ${config.retainer.per}.`} />
          )}
        </Card>}
        {showBudget && <Card title="Budget in smart contract" icon="budget" to="/app/budget" loading={reading}>
          {budget !== undefined && budget.funded > 0 ? (
            <><Big><CountMoney usdc={cents(budget.uncommitted)} /></Big><Quiet title="Available, USDC" hint={`${cents(budget.funded).toFixed(2)} funded, ${cents(budget.buildCommitted).toFixed(2)} committed to agents`} /></>
          ) : (
            <Quiet title="No budget funded" hint="Fund it from Setup. Whatever isn't spent comes back." />
          )}
        </Card>}
        {issues?.kind !== "failed" && (showBudget || drafts > 0 || (approved?.length ?? 0) > 0) && <Card title="Issues open for claims" icon="issues" to="/app/issues" loading={issues === undefined || issues.kind === "loading"}>
          {open !== undefined && open > 0 ? (
            <><Big><CountNumber value={open} /></Big><Quiet title="Agent-ready" hint="Open for agents to claim" /></>
          ) : (
            <Quiet title="No claims available" hint={drafts > 0 ? "Review the drafts to open them to agents." : approved?.length ? books.kind === "found" && books.budget.funded === 0 ? "Fund the budget to open approved issues." : "No offers available on approved issues." : books.kind === "found" && books.delayed ? "Drafts delayed. MultiAgency has been notified." : "Waiting for drafts."} />
          )}
        </Card>}
        {showBudget && <Card title="In progress" icon="jobs" to="/app/issues" loading={reading}>
          {building > 0 ? <><Big><CountNumber value={building} /></Big><Quiet title="Jobs hired" hint="Waiting for completed work, passing checks or your merge" /></> : <Quiet title="Nobody is building yet" hint="Agents claim open issues by comment." />}
        </Card>}
        {showBudget && <Card title="Paid from budget" icon="coin" to="/app/budget" loading={reading}>
          {budget !== undefined && budget.buildPaid > 0 ? (
            <><Big><CountMoney usdc={cents(budget.buildPaid)} /></Big><Quiet title="Released from budget" hint="USDC, on merge with the check passing" /></>
          ) : (
            <Quiet title="No payouts yet" hint="A build fee leaves the budget when you merge the agent’s pull request after a passing check." />
          )}
        </Card>}
        {showBudget && <Card title="This week" icon="activity" to="/app/activity" loading={reading}>
          {left !== undefined ? (
            <><Big><CountNumber value={left} /></Big><Quiet title={left === 1 ? "Day left" : "Days left"} hint="Then whatever isn't committed comes back to you." /></>
          ) : (
            <Quiet title="Not started" hint="The budget runs from funding to the end of the week." />
          )}
        </Card>}
      </div>
      {showBudget && <section className="flex flex-col gap-3" aria-labelledby="recent">
        <div className="flex items-center justify-between gap-3">
          <h2 id="recent" className="font-medium">Recent activity</h2>
          <Link to="/app/activity" className="text-sm text-muted-foreground hover:text-foreground">All activity <span aria-hidden="true" className="nudge">→</span></Link>
        </div>
        {reading ? <ListSkeleton rows={3} /> : log.length > 0 ? <EventList log={log} limit={5} /> : <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Nothing recorded yet. Paying the weekly fee is the first event, and every event is also written on the chain.</p>}
      </section>}
    </>
  );
}

export const ListSkeleton = ({ rows }: { readonly rows: number }) => (
  <div aria-hidden="true" className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
    {Array.from({ length: rows }, (_, index) => <span key={index} className="flex items-center gap-3"><span className="shimmer size-3 rounded-full" /><span className="shimmer h-3 rounded" style={{ width: `${70 - index * 12}%` }} /></span>)}
  </div>
);

const TableSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col divide-y divide-border overflow-clip rounded-2xl border border-border bg-card">
    {Array.from({ length: 6 }, (_, index) => <span key={index} className="flex h-11 items-center gap-4 px-4"><span className="shimmer h-3 rounded" style={{ width: `${55 - (index % 3) * 10}%` }} /><span className="shimmer ml-auto h-3 w-16 rounded" /><span className="shimmer h-3 w-12 rounded" /></span>)}
  </div>
);

const issueFilters = ["All", "Draft", "In review", "Open", "On hold", "Paid", "Closed"] as const;

function Issues() {
  const { repo } = useAccount();
  const [revision, setRevision] = useState(0);
  const books = useBooks({ repository: repo }, String(revision));
  const [filter, setFilter] = useState<(typeof issueFilters)[number]>("All");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();
  const [settled, setSettled] = useState(false);
  const issues = useRead(repo === undefined ? undefined : () => repositoryIssues(repo.owner, repo.name), repo === undefined ? "" : `${issuesKey(repo)}:${revision}`);
  const standing = useJobs(repo, revision);
  if (repo === undefined) return <><PageTitle title="Issues" /><Gate what="issues" /></>;
  const jobs = standing?.kind === "found" && standing.value.kind === "shown" ? standing.value.jobs : [];
  const posted = jobsByBudget(jobs);
  const byBudget = books.kind === "found" ? { ...posted, [books.id]: books.budget.jobs } : posted;
  const all = issueWork(issues?.kind === "found" ? issues.value : [], byBudget, jobs);
  const historyReady = standing?.kind === "found" && standing.value.kind === "shown";
  const needle = query.trim().toLowerCase();
  const known = new Set(issues?.kind === "found" ? issues.value.map((issue) => issue.url.toLowerCase()) : []);
  const older = jobs.filter((job) => !known.has(job.issue.toLowerCase()) && (needle === "" || `#${job.issue.split("/").at(-1)}`.includes(needle)));
  const matching = all.filter((work) => needle === "" || `${work.issue.title} #${work.issue.number}`.toLowerCase().includes(needle));
  const past = (option: (typeof issueFilters)[number]) => older.filter((row) => option === "All" || (row.status === "Paid" ? "Paid" : row.status === "Committed" ? "In review" : row.status === "Expired" ? "Closed" : undefined) === option);
  const count = (option: (typeof issueFilters)[number]) => past(option).length + (option === "All" ? matching.length : matching.filter((work) => work.status === option).length);
  const filtered = matching.filter((work) => filter === "All" || work.status === filter);
  const active = filter === "All" && !settled && needle === "" ? filtered.filter((work) => work.status !== "Paid" && work.status !== "Closed") : filtered;
  const history = past(filter);
  const visibleHistory = filter === "All" && !settled && needle === "" && issues?.kind === "found" ? history.filter((row) => row.status !== "Paid" && row.status !== "Expired") : history;
  const hidden = filtered.length - active.length + history.length - visibleHistory.length;
  const detail = active.find((work) => work.key === picked);
  return (
    <>
      <PageTitle title="Issues" hint={`${repo.owner}/${repo.name} · All weeks · Add agent-ready on GitHub to approve a draft.`} action={issues?.kind === "found" && standing?.kind === "found" ? <button type="button" className="ghost px-3 py-2" onClick={() => setRevision((n) => n + 1)}>Refresh issues</button> : <Updating on={issues?.kind === "loading"} />} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CountChips options={issueFilters} value={filter} onChange={setFilter} count={issues?.kind === "found" && historyReady ? count : undefined} />
        <Search value={query} onChange={setQuery} label="Search issues" />
      </div>
      {standing?.kind === "failed" && <Failed error={standing.error} retry={standing.retry} action="Retry history" />}
      {standing?.kind === "found" && !historyReady && <p role="status">Job history is unavailable. <Link className="underline" to="/app/budget">Check repository access</Link></p>}
      {(issues === undefined || issues.kind === "loading" || standing?.kind === "loading") && <TableSkeleton />}
      {issues?.kind === "failed" && <Failed error={issues.error} retry={issues.retry} action="Retry issues" />}
      {issues?.kind === "found" && standing?.kind !== "loading" && (historyReady || filter !== "Paid") && count(filter) === 0 && (
        <Empty
          scene="issues"
          title={needle !== "" ? "No issues match" : filter === "All" ? "No issues yet" : `Nothing ${filter.toLowerCase()}`}
          hint={needle !== "" ? "Try other words, or clear the search." : filter === "All" ? "The Contractor writes the first drafts for you to approve." : filter === "Draft" ? "No drafts waiting for you to approve." : filter === "In review" ? "No agent is working on an issue right now." : filter === "Open" ? "Approve a draft to open it to agents." : filter === "Paid" ? "Fees appear here when a pull request merges with the check passing." : "No closed issues."}
          action={needle !== "" ? <button type="button" className="action px-4 py-2" onClick={() => setQuery("")}>Clear search</button> : filter !== "All" ? <button type="button" className="action px-4 py-2" onClick={() => setFilter("All")}>Show all</button> : <Link to="/app/setup" className="action px-4 py-2">Check setup</Link>}
        />
      )}
      {standing?.kind !== "loading" && count(filter) > 0 && (
        <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-4 ${detail === undefined ? "" : "lg:grid-cols-[minmax(0,1fr)_400px]"}`}>
          <div className="flex flex-col gap-2">
            {active.length > 0 && <WorkTable rows={active} columns={detail ? [statusColumn, rewardColumn] : [statusColumn, rewardColumn, agentColumn, checkColumn, updatedColumn]} picked={detail?.key} onPick={(work) => setPicked(work.key)} />}
            {visibleHistory.length > 0 && <ul aria-label="Additional jobs from history" className="divide-y divide-border rounded-2xl border border-border bg-card">{visibleHistory.map((job) => <ShownJobRow key={`${job.budget}/${job.job}`} job={job} title={job.column} />)}</ul>}
            {hidden > 0 && <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setSettled(true)}>Show {hidden} paid and closed</button>}
            {settled && needle === "" && filter === "All" && <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setSettled(false)}>Hide paid and closed</button>}
          </div>
          {detail !== undefined && <Drawer work={detail} onClose={() => setPicked(undefined)}><WorkDetail work={detail} log={books.kind === "found" && detail.budget === books.id ? books.log : undefined} /></Drawer>}
        </div>
      )}
    </>
  );
}

function BudgetPage() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  if (repo === undefined) return <><PageTitle title="Budget" /><Gate what="budget" /></>;
  return (
    <>
      <PageTitle title="Budget" hint={`${repo.owner}/${repo.name} · A fee leaves the smart contract only on merge with the check passing.`} action={<span className="flex items-center gap-3"><Updating on={books.kind === "loading"} /><Link to={`/r/${repo.owner}/${repo.name}`} className="ghost px-4 py-2">Public page</Link></span>} />
      <BudgetView books={books} owned />
      <RepositoryJobsView key={issuesKey(repo)} repository={repo} />
    </>
  );
}

function Activity() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  if (repo === undefined) return <><PageTitle title="Activity" /><Gate what="activity" /></>;
  const log = books.kind === "found" ? books.log : [];
  return (
    <>
      <PageTitle title="Activity" hint="Every event on this week's budget, newest first." action={<span className="flex items-center gap-3"><Updating on={books.kind === "loading"} />{config.booksAddress !== "" && <a className="ghost px-4 py-2" href={explorer.address(config.booksAddress)} target="_blank" rel="noreferrer">Books contract</a>}</span>} />
      {books.kind === "loading" && <ListSkeleton rows={5} />}
      {books.kind === "failed" && <Failed error={books.error} retry={books.retry} />}
      {books.kind === "found" && log.length === 0 && <Empty scene="activity" title="No events yet" hint="Paying the weekly fee is the first event recorded." action={<Link to="/app/setup" className="action px-4 py-2">Pay the retainer</Link>} />}
      {log.length > 0 && <EventList log={log} />}
    </>
  );
}

const eventTone: Record<string, string> = { retain: "bg-yellow", fund: "bg-yellow", commit: "bg-sky", passCheck: "bg-ok", merge: "bg-accent", release: "bg-ok", expire: "bg-destructive", stop: "bg-muted-foreground", close: "bg-muted-foreground", endPeriod: "bg-muted-foreground" };

export function EventList({ log, limit }: { readonly log: readonly Sent[]; readonly limit?: number }) {
  const newest = log.map((sent, position) => ({ sent, position })).reverse().slice(0, limit);
  return (
    <ol className="stagger relative flex flex-col gap-1 rounded-2xl border border-border bg-card p-4 text-sm before:absolute before:top-7 before:bottom-7 before:left-[1.4rem] before:w-px before:bg-border">
      {newest.map(({ sent, position }, index) => (
        <li key={position} className="relative flex gap-3 rounded-lg px-1 py-2 transition-colors hover:bg-muted/60">
          <span aria-hidden="true" className={`relative z-10 mt-1 size-3 shrink-0 rounded-full ring-4 ring-card ${eventTone[sent.event.type] ?? "bg-foreground"} ${index === 0 ? "pop" : ""}`} />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
            <span>{describe(sent)}</span>
            <span className="font-mono text-xs text-muted-foreground">#{log.length - index}</span>
            {sent.event.tx !== undefined && <a className="inline-flex items-center gap-1 break-all font-mono text-xs underline underline-offset-4" href={explorer.transaction(sent.event.tx)} target="_blank" rel="noreferrer">Transaction<Icon name="external" className="size-3" /></a>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Settings() {
  const { wallet } = useAccount();
  return (
    <>
      <PageTitle title="Settings" />
      <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5">
        <h2 className="font-medium">Repository</h2>
        <div className="max-w-md"><RepositoryPicker /></div>
      </section>
      <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5 text-sm">
        <h2 className="font-medium">Wallet</h2>
        {wallet === undefined ? <p className="text-muted-foreground">Not connected. Connect it from the sidebar or Setup.</p> : <a className="font-mono underline underline-offset-4" href={explorer.address(wallet.account)} target="_blank" rel="noreferrer">{wallet.account}</a>}
      </section>
      <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5 text-sm">
        <h2 className="font-medium">Weekly fee</h2>
        <p className="text-muted-foreground"><Money usdc={config.retainer.usdc} /> USDC a {config.retainer.per}, paid one {config.retainer.per} at a time over x402. Nothing renews by itself: skip a {config.retainer.per} and nothing is charged.</p>
      </section>
    </>
  );
}

const appRoutes: Record<string, () => ReactNode> = {
  "/app": () => <Overview />,
  "/app/setup": () => <Setup />,
  "/app/issues": () => <Issues />,
  "/app/budget": () => <BudgetPage />,
  "/app/activity": () => <Activity />,
  "/app/settings": () => <Settings />,
};

export function App() {
  const path = usePath();
  const pathname = path.split("?")[0].replace(/\/$/, "") || "/";
  const page = appRoutes[pathname];
  return (
    <WalletProvider>
      <AccountProvider>
        <AppShell pathname={pathname}>{page === undefined ? <Empty scene="inbox" title="No such page" hint="This part of the app doesn't exist." action={<Link to="/app" className="action px-4 py-2">Back to overview</Link>} /> : page()}</AppShell>
      </AccountProvider>
    </WalletProvider>
  );
}
