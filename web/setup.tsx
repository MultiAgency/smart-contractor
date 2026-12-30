import { type ReactNode, useEffect, useRef, useState } from "react";
import { Check, Coin, Icon, type IconName } from "./alive.tsx";
import { forgetRepository, useAccount } from "./account.ts";
import { PageTitle } from "./app.tsx";
import { config, explorer } from "./config.ts";
import { type Repository, type WorkPreview, appInstalled, budgetId, checkoutSignIn, confirming, LINK_ON_RETURN, setupLinkSignIn, fundBudget, fundedOnChain, NotFunding, githubLink, linkAccount, payRetainer, recordFunding, signOut, usdcBalance, workPreview } from "./contractor.ts";
import { useBooks } from "./books.ts";
import { type Read, approvedJobIssues, useRead } from "./github.ts";
import { Link } from "./router.tsx";
import { errorText } from "./errors.ts";
import { Money, type StepState, type Transaction } from "./ui.tsx";
import { Input } from "./ui/fields.tsx";
import type { Wallet } from "./wallet.ts";

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
const VISIBILITY = "A public repository's work and money are public, like its code, and anyone can replay its books. For a private repository, only people who can read it can tell which repository a budget pays for: its records are published under a key only the Contractor can make. Amounts, the funding account and the agents paid are recorded on a public ledger, and anyone who can read the repository, including agents you hire, can follow them there. To keep your spending from being linked to you, fund from an account you don't use publicly.";

const ready: StepState = { kind: "ready" };
const waiting: StepState = { kind: "waiting" };
const settled: StepState = { kind: "done", transactions: [] };

const stateName: Record<StepState["kind"], string> = { waiting: "not yet", ready: "to do", busy: "in progress", done: "done", failed: "failed" };

function Row({ n, icon, title, hint, state, current, after, action, outcome, children }: { readonly n: number; readonly icon: IconName; readonly title: string; readonly hint: ReactNode; readonly state: StepState; readonly current: boolean; readonly after?: string; readonly action?: ReactNode; readonly outcome?: ReactNode; readonly children?: ReactNode }) {
  const transactions = state.kind === "done" || state.kind === "failed" ? state.transactions : [];
  const open = state.kind === "ready" || state.kind === "busy" || state.kind === "failed";
  return (
    <li className={`ico-host relative flex flex-col gap-3 px-5 py-4 transition-[background-color] duration-300 ${current ? "bg-background/60 shadow-[inset_3px_0_0_var(--color-foreground)]" : ""}`} data-proto-id={`setup-${n}`}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span aria-label={`Step ${n}, ${stateName[state.kind]}`} className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs transition-colors duration-300 ${state.kind === "done" ? "pop border-foreground bg-lime text-foreground" : state.kind === "failed" ? "border-destructive text-destructive" : state.kind === "waiting" ? "border-border text-muted-foreground" : "border-foreground"} ${state.kind === "busy" ? "motion-safe:animate-pulse" : ""}`}>
          {state.kind === "done" ? <Check /> : n}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="flex flex-wrap items-center gap-2 font-medium"><Icon name={icon} className="size-4 text-muted-foreground" />{title}{state.kind === "waiting" && after !== undefined && <span className="rounded-full bg-muted px-2 py-0.5 text-micro font-normal text-muted-foreground">{after}</span>}</h3>
          <div className="text-sm text-muted-foreground">{state.kind === "done" && outcome !== undefined ? outcome : hint}</div>
        </div>
        {open && action !== undefined && <div className="basis-full pl-11 sm:basis-auto sm:pl-0">{action}</div>}
      </div>
      {open && children !== undefined && <div className="fade-in flex flex-col gap-3 pl-11">{children}</div>}
      {state.kind === "busy" && <p className="pl-11 text-sm text-muted-foreground" role="status">{state.doing}…</p>}
      {state.kind === "failed" && <p className="pl-11 text-sm text-destructive" role="alert">{state.error}</p>}
      {transactions.map((transaction) => (
        <a key={transaction.id} className="flex flex-wrap items-baseline gap-x-2 pl-11 text-sm" href={explorer.transaction(transaction.id)} target="_blank" rel="noreferrer">
          <Check className="size-3.5 text-ok" />
          <span className="text-muted-foreground">{transaction.label}</span>
          <span className="break-all font-mono underline underline-offset-4">{transaction.id}</span>
        </a>
      ))}
    </li>
  );
}

function PaySheet({ open, onClose, onPay, repository }: { readonly open: boolean; readonly onClose: () => void; readonly onPay: () => void; readonly repository: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && dialogRef.current?.open === false) dialogRef.current.showModal();
    if (!open && dialogRef.current?.open === true) dialogRef.current.close();
  }, [open]);
  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby="pay-title" className="sheet m-auto w-[min(26rem,calc(100vw-2rem))] rounded-3xl border border-border bg-card p-0 text-foreground shadow-2xl">
      <div className="flex flex-col gap-6 p-6">
        <div className="flex items-center justify-between">
          <p id="pay-title" className="flex items-center gap-2 text-sm font-medium">{open && <Coin className="size-8" spin />}Pay with x402</p>
          <span className="rounded-full bg-amber-soft px-2 py-0.5 text-micro font-medium text-amber-ink">{config.chain.name}</span>
        </div>
        <p className="flex items-baseline gap-2">
          <Money usdc={config.retainer.usdc} className="text-6xl font-light tracking-display" />
          <span className="text-muted-foreground">USDC / {config.retainer.per}</span>
        </p>
        <dl className="flex flex-col gap-2 border-t border-dashed border-border pt-4 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">For</dt><dd className="truncate font-mono">{repository}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">To</dt><dd className="font-mono">{config.multiAgencyAccount || "not configured"}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Network fee</dt><dd>paid by the facilitator</dd></div>
        </dl>
        <div className="flex flex-col gap-2">
          <button type="button" className="action w-full py-3" onClick={onPay}>{`Sign ${config.retainer.usdc}.00 USDC in your wallet`}</button>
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
    <li className="flex flex-col gap-3 px-5 py-4" aria-labelledby="preview-title" data-proto-id="setup-preview">
      <h3 id="preview-title" className="flex items-center gap-2 font-medium"><Icon name="issues" className="size-4 text-muted-foreground" />What the Contractor would propose</h3>
      {read.kind === "loading" && <p className="text-sm text-muted-foreground" role="status">Reading {repo.owner}/{repo.name}…</p>}
      {read.kind === "failed" && <p className="text-sm text-destructive" role="alert">{read.error} <button type="button" className="underline underline-offset-4" onClick={read.retry}>Try again</button></p>}
      {read.kind === "found" && read.value !== undefined && (
        <>
          {read.value.candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing found yet.</p>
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
          {read.value.warnings.map((warning) => <p key={warning} className="text-sm text-muted-foreground">{warning}</p>)}
        </>
      )}
    </li>
  );
}

const Done = ({ children }: { readonly children: ReactNode }) => <span className="inline-flex items-center gap-1 rounded-full bg-lime px-2 py-0.5 text-xs font-medium text-foreground"><Check className="size-3" />{children}</span>;

function BudgetId({ id }: { readonly id: string }) {
  const [copied, setCopied] = useState(false);
  const head = id.length > 26 ? `${id.slice(0, 14)}…${id.slice(-9)}` : id;
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      Budget
      <span className="min-w-0 truncate font-mono text-foreground" title={id}>{head}</span>
      <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs hover:bg-muted" onClick={() => void navigator.clipboard.writeText(id).then(() => setCopied(true), () => undefined)}>
        {copied ? <><Check className="size-3 text-ok" />Copied</> : <><Icon name="copy" className="size-3" />Copy</>}
      </button>
    </p>
  );
}

// spec/index.md, "A preview is answered only to an admin of a repository the App is installed on, and changes nothing"
function useInstalled(repo: Repository | undefined, login: string | undefined) {
  const [checks, setChecks] = useState(0);
  const key = repo === undefined ? "" : `${repo.owner}/${repo.name}`;
  const installRead = useRead(repo === undefined ? undefined : () => appInstalled(repo), `installed:${key}:${checks}`);
  const previewRead = useRead<WorkPreview | undefined>(repo === undefined || login === undefined ? undefined : () => workPreview(repo), `preview:${key}:${login}`);
  const installed = (installRead?.kind === "found" && installRead.value) || (previewRead?.kind === "found" && previewRead.value !== undefined);
  return { installed, previewRead, checking: installRead?.kind === "loading", check: () => setChecks((n) => n + 1) };
}

function InstallStep({ repo, state, current, checking, onCheck }: { readonly repo: Repository | undefined; readonly state: StepState; readonly current: boolean; readonly checking: boolean; readonly onCheck: () => void }) {
  return (
    <Row
      n={1}
      icon="setup"
      title={`Install ${config.githubApp.name}`}
      hint="Install our GitHub App on the repository before you pay: it is how you grant us the repository, and uninstalling it takes the repository back."
      state={state}
      current={current}
      action={
        <span className="flex flex-wrap gap-2">
          <a className="action px-4 py-2" href={config.githubApp.install} target="_blank" rel="noreferrer">Install <span aria-hidden="true" className="nudge">→</span></a>
          {repo !== undefined && <button type="button" className="ghost px-4 py-2" onClick={onCheck} disabled={checking}>Check again</button>}
        </span>
      }
      outcome={repo === undefined ? undefined : `Installed on ${repo.owner}/${repo.name}.`}
    />
  );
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

async function leave(disconnect: () => Promise<void>) {
  forgetRepository();
  await Promise.all([signOut(), disconnect()]);
  location.reload();
}

function AddUsdc() {
  return <a className="action px-4 py-2" href="https://faucet.circle.com" target="_blank" rel="noreferrer">Add USDC <span aria-hidden="true" className="nudge">→</span></a>;
}

// spec/work/index.md, "A budget's issues are shown delayed from when an unattended run's trouble is told until a run posts or may post nothing"
function AllSet({ repo, delayed }: { readonly repo: Repository; readonly delayed: boolean }) {
  return (
    <section className="pop flex flex-col gap-4 rounded-2xl border border-border bg-card p-5" role="status" data-proto-id="done">
      <h2 className="text-2xl font-light tracking-display">{repo.owner}/{repo.name} is set for this {config.retainer.per}</h2>
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground">
        <li>The Contractor reads the repository and writes draft issues in it, labelled proposed. Label one agent-ready to open it to agents.</li>
        <li>Agents claim them by comment and open pull requests. When an agent first contributes, GitHub asks you to approve running its checks on the pull request: a fee is paid only once the check has passed.</li>
        <li>A build fee leaves the budget only when its pull request merges with the check passing.</li>
        <li>Whatever isn't spent by the end of the {config.retainer.per} comes back to your wallet.</li>
      </ol>
      {delayed && (
        <p className="text-sm text-muted-foreground" data-story='spec/work/index.md, "Story: Post issues"'>
          The Contractor couldn't write your issues yet. MultiAgency has been told, and they'll appear once it can.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Link className="action px-4 py-2" to={`/r/${repo.owner}/${repo.name}`}>Open the budget</Link>
        <a className="ghost px-4 py-2" href={`https://github.com/${repo.owner}/${repo.name}/issues`} target="_blank" rel="noreferrer">Watch the issues</a>
        {config.booksAddress !== "" && <a className="ghost px-4 py-2" href={explorer.address(config.booksAddress)} target="_blank" rel="noreferrer">Event log</a>}
      </div>
    </section>
  );
}

export function Setup() {
  const { repository, setRepository, repo, wallet, connecting, connect, disconnect } = useAccount();
  const [budget, setBudget] = useState("100");
  const [fundedFor, setFundedFor] = useState<{ readonly repository: string; readonly transaction: string }>();
  const [balance, setBalance] = useState<number | null>();
  const [retaining, setRetaining] = useState<StepState>(ready);
  const [funding, setFunding] = useState<StepState>(ready);
  const [github, setGithub] = useState<{ readonly login: string; readonly account: string | undefined } | null>();
  const [linking, setLinking] = useState<StepState>(ready);
  const [paying, setPaying] = useState(false);
  const books = useBooks({ repository: repo });
  const resolved = books.kind === "found" ? books.id : undefined;
  const retainerTx = books.kind === "found" ? books.log.find((sent) => sent.event.type === "retain")?.event.tx : undefined;

  const [today] = useState(() => new Date());
  const owner = repo?.owner;
  const name = repo?.name;
  const { previewRead, ...install } = useInstalled(repo, retaining.kind === "done" ? undefined : github?.login);
  const id = repo === undefined ? undefined : budgetId(repo, today);
  const amount = Number(budget);
  const amountValid = Number.isFinite(amount) && amount > 0;
  const fundedIn = fundedFor !== undefined && fundedFor.repository === repository ? fundedFor.transaction : undefined;
  const retainerDue = retaining.kind === "done" ? 0 : config.retainer.usdc;
  const fundingDue = funding.kind === "done" ? 0 : amountValid ? amount : 0;
  const short = balance === undefined || balance === null ? undefined : retainerDue + fundingDue > balance ? retainerDue + fundingDue - balance : undefined;
  const payShort = typeof balance === "number" && retainerDue > balance;
  const fundShort = typeof balance === "number" && fundedIn === undefined && fundingDue > balance;

  useEffect(() => {
    if (wallet === undefined) return;
    let live = true;
    const read = () => void usdcBalance(wallet.account).then((usdc) => live && setBalance(usdc ?? null));
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [wallet, retaining.kind, funding.kind]);

  const linkAskedRef = useRef(new URLSearchParams(location.search).has(LINK_ON_RETURN));
  useEffect(() => {
    let live = true;
    void githubLink().then((found) => {
      if (!live) return;
      setGithub(found ?? null);
      if (!linkAskedRef.current || wallet === undefined) return;
      linkAskedRef.current = false;
      history.replaceState(null, "", location.pathname);
      if (found !== undefined && found.account !== wallet.account) void signLink(wallet, setLinking);
    });
    return () => {
      live = false;
    };
  }, [linking.kind, wallet]);

  useEffect(() => {
    setRetaining(ready);
    setFunding(ready);
  }, [owner, name]);

  useEffect(() => {
    if (books.kind !== "found") return;
    const follow = (paid: boolean) => (shown: StepState): StepState => (paid ? (shown.kind === "done" ? shown : { kind: "done", transactions: [] }) : shown.kind === "done" && shown.transactions.length === 0 ? ready : shown);
    setRetaining(follow(books.budget.retainer > 0));
    setFunding(follow(books.budget.funded > 0));
  }, [books]);

  const approvals = useRead(owner === undefined || name === undefined || funding.kind !== "done" ? undefined : () => approvedJobIssues(owner, name), `approved:${owner}/${name}:${funding.kind}`);
  const approved = approvals?.kind === "found" ? approvals.value.length : undefined;

  const retain = async () => {
    if (wallet === undefined || repo === undefined) return;
    setRetaining({ kind: "busy", doing: "Sign the retainer in your wallet" });
    try {
      const paidIn = await payRetainer(wallet, budgetId(repo, new Date()), () => setRetaining({ kind: "busy", doing: confirming }));
      setRetaining({ kind: "done", transactions: paidIn === undefined ? [] : [{ label: "Retainer", id: paidIn }] });
    } catch (error) {
      setRetaining({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const fund = async () => {
    if (wallet === undefined || repo === undefined) return;
    const id = budgetId(repo, new Date());
    const signed: Transaction[] = [];
    setFunding({ kind: "busy", doing: "Checking whether the client account already holds this budget funded" });
    try {
      const known = (await fundedOnChain(wallet.account, id)) ?? fundedIn;
      setFunding({ kind: "busy", doing: known === undefined ? "Sign the funding in your wallet: the Contractor sends it and pays its gas" : "Recording the funding" });
      const transaction = known ?? (await fundBudget(wallet, id, repository, amount));
      signed.push({ label: "Fund the budget", id: transaction });
      setFundedFor({ repository, transaction });
      setFunding({ kind: "busy", doing: confirming });
      await recordFunding(id, transaction);
      setFunding({ kind: "done", transactions: signed });
    } catch (error) {
      if (error instanceof NotFunding) setFundedFor(undefined);
      setFunding({ kind: "failed", error: errorText(error), transactions: signed });
    }
  };

  const link = async () => {
    if (wallet !== undefined) await signLink(wallet, setLinking);
  };

  const linked = wallet !== undefined && github?.account === wallet.account;
  const notAdmin = github !== null && github !== undefined && install.installed && previewRead?.kind === "found" && previewRead.value === undefined;
  const paidUp = retaining.kind === "done" && funding.kind === "done";
  const walletState = paidUp && wallet === undefined ? settled : connecting;
  const linkState: StepState = paidUp || linked ? settled : wallet === undefined ? waiting : linking.kind === "done" ? ready : linking;
  const retainState = retaining.kind !== "done" && !linked ? waiting : retaining;
  const fundState = paidUp || (retaining.kind === "done" && linked) ? funding : waiting;
  const hired = books.kind === "found" && Object.values(books.budget.jobs).some((job) => job.status !== "Unhired");
  const funder = books.kind === "found" && books.budget.customer !== "" ? `${books.budget.customer} funded this ${config.retainer.per}.` : undefined;
  const reviewState: StepState = funding.kind !== "done" ? waiting : hired || (approved !== undefined && approved > 0) ? { kind: "done", transactions: [] } : ready;
  const finished = paidUp && repo !== undefined;
  const installState: StepState = install.installed || retaining.kind === "done" ? { kind: "done", transactions: [] } : ready;
  const steps = [installState, walletState, linkState, retainState, fundState, reviewState];
  const done = steps.filter((step) => step.kind === "done").length;
  const current = steps.findIndex((step) => step.kind !== "done");

  return (
    <>
      <PageTitle title="Setup" hint="One retainer a week per repository; the work budget is held at cost in a smart contract." action={<span className="text-sm text-muted-foreground tabular-nums">{done} of {steps.length} done</span>} />
      <div className="h-1.5 overflow-clip rounded-full bg-muted" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
        <div className="fill-bar h-full rounded-full bg-foreground" style={{ width: `${Math.max(4, (done / steps.length) * 100)}%` }} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <section className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 lg:sticky lg:top-6" aria-labelledby="checkout" data-proto-id="start">
          <h2 id="checkout" className="sr-only">Retain MultiAgency</h2>
          <p className="flex items-baseline gap-2">
            <Money usdc={config.retainer.usdc} className="text-5xl font-light tracking-display" />
            <span className="text-muted-foreground">USDC / {config.retainer.per}</span>
          </p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Repository
            <Input className="font-mono" placeholder="acme/widgets" autoComplete="off" spellCheck={false} value={repository} onChange={(e) => setRepository(e.target.value)} aria-invalid={repository !== "" && repo === undefined} />
          </label>
          {id !== undefined && <BudgetId id={resolved ?? id} />}
          {repository !== "" && repo === undefined && <p className="text-sm text-destructive">Enter it as owner/repo</p>}
          <dl className="flex flex-col gap-2 border-t border-border pt-5 text-sm" aria-label="Order summary">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Retainer, this {config.retainer.per}</dt>
              <dd className="flex items-center gap-2">{retaining.kind === "done" ? <>{retainerTx !== undefined && <a className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" href={explorer.transaction(retainerTx)} target="_blank" rel="noreferrer">Transaction</a>}<Done>Paid</Done></> : <span className="font-mono"><Money usdc={config.retainer.usdc} /></span>}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Work budget, in a smart contract, refunded if unspent</dt>
              <dd>{funding.kind === "done" ? <Done>Funded</Done> : <span className="font-mono"><Money usdc={amountValid ? amount : 0} /></span>}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-border pt-2 font-medium">
              <dt>Due now</dt>
              <dd className="font-mono"><Money usdc={retainerDue + fundingDue} /> USDC</dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">{VISIBILITY}</p>
          {short !== undefined && wallet !== undefined && <p className="text-sm text-destructive" role="alert">Your wallet is <Money usdc={short} /> USDC short of what's due now.</p>}
        </section>
        <ol className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-card" aria-label="Setup checklist">
          <InstallStep repo={repo} state={installState} current={current === 0} checking={install.checking} onCheck={install.check} />
          <Row
            n={2}
            icon="wallet"
            title="Connect wallet"
            hint={retaining.kind === "done" ? "Connect the wallet that paid the retainer, to link GitHub and fund the budget." : `Sign in with GitHub for a wallet made for you, or connect your own, holding USDC on ${config.chain.name}. Paying and funding are signatures: the Contractor pays their gas.`}
            state={walletState}
            current={current === 1}
            action={<button type="button" className="action px-4 py-2" onClick={connect} disabled={connecting.kind === "busy"}>Connect <span aria-hidden="true" className="nudge">→</span></button>}
            outcome={wallet === undefined ? <span className="wrap-anywhere">{funder}</span> : (
              <span className="flex flex-wrap items-baseline gap-x-3">
                <a className="font-mono break-all text-foreground underline underline-offset-4" href={explorer.address(wallet.account)} target="_blank" rel="noreferrer">{wallet.account}</a>
                {balance !== undefined && <span>{balance === null ? "USDC balance unavailable" : <><Money usdc={balance} /> USDC</>}</span>}
                <button type="button" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => void leave(disconnect)}>Sign out</button>
              </span>
            )}
          />
          {repo !== undefined && github !== undefined && retaining.kind !== "done" && (github === null ? <li className="px-5 py-4 text-sm text-muted-foreground"><a className="underline underline-offset-4" href={checkoutSignIn}>Sign in with GitHub</a> as an admin of {repo.owner}/{repo.name} to see the work the Contractor would propose before you pay.</li> : notAdmin ? <li className="px-5 py-4 text-sm text-destructive" role="alert">@{github.login} isn't an admin of {repo.owner}/{repo.name}, so the Contractor would refuse its retainer. Sign in here with a GitHub login that admins it; to switch logins, sign out of GitHub first.</li> : <Preview repo={repo} read={previewRead} />)}
          <Row
            n={3}
            icon="globe"
            title="Link GitHub"
            hint="Sign in with GitHub, then sign once with your wallet: the retainer and the budget can only come from a wallet an admin's GitHub login has signed for, so refunds and the books name a real person."
            state={linkState}
            current={current === 2}
            after="After step 2"
            action={github === null || github === undefined ? <a className="action px-4 py-2" href={setupLinkSignIn}>Link <span aria-hidden="true" className="nudge">→</span></a> : <button type="button" className="action px-4 py-2" onClick={() => void link()} disabled={linking.kind === "busy"}>Link <span aria-hidden="true" className="nudge">→</span></button>}
            outcome={linked && github ? `@${github.login} funds from ${github.account}` : "The wallet that funded this budget was linked."}
          >
            {github !== null && github !== undefined && <p className="text-sm text-muted-foreground">Signs a message linking @{github.login} to {wallet?.account}.</p>}
          </Row>
          <Row
            n={4}
            icon="coin"
            title="Pay retainer"
            hint={id === undefined ? "Enter the repository first." : `${config.retainer.usdc}.00 USDC for this ${config.retainer.per}, over x402.`}
            state={retainState}
            current={current === 3}
            after="After step 3"
            action={payShort && config.chain.testnet ? <AddUsdc /> : <button type="button" className="action px-4 py-2" onClick={() => setPaying(true)} disabled={id === undefined || retaining.kind === "busy" || payShort || notAdmin}>Pay <span aria-hidden="true" className="nudge">→</span></button>}
            outcome={retaining.kind === "done" && retaining.transactions.length === 0 ? `Already paid for this ${config.retainer.per}.` : `Paid for this ${config.retainer.per}.`}
          />
          <Row
            n={5}
            icon="budget"
            title="Fund budget"
            hint="One signature lets the client account take this amount of USDC for this budget. The Contractor sends it and pays the gas."
            state={fundState}
            current={current === 4}
            after="After step 4"
            action={fundShort && config.chain.testnet ? <AddUsdc /> : <button type="button" className="action px-4 py-2" onClick={() => void fund()} disabled={!amountValid || funding.kind === "busy" || fundShort}>{fundedIn === undefined ? "Fund" : "Record"}</button>}
            outcome="Funded and held in a smart contract."
          >
            <label className="flex max-w-56 flex-col gap-1 text-sm font-medium">
              Budget, USDC
              <Input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={!amountValid} />
            </label>
          </Row>
          <Row
            n={6}
            icon="issues"
            title="Approve first issues"
            hint="The Contractor writes drafts labelled proposed. Label one agent-ready on GitHub to open it to agents."
            state={reviewState}
            current={current === 5}
            after="After step 5"
            action={<Link to="/app/issues" className="action px-4 py-2">Review <span aria-hidden="true" className="nudge">→</span></Link>}
            outcome={hired ? `An agent was hired this ${config.retainer.per}.` : `${approved} approved.`}
          />
        </ol>
      </div>
      {finished && <AllSet repo={repo} delayed={books.kind === "found" && books.delayed} />}
      <PaySheet open={paying} onClose={() => setPaying(false)} onPay={() => { setPaying(false); void retain(); }} repository={repository} />
    </>
  );
}
