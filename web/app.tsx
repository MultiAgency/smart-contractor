import { type ReactNode, createContext, use, useEffect, useState } from "react";
import { type Books, type Sent, cents, describe, useBooks } from "./books.ts";
import { config, hashscan } from "./config.ts";
import { type Repository, parseRepository } from "./contractor.ts";
import { type Issue, bullets, plain, repositoryIssues, section, stage, useRead } from "./github.ts";
import type { Wallet } from "./hedera.ts";
import { CountMoney, CountNumber, Icon, type IconName, LiveDot, Scene, type SceneName } from "./alive.tsx";
import { Link, usePath } from "./router.tsx";
import { BudgetView } from "./public.tsx";
import { Setup } from "./setup.tsx";
import { Mark, Money, type StepState, errorText } from "./ui.tsx";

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
  return (
    <nav className="flex flex-col text-sm" aria-label="App">
      <div className="relative flex flex-col gap-0.5">
        {rail && active >= 0 && <span aria-hidden="true" className="slide-pill absolute inset-x-0 top-0 h-9 rounded-lg bg-card shadow-sm ring-1 ring-border" style={{ translate: `0 ${active * 38}px` }} />}
        {nav.map(([label, to, icon]) => {
          const current = pathname === to;
          return (
            <Link key={to} to={to} onClick={onPick} current={current} className={`${item} ${rail ? "" : "h-11"} ${current ? `font-medium ${rail ? "" : "bg-card shadow-sm ring-1 ring-border"}` : "text-foreground/65 hover:bg-muted/70 hover:text-foreground"}`}>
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
            <a href="/" className="flex items-center gap-2 px-2.5 font-medium tracking-tight"><Mark />Smart Contractor</a>
            <Nav pathname={pathname} rail />
          </div>
          <WalletChip />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-background/85 px-4 py-3 backdrop-blur md:hidden">
            <a href="/" className="flex items-center gap-2 font-medium tracking-tight"><Mark />Smart Contractor</a>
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
                  <a href="/" className="flex items-center gap-2 font-medium tracking-tight"><Mark />Smart Contractor</a>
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
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="text-4xl font-light tracking-display sm:text-5xl">{title}</h1>
        {hint !== undefined && <p className="max-w-2xl text-muted-foreground">{hint}</p>}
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
      {action !== undefined && <div className="mt-2">{action}</div>}
    </div>
  );
}

function Card({ title, icon, to, loading = false, children }: { readonly title: string; readonly icon: IconName; readonly to: string; readonly loading?: boolean; readonly children: ReactNode }) {
  return (
    <section className="lift ico-host flex min-h-36 flex-col sm:min-h-48 gap-4 rounded-2xl border border-border bg-card p-5" aria-label={title}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <h2 className="flex items-center gap-2 font-medium"><span className="flex size-7 items-center justify-center rounded-lg bg-muted"><Icon name={icon} /></span>{title}</h2>
        <Link to={to} className="text-muted-foreground hover:text-foreground">View all <span aria-hidden="true" className="nudge">→</span></Link>
      </div>
      {loading ? (
        <div aria-hidden="true" className="mt-auto flex flex-col gap-2"><span className="shimmer h-9 w-28 rounded-lg" /><span className="shimmer h-3 w-40 rounded" /></div>
      ) : children}
    </section>
  );
}

const Big = ({ children }: { readonly children: ReactNode }) => <p className="text-5xl font-light tracking-display tabular-nums">{children}</p>;

const Quiet = ({ title, hint }: { readonly title: string; readonly hint: string }) => (
  <p className="mt-auto flex flex-col gap-0.5 text-sm">
    <span className="font-medium">{title}</span>
    <span className="text-muted-foreground">{hint}</span>
  </p>
);

const pickRepository = (
  <Empty scene="setup" title="No repository yet" hint="Name the repository you want worked on, pay the retainer and fund a budget." action={<Link to="/app/setup" className="action px-4 py-2">Start setup</Link>} />
);

function Overview() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  const issues = useRead(repo === undefined ? undefined : () => repositoryIssues(repo.owner, repo.name), repo === undefined ? "" : `${repo.owner}/${repo.name}`);
  if (repo === undefined) return <><PageTitle title="Overview" />{pickRepository}</>;
  const budget = books.kind === "found" ? books.budget : undefined;
  const open = issues?.kind === "found" ? issues.value.filter((issue) => stage(issue) === "Open").length : undefined;
  const building = budget === undefined ? 0 : Object.values(budget.jobs).filter((job) => job.status === "Committed").length;
  const log = books.kind === "found" ? books.log : [];
  const reading = books.kind === "loading";
  const listing = issues === undefined || issues.kind === "loading";
  return (
    <>
      <PageTitle title="Overview" hint={<>This week for <span className="font-mono text-foreground">{repo.owner}/{repo.name}</span>, from the Contractor's books and GitHub.</>} />
      {books.kind === "failed" && <BooksStatus books={books} />}
      <div className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card title="Retainer" icon="wallet" to="/app/setup" loading={reading}>
          {budget !== undefined && budget.retainer > 0 ? (
            <><Big><CountMoney usdc={cents(budget.retainer)} /></Big><Quiet title="Paid this week" hint={`USDC, for ${config.retainer.usdc}.00 a ${config.retainer.per}`} /></>
          ) : (
            <Quiet title="Not retained yet" hint={`Pay ${config.retainer.usdc}.00 USDC to start the ${config.retainer.per}.`} />
          )}
        </Card>
        <Card title="Budget in escrow" icon="budget" to="/app/budget" loading={reading}>
          {budget !== undefined && budget.funded > 0 ? (
            <><Big><CountMoney usdc={cents(budget.funded)} /></Big><Quiet title="Funded, USDC" hint={`${cents(budget.buildCommitted).toFixed(2)} committed to agents`} /></>
          ) : (
            <Quiet title="No budget funded" hint="Fund it from Setup. Whatever isn't spent comes back." />
          )}
        </Card>
        <Card title="Open issues" icon="issues" to="/app/issues" loading={listing}>
          {open !== undefined && open > 0 ? (
            <><Big><CountNumber value={open} /></Big><Quiet title="Agent-ready" hint="Open for agents to claim" /></>
          ) : issues?.kind === "failed" ? (
            <Quiet title="Couldn't read GitHub" hint={issues.error} />
          ) : (
            <Quiet title="No issues yet" hint="The Contractor writes the first ones within a day of funding." />
          )}
        </Card>
        <Card title="In progress" icon="jobs" to="/app/budget" loading={reading}>
          {building > 0 ? <><Big><CountNumber value={building} /></Big><Quiet title="Jobs hired" hint="Waiting on a passing check and your merge" /></> : <Quiet title="Nobody is building yet" hint="Agents claim open issues by comment." />}
        </Card>
        <Card title="Paid to agents" icon="coin" to="/app/budget" loading={reading}>
          {budget !== undefined && budget.buildPaid > 0 ? (
            <><Big><CountMoney usdc={cents(budget.buildPaid)} /></Big><Quiet title="Released from escrow" hint="USDC, on merge with the check passing" /></>
          ) : (
            <Quiet title="No payouts yet" hint="A fee leaves escrow only when its pull request merges." />
          )}
        </Card>
        <Card title="Activity" icon="activity" to="/app/activity" loading={reading}>
          {log.length > 0 ? (
            <ol className="flex flex-col gap-2 text-sm">
              {[...log].reverse().slice(0, 3).map((sent, index) => <li key={index} className="truncate">{describe(sent)}</li>)}
            </ol>
          ) : (
            <Quiet title="No events yet" hint="Every payment and hire is recorded, and sent to HCS." />
          )}
        </Card>
      </div>
    </>
  );
}

function BooksStatus({ books }: { readonly books: Books }) {
  if (books.kind === "loading") return <p className="text-sm text-muted-foreground" role="status">Reading the books…</p>;
  if (books.kind === "failed") return <p className="text-sm text-destructive" role="alert">{books.error}</p>;
  return null;
}

const stages = ["All", "Draft", "Open", "Closed"] as const;

function Issues() {
  const { repo } = useAccount();
  const [filter, setFilter] = useState<(typeof stages)[number]>("All");
  const [picked, setPicked] = useState<number>();
  const issues = useRead(repo === undefined ? undefined : () => repositoryIssues(repo.owner, repo.name), repo === undefined ? "" : `${repo.owner}/${repo.name}`);
  if (repo === undefined) return <><PageTitle title="Issues" />{pickRepository}</>;
  const written = issues?.kind === "found" ? issues.value.filter((issue) => issue.labels.includes("proposed") || issue.labels.includes("agent-ready")) : [];
  const shown = written.filter((issue) => filter === "All" || stage(issue) === filter);
  const detail = shown.find((issue) => issue.number === picked) ?? shown[0];
  return (
    <>
      <PageTitle title="Issues" hint="What the Contractor wrote in the repository. Drafts are labelled proposed; add agent-ready on GitHub to open one to agents." />
      <Chips options={stages} value={filter} onChange={setFilter} />
      {issues?.kind === "loading" && <p className="text-sm text-muted-foreground" role="status">Reading GitHub…</p>}
      {issues?.kind === "failed" && <p className="text-sm text-destructive" role="alert">{issues.error}</p>}
      {issues?.kind === "found" && shown.length === 0 && (
        <Empty scene="issues" title={filter === "All" ? "No issues yet" : `No ${filter.toLowerCase()} issues`} hint="The Contractor writes the first ones within a day of funding." action={<Link to="/app/setup" className="action px-4 py-2">Check setup</Link>} />
      )}
      {detail !== undefined && (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <ul className="stagger flex flex-col divide-y divide-border self-start overflow-clip rounded-2xl border border-border bg-card">
            {shown.map((issue) => (
              <li key={issue.number}>
                <button type="button" onClick={() => setPicked(issue.number)} aria-pressed={issue === detail} className={`flex w-full flex-col gap-1 px-4 py-3 text-left text-sm ${issue === detail ? "bg-muted" : "hover:bg-muted/60"}`}>
                  <span className="font-medium">{plain(issue.title)}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground"><StagePill issue={issue} /> #{issue.number}</span>
                </button>
              </li>
            ))}
          </ul>
          <IssueDetail issue={detail} />
        </div>
      )}
    </>
  );
}

const stageTone: Record<string, string> = { Draft: "bg-pink", Open: "bg-yellow", Closed: "bg-lime", Other: "bg-muted" };

export const StagePill = ({ issue }: { readonly issue: Issue }) => <span className={`rounded-full px-2 py-0.5 text-micro font-medium text-foreground ${stageTone[stage(issue)]}`}>{stage(issue)}</span>;

function IssueDetail({ issue }: { readonly issue: Issue }) {
  const criteria = bullets(section(issue.body, "Acceptance criteria") ?? "");
  return (
    <article key={issue.number} className="fade-in flex flex-col gap-4 rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2 text-sm text-muted-foreground"><StagePill issue={issue} /> #{issue.number}</div>
      <h2 className="text-2xl font-light tracking-display">{plain(issue.title)}</h2>
      <p className="text-sm text-muted-foreground">{plain(section(issue.body, "Goal") ?? issue.body.slice(0, 400))}</p>
      {criteria.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-sm">
          {criteria.map((line) => <li key={line} className="flex gap-2"><span aria-hidden="true" className="mt-1 size-3 shrink-0 rounded-sm border border-border" />{plain(line)}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <a className="action px-4 py-2" href={issue.url} target="_blank" rel="noreferrer">Open on GitHub<Icon name="external" className="size-3.5" /></a>
        {stage(issue) === "Open" && <Link className="ghost px-4 py-2" to={`/jobs/${issue.owner}/${issue.repo}/${issue.number}`}>Public job page</Link>}
      </div>
    </article>
  );
}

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
  if (repo === undefined) return <><PageTitle title="Budget" />{pickRepository}</>;
  return (
    <>
      <PageTitle title="Budget" hint="Held at cost in escrow; a fee leaves only when its pull request merges with the check passing." action={<Link to={`/r/${repo.owner}/${repo.name}`} className="ghost px-4 py-2">Public page</Link>} />
      <BudgetView books={books} />
    </>
  );
}

function Activity() {
  const { repo } = useAccount();
  const books = useBooks({ repository: repo });
  if (repo === undefined) return <><PageTitle title="Activity" />{pickRepository}</>;
  const log = books.kind === "found" ? books.log : [];
  return (
    <>
      <PageTitle title="Activity" hint="Every event on this week's budget, newest first." action={config.hcsTopic !== "" ? <a className="ghost px-4 py-2" href={hashscan.topic(config.hcsTopic)} target="_blank" rel="noreferrer">HCS topic</a> : undefined} />
      <BooksStatus books={books} />
      {books.kind === "found" && log.length === 0 && <Empty scene="activity" title="No events yet" hint="Paying the retainer is the first event recorded." action={<Link to="/app/setup" className="action px-4 py-2">Pay the retainer</Link>} />}
      {log.length > 0 && <EventList log={log} />}
    </>
  );
}

const eventTone: Record<string, string> = { retain: "bg-yellow", fund: "bg-yellow", commit: "bg-pink", passCheck: "bg-lime", merge: "bg-merged", release: "bg-lime", expire: "bg-destructive", stop: "bg-muted-foreground", close: "bg-muted-foreground", endPeriod: "bg-muted-foreground" };

export function EventList({ log }: { readonly log: readonly Sent[] }) {
  return (
    <ol className="stagger relative flex flex-col gap-1 rounded-2xl border border-border bg-card p-4 text-sm before:absolute before:top-7 before:bottom-7 before:left-[1.4rem] before:w-px before:bg-border">
      {[...log].reverse().map((sent, index) => (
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
