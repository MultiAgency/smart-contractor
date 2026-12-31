import { type ReactNode, useEffect, useRef, useState } from "react";
import { Check, Coin, Icon, type IconName } from "./alive.tsx";
import { RepositoryPicker } from "./picker.tsx";
import { isDraft } from "./work-items.ts";
import { useAccount } from "./account.ts";
import { Failed, PageTitle } from "./app.tsx";
import { config, explorer } from "./config.ts";
import { type Repository, type WorkPreview, appInstalled, budgetId, validBudget, confirming, checkoutAmounts, checkoutWeek, suggestedBudget, fundBudget, fundedOnChain, NotFunding, githubLink, linkAccount, payRetainer, recordFunding, usdcBalance, workPreview } from "./contractor.ts";
import { cents, useBooks } from "./books.ts";
import { type Read, approvedJob, repositoryIssues, useRead } from "./github.ts";
import { Link } from "./router.tsx";
import { errorText } from "./errors.ts";
import { Money, type StepState, type Transaction } from "./ui.tsx";
import { Input } from "./ui/fields.tsx";
import type { Wallet } from "./wallet.ts";

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
const VISIBILITY = "A public repository's work and money are public, like its code, and anyone can replay its books. For a private repository, only people who can read it can tell which repository a budget pays for: its records are published under a key only the Contractor can make. Amounts, the funding account and the agents paid are recorded on a public ledger, and anyone who can read the repository, including agents you hire, can follow them there. To keep your spending from being linked to you, fund from an account you don't use publicly.";

const ready: StepState = { kind: "ready" };
const waiting: StepState = { kind: "waiting" };

const stateName: Record<StepState["kind"], string> = { waiting: "not yet", ready: "to do", busy: "in progress", done: "done", failed: "failed" };

function Row({ n, icon, title, hint, state, current, action, outcome }: { readonly n: number; readonly icon: IconName; readonly title: string; readonly hint: ReactNode; readonly state: StepState; readonly current: boolean; readonly action: ReactNode; readonly outcome?: ReactNode }) {
  const transactions = state.kind === "done" || state.kind === "failed" ? state.transactions : [];
  const open = state.kind === "ready" || state.kind === "busy" || state.kind === "failed";
  return (
    <li className={`ico-host relative flex flex-col gap-3 px-5 py-4 transition-[background-color] duration-300 ${current ? "bg-background/60 shadow-[inset_3px_0_0_var(--color-foreground)]" : ""}`} data-proto-id={`setup-${n}`}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span aria-label={`Step ${n}, ${stateName[state.kind]}`} className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs transition-colors duration-300 ${state.kind === "done" ? "pop border-foreground bg-ok text-foreground" : state.kind === "failed" ? "border-destructive text-destructive" : state.kind === "waiting" ? "border-border text-muted-foreground" : "border-foreground"} ${state.kind === "busy" ? "motion-safe:animate-pulse" : ""}`}>
          {state.kind === "done" ? <Check /> : n}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="flex flex-wrap items-center gap-2 font-medium"><Icon name={icon} className="size-4 text-muted-foreground" />{title}</h3>
          <div className="text-sm text-muted-foreground">{state.kind === "done" && outcome !== undefined ? outcome : hint}</div>
        </div>
        {open && <div className="basis-full sm:basis-auto">{action}</div>}
      </div>
      {state.kind === "busy" && <p className="pl-11 text-sm text-muted-foreground" role="status">{state.doing}…</p>}
      {state.kind === "failed" && <p className="wrap-anywhere pl-11 text-sm text-destructive" role="alert">{state.error}</p>}
      {transactions.map((transaction) => (
        <a key={transaction.id} className="flex flex-wrap items-baseline gap-x-2 pl-11 text-sm" href={explorer.transaction(transaction.id)} target="_blank" rel="noreferrer">
          <Check className="size-3.5 text-foreground" />
          <span className="text-muted-foreground">{transaction.label}</span>
          <span className="break-all font-mono underline underline-offset-4">{transaction.id}</span>
        </a>
      ))}
    </li>
  );
}

function PaySheet({ open, onClose, onPay, repository, deadline }: { readonly deadline: string; readonly open: boolean; readonly onClose: () => void; readonly onPay: () => void; readonly repository: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && dialogRef.current?.open === false) dialogRef.current.showModal();
    if (!open && dialogRef.current?.open === true) dialogRef.current.close();
  }, [open]);
  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby="pay-title" className="sheet m-auto w-[min(26rem,calc(100vw-2rem))] rounded-3xl border border-border bg-card p-0 text-foreground shadow-2xl">
      <div className="flex flex-col gap-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p id="pay-title" className="flex items-center gap-2 text-sm font-medium">{open && <Coin className="size-8" />}Pay with x402</p>
          <span className="rounded-full bg-muted border border-border px-2 py-0.5 text-micro font-medium text-foreground">{config.chain.name}</span>
        </div>
        <p className="flex items-baseline gap-2">
          <Money usdc={config.retainer.usdc} className="text-6xl font-normal tracking-display" />
          <span className="text-muted-foreground">USDC once</span>
        </p>
        <dl className="flex flex-col gap-2 border-t border-dashed border-border pt-4 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">For</dt><dd className="wrap-anywhere text-right font-mono">{repository}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Week ends</dt><dd className="text-right">{deadline}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">To</dt><dd className="break-all text-right font-mono">{config.multiAgencyAccount || "not configured"}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Network fee</dt><dd>paid by the facilitator</dd></div>
        </dl>
        <div className="flex flex-col gap-2">
          <button type="button" className="action w-full py-3 whitespace-normal" data-story='spec/index.md, "Story: Pay the retainer"' data-quint="retain" onClick={onPay}>{`Sign ${config.retainer.price} USDC in your wallet`}</button>
          <button type="button" className="ghost w-full py-3" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </dialog>
  );
}

const sourceName: Record<string, string> = { FailingRun: "Failing CI", OpenIssue: "Open issue", OutdatedDependency: "Outdated dependency" };

function Preview({ repo, read }: { readonly repo: Repository; readonly read: Read<WorkPreview | undefined> | undefined }) {
  if (read === undefined || (read.kind === "found" && read.value === undefined)) return null;
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4" aria-labelledby="preview-title" data-proto-id="setup-preview">
      <h3 id="preview-title" className="flex items-center gap-2 font-medium"><Icon name="issues" className="size-4 text-muted-foreground" />Suggested work</h3>
      {read.kind === "loading" && <p className="text-sm text-muted-foreground" role="status">Reading {repo.owner}/{repo.name}…</p>}
      {read.kind === "failed" && <p className="text-sm text-destructive" role="alert">{read.error} <button type="button" className="underline underline-offset-4" onClick={read.retry}>Try again</button></p>}
      {read.kind === "found" && read.value !== undefined && (
        <>
          {read.value.candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">No suggestions from the available checks, issues or dependency updates. You can try another repository above.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {read.value.candidates.map((candidate) => (
                <li key={candidate.link} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-micro text-muted-foreground">{sourceName[candidate.source] ?? candidate.source}</span>
                  <a className="min-w-0 break-words underline underline-offset-4" href={candidate.link} target="_blank" rel="noreferrer">{candidate.title}</a>
                </li>
              ))}
            </ul>
          )}
          {read.value.candidates.some(({ source }) => source === "OpenIssue") && <p className="text-sm text-muted-foreground">To have one of your open issues included, label it <code className="font-mono">requested</code> on GitHub. The Contractor leaves the others alone.</p>}
          {read.value.warnings.map((warning) => <p key={warning} className="text-sm text-muted-foreground">{warning}</p>)}
        </>
      )}
    </section>
  );
}

const Done = ({ children }: { readonly children: ReactNode }) => <span className="inline-flex items-center gap-1 rounded-full bg-ok px-2 py-0.5 text-xs font-medium text-foreground"><Check className="size-3" />{children}</span>;

function BudgetId({ id }: { readonly id: string }) {
  const head = id.length > 15 ? `${id.slice(0, 6)}…${id.slice(-7)}` : id;
  return (
    <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
      Budget
      <span className="min-w-0 truncate font-mono text-foreground" title={id}>{head}</span>
      <Copy key={id} value={id} label="Copy" />
    </p>
  );
}

// spec/index.md, "A preview is answered only to an admin of a repository the App is installed on, and changes nothing"
function useInstalled(repo: Repository | undefined, login: string | undefined) {
  const [checks, setChecks] = useState(0);
  const key = repo === undefined ? "" : `${repo.owner}/${repo.name}`;
  const installRead = useRead(repo === undefined ? undefined : () => appInstalled(repo), `installed:${key}:${checks}`);
  const previewRead = useRead<WorkPreview | undefined>(repo === undefined || login === undefined ? undefined : () => workPreview(repo), `preview:${key}:${login}:${checks}`);
  const installed = (installRead?.kind === "found" && installRead.value) || (previewRead?.kind === "found" && previewRead.value !== undefined);
  return { installed, previewRead, failed: installRead?.kind === "failed", checking: installRead?.kind === "loading" || previewRead?.kind === "loading", check: () => setChecks((n) => n + 1) };
}

async function signLink(wallet: Wallet, setLinking: (state: StepState) => void) {
  setLinking({ kind: "busy", doing: "Sign the link in your wallet" });
  try {
    await linkAccount(wallet);
    setLinking({ kind: "done", transactions: [] });
  } catch (error) {
    setLinking({ kind: "failed", error: errorText(error), transactions: [] });
  }
}

function Copy({ value, label }: { readonly value: string; readonly label: string }) {
  const [status, setStatus] = useState<"ready" | "copied" | "failed">("ready");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  };
  return (
    <span className="inline-flex min-w-0 flex-col items-start gap-1">
      <button type="button" className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-muted" onClick={() => void copy()}>
        {status === "copied" ? <><Check className="size-3 text-foreground" />Copied</> : <><Icon name="copy" className="size-3" />{label}</>}
      </button>
      {status === "failed" && <span role="alert" className="break-all text-xs">Copy manually from here — {value}</span>}
    </span>
  );
}

function AddUsdc({ account, refresh }: { readonly account: string; readonly refresh: () => void }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>Choose {config.chain.name} and USDC at the faucet. Paste your wallet address, then come back and refresh your balance.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Copy key={account} value={account} label="Copy wallet address" />
        <a className="action px-4 py-2" href="https://faucet.circle.com" target="_blank" rel="noreferrer">Get test USDC ↗</a>
        <button type="button" className="underline underline-offset-4" onClick={refresh}>Refresh balance</button>
      </div>
    </div>
  );
}

function focusCompletion(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
}

// spec/work/index.md, "A budget's issues are shown delayed from when an unattended run's trouble is told until a run posts or may post nothing"
function AllSet({ repo, delayed, justFunded }: { readonly repo: Repository; readonly delayed: boolean; readonly justFunded: boolean }) {
  const issues = useRead(() => repositoryIssues(repo.owner, repo.name), `drafts:${repo.owner}/${repo.name}`);
  const drafts = issues?.kind === "found" ? issues.value.filter(isDraft).length : 0;
  const approved = issues?.kind === "found" && issues.value.some(approvedJob);
  const review = drafts === 1 ? "Review 1 draft" : `Review ${drafts} drafts`;
  return (
    <section className="pop flex flex-col gap-4 rounded-2xl border border-border bg-card p-5" data-proto-id="done">
      <h2 ref={justFunded ? focusCompletion : undefined} tabIndex={-1} className="scroll-mt-28 wrap-anywhere text-2xl font-normal tracking-display outline-none" role="status">Setup complete for {repo.owner}/{repo.name}</h2>
      {delayed && <p data-story='spec/work/index.md, "Story: Post issues"' data-quint="delayedNow">The Contractor couldn't write all of your issues yet. MultiAgency has been told.</p>}
      {issues?.kind === "failed" && <Failed error={issues.error} retry={issues.retry} action="Retry issues" />}
      {issues?.kind === "found" && drafts === 0 && !delayed && <p role="status">{approved ? "Issues approved" : "Waiting for drafts"}</p>}
      <p className="text-sm text-muted-foreground">Add the agent-ready label on GitHub to approve a draft, or close it to decline. For a first contribution, GitHub may ask you to approve running checks.</p>
      <div className="flex flex-wrap gap-2">
        <Link className="action px-4 py-2" to="/app/issues">{drafts > 0 ? review : "View issues"}</Link>
        <Link className="ghost px-4 py-2" to="/app/budget">Open budget</Link>
        {config.booksAddress !== "" && <a className="ghost px-4 py-2" href={explorer.address(config.booksAddress)} target="_blank" rel="noreferrer">Event log</a>}
      </div>
    </section>
  );
}

function useCheckoutStatus(wallet: Wallet | undefined, retaining: StepState["kind"], funding: StepState["kind"], week: ReturnType<typeof checkoutWeek>, pendingKey: string) {
  const { end } = week;
  const [lastDay, setLastDay] = useState(week.lastDay);
  const [expired, setExpired] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [balance, setBalance] = useState<number | null>();
  const [pending, setPending] = useState<{ readonly key: string; readonly transaction?: string }>();
  useEffect(() => {
    setPending({ key: pendingKey, transaction: sessionStorage.getItem(pendingKey) ?? undefined });
    setBalance(undefined);
    let live = true;
    let request = 0;
    const read = () => {
      const now = Date.now();
      if (now >= end) setExpired(true);
      else if (end - now <= 86_400_000) setLastDay(true);
      if (wallet === undefined) return;
      const current = ++request;
      void usdcBalance(wallet.account).then((usdc) => live && current === request && setBalance(usdc ?? null));
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [wallet, retaining, funding, refresh, end, pendingKey]);

  return { balance, refresh: () => setRefresh((n) => n + 1), lastDay, expired, setExpired, fundedIn: pending?.key === pendingKey ? pending.transaction : undefined, setPending };
}

export function Setup() {
  const { repository, repo, wallet, connecting, connect, disconnect } = useAccount();
  const [today] = useState(() => new Date());
  const week = checkoutWeek(today);
  const id = repo === undefined ? undefined : budgetId(repo, today);
  const [budget, setBudget] = useState(() => sessionStorage.getItem(`budget.${id}`) ?? suggestedBudget);
  const [retaining, setRetaining] = useState<StepState>(ready);
  const [funding, setFunding] = useState<StepState>(ready);
  const [github, setGithub] = useState<{ readonly login: string; readonly account: string | undefined } | null>();
  const [linking, setLinking] = useState<StepState>(ready);
  const [paying, setPaying] = useState(false);
  const activeIdRef = useRef(id);
  const books = useBooks({ id }, funding.kind === "done" ? funding.transactions[0]?.id : retaining.kind === "done" ? retaining.transactions[0]?.id : undefined);
  const customer = books.kind === "found" && books.budget.retainer > 0 ? books.budget.customer : undefined;
  const wrongWallet = wallet !== undefined && customer !== undefined && customer.toLowerCase() !== wallet.account;
  const retainerTx = books.kind === "found" ? books.log.find((sent) => sent.event.type === "retain")?.event.tx : undefined;

  const { previewRead, ...install } = useInstalled(retaining.kind === "done" ? undefined : repo, github?.login);
  const amount = Number(budget);
  const amountValid = validBudget(budget);
  const pendingKey = `funding.${config.chain.id}.${id}.${wallet?.account}`;
  const { balance, refresh, lastDay, expired, setExpired, fundedIn, setPending } = useCheckoutStatus(wallet, retaining.kind, funding.kind, week, pendingKey);
  const retained = retaining.kind === "done";
  const { remaining, short, payShort, builds, perBuild, fundShort: insufficient } = checkoutAmounts(retained, budget, balance);
  const fundShort = fundedIn === undefined && insufficient;

  useEffect(() => {
    let live = true;
    if (linking.kind === "busy") return;
    void githubLink().then((found) => {
      if (!live) return;
      setGithub(found ?? null);
      if (linking.kind === "done" && found?.account !== wallet?.account) setLinking(ready);
    });
    return () => {
      live = false;
    };
  }, [linking.kind, wallet?.account]);

  useEffect(() => {
    activeIdRef.current = id;
    setRetaining(ready);
    setFunding(ready);
    setPaying(false);
    setBudget(sessionStorage.getItem(`budget.${id}`) ?? suggestedBudget);
  }, [id]);

  useEffect(() => {
    if (books.kind !== "found") return;
    const follow = (paid: boolean) => (shown: StepState): StepState => (paid ? (shown.kind === "done" ? shown : { kind: "done", transactions: [] }) : shown.kind === "done" && shown.transactions.length === 0 ? ready : shown);
    setRetaining(follow(books.budget.retainer > 0));
    setFunding(follow(books.budget.funded > 0));
  }, [books]);

  const retain = async () => {
    if (wallet === undefined || repo === undefined || id === undefined || github?.account !== wallet.account) return;
    setRetaining({ kind: "busy", doing: "Sign the weekly fee in your wallet" });
    try {
      if (id !== budgetId(repo, new Date())) {
        setExpired(true);
        throw new Error("The week changed. Review the new budget before signing.");
      }
      const paidIn = await payRetainer(wallet, id, () => { if (id === activeIdRef.current) setRetaining({ kind: "busy", doing: confirming }); });
      if (id !== activeIdRef.current) return;
      setRetaining({ kind: "done", transactions: paidIn === undefined ? [] : [{ label: "Weekly fee", id: paidIn }] });
    } catch (error) {
      if (id !== activeIdRef.current) return;
      setRetaining({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const fund = async () => {
    if (wallet === undefined || repo === undefined || id === undefined || github?.account !== wallet.account || wrongWallet || !amountValid) return;
    const signed: Transaction[] = [];
    setFunding({ kind: "busy", doing: "Checking for an earlier deposit" });
    try {
      if (id !== budgetId(repo, new Date())) {
        setExpired(true);
        throw new Error("The week changed. Review the new budget before signing.");
      }
      const known = fundedIn ?? await fundedOnChain(wallet.account, id);
      if (id !== activeIdRef.current) return;
      setFunding({ kind: "busy", doing: known === undefined ? "Confirm the deposit in your wallet. The Contractor covers gas" : "Recording the funding" });
      const transaction = known ?? (await fundBudget(wallet, id, repository, amount));
      signed.push({ label: "Fund the budget", id: transaction });
      sessionStorage.setItem(pendingKey, transaction);
      if (id === activeIdRef.current) {
        setPending({ key: pendingKey, transaction });
        setFunding({ kind: "busy", doing: confirming });
      }
      await recordFunding(id, transaction);
      sessionStorage.removeItem(pendingKey);
      if (id === activeIdRef.current) {
        setPending({ key: pendingKey });
        setFunding({ kind: "done", transactions: signed });
      }
      sessionStorage.removeItem(`budget.${id}`);
    } catch (error) {
      if (id !== activeIdRef.current) return;
      if (error instanceof NotFunding) {
        sessionStorage.removeItem(pendingKey);
        setPending({ key: pendingKey });
      }
      setFunding({ kind: "failed", error: signed.length > 0 && !(error instanceof NotFunding) ? "Couldn’t confirm the deposit in the budget yet. Choose Record funding to try again." : errorText(error), transactions: signed });
    }
  };

  const link = async () => {
    if (wallet !== undefined && !wrongWallet) await signLink(wallet, setLinking);
  };

  const linked = wallet !== undefined && !wrongWallet && github?.account === wallet.account;
  const notAdmin = install.installed && previewRead?.kind === "found" && previewRead.value === undefined;
  const linkState: StepState = wallet === undefined || wrongWallet || !github ? waiting : linked ? { kind: "done", transactions: [] } : linking.kind === "done" ? { kind: "busy", doing: "Checking your link" } : linking;
  const retainState = retaining.kind !== "done" && !linked ? waiting : retaining;
  const fundState = retaining.kind === "done" && linked ? funding : waiting;
  const finished = retaining.kind === "done" && funding.kind === "done" && repo !== undefined;
  const busy = [connecting, linking, retaining, funding].some((step) => step.kind === "busy");
  const accessible = retained || (previewRead?.kind === "found" && previewRead.value !== undefined);
  const addUsdc = config.chain.testnet && wallet !== undefined ? <AddUsdc account={wallet.account} refresh={refresh} /> : undefined;
  const shortage = linked && fundedIn === undefined ? short : 0;
  const price = `${config.retainer.price} USDC`;
  if (expired && !busy) {
    return (
      <>
        <PageTitle title="This week has ended" hint="Review the new week before signing. Your previous payments stay with the original week." />
        <div className="flex flex-wrap gap-3" role="alert">
          <button type="button" className="action" onClick={() => location.reload()}>Review the new week</button>
          {id !== undefined && retained && <Link className="ghost" to={`/r?id=${id}`}>View previous budget</Link>}
        </div>
      </>
    );
  }
  return (
    <>
      <PageTitle title="Setup" hint={finished ? "Your weekly fee and build budget are covered." : retained ? "Your weekly fee is paid. Review the build budget before funding it." : "Preview suggested work as a GitHub admin. The preview is read-only and needs no wallet."} />
      {finished && <AllSet repo={repo} justFunded={funding.kind === "done" && funding.transactions.length > 0} delayed={books.kind === "found" && books.delayed} />}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5" aria-labelledby="preview" data-proto-id="start" data-story='spec/index.md, "Story: Preview the work before paying"' data-quint="previewed">
          <h2 id="preview" className="text-xl font-medium tracking-display">Repository</h2>
          <div inert={busy || paying}><RepositoryPicker /></div>
          {github === undefined && <p role="status" className="text-sm">Checking GitHub sign-in…</p>}
          {github === null && wallet !== undefined && <p className="text-sm text-muted-foreground">Wallet connected. Sign in with GitHub to verify repository access.</p>}
          {github && <p className="text-sm text-muted-foreground">Signed in as <span className="font-mono">@{github.login}</span></p>}
          {!finished && github && (
            <>
              {!retained && repo !== undefined && !install.installed && previewRead?.kind !== "failed" && (install.checking ? <p role="status">Checking access…</p> : (
                <div className="flex flex-col gap-3 text-sm">
                  <p>{install.failed ? "Couldn’t check GitHub App access." : `Check the repository name and your admin access. Install ${config.githubApp.name} on this repository if needed.`}</p>
                  <div className="flex flex-wrap gap-2">
                    <a className="action px-4 py-2" href={config.githubApp.install} target="_blank" rel="noreferrer">Install GitHub App ↗</a>
                    <button type="button" className="ghost px-4 py-2" onClick={install.check}>Check again</button>
                  </div>
                </div>
              ))}
              {notAdmin && <p className="wrap-anywhere text-sm text-destructive" role="alert">Choose a repository you administer, or sign out and switch GitHub accounts.</p>}
              {!retained && repo !== undefined && (install.installed || previewRead?.kind === "failed") && <Preview repo={repo} read={previewRead} />}
            </>
          )}
          {id !== undefined && <BudgetId id={id} />}
          {accessible && !expired && !finished && github && <a className="self-start text-sm font-medium underline underline-offset-4 lg:hidden" href="#plan">Review your plan ↓</a>}
          {books.kind === "failed" && <Failed error={books.error} retry={books.retry} action="Retry budget" />}
        </section>
        <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-card p-5 text-sm" aria-labelledby="plan">
          <h2 id="plan" tabIndex={-1} className="scroll-mt-24 text-xl font-medium tracking-display">Your plan</h2>
          <p>Week ends {week.deadline}. No automatic renewal.</p>
          {lastDay && !finished && !expired && <p role="status" className="rounded-xl border border-border bg-muted p-3 text-foreground">Less than a day remains. It may be too late to fund new work. Consider starting next week.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
            Weekly fee
            <span className="flex items-center gap-2">{retained && <Done>Paid</Done>}<span className="font-mono">{retained && books.kind === "found" && books.budget.retainer > 0 ? <><Money usdc={cents(books.budget.retainer)} /> USDC</> : price}</span></span>
          </div>
          <p className="text-muted-foreground">Covers finding work, drafting issues and hiring agents.</p>
          {retainerTx !== undefined && <a className="underline underline-offset-4" href={explorer.transaction(retainerTx)} target="_blank" rel="noreferrer">Weekly fee receipt</a>}
          {finished ? (
            <p className="flex flex-wrap items-center justify-between gap-2 font-medium">Build budget <span className="flex items-center gap-2"><Done>Funded</Done><span className="font-mono"><Money usdc={books.kind === "found" && books.budget.funded > 0 ? cents(books.budget.funded) : amount} /> USDC</span></span></p>
          ) : repo !== undefined && id !== undefined ? (
            <>
              <label className="flex flex-col gap-1.5 border-t border-border pt-4 font-medium">
                Build budget in USDC
                <Input inputMode="decimal" className="font-mono" value={budget} disabled={busy || fundedIn !== undefined} onChange={(e) => { setBudget(e.target.value); sessionStorage.setItem(`budget.${id}`, e.target.value); }} aria-invalid={!amountValid} aria-describedby="amount-help" />
              </label>
              <p id="amount-help" className={amountValid && builds > 0 ? "text-muted-foreground" : "text-destructive"}>
                {!amountValid ? "Enter a positive USDC amount with up to two decimal places." : builds === 0 ? `One build costs ${perBuild} USDC. This amount won’t cover one.` : `Covers up to ${builds} ${builds === 1 ? "build" : "builds"} at ${perBuild} USDC each. Unspent USDC returns to your wallet.`}
              </p>
            </>
          ) : <p className="border-t border-border pt-4 text-muted-foreground">Choose a repository to set a separate build budget. Unspent funds return to your wallet.</p>}
          {!finished && repo !== undefined && amountValid && fundedIn === undefined && (
            <p className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 font-medium">
              {retained ? "Left to fund" : "Total in two payments"}
              <span className="wrap-anywhere font-mono">{remaining.toFixed(2)} USDC</span>
            </p>
          )}
          <details className="text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">Payments are public on {config.chain.name}</summary>
            <p className="pt-2">{VISIBILITY}</p>
          </details>
          {accessible && !expired && !finished && github && <a className="self-start font-medium underline underline-offset-4" href="#checkout">Continue to wallet ↓</a>}
        </section>
      </div>
      {!finished && repo !== undefined && accessible && github && (
        <section className="flex flex-col gap-3" aria-labelledby="checkout">
          <h2 id="checkout" tabIndex={-1} className="scroll-mt-24 wrap-anywhere text-xl font-medium tracking-display">Review and sign for {repo.owner}/{repo.name}</h2>
          <p className="text-sm text-muted-foreground">{config.chain.testnet ? `Use test USDC on ${config.chain.name}. No real money changes hands.` : `Pay in USDC on ${config.chain.name}.`} The Contractor covers gas.</p>
          {shortage > 0 && <p className="rounded-xl bg-muted border border-border p-3 text-sm text-foreground" role="status">You need <Money usdc={shortage} /> more USDC to cover {retained ? "the build budget" : "both payments"}. {!payShort && "You can also lower the build budget above."}</p>}
          <ol className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-card" aria-label="Payment steps">
            <Row n={1} icon="wallet" title="Connect wallet"
              hint={retained ? "Use the wallet that paid the weekly fee." : "Privy may ask you to sign in again to connect your wallet."}
              state={connecting} current={wallet === undefined || wrongWallet}
              action={<button type="button" className="action px-4 py-2" onClick={connect} disabled={connecting.kind === "busy"}>Connect wallet</button>}
              outcome={wallet && (
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <a className="break-all font-mono text-foreground underline underline-offset-4" href={explorer.address(wallet.account)} target="_blank" rel="noreferrer">{wallet.account}</a>
                  <span>{balance === undefined ? "Checking balance…" : balance === null ? <button type="button" className="underline underline-offset-4" onClick={refresh}>Balance unavailable. Retry</button> : <><Money usdc={balance} /> USDC</>}</span>
                  <button type="button" disabled={busy} className="underline underline-offset-4" onClick={() => { setLinking(ready); void disconnect(); }}>Change wallet</button>
                  {wrongWallet && <span role="alert" className="break-all text-destructive">Switch to the wallet that paid the fee — {customer}</span>}
                </span>
              )}
            />
            <Row n={2} icon="globe" title="Link GitHub" hint={github.account && wallet && wallet.account !== github.account ? `Signing replaces the link to ${github.account.slice(0, 6)}…${github.account.slice(-4)}. No payment is made.` : github.account ? "Use the wallet already linked to your GitHub account." : "Sign a message to link this wallet to GitHub. This step is free."}
              state={linkState} current={wallet !== undefined && !wrongWallet && !linked}
              action={<button type="button" className="action px-4 py-2" data-story={`spec/work/index.md, "Story: Link an agent's accounts"`} data-quint="linkAfter" onClick={() => void link()} disabled={linkState.kind === "busy"}>Link @{github.login}</button>}
              outcome={`@${github.login} linked`}
            />
            <Row n={3} icon="coin" title="Pay weekly fee" hint={amountValid ? `${price} for this week via x402. To write your issues, we then read the code and logs they touch, skip files that hold secrets, and send them encrypted to an AI on private hardware.` : "Correct the build budget above to continue."}
              state={retainState} current={linked && !retained}
              action={payShort && addUsdc ? addUsdc : <button type="button" className="action px-4 py-2" onClick={() => setPaying(true)} disabled={busy || balance === undefined || payShort || !amountValid || books.kind === "loading" || books.kind === "failed"}>Review {price}</button>}
              outcome="Paid for this week."
            />
            <Row n={4} icon="budget" title="Fund the build budget"
              hint={fundedIn === undefined ? "Sign to transfer this amount to the smart contract. A passing check and your merge release the fee to the agent." : "Funding sent. Retry recording it without another transfer."}
              state={fundState} current={retained && linked}
              action={fundShort && addUsdc ? addUsdc : <button type="button" data-story='spec/index.md, "Story: Fund a budget"' data-quint="fund" className="action px-4 py-2 whitespace-normal" onClick={() => void fund()} disabled={!amountValid || busy || (balance === undefined && fundedIn === undefined) || fundShort || books.kind === "loading" || books.kind === "failed"}>{fundedIn === undefined ? amountValid ? `Fund ${amount.toFixed(2)} USDC` : "Enter a valid amount" : "Record funding"}</button>}
            />
          </ol>
        </section>
      )}
      <PaySheet deadline={week.deadline} open={paying && !expired && linked && !retained} onClose={() => setPaying(false)} onPay={() => { setPaying(false); void retain(); }} repository={repo === undefined ? "" : `${repo.owner}/${repo.name}`} />
    </>
  );
}
