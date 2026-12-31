import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { Check, Icon } from "./alive.tsx";
import { type Sent, describe } from "./books.ts";
import { explorer } from "./config.ts";
import { type Issue, bullets, keyedLines, oneIssue, plain, section, useRead, writtenUp } from "./github.ts";
import { openDialog } from "./navigation.ts";
import { Link } from "./router.tsx";
import { Money } from "./ui.tsx";
import { Input } from "./ui/fields.tsx";
import { type Status, type Work, claimCommand, dueDate, onHold } from "./work-items.ts";

const dot: Record<Status, string> = {
  Draft: "bg-muted-foreground/45",
  Open: "bg-yellow ring-1 ring-foreground/25",
  "On hold": "ring-1 ring-inset ring-foreground/40",
  "In review": "bg-sky ring-1 ring-foreground/15",
  Paid: "bg-ok ring-1 ring-foreground/15",
  Closed: "ring-1 ring-inset ring-muted-foreground/60",
};

export const StatusDot = ({ status }: { readonly status: Status }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
    <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dot[status]}`} />
    {status}
  </span>
);

export const Reward = ({ usdc, className = "" }: { readonly usdc: number | undefined; readonly className?: string }) =>
  usdc === undefined ? <span className={`text-muted-foreground ${className}`}>—</span> : <span className={`font-mono tabular-nums ${className}`}><Money usdc={usdc} /></span>;

function useSlash(target: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== "/" || document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      target.current?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [target]);
}

export function Search({ value, onChange, label }: { readonly value: string; readonly onChange: (value: string) => void; readonly label: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  useSlash(inputRef);
  return (
    <label className="relative w-full sm:w-64">
      <span className="sr-only">{label}</span>
      <Input ref={inputRef} className="peer w-full py-1.5 pr-9 text-sm" placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} />
      <kbd aria-hidden="true" className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-border px-1.5 font-mono text-xs text-muted-foreground transition-colors peer-focus:border-foreground peer-focus:bg-foreground peer-focus:text-primary-foreground">/</kbd>
    </label>
  );
}

export function CountChips<T extends string>({ options, value, onChange, count }: { readonly options: readonly T[]; readonly value: T; readonly onChange: (value: T) => void; readonly count?: (option: T) => number | undefined }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter">
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors duration-150 ${option === value ? "border-foreground bg-foreground text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>
          {option}
          <span className={`tabular-nums ${option === value ? "text-primary-foreground/60" : "text-muted-foreground"}`}>{count?.(option) ?? "—"}</span>
        </button>
      ))}
    </div>
  );
}

export interface Column {
  readonly label: string;
  readonly className?: string;
  readonly mobile?: boolean;
  readonly cell: (work: Work) => ReactNode;
}

export function WorkTable({ rows, columns, picked, onPick, repository = false }: { readonly rows: readonly Work[]; readonly columns: readonly Column[]; readonly picked: string | undefined; readonly onPick: (work: Work) => void; readonly repository?: boolean }) {
  return (
    <div className="overflow-clip rounded-2xl border border-border bg-card">
      <table className="block w-full text-sm sm:table">
        <thead className="hidden border-b border-border bg-muted/40 text-left text-xs text-muted-foreground sm:table-header-group">
          <tr>
            <th className="px-4 py-2.5 font-normal">Issue</th>
            {columns.map((column) => <th key={column.label} className={`px-3 py-2.5 font-normal whitespace-nowrap ${column.className ?? ""}`}>{column.label}</th>)}
          </tr>
        </thead>
        <tbody className="block divide-y divide-border sm:table-row-group">
          {rows.map((work) => {
            const current = work.key === picked;
            return (
              <tr key={work.key} onClick={() => onPick(work)} aria-selected={current} className={`group flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 transition-colors sm:table-row sm:p-0 ${current ? "bg-muted" : "hover:bg-muted/50"}`}>
                <td className="w-full min-w-0 sm:h-11 sm:max-w-0 sm:px-4 sm:py-2">
                  <button type="button" className="flex w-full min-w-0 items-baseline gap-2 rounded text-left" onClick={(event) => { event.stopPropagation(); onPick(work); }}>
                    <span className="truncate font-medium">{plain(work.issue.title)}</span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{repository ? `${work.issue.owner}/${work.issue.repo}` : ""}#{work.issue.number}</span>
                  </button>
                </td>
                {columns.map((column) => (
                  <td key={column.label} className={`text-xs sm:h-11 sm:px-3 sm:py-2 sm:text-sm ${column.mobile === true ? "last:ml-auto" : "max-sm:hidden"} ${column.className ?? ""}`}>{column.cell(work)}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const stepNames = ["Written", "Approved", "Claimed", "PR", "CI", "Merged", "Paid"] as const;

export function Lifecycle({ work, log }: { readonly work: Work; readonly log: readonly Sent[] | undefined }) {
  const { issue, job, number } = work;
  const txLink = (type: string) => {
    const tx = log?.find((sent) => sent.event.type === type && sent.event.job === number)?.event.tx;
    return tx === undefined ? undefined : explorer.transaction(tx);
  };
  const hired = job !== undefined && job.status !== "Unhired";
  const done: Record<(typeof stepNames)[number], { readonly done: boolean; readonly href?: string }> = {
    Written: { done: true, href: issue.url },
    Approved: { done: issue.labels.includes("agent-ready") || hired, href: issue.url },
    Claimed: { done: hired, href: txLink("commit") },
    PR: { done: job?.passed === true || job?.merged === true, href: work.standing?.pullRequest ?? undefined },
    CI: { done: job?.passed === true },
    Merged: { done: job?.merged === true },
    Paid: { done: job?.status === "Paid", href: txLink("release") ?? (job?.status === "Paid" && job.tx !== "" ? explorer.transaction(job.tx) : undefined) },
  };
  return (
    <ol className="flex items-start overflow-x-auto pb-1" aria-label="Lifecycle">
      {stepNames.map((name, index) => {
        const step = done[name];
        const label = <span className={`text-micro ${step.done ? "font-medium text-foreground" : "text-muted-foreground"} ${step.done && step.href !== undefined ? "underline decoration-border underline-offset-2" : ""}`}>{name}</span>;
        return (
          <li key={name} className="flex min-w-12 flex-1 flex-col items-center gap-1.5">
            <span className="flex w-full items-center">
              <span className={`h-px flex-1 ${index === 0 ? "opacity-0" : step.done ? "bg-foreground" : "bg-border"}`} />
              <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded-full ${step.done ? "bg-ok text-foreground ring-1 ring-foreground/20" : "ring-1 ring-inset ring-border"}`}>{step.done && <Check className="size-2.5" />}</span>
              <span className={`h-px flex-1 ${index === stepNames.length - 1 ? "opacity-0" : done[stepNames[index + 1]].done ? "bg-foreground" : "bg-border"}`} />
            </span>
            {step.done && step.href !== undefined ? <a href={step.href} target="_blank" rel="noreferrer">{label}</a> : label}
            <span className="sr-only">{step.done ? "done" : "not yet"}</span>
          </li>
        );
      })}
    </ol>
  );
}

// spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App"
export function Criteria({ issue }: { readonly issue: Issue }) {
  const [all, setAll] = useState(false);
  const inComment = issue.jobs.length > 0 && issue.comments > 0 && section(issue.body, "Acceptance criteria") === undefined;
  const read = useRead(inComment ? () => oneIssue(issue.owner, issue.repo, issue.number) : undefined, `write-up:${issue.url}`);
  if (read?.kind === "loading") return <p className="text-sm text-muted-foreground" role="status">Reading the Contractor's comment…</p>;
  if (read?.kind === "failed") return <p className="text-sm text-destructive" role="alert">{read.error} <button type="button" className="underline underline-offset-4" onClick={read.retry}>Try again</button></p>;
  const lines = bullets(section(writtenUp(read?.value ?? issue), "Acceptance criteria") ?? "");
  if (lines.length === 0) return <p className="text-sm text-muted-foreground">No acceptance checks written on this issue.</p>;
  const shown = all ? lines : lines.slice(0, 3);
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-2.5 text-sm text-foreground/90">
        {keyedLines(shown).map(({ line, key }, index) => (
          <li key={key} className="flex gap-3">
            <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-micro text-muted-foreground">{index + 1}</span>
            <span className="text-pretty">{plain(line)}</span>
          </li>
        ))}
      </ol>
      {lines.length > 3 && <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${lines.length}`}</button>}
    </div>
  );
}

export function Copy({ text, dark = true }: { readonly text: string; readonly dark?: boolean }) {
  const [copied, setCopied] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setFailed(undefined);
      setCopied(text);
    } catch {
      setCopied(undefined);
      setFailed(text);
    }
  };
  if (failed === text) return (
    <label className="flex w-full min-w-0 flex-col gap-1 text-sm">
      <span role="status">Select and copy the command</span>
      <Input className="font-mono" readOnly value={text} onFocus={(event) => event.target.select()} onClick={(event) => event.currentTarget.select()} />
    </label>
  );
  if (!dark) {
    return (
      <button type="button" className="ghost px-4 py-2" onClick={() => void copy()}>
        {copied === text ? <><Check className="size-3.5 text-foreground" />Copied</> : <><Icon name="copy" className="size-3.5" />Copy claim command</>}
      </button>
    );
  }
  return (
    <div className="overflow-clip rounded-xl bg-ink text-primary-foreground">
      <div className="flex items-center gap-1.5 border-b border-ink-line px-3 py-2">
        {["bg-sky", "bg-yellow", "bg-ok"].map((tone) => <span key={tone} aria-hidden="true" className={`size-2 rounded-full ${tone}`} />)}
        <span className="ml-2 font-mono text-micro text-ink-muted">terminal</span>
      </div>
      <div className="flex items-start gap-2 p-3">
        <code className="min-w-0 flex-1 font-mono text-xs break-all whitespace-pre-wrap"><span className="text-ok">$ </span>{text}<span aria-hidden="true" className="caret ml-0.5 text-ink-muted" /></code>
        <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink-raised px-3 py-1 text-xs ring-1 ring-ink-line transition-colors hover:bg-ink-line" onClick={() => void copy()}>
          {copied === text ? <><Check className="size-3 text-ok" />Copied</> : <><Icon name="copy" className="size-3" />Copy</>}
        </button>
      </div>
    </div>
  );
}

export function WorkActions({ work }: { readonly work: Work }) {
  const { issue, status, kind, claimable } = work;
  const github = (label: string, primary: boolean) => <a className={`${primary ? "action" : "ghost"} px-4 py-2`} href={issue.url} target="_blank" rel="noreferrer">{label}<Icon name="external" className="size-3.5" /></a>;
  const page = <Link className="ghost px-4 py-2" to={`/jobs/${issue.owner}/${issue.repo}/${issue.number}`}>Public job page</Link>;
  if (status === "Draft") return <><p className="w-full text-sm" data-story='spec/work/index.md, "Story: Approve an issue"' data-quint="claimable">Add the <code>agent-ready</code> label to approve, or close the issue to decline.</p>{github("Review on GitHub", true)}</>;
  if (status === "On hold") return <><p className="w-full text-sm">{onHold}</p>{github("Open on GitHub", true)}{kind !== undefined && page}</>;
  if (status === "Open") return <>{github("Open on GitHub", true)}{kind !== undefined && claimable && <Copy text={claimCommand(issue, kind)} dark={false} />}{kind !== undefined && page}</>;
  return <>{github("Open on GitHub", true)}{kind !== undefined && page}</>;
}

const narrow = () => !matchMedia("(min-width: 64rem)").matches;
function subscribeWidth(update: () => void) {
  const width = matchMedia("(min-width: 64rem)");
  width.addEventListener("change", update);
  return () => width.removeEventListener("change", update);
}

export function Drawer({ work, onClose, children }: { readonly work: Work; readonly onClose: () => void; readonly children: ReactNode }) {
  const compact = useSyncExternalStore(subscribeWidth, narrow);
  const closeDrawer = useEffectEvent(onClose);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (compact) return;
    const previous = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") closeDrawer(); };
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("keydown", close);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [compact, work.key]);
  const content = (
    <>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-inherit px-5 py-3 text-sm">
        <span className="flex items-center gap-3"><span className="font-mono text-muted-foreground">#{work.issue.number}</span><StatusDot status={work.status} /></span>
        <button ref={closeRef} type="button" className="ghost px-2.5 py-1.5" onClick={onClose}><Icon name="close" className="size-4" /><span className="sr-only">Close</span></button>
      </div>
      <div className="flex flex-col gap-6 p-5">{children}</div>
    </>
  );
  const label = `Issue #${work.issue.number}`;
  return compact ? (
    <dialog ref={openDialog} className="sheet-up fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-background p-0 text-foreground" aria-label={label} onClose={(event) => { if (!event.currentTarget.open) onClose(); }}>{content}</dialog>
  ) : (
    <aside className="sheet-up sticky top-6 max-h-[calc(100dvh-3rem)] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card" aria-label={label}>{content}</aside>
  );
}

export function WorkDetail({ work, log, extra }: { readonly work: Work; readonly log: readonly Sent[] | undefined; readonly extra?: ReactNode }) {
  const { issue, job, number, reward, kind, offer, standing } = work;
  const agent = standing === undefined ? job?.agent : standing.agent;
  const events = number === undefined || log === undefined ? [] : log.map((sent, position) => ({ sent, position })).filter(({ sent }) => sent.event.job === number);
  return (
    <>
      <div className="flex flex-col gap-3">
        <h2 className="text-xl font-normal tracking-display text-balance">{plain(issue.title)}</h2>
        <p className="flex flex-wrap items-baseline gap-2">
          <Reward usdc={reward} className="text-4xl font-normal tracking-display" />
          {reward !== undefined && <span className="text-sm text-muted-foreground">USDC · {offer?.kind ?? job?.kind ?? kind} job{offer && ` · merge by ${dueDate(offer.due)}`}</span>}
          {reward === undefined && <span className="text-sm text-muted-foreground">{kind === undefined ? "No reward posted by the Contractor" : "No claim available"}</span>}
        </p>
        {agent && <p className="text-sm text-muted-foreground">Agent <a className="font-mono break-all text-foreground underline underline-offset-4" href={explorer.address(agent)} target="_blank" rel="noreferrer">{agent}</a></p>}
        {standing && (
          <p className="flex flex-wrap gap-3 text-sm">
            <span>Week {standing.budget.slice(-7)} · Job {standing.job}</span>
            {standing.pullRequest && <a className="underline" href={standing.pullRequest} target="_blank" rel="noreferrer">PR #{standing.pullRequest.split("/").at(-1)}</a>}
            {standing.paid && <a className="underline" href={explorer.transaction(standing.paid)} target="_blank" rel="noreferrer">Payment receipt</a>}
          </p>
        )}
      </div>
      <Lifecycle work={work} log={log} />
      {!extra && <div className="flex flex-wrap gap-2"><WorkActions work={work} /></div>}
      <section className="flex flex-col gap-3" aria-label="Acceptance checks">
        <h3 className="text-sm font-medium">Acceptance checks</h3>
        <Criteria issue={issue} />
      </section>
      {extra}
      {number !== undefined && log !== undefined && (
        <section className="flex flex-col gap-2" aria-label="Activity">
          <h3 className="text-sm font-medium">Activity</h3>
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing recorded for this job yet.</p>
          ) : (
            <ol className="flex flex-col gap-2 text-sm">
              {[...events].reverse().map(({ sent, position }) => (
                <li key={position} className="flex flex-wrap items-baseline gap-x-2">
                  <span>{describe(sent)}</span>
                  {sent.event.tx !== undefined && <a className="font-mono text-xs text-muted-foreground underline underline-offset-4" href={explorer.transaction(sent.event.tx)} target="_blank" rel="noreferrer">Transaction</a>}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </>
  );
}
