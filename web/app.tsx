import { type ReactNode, createContext, use, useEffect, useState } from "react";
import { type Books, type Sent, cents, describe, useBooks } from "./books.ts";
import { config, hashscan } from "./config.ts";
import { type Repository, parseRepository } from "./contractor.ts";
import { type Issue, repositoryIssues, stage, useRead } from "./github.ts";
import type { Wallet } from "./hedera.ts";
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

const icons = {
  overview: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  setup: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  issues: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  budget: "M6 10V8a6 6 0 1 1 12 0v2M5 10h14v10H5zM12 14v2",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  jobs: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6L6 18",
  inbox: "M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5",
} as const;

export function Icon({ name, className = "size-4" }: { readonly name: keyof typeof icons; readonly className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[name]} />
    </svg>
  );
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
    <p className="flex items-center justify-center gap-2 bg-amber-soft px-4 py-1.5 text-center text-xs font-medium text-amber-ink" role="note">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-ink" />
      Hedera testnet · no real money
    </p>
  );
}

function Nav({ pathname, onPick }: { readonly pathname: string; readonly onPick?: () => void }) {
  const { repo } = useAccount();
  return (
    <nav className="flex flex-col gap-0.5 text-sm" aria-label="App">
      {nav.map(([label, to, icon]) => {
        const current = pathname === to;
        return (
          <Link key={to} to={to} onClick={onPick} current={current} className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors ${current ? "bg-card font-medium shadow-sm ring-1 ring-border" : "text-foreground/70 hover:bg-muted hover:text-foreground"}`}>
            <Icon name={icon} />
            {label}
          </Link>
        );
      })}
      <p className="mt-6 px-2.5 pb-1 text-xs text-muted-foreground">Public</p>
      <Link to="/jobs" onClick={onPick} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-foreground/70 hover:bg-muted hover:text-foreground"><Icon name="jobs" />Jobs board</Link>
      <Link to={repo === undefined ? "/r" : `/r/${repo.owner}/${repo.name}`} onClick={onPick} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-foreground/70 hover:bg-muted hover:text-foreground"><Icon name="globe" />Repository page</Link>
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
          {connecting.kind === "busy" ? "Waiting for wallet…" : "Connect wallet"}
        </button>
      ) : (
        <a className="flex items-center gap-2 truncate font-mono" href={hashscan.account(wallet.account)} target="_blank" rel="noreferrer">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-ok" />
          {wallet.account}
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
            <Nav pathname={pathname} />
          </div>
          <WalletChip />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between border-b border-border px-4 py-3 md:hidden">
            <a href="/" className="flex items-center gap-2 font-medium tracking-tight"><Mark />Smart Contractor</a>
            <button type="button" className="ghost px-3 py-2" aria-expanded={open} aria-controls="app-menu" onClick={() => setOpen(true)}>
              <Icon name="menu" />
              <span className="sr-only">Open menu</span>
            </button>
          </header>
          {open && (
            <div className="fixed inset-0 z-40 md:hidden" id="app-menu" role="dialog" aria-modal="true" aria-label="Menu">
              <button type="button" className="absolute inset-0 bg-foreground/30" aria-label="Close menu" onClick={() => setOpen(false)} />
              <div className="absolute inset-x-0 top-0 flex max-h-dvh flex-col gap-6 overflow-y-auto rounded-b-3xl bg-background px-4 pt-3 pb-6 shadow-xl">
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
          <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-8 sm:py-10">{children}</main>
        </div>
      </div>
    </div>
  );
}

export function PageTitle({ title, hint, action }: { readonly title: string; readonly hint?: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="text-4xl font-light tracking-display">{title}</h1>
        {hint !== undefined && <p className="max-w-2xl text-muted-foreground">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function Empty({ icon, title, hint, action }: { readonly icon: keyof typeof icons; readonly title: string; readonly hint: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon name={icon} className="size-5" /></span>
      <h2 className="font-medium">{title}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{hint}</p>
      {action !== undefined && <div className="mt-2">{action}</div>}
    </div>
  );
}

function Card({ title, to, children }: { readonly title: string; readonly to: string; readonly children: ReactNode }) {
  return (
    <section className="flex min-h-44 flex-col gap-4 rounded-2xl border border-border bg-card p-5" aria-label={title}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <h2 className="font-medium">{title}</h2>
        <Link to={to} className="text-muted-foreground hover:text-foreground">View all <span aria-hidden="true">→</span></Link>
      </div>
      {children}
    </section>
  );
}

const Big = ({ children }: { readonly children: ReactNode }) => <p className="text-4xl font-light tracking-display">{children}</p>;

const Quiet = ({ title, hint }: { readonly title: string; readonly hint: string }) => (
  <p className="mt-auto flex flex-col gap-0.5 text-sm">
    <span className="font-medium">{title}</span>
    <span className="text-muted-foreground">{hint}</span>
  </p>
);

const pickRepository = (
  <Empty icon="setup" title="No repository yet" hint="Name the repository you want worked on, pay the retainer and fund a budget." action={<Link to="/app/setup" className="action px-4 py-2">Start setup</Link>} />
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
  return (
    <>
      <PageTitle title="Overview" hint={<>This week for <span className="font-mono text-foreground">{repo.owner}/{repo.name}</span>, from the Contractor's books and GitHub.</>} />
      <BooksStatus books={books} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card title="Retainer" to="/app/setup">
          {budget !== undefined && budget.retainer > 0 ? (
            <><Big><Money usdc={cents(budget.retainer)} /></Big><Quiet title="Paid this week" hint={`USDC, ${config.retainer.usdc} a ${config.retainer.per}`} /></>
          ) : (
            <Quiet title="Not retained yet" hint={`Pay ${config.retainer.usdc}.00 USDC to start the ${config.retainer.per}.`} />
          )}
        </Card>
        <Card title="Budget in escrow" to="/app/budget">
          {budget !== undefined && budget.funded > 0 ? (
            <><Big><Money usdc={cents(budget.funded)} /></Big><Quiet title="Funded, USDC" hint={`${cents(budget.buildCommitted).toFixed(2)} committed to agents`} /></>
          ) : (
            <Quiet title="No budget funded" hint="Fund it from Setup. Whatever isn't spent comes back." />
          )}
        </Card>
        <Card title="Open issues" to="/app/issues">
          {open !== undefined && open > 0 ? (
            <><Big>{open}</Big><Quiet title="Agent-ready" hint="Open for agents to claim" /></>
          ) : issues?.kind === "failed" ? (
            <Quiet title="Couldn't read GitHub" hint={issues.error} />
          ) : (
            <Quiet title="No issues yet" hint="The Contractor writes the first ones within a day of funding." />
          )}
        </Card>
        <Card title="In progress" to="/app/budget">
          {building > 0 ? <><Big>{building}</Big><Quiet title="Jobs hired" hint="Waiting on a passing check and your merge" /></> : <Quiet title="Nobody is building yet" hint="Agents claim open issues by comment." />}
        </Card>
        <Card title="Paid to agents" to="/app/budget">
          {budget !== undefined && budget.buildPaid > 0 ? (
            <><Big><Money usdc={cents(budget.buildPaid)} /></Big><Quiet title="Released from escrow" hint="USDC, on merge with the check passing" /></>
          ) : (
            <Quiet title="No payouts yet" hint="A fee leaves escrow only when its pull request merges." />
          )}
        </Card>
        <Card title="Activity" to="/app/activity">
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
        <Empty icon="issues" title={filter === "All" ? "No issues yet" : `No ${filter.toLowerCase()} issues`} hint="The Contractor writes the first ones within a day of funding." action={<Link to="/app/setup" className="action px-4 py-2">Check setup</Link>} />
      )}
      {detail !== undefined && (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <ul className="flex flex-col divide-y divide-border self-start overflow-clip rounded-2xl border border-border bg-card">
            {shown.map((issue) => (
              <li key={issue.number}>
                <button type="button" onClick={() => setPicked(issue.number)} aria-pressed={issue === detail} className={`flex w-full flex-col gap-1 px-4 py-3 text-left text-sm ${issue === detail ? "bg-muted" : "hover:bg-muted/60"}`}>
                  <span className="font-medium">{issue.title}</span>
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
  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2 text-sm text-muted-foreground"><StagePill issue={issue} /> #{issue.number}</div>
      <h2 className="text-2xl font-light tracking-display">{issue.title}</h2>
      <p className="line-clamp-[12] text-sm whitespace-pre-line text-muted-foreground">{issue.body}</p>
      <div className="flex flex-wrap gap-2">
        <a className="action px-4 py-2" href={issue.url} target="_blank" rel="noreferrer">Open on GitHub</a>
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
      {books.kind === "found" && log.length === 0 && <Empty icon="activity" title="No events yet" hint="Paying the retainer is the first event recorded." action={<Link to="/app/setup" className="action px-4 py-2">Pay the retainer</Link>} />}
      {log.length > 0 && <EventList log={log} />}
    </>
  );
}

export function EventList({ log }: { readonly log: readonly Sent[] }) {
  return (
    <ol className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-card text-sm">
      {[...log].reverse().map((sent, index) => (
        <li key={index} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3">
          <span className="font-mono text-xs text-muted-foreground">#{log.length - index}</span>
          <span>{describe(sent)}</span>
          {sent.event.tx !== undefined && <a className="break-all font-mono text-xs underline underline-offset-4" href={hashscan.transaction(sent.event.tx)} target="_blank" rel="noreferrer">{sent.event.tx}</a>}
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
      <AppShell pathname={pathname}>{page === undefined ? <Empty icon="inbox" title="No such page" hint="This part of the app doesn't exist." action={<Link to="/app" className="action px-4 py-2">Back to overview</Link>} /> : page()}</AppShell>
    </AccountProvider>
  );
}
