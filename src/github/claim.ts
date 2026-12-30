// spec/index.md, "Story: Claim a job"; spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"; spec/work/index.md, "A posted issue is proposed, and agents can claim it only while it is open and approved"
import { type JobKind, type JobPost } from "../../gen/index.ts";
import { type Posted, claimable } from "../../gen/work.ts";
import { jobLineOf } from "./find.vibe";
import { isBudgetOf, parseRepository } from "./repository.ts";

export interface Claimant {
  readonly login: string;
  readonly user: string;
  readonly repository: number;
  readonly issue: number;
}

export interface Stated {
  readonly account: string;
  readonly signature: string;
  readonly at: number;
}

export interface Claim extends Claimant {
  readonly asked: JobKind;
  readonly link: string;
  readonly stated?: Stated;
}

export interface NotAClaim {
  readonly ignored: string;
  readonly from?: Claimant;
}

export interface Posting extends JobPost {
  readonly content: string;
}

const COMMAND = /^\s*\/claim\s+(write|build)(?:\s+(0x[0-9a-f]{40})\s+(0x[0-9a-f]{130}))?\s*$/im;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

export interface Contractor {
  readonly id: number;
  readonly login: string;
}

/** @throws {never} */
export const wrote = (contractors: readonly Contractor[], user: unknown): boolean => isRecord(user) && contractors.some(({ id }) => id === user.id);

export const postedIn = (delivery: unknown, contractors: readonly Contractor[]): Posting | undefined => {
  if (!isRecord(delivery) || !isRecord(delivery.issue) || delivery.issue.pull_request !== undefined) return undefined;
  const { issue, comment } = delivery;
  const written = delivery.action === "created" && isRecord(comment) ? comment : delivery.action === "opened" && comment === undefined ? issue : undefined;
  if (written === undefined || !wrote(contractors, written.user)) return undefined;
  const line = jobLineOf(text(written.body));
  const repository = parseRepository(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+$/.exec(text(issue.html_url))?.[1] ?? "");
  const number = Number(issue.number);
  if (line === undefined || repository === undefined || !isBudgetOf(repository, line.budget) || !Number.isSafeInteger(number) || number <= 0) return undefined;
  return { issue: number, content: text(issue.node_id), budget: line.budget, job: line.number, kind: line.kind === "write" ? "Write" : "Build" };
};

// spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App"
export const writeUpIn = (comments: readonly unknown[], contractors: readonly Contractor[]): string | undefined =>
  comments.filter(isRecord).filter(({ user }) => wrote(contractors, user)).map(({ body }) => text(body)).findLast((body) => jobLineOf(body) !== undefined);

export const claimIn = (delivery: unknown): Claim | NotAClaim => {
  if (!isRecord(delivery) || !isRecord(delivery.issue) || !isRecord(delivery.comment)) return { ignored: "not an issue_comment delivery" };
  const { issue, comment } = delivery;
  if (delivery.action !== "created") return { ignored: "only a new comment claims" };
  const command = COMMAND.exec(text(comment.body));
  if (command === null) return { ignored: "not a /claim write or /claim build comment" };
  const login = isRecord(comment.user) ? text(comment.user.login) : "";
  const user = isRecord(comment.user) && Number.isSafeInteger(comment.user.id) && Number(comment.user.id) > 0 ? String(comment.user.id) : "";
  if (login === "" || user === "" || (isRecord(comment.user) && comment.user.type === "Bot")) return { ignored: "a bot does not claim" };
  const number = Number(issue.number);
  const repository = isRecord(delivery.repository) ? Number(delivery.repository.id) : NaN;
  if (!Number.isSafeInteger(number) || number <= 0 || !Number.isSafeInteger(repository) || repository <= 0) return { ignored: "not an issue_comment delivery" };
  const from: Claimant = { login, user, repository, issue: number };
  if (issue.pull_request !== undefined) return { ignored: "a pull request is not claimed: comment /claim on the issue it closes", from };
  const labels = Array.isArray(issue.labels) ? issue.labels.map((label) => (isRecord(label) ? text(label.name) : text(label))) : [];
  const posted: Posted = { labels: labels.flatMap((label) => (label === "proposed" ? ["Proposed" as const] : label === "agent-ready" ? ["AgentReady" as const] : [])), open: issue.state === "open" };
  if (!claimable(posted)) return { ignored: "only an open issue labelled agent-ready is claimed", from };
  const at = Date.parse(text(comment.created_at));
  const stated = command[2] !== undefined && command[3] !== undefined && Number.isFinite(at) ? { account: command[2].toLowerCase(), signature: command[3], at } : undefined;
  return { ...from, asked: command[1].toLowerCase() === "write" ? "Write" : "Build", link: text(issue.html_url), ...(stated === undefined ? {} : { stated }) };
};
