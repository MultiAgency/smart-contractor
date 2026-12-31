import type { JobKind } from "../gen/index.ts";
import { type Job, type JobsByBudget, type ShownJob, cents } from "./books.ts";
import { parseRepository } from "./contractor.ts";
import type { Issue } from "./github.ts";

export type Status = "Draft" | "On hold" | "Open" | "In review" | "Paid" | "Closed";

export const statuses: readonly Status[] = ["Draft", "In review", "Open", "On hold", "Paid", "Closed"];

export interface Work {
  readonly key: string;
  readonly issue: Issue;
  readonly kind: JobKind | undefined;
  readonly budget: string | undefined;
  readonly number: number | undefined;
  readonly job: Job | undefined;
  readonly standing?: ShownJob;
  readonly reward: number | undefined;
  readonly status: Status;
  readonly claimable: boolean;
  readonly offer: Issue["jobs"][number]["offer"];
}

type Posting = Issue["jobs"][number];

export const offersOf = (issue: Issue) => issue.jobs.filter((line): line is Required<Posting> => line.claimable && line.offer !== undefined);

const latest = (posts: readonly Posting[]) => posts.reduce<Posting | undefined>((last, post) => (last === undefined || post.budget > last.budget ? post : last), undefined);

export function workOf(issue: Issue, jobs: JobsByBudget = {}, selected?: Posting, standing?: ShownJob): Work {
  const line = selected ?? latest(issue.jobs);
  const job = line && jobs[line.budget]?.[String(line.job)];
  const status: Status =
    job?.status === "Paid" ? "Paid"
    : job?.status === "Committed" ? "In review"
    : job?.status === "Expired" || issue.state === "closed" ? "Closed"
    : issue.labels.includes("agent-ready") ? (line === undefined || line.claimable ? "Open" : "On hold")
    : "Draft";
  const offer = issue.state === "open" && line?.claimable && (job === undefined || job.status === "Unhired") ? line.offer : undefined;
  const reward = job !== undefined && job.fee > 0 ? cents(job.fee) : offer && cents(offer.fee);
  const key = line === undefined ? issue.url : `${issue.url}/${line.budget}/${line.job}`;
  return { key, issue, standing, kind: standing?.kind ?? line?.kind, budget: line?.budget, number: job === undefined ? undefined : line?.job, job, reward, status, claimable: offer !== undefined, offer };
}

// spec/index.md, "Story: See where each job stands"
export function issueWork(issues: readonly Issue[], jobs: JobsByBudget, history: readonly ShownJob[]): Work[] {
  const byIssue = new Map<string, ShownJob[]>();
  for (const row of history) {
    const key = row.issue.toLowerCase();
    const rows = byIssue.get(key) ?? [];
    rows.push(row);
    byIssue.set(key, rows);
  }
  return issues.flatMap((issue) => {
    const rows = byIssue.get(issue.url.toLowerCase()) ?? [];
    if (rows.length === 0 && !issue.labels.some((label) => label === "proposed" || label === "agent-ready")) return [];
    const postings = new Map(issue.jobs.map((post) => [`${post.budget}/${post.job}`, post]));
    const result = rows.map((row) => {
      const key = `${row.budget}/${row.job}`;
      const line = postings.get(key) ?? { budget: row.budget, job: row.job, kind: row.kind, claimable: false };
      postings.delete(key);
      return workOf(issue, jobs, line, row);
    });
    for (const line of postings.values()) result.push(workOf(issue, jobs, line));
    return result.length === 0 ? [workOf(issue, jobs)] : result;
  }).sort(byUrgency);
}

// spec/index.md, "Story: Claim a job"
export function jobPath(input: string): string | undefined {
  const target = input.trim().replace(/^(https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+\/?)(?:\?[^#\s]*)?(?:#issue(?:comment)?-\d+)?$/i, "$1");
  const parts = /^(?:https:\/\/github\.com\/)?([^/]+\/[^/]+)\/(?:issues\/)?([1-9]\d*)\/?$/i.exec(target);
  if (parts === null || !Number.isSafeInteger(Number(parts[2]))) return undefined;
  const repo = parseRepository(parts[1]);
  return repo === undefined ? undefined : `/jobs/${repo.owner}/${repo.name}/${parts[2]}`;
}

export const openWork = (issue: Issue) => offersOf(issue).map((line) => workOf(issue, undefined, line));

export const dueDate = (due: string) => new Date(due).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

export const isDraft = (issue: Issue) => issue.state === "open" && issue.labels.includes("proposed") && !issue.labels.includes("agent-ready");

export const onHold = "Agents can’t claim this now. Its budget may not be funded or may have run out, or its week may be over.";

export const byUrgency = (a: Work, b: Work) => statuses.indexOf(a.status) - statuses.indexOf(b.status) || b.issue.updated.localeCompare(a.issue.updated);

export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  if (minutes < 60 * 24 * 30) return `${Math.round(minutes / 1440)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export const claimCommand = (issue: Issue, kind: JobKind) => `gh issue comment ${issue.number} --repo ${issue.owner}/${issue.repo} --body "/claim ${kind.toLowerCase()}"`;
