import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { JobKind } from "../gen/index.ts";
import { Check, Icon } from "./alive.tsx";
import { type Job, type Sent, cents, describe } from "./books.ts";
import { hashscan } from "./config.ts";
import { type Issue, bullets, jobOf, plain, section, terms } from "./github.ts";
import { Link } from "./router.tsx";
import { Money } from "./ui.tsx";

export type Status = "Draft" | "Open" | "In review" | "Paid" | "Closed";

export const statuses: readonly Status[] = ["Draft", "In review", "Open", "Paid", "Closed"];

export interface Work {
  readonly issue: Issue;
  readonly kind: JobKind | undefined;
  readonly number: number | undefined;
  readonly job: Job | undefined;
  readonly reward: number | undefined;
  readonly status: Status;
}

/** An issue's work, with its job looked up in `books` only when its job line names that budget. */
export function workOf(issue: Issue, books?: { readonly id: string; readonly jobs: Readonly<Record<string, Job>> }): Work {
  const line = jobOf(issue);
  const job = line === undefined || books === undefined || line.budget !== books.id ? undefined : books.jobs[String(line.job)];
  const status: Status =
    job?.status === "Paid" ? "Paid"
    : job?.status === "Committed" ? "In review"
    : issue.state === "closed" ? "Closed"
    : issue.labels.includes("agent-ready") ? "Open"
    : "Draft";
  const reward = job !== undefined && job.fee > 0 ? cents(job.fee) : line === undefined ? undefined : terms(line.kind).usdc;
  return { issue, kind: line?.kind, number: line?.job, job, reward, status };
}

export const byUrgency = (a: Work, b: Work) => statuses.indexOf(a.status) - statuses.indexOf(b.status) || b.issue.updated.localeCompare(a.issue.updated);

const dot: Record<Status, string> = {
  Draft: "bg-muted-foreground/45",
  Open: "bg-yellow ring-1 ring-foreground/25",
  "In review": "bg-pink ring-1 ring-foreground/15",
  Paid: "bg-lime ring-1 ring-foreground/15",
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

export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  if (minutes < 60 * 24 * 30) return `${Math.round(minutes / 1440)}d ago`;
  return new Date(iso).toLocaleDateString();
}

const short = (account: string) => (account.length > 14 ? `${account.slice(0, 6)}…${account.slice(-4)}` : account);

export function useSlash(target: RefObject<HTMLInputElement | null>) {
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
  const input = useRef<HTMLInputElement>(null);
  useSlash(input);
  return (
    <label className="relative w-full sm:w-64">
      <span className="sr-only">{label}</span>
      <input ref={input} className="peer field w-full py-1.5 pr-9 text-sm" placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} />
      <kbd aria-hidden="true" className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-border px-1.5 font-mono text-xs text-muted-foreground transition-colors peer-focus:border-foreground peer-focus:bg-foreground peer-focus:text-primary-foreground">/</kbd>
    </label>
  );
}

export function CountChips<T extends string>({ options, value, onChange, count }: { readonly options: readonly T[]; readonly value: T; readonly onChange: (value: T) => void; readonly count: (option: T) => number }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter">
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors duration-150 ${option === value ? "border-foreground bg-foreground text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>
          {option}
          <span className={`tabular-nums ${option === value ? "text-primary-foreground/60" : "text-muted-foreground"}`}>{count(option)}</span>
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
            const current = work.issue.url === picked;
            return (
              <tr key={work.issue.url} onClick={() => onPick(work)} aria-selected={current} className={`group flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 transition-colors sm:table-row sm:p-0 ${current ? "bg-muted" : "hover:bg-muted/50"}`}>
                <td className="w-full min-w-0 sm:h-11 sm:max-w-0 sm:px-4 sm:py-2">
                  <button type="button" className="flex w-full min-w-0 items-baseline gap-2 text-left outline-none" onClick={(event) => { event.stopPropagation(); onPick(work); }}>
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

export function Lifecycle({ work, log }: { readonly work: Work; readonly log: readonly Sent[] }) {
  const { issue, job, number } = work;
  const tx = (type: string) => log.find((sent) => sent.event.type === type && sent.event.job === number)?.event.tx;
  const hired = job !== undefined && job.status !== "Unhired";
  const done: Record<(typeof stepNames)[number], { readonly done: boolean; readonly href?: string }> = {
    Written: { done: true, href: issue.url },
    Approved: { done: issue.labels.includes("agent-ready") || hired, href: issue.url },
    Claimed: { done: hired, href: tx("commit") === undefined ? undefined : hashscan.transaction(tx("commit")!) },
    PR: { done: job?.passed === true || job?.merged === true },
    CI: { done: job?.passed === true },
    Merged: { done: job?.merged === true },
    Paid: { done: job?.status === "Paid", href: tx("release") === undefined ? undefined : hashscan.transaction(tx("release")!) },
  };
  return (
    <ol className="flex items-start overflow-x-auto pb-1" aria-label="Lifecycle">
      {stepNames.map((name, index) => {
        const step = done[name];
        const label = <span className={`text-micro ${step.done ? "font-medium text-foreground" : "text-muted-foreground"} ${step.done && step.href !== undefined ? "underline decoration-border underline-offset-2" : ""}`}>{name}</span>;
        return (
          <li key={name} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
            <span className="flex w-full items-center">
              <span className={`h-px flex-1 ${index === 0 ? "opacity-0" : step.done ? "bg-foreground" : "bg-border"}`} />
              <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded-full ${step.done ? "bg-lime text-foreground ring-1 ring-foreground/20" : "ring-1 ring-inset ring-border"}`}>{step.done && <Check className="size-2.5" />}</span>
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

export function Criteria({ body }: { readonly body: string }) {
  const [all, setAll] = useState(false);
  const lines = bullets(section(body, "Acceptance criteria") ?? "");
  if (lines.length === 0) return <p className="text-sm text-muted-foreground">No acceptance checks written on this issue.</p>;
  const shown = all ? lines : lines.slice(0, 3);
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-2.5 text-sm text-foreground/90">
        {shown.map((line, index) => (
          <li key={index} className="flex gap-3">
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
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setFailed(true));
  if (!dark) {
    return (
      <button type="button" className="ghost px-4 py-2" onClick={copy}>
        {copied ? <><Check className="size-3.5 text-ok" />Copied</> : failed ? "Select and copy" : <><Icon name="copy" className="size-3.5" />Copy claim command</>}
      </button>
    );
  }
  return (
    <div className="overflow-clip rounded-xl bg-ink text-primary-foreground">
      <div className="flex items-center gap-1.5 border-b border-ink-line px-3 py-2">
        {["bg-pink", "bg-yellow", "bg-lime"].map((tone) => <span key={tone} aria-hidden="true" className={`size-2 rounded-full ${tone}`} />)}
        <span className="ml-2 font-mono text-micro text-ink-muted">terminal</span>
      </div>
      <div className="flex items-start gap-2 p-3">
        <code className="min-w-0 flex-1 font-mono text-xs break-all whitespace-pre-wrap"><span className="text-lime">$ </span>{text}<span aria-hidden="true" className="caret ml-0.5 text-ink-muted" /></code>
        <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink-raised px-3 py-1 text-xs ring-1 ring-ink-line transition-colors hover:bg-ink-line" onClick={copy}>
          {copied ? <><Check className="size-3 text-lime" />Copied</> : failed ? "Select and copy" : <><Icon name="copy" className="size-3" />Copy</>}
        </button>
      </div>
    </div>
  );
}

export const claimCommand = (issue: Issue, kind: JobKind) => `gh issue comment ${issue.number} --repo ${issue.owner}/${issue.repo} --body "/claim ${kind.toLowerCase()}"`;

export function WorkActions({ work }: { readonly work: Work }) {
  const { issue, status, kind } = work;
  const github = (label: string, primary: boolean) => <a className={`${primary ? "action" : "ghost"} px-4 py-2`} href={issue.url} target="_blank" rel="noreferrer">{label}<Icon name="external" className="size-3.5" /></a>;
  const page = <Link className="ghost px-4 py-2" to={`/jobs/${issue.owner}/${issue.repo}/${issue.number}`}>Public job page</Link>;
  if (status === "Draft") return <>{github("Approve on GitHub", true)}{github("Drop on GitHub", false)}</>;
  if (status === "Open") return <>{github("Open on GitHub", true)}{kind !== undefined && <Copy text={claimCommand(issue, kind)} dark={false} />}{kind !== undefined && page}</>;
  return <>{github("Open on GitHub", true)}{kind !== undefined && page}</>;
}

export function Drawer({ work, onClose, children }: { readonly work: Work; readonly onClose: () => void; readonly children: ReactNode }) {
  const closer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closer.current?.focus({ preventScroll: true });
    if (!window.matchMedia("(max-width: 1023px)").matches) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, [work.issue.url]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  return (
    <aside key={work.issue.url} className="sheet-up fixed inset-0 z-50 flex flex-col overflow-y-auto bg-background lg:sticky lg:inset-auto lg:top-6 lg:z-auto lg:max-h-[calc(100dvh-3rem)] lg:rounded-2xl lg:border lg:border-border lg:bg-card" aria-label={`Issue #${work.issue.number}`}>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-inherit px-5 py-3 text-sm">
        <span className="flex items-center gap-3"><span className="font-mono text-muted-foreground">#{work.issue.number}</span><StatusDot status={work.status} /></span>
        <button ref={closer} type="button" className="ghost px-2.5 py-1.5" onClick={onClose}><Icon name="close" className="size-4" /><span className="sr-only">Close</span></button>
      </div>
      <div className="flex flex-col gap-6 p-5">{children}</div>
    </aside>
  );
}

export function WorkDetail({ work, log, extra }: { readonly work: Work; readonly log: readonly Sent[]; readonly extra?: ReactNode }) {
  const { issue, job, number, reward, kind } = work;
  const events = number === undefined ? [] : log.filter((sent) => sent.event.job === number);
  return (
    <>
      <div className="flex flex-col gap-3">
        <h2 className="text-xl font-light tracking-display text-balance">{plain(issue.title)}</h2>
        <p className="flex items-baseline gap-2">
          <Reward usdc={reward} className="text-4xl font-light tracking-display" />
          {reward !== undefined && <span className="text-sm text-muted-foreground">USDC · {kind} job{kind === undefined ? "" : `, due ${terms(kind).days} days after the claim`}</span>}
          {reward === undefined && <span className="text-sm text-muted-foreground">No reward posted by the Contractor</span>}
        </p>
        {job !== undefined && job.agent !== "" && <p className="text-sm text-muted-foreground">Agent <a className="font-mono text-foreground underline underline-offset-4" href={hashscan.account(job.agent)} target="_blank" rel="noreferrer">{job.agent}</a></p>}
      </div>
      <Lifecycle work={work} log={log} />
      <div className="flex flex-wrap gap-2">
        <WorkActions work={work} />
      </div>
      <section className="flex flex-col gap-3" aria-label="Acceptance checks">
        <h3 className="text-sm font-medium">Acceptance checks</h3>
        <Criteria body={issue.body} />
      </section>
      {extra}
      {number !== undefined && (
        <section className="flex flex-col gap-2" aria-label="Activity">
          <h3 className="text-sm font-medium">Activity</h3>
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing recorded for this job yet.</p>
          ) : (
            <ol className="flex flex-col gap-2 text-sm">
              {[...events].reverse().map((sent, index) => (
                <li key={index} className="flex flex-wrap items-baseline gap-x-2">
                  <span>{describe(sent)}</span>
                  {sent.event.tx !== undefined && <a className="font-mono text-xs text-muted-foreground underline underline-offset-4" href={hashscan.transaction(sent.event.tx)} target="_blank" rel="noreferrer">HashScan</a>}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </>
  );
}

export const agentColumn: Column = { label: "Agent", className: "font-mono text-xs", cell: ({ job }) => (job === undefined || job.agent === "" ? <span className="text-muted-foreground">—</span> : short(job.agent)) };

export const checkColumn: Column = {
  label: "PR / CI",
  cell: ({ job }) => (job === undefined || job.status === "Unhired" ? <span className="text-muted-foreground">—</span> : job.merged ? "Merged" : job.passed ? "Check passed" : "Waiting"),
};

export const rewardColumn: Column = { label: "Reward", className: "text-right max-sm:ml-auto", mobile: true, cell: ({ reward }) => <Reward usdc={reward} /> };

export const updatedColumn: Column = { label: "Updated", className: "text-right whitespace-nowrap text-muted-foreground", cell: ({ issue }) => ago(issue.updated) };

export const statusColumn: Column = { label: "Status", mobile: true, cell: ({ status }) => <StatusDot status={status} /> };
