import type { JobKind } from "../gen/index.ts";
import { type Job, cents } from "./books.ts";
import { type Issue, jobOf, terms } from "./github.ts";

export type Status = "Draft" | "Open" | "In review" | "Paid" | "Closed";

export const statuses: readonly Status[] = ["Draft", "In review", "Open", "Paid", "Closed"];

export interface Work {
  readonly issue: Issue;
  readonly kind: JobKind | undefined;
  readonly number: number | undefined;
  readonly job: Job | undefined;
  readonly reward: number | undefined;
  readonly status: Status;
  readonly claimable: boolean;
}

export function workOf(issue: Issue, books?: { readonly id: string; readonly jobs: Readonly<Record<string, Job>> }): Work {
  const line = jobOf(issue, books?.id);
  const job = line === undefined || books === undefined || line.budget !== books.id ? undefined : books.jobs[String(line.job)];
  const status: Status =
    job?.status === "Paid" ? "Paid"
    : job?.status === "Committed" ? "In review"
    : issue.state === "closed" ? "Closed"
    : issue.labels.includes("agent-ready") ? "Open"
    : "Draft";
  const reward = job !== undefined && job.fee > 0 ? cents(job.fee) : line === undefined ? undefined : terms(line.kind).usdc;
  return { issue, kind: line?.kind, number: line?.job, job, reward, status, claimable: line?.claimable === true };
}

export const byUrgency = (a: Work, b: Work) => statuses.indexOf(a.status) - statuses.indexOf(b.status) || b.issue.updated.localeCompare(a.issue.updated);

export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  if (minutes < 60 * 24 * 30) return `${Math.round(minutes / 1440)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export const claimCommand = (issue: Issue, kind: JobKind) => `gh issue comment ${issue.number} --repo ${issue.owner}/${issue.repo} --body "/claim ${kind.toLowerCase()}"`;
