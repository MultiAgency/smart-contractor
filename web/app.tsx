import { type ReactNode, createContext, use, useEffect, useState } from "react";
import { type Books, type Sent, cents, describe, prefetchBooks, useBooks } from "./books.ts";
import { config, hashscan } from "./config.ts";
import { type Repository, parseRepository } from "./contractor.ts";
import { type Issue, openJobIssues, prefetch, repositoryIssues, stage, useRead } from "./github.ts";
import type { Wallet } from "./hedera.ts";
import { CountMoney, CountNumber, Icon, type IconName, LiveDot, Scene, type SceneName } from "./alive.tsx";
import { Link, usePath } from "./router.tsx";
import { BudgetView, RepositoryJobsView } from "./public.tsx";
import { Setup } from "./setup.tsx";
import { Logo, Money, type StepState, errorText } from "./ui.tsx";
import { CountChips, Drawer, Search, StatusDot, WorkDetail, WorkTable, agentColumn, byUrgency, checkColumn, rewardColumn, statusColumn, updatedColumn, workOf } from "./work.tsx";

interface Account {
  readonly repository: string;
  readonly setRepository: (value: string) => void;
  readonly repo: Repository | undefined;
  readonly wallet: Wallet | undefined;
  readonly connecting: StepState;
  readonly connect: () => Promise<void>;
}

const AccountContext = createContext<Account | undefined>(undefined);

export const useAccount = () => {
  const account = use(AccountContext);
  if (account === undefined) throw new Error("useAccount outside the app");
  return account;
};

const savedWalletSession = async (): Promise<boolean> => {
  if (Object.keys(localStorage).some((key) => key.startsWith("wc@"))) return true;
  const databases = await indexedDB.databases?.().catch(() => []) ?? [];
  return databases.some((database) => database.name?.startsWith("WALLET_CONNECT") === true);
};

function AccountProvider({ children }: { readonly children: ReactNode }) {
  const [repository, setRepository] = useState(() => sessionStorage.getItem("checkout.repository") ?? "");
  const [wallet, setWallet] = useState<Wallet>();
  const [connecting, setConnecting] = useState<StepState>({ kind: "ready" });

  useEffect(() => {
    sessionStorage.setItem("checkout.repository", repository);
  }, [repository]);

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

  return <AccountContext value={{ repository, setRepository, repo: parseRepository(repository), wallet, connecting, connect }}>{children}</AccountContext>;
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
  if (config.networkName !== "testnet") return null;
  return (
    <p className="testnet flex items-center justify-center gap-2 px-4 py-1.5 text-center text-xs font-medium text-amber-ink" role="note">
      <LiveDot tone="bg-amber-ink" />
      Hedera testnet · no real money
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
    if (to === "/app/issues") prefetch(issuesKey(repo), () => repositoryIssues(repo.owner, repo.name));
    if (to === "/app") prefetch(openIssuesKey(repo), () => openJobIssues(repo.owner, repo.name));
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
      {repo !== undefined && <span className="truncate font-mono text-xs text-muted-foreground">{repo.owner}/{repo.name}</span>}
      {wallet === undefined ? (
        <button type="button" className="action w-full px-3 py-2" onClick={connect} disabled={connecting.kind === "busy"}>
          <Icon name="wallet" />
          {connecting.kind === "busy" ? "Waiting for wallet…" : "Connect wallet"}
        </button>
      ) : (
        <a className="flex items-center gap-2 truncate font-mono" href={hashscan.account(wallet.account)} target="_blank" rel="noreferrer">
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
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  return (
    <div className="flex min-h-dvh flex-col">
      <TestnetBar />
      <div className="flex flex-1">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col justify-between border-r border-border px-3 py-5 md:flex">
          <div className="flex flex-col gap-6">
            <a href="/" className="flex items-center px-2.5"><Logo className="h-5" /></a>
            <Nav pathname={pathname} rail />
          </div>
          <WalletChip />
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
            <div className="fixed inset-0 z-40 md:hidden" id="app-menu" role="dialog" aria-modal="true" aria-label="Menu">
              <button type="button" className="fade-in absolute inset-0 bg-foreground/30 backdrop-blur-sm" aria-label="Close menu" onClick={() => setOpen(false)} />
              <div className="sheet-drop absolute inset-x-0 top-0 flex max-h-dvh flex-col gap-6 overflow-y-auto rounded-b-3xl bg-background px-4 pt-3 pb-6 shadow-xl">
                <div className="flex items-center justify-between">
                  <a href="/" className="flex items-center"><Logo /></a>
                  <button type="button" className="ghost px-3 py-2" onClick={() => setOpen(false)}>
                    <Icon name="close" />
                    <span className="sr-only">Close menu</span>
                  </button>
                </div>
                <Nav pathname={pathname} onPick={() => setOpen(false)} />
                <WalletChip />
              </div>
            </div>
          )}
          <main key={pathname} className="enter mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-8 sm:py-10">{children}</main>
        </div>
      </div>
    </div>
  );
}

export function PageTitle({ title, hint, action }: { readonly title: string; readonly hint?: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-[28px] leading-tight font-light tracking-display">{title}</h1>
        {hint !== undefined && <p className="truncate text-sm text-muted-foreground">{hint}</p>}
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

export function Failed({ error, retry }: { readonly error: string; readonly retry: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm" role="alert">
      <span className="text-destructive">{error}</span>
      <button type="button" className="font-medium underline underline-offset-4" onClick={retry}>Retry</button>
    </p>
  );
}

export const Updating = ({ on }: { readonly on: boolean }) => (on ? <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status"><LiveDot tone="bg-muted-foreground" />Updating</span> : null);

function Gate({ what }: { readonly what: string }) {
  const { repository, setRepository } = useAccount();
  const [typed, setTyped] = useState(repository);
  const picked = parseRepository(typed);
  return (
    <section className="mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border bg-card px-6 py-8 text-center">
      <Scene name="setup" />
      <h2 className="font-medium">Choose a repository to see its {what}</h2>
      <form className="flex w-full flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (picked !== undefined) setRepository(typed.trim()); }}>
        <input className="field flex-1 font-mono" placeholder="acme/widgets" aria-label="Repository" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button type="submit" className="action px-4 py-2" disabled={picked === undefined}>Show</button>
      </form>
      <p className="text-xs text-muted-foreground">A repository's books are public, so reading them needs no wallet. You connect one only to pay.</p>
      <div className="flex flex-wrap justify-center gap-2 text-sm">
        <Link to="/app/setup" className="ghost px-3 py-1.5">New here? Start setup</Link>
        <Link to="/r" className="ghost px-3 py-1.5">Browse public budgets</Link>
      </div>
    </section>
  );
}

function Card({ title, icon, to, loading = false, failed, children }: { readonly title: string; readonly icon: IconName; readonly to: string; readonly loading?: boolean; readonly failed?: { readonly error: string; readonly retry: () => void }; readonly children: ReactNode }) {
  return (
    <section className="lift ico-host flex min-h-32 flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:min-h-40" aria-label={title}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <h2 className="flex items-center gap-2 font-medium"><span className="flex size-7 items-center justify-center rounded-lg bg-muted"><Icon name={icon} /></span>{title}</h2>
        <Link to={to} className="text-muted-foreground hover:text-foreground">View <span aria-hidden="true" className="nudge">→</span></Link>
      </div>
      {failed !== undefined ? (
        <p className="mt-auto flex flex-col gap-1 text-sm" role="alert"><span className="text-destructive">{failed.error}</span><button type="button" className="self-start font-medium underline underline-offset-4" onClick={failed.retry}>Retry</button></p>
      ) : loading ? (
        <div aria-hidden="true" className="mt-auto flex flex-col gap-2"><span className="shimmer h-9 w-28 rounded-lg" /><span className="shimmer h-3 w-40 rounded" /></div>
      ) : children}
    </section>
  );
}

const Big = ({ children }: { readonly children: ReactNode }) => <p className="text-4xl font-light tracking-display tabular-nums sm:text-5xl">{children}</p>;

const Quiet = ({ title, hint }: { readonly title: string; readonly hint: string }) => (
  <p className="mt-auto flex flex-col gap-0.5 text-sm">
    <span className="font-medium">{title}</span>
    <span className="text-muted-foreground">{hint}</span>
  </p>
);

const failure = (read: { readonly kind: string; readonly error?: string; readonly retry?: () => void } | undefined) => (read?.kind === "failed" && read.error !== undefined && read.retry !== undefined ? { error: read.error, retry: read.retry } : undefined);

export const issuesKey = (repo: Repository) => `${repo.owner}/${repo.name}`;

export const openIssuesKey = (repo: Repository) => `open:${repo.owner}/${repo.name}`;

function nextStep(books: Books, open: number | undefined): { readonly title: string; readonly hint: string; readonly to: string; readonly action: string } | undefined {
  if (books.kind !== "found") return undefined;
  if (books.budget.retainer === 0) return { title: "Pay this week's retainer", hint: `${config.retainer.usdc}.00 USDC starts the ${config.retainer.per}; the Contractor begins reading the repository.`, to: "/app/setup", action: "Pay retainer" };
  if (books.budget.funded === 0) return { title: "Fund the work budget", hint: "Held at cost in a smart contract. Build jobs are paid from it.", to: "/app/setup", action: "Fund budget" };
  if (open === 0) return { title: "Approve the first issues", hint: "Label a draft agent-ready on GitHub to open it to agents.", to: "/app/issues", action: "Review drafts" };
  return undefined;
}

function Overview() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  const issues = useRead(repo === undefined ? undefined : () => openJobIssues(repo.owner, repo.name), repo === undefined ? "" : openIssuesKey(repo));
  if (repo === undefined) return <><PageTitle title="Overview" /><Gate what="overview" /></>;
  const budget = books.kind === "found" ? books.budget : undefined;
  const open = issues?.kind === "found" ? issues.value.filter((issue) => stage(issue) === "Open").length : undefined;
  const building = budget === undefined ? 0 : Object.values(budget.jobs).filter((job) => job.status === "Committed").length;
  const log = books.kind === "found" ? books.log : [];
  const reading = books.kind === "loading";
  const booksFailed = failure(books);
  const next = nextStep(books, open);
  const left = budget === undefined || budget.periodEnd === 0 ? undefined : Math.max(0, budget.periodEnd - budget.now);
  return (
    <>
      <PageTitle title="Overview" hint={<><span className="font-mono text-foreground">{repo.owner}/{repo.name}</span> · this {config.retainer.per}</>} action={<Updating on={books.kind === "found" && books.updating} />} />
      {next !== undefined && (
        <Link to={next.to} className="lift ico-host flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-foreground/10 bg-yellow/40 px-5 py-4">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-card"><Icon name="setup" /></span>
          <span className="flex min-w-0 flex-1 flex-col"><span className="text-xs text-muted-foreground">Next step</span><span className="font-medium">{next.title}</span><span className="text-sm text-muted-foreground">{next.hint}</span></span>
          <span className="action px-4 py-2">{next.action} <span aria-hidden="true" className="nudge">→</span></span>
        </Link>
      )}
      <div className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card title="Retainer" icon="wallet" to="/app/setup" loading={reading} failed={booksFailed}>
          {budget !== undefined && budget.retainer > 0 ? (
            <><Big><CountMoney usdc={cents(budget.retainer)} /></Big><Quiet title="Paid this week" hint={`USDC, for ${config.retainer.usdc}.00 a ${config.retainer.per}`} />{books.kind === "found" && books.board !== null && <a className="inline-flex items-center gap-1 self-start text-sm underline underline-offset-4" href={books.board} target="_blank" rel="noreferrer">Your board<Icon name="external" className="size-3" /></a>}</>
          ) : (
            <Quiet title="Not retained yet" hint={`Pay ${config.retainer.usdc}.00 USDC to start the ${config.retainer.per}.`} />
          )}
        </Card>
        <Card title="Budget in smart contract" icon="budget" to="/app/budget" loading={reading} failed={booksFailed}>
          {budget !== undefined && budget.funded > 0 ? (
            <><Big><CountMoney usdc={cents(budget.funded)} /></Big><Quiet title="Funded, USDC" hint={`${cents(budget.buildCommitted).toFixed(2)} committed to agents`} /></>
          ) : (
            <Quiet title="No budget funded" hint="Fund it from Setup. Whatever isn't spent comes back." />
          )}
        </Card>
        <Card title="Open issues" icon="issues" to="/app/issues" loading={issues === undefined || issues.kind === "loading"} failed={failure(issues)}>
          {open !== undefined && open > 0 ? (
            <><Big><CountNumber value={open} /></Big><Quiet title="Agent-ready" hint="Open for agents to claim" /></>
          ) : (
            <Quiet title="No open issues" hint="The Contractor writes drafts; you approve them." />
          )}
        </Card>
        <Card title="In progress" icon="jobs" to="/app/issues" loading={reading} failed={booksFailed}>
          {building > 0 ? <><Big><CountNumber value={building} /></Big><Quiet title="Jobs hired" hint="Waiting on a passing check and your merge" /></> : <Quiet title="Nobody is building yet" hint="Agents claim open issues by comment." />}
        </Card>
        <Card title="Paid from budget" icon="coin" to="/app/budget" loading={reading} failed={booksFailed}>
          {budget !== undefined && budget.buildPaid > 0 ? (
            <><Big><CountMoney usdc={cents(budget.buildPaid)} /></Big><Quiet title="Released from budget" hint="USDC, on merge with the check passing" /></>
          ) : (
            <Quiet title="No payouts yet" hint="A build fee leaves the budget once its pull request merges with the check passing." />
          )}
        </Card>
        <Card title="This week" icon="activity" to="/app/activity" loading={reading} failed={booksFailed}>
          {left !== undefined ? (
            <><Big><CountNumber value={left} /></Big><Quiet title={left === 1 ? "Day left" : "Days left"} hint="Then whatever isn't committed comes back to you." /></>
          ) : (
            <Quiet title="Not started" hint="The budget runs from funding to the end of the week." />
          )}
        </Card>
      </div>
      <section className="flex flex-col gap-3" aria-labelledby="recent">
        <div className="flex items-center justify-between gap-3">
          <h2 id="recent" className="font-medium">Recent activity</h2>
          <Link to="/app/activity" className="text-sm text-muted-foreground hover:text-foreground">All activity <span aria-hidden="true" className="nudge">→</span></Link>
        </div>
        {reading ? <ListSkeleton rows={3} /> : log.length > 0 ? <EventList log={log} limit={5} /> : booksFailed === undefined && <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Nothing recorded yet. Paying the retainer is the first event, and every event also goes to HCS.</p>}
      </section>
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

const issueFilters = ["All", "Draft", "In review", "Open", "Paid", "Closed"] as const;

function Issues() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  const [filter, setFilter] = useState<(typeof issueFilters)[number]>("All");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();
  const [settled, setSettled] = useState(false);
  const issues = useRead(repo === undefined ? undefined : () => repositoryIssues(repo.owner, repo.name), repo === undefined ? "" : issuesKey(repo));
  if (repo === undefined) return <><PageTitle title="Issues" /><Gate what="issues" /></>;
  const week = books.kind === "found" ? { id: books.id, jobs: books.budget.jobs } : undefined;
  const log = books.kind === "found" ? books.log : [];
  const all = (issues?.kind === "found" ? issues.value : []).filter((issue) => issue.labels.includes("proposed") || issue.labels.includes("agent-ready")).map((issue) => workOf(issue, week)).sort(byUrgency);
  const needle = query.trim().toLowerCase();
  const matching = all.filter((work) => needle === "" || `${work.issue.title} #${work.issue.number}`.toLowerCase().includes(needle));
  const count = (option: (typeof issueFilters)[number]) => (option === "All" ? matching.length : matching.filter((work) => work.status === option).length);
  const filtered = matching.filter((work) => filter === "All" || work.status === filter);
  const active = filter === "All" && !settled ? filtered.filter((work) => work.status !== "Paid" && work.status !== "Closed") : filtered;
  const hidden = filtered.length - active.length;
  const detail = all.find((work) => work.issue.url === picked);
  return (
    <>
      <PageTitle title="Issues" hint="What the Contractor wrote. Approve a draft by labelling it agent-ready." action={<Updating on={issues?.kind === "found" && issues.updating} />} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CountChips options={issueFilters} value={filter} onChange={setFilter} count={count} />
        <Search value={query} onChange={setQuery} label="Search issues" />
      </div>
      {(issues === undefined || issues.kind === "loading") && <TableSkeleton />}
      {issues?.kind === "failed" && <Failed error={issues.error} retry={issues.retry} />}
      {issues?.kind === "found" && filtered.length === 0 && (
        <Empty
          scene="issues"
          title={needle !== "" ? "No issues match" : filter === "All" ? "No issues yet" : `Nothing ${filter.toLowerCase()}`}
          hint={needle !== "" ? "Try other words, or clear the search." : filter === "All" ? "The Contractor writes the first drafts for you to approve." : filter === "Draft" ? "No drafts waiting for you to approve." : filter === "In review" ? "No agent is working on an issue right now." : filter === "Open" ? "Approve a draft to open it to agents." : filter === "Paid" ? "Fees appear here when a pull request merges with the check passing." : "No issues closed this period."}
          action={needle !== "" ? <button type="button" className="action px-4 py-2" onClick={() => setQuery("")}>Clear search</button> : filter !== "All" ? <button type="button" className="action px-4 py-2" onClick={() => setFilter("All")}>Show all</button> : <Link to="/app/setup" className="action px-4 py-2">Check setup</Link>}
        />
      )}
      {filtered.length > 0 && (
        <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-4 ${detail === undefined ? "" : "lg:grid-cols-[minmax(0,1fr)_400px]"}`}>
          <div className="flex flex-col gap-2">
            <WorkTable rows={active} columns={[statusColumn, rewardColumn, agentColumn, checkColumn, updatedColumn]} picked={detail?.issue.url} onPick={(work) => setPicked(work.issue.url)} />
            {hidden > 0 && <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setSettled(true)}>Show {hidden} paid and closed</button>}
            {settled && filter === "All" && <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setSettled(false)}>Hide paid and closed</button>}
          </div>
          {detail !== undefined && <Drawer work={detail} onClose={() => setPicked(undefined)}><WorkDetail work={detail} log={log} /></Drawer>}
        </div>
      )}
    </>
  );
}

export const StagePill = ({ issue }: { readonly issue: Issue }) => <StatusDot status={workOf(issue).status} />;

export function Chips<T extends string>({ options, value, onChange }: { readonly options: readonly T[]; readonly value: T; readonly onChange: (value: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter">
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)} className={`rounded-full border px-3 py-1 text-sm transition-colors ${option === value ? "border-foreground bg-foreground text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>
          {option}
        </button>
      ))}
    </div>
  );
}

function BudgetPage() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  if (repo === undefined) return <><PageTitle title="Budget" /><Gate what="budget" /></>;
  return (
    <>
      <PageTitle title="Budget" hint="Held at cost in a smart contract. A fee leaves only on merge with the check passing." action={<span className="flex items-center gap-3"><Updating on={books.kind === "found" && books.updating} /><Link to={`/r/${repo.owner}/${repo.name}`} className="ghost px-4 py-2">Public page</Link></span>} />
      <RepositoryJobsView repository={repo} />
      <BudgetView books={books} owned />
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
      <PageTitle title="Activity" hint="Every event on this week's budget, newest first." action={<span className="flex items-center gap-3"><Updating on={books.kind === "found" && books.updating} />{config.hcsTopic !== "" && <a className="ghost px-4 py-2" href={hashscan.topic(config.hcsTopic)} target="_blank" rel="noreferrer">HCS topic</a>}</span>} />
      {books.kind === "loading" && <ListSkeleton rows={5} />}
      {books.kind === "failed" && <Failed error={books.error} retry={books.retry} />}
      {books.kind === "found" && log.length === 0 && <Empty scene="activity" title="No events yet" hint="Paying the retainer is the first event recorded." action={<Link to="/app/setup" className="action px-4 py-2">Pay the retainer</Link>} />}
      {log.length > 0 && <EventList log={log} />}
    </>
  );
}

const eventTone: Record<string, string> = { retain: "bg-yellow", fund: "bg-yellow", commit: "bg-pink", passCheck: "bg-lime", merge: "bg-merged", release: "bg-lime", expire: "bg-destructive", stop: "bg-muted-foreground", close: "bg-muted-foreground", endPeriod: "bg-muted-foreground" };

export function EventList({ log, limit }: { readonly log: readonly Sent[]; readonly limit?: number }) {
  const newest = [...log].reverse().slice(0, limit);
  return (
    <ol className="stagger relative flex flex-col gap-1 rounded-2xl border border-border bg-card p-4 text-sm before:absolute before:top-7 before:bottom-7 before:left-[1.4rem] before:w-px before:bg-border">
      {newest.map((sent, index) => (
        <li key={index} className="relative flex gap-3 rounded-lg px-1 py-2 transition-colors hover:bg-muted/60">
          <span aria-hidden="true" className={`relative z-10 mt-1 size-3 shrink-0 rounded-full ring-4 ring-card ${eventTone[sent.event.type] ?? "bg-foreground"} ${index === 0 ? "pop" : ""}`} />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
            <span>{describe(sent)}</span>
            <span className="font-mono text-xs text-muted-foreground">#{log.length - index}</span>
            {sent.event.tx !== undefined && <a className="inline-flex items-center gap-1 break-all font-mono text-xs underline underline-offset-4" href={hashscan.transaction(sent.event.tx)} target="_blank" rel="noreferrer">HashScan<Icon name="external" className="size-3" /></a>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Settings() {
  const { repository, setRepository, repo, wallet } = useAccount();
  return (
    <>
      <PageTitle title="Settings" />
      <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5">
        <h2 className="font-medium">Repository</h2>
        <label className="flex max-w-md flex-col gap-1.5 text-sm">
          <span className="text-muted-foreground">The repository this browser works on</span>
          <input className="field font-mono" placeholder="acme/widgets" value={repository} onChange={(e) => setRepository(e.target.value)} aria-invalid={repository !== "" && repo === undefined} />
        </label>
      </section>
      <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5 text-sm">
        <h2 className="font-medium">Wallet</h2>
        {wallet === undefined ? <p className="text-muted-foreground">Not connected. Connect it from the sidebar or Setup.</p> : <a className="font-mono underline underline-offset-4" href={hashscan.account(wallet.account)} target="_blank" rel="noreferrer">{wallet.account}</a>}
      </section>
      <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5 text-sm">
        <h2 className="font-medium">Retainer</h2>
        <p className="text-muted-foreground"><Money usdc={config.retainer.usdc} /> USDC a {config.retainer.per}, paid one {config.retainer.per} at a time over x402. Nothing renews by itself: skip a {config.retainer.per} and nothing is charged.</p>
      </section>
    </>
  );
}

export const appRoutes: Record<string, () => ReactNode> = {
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
    <AccountProvider>
      <AppShell pathname={pathname}>{page === undefined ? <Empty scene="inbox" title="No such page" hint="This part of the app doesn't exist." action={<Link to="/app" className="action px-4 py-2">Back to overview</Link>} /> : page()}</AppShell>
    </AccountProvider>
  );
}
