// spec/index.md, "Story: Claim a job"; spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"; spec/work/index.md, "A posted issue is proposed, and agents can claim it only while it is open and approved"
import { type JobKind, type JobPost } from "../../gen/index.ts";
import { type Posted, claimable } from "../../gen/work.ts";
import { checksLineOf } from "./criteria.vibe";
import { jobLineOf } from "./find.vibe";
import { isBudgetOf, parseRepository } from "./repository.ts";

/** Who commented `/claim`, by login and id, and where: the issue, by the id of its repository and its number. */
export interface Claimant {
  readonly login: string;
  readonly user: string;
  readonly repository: number;
  readonly issue: number;
}

/** A claim an agent commented: the claimant, the kind of job it asks for, and the issue's link. */
export interface Claim extends Claimant {
  readonly asked: JobKind;
  readonly link: string;
}

/** A comment that is not a claim the Contractor takes, and why; `from`, the claimant, when a person commented `/claim` and is owed the answer. */
export interface NotAClaim {
  readonly ignored: string;
  readonly from?: Claimant;
}

/** A job the Contractor posted, as it wrote it: the issue by number and node, the budget, number and kind its job line named, and the checks its criteria are, as JSON. */
export interface Posting extends JobPost {
  readonly content: string;
  readonly checks: string;
}

const COMMAND = /^\s*\/claim\s+(write|build)\s*$/im;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const loginOf = (value: unknown): string => (isRecord(value) ? text(value.login).toLowerCase() : "");

/**
 * The job a GitHub delivery shows the Contractor posting: a new issue one of its logins `contractors` opened, or a new
 * comment one of them wrote on an issue, not a pull request, ending in a job line for a budget of the issue's own
 * repository. Only text as its author first wrote it is read: an edit is anyone's who can edit the issue.
 */
export const postedIn = (delivery: unknown, contractors: readonly string[]): Posting | undefined => {
  if (!isRecord(delivery) || !isRecord(delivery.issue) || delivery.issue.pull_request !== undefined) return undefined;
  const { issue, comment } = delivery;
  const written = delivery.action === "created" && isRecord(comment) ? comment : delivery.action === "opened" && comment === undefined ? issue : undefined;
  if (written === undefined || !contractors.map((login) => login.toLowerCase()).includes(loginOf(written.user))) return undefined;
  const line = jobLineOf(text(written.body));
  const repository = parseRepository(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+$/.exec(text(issue.html_url))?.[1] ?? "");
  const number = Number(issue.number);
  if (line === undefined || repository === undefined || !isBudgetOf(repository, line.budget) || !Number.isSafeInteger(number) || number <= 0) return undefined;
  return { issue: number, content: text(issue.node_id), budget: line.budget, job: line.number, kind: line.kind === "write" ? "Write" : "Build", checks: checksLineOf(text(written.body)) };
};

/**
 * The claim a GitHub `issue_comment` delivery makes, as the Contractor reads it: a new comment `/claim write` or
 * `/claim build` on an open issue labelled `agent-ready`, not a pull request, by a person. Which job it takes is never
 * read from the issue's text, which anyone who can edit the issue can rewrite: only from what the Contractor recorded
 * posting on it.
 */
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
  return { ...from, asked: command[1].toLowerCase() === "write" ? "Write" : "Build", link: text(issue.html_url) };
};
