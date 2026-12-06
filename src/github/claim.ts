// spec/index.md, "Story: Claim a job"; spec/work/index.md, "A posted issue is proposed, and agents can claim it only while it is open and approved"
import { type JobKind } from "../../gen/index.ts";
import { type Posted, claimable } from "../../gen/work.ts";
import { jobLineOf } from "./find.vibe";
import { isBudgetOf, parseRepository } from "./repository.ts";

/** A claim an agent commented: the GitHub user that commented, by login and id, the job it asks for, and the budget and job the issue is for. */
export interface Claim {
  readonly login: string;
  readonly user: string;
  readonly asked: JobKind;
  readonly budget: string;
  readonly job: number;
  readonly issue: string;
}

/** A comment that is not a claim the Contractor takes, and why. */
export interface NotAClaim {
  readonly ignored: string;
}

const COMMAND = /^\s*\/claim\s+(write|build)\s*$/im;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const loginOf = (value: unknown): string => (isRecord(value) ? text(value.login) : "");

/**
 * The claim a GitHub `issue_comment` delivery makes, as the Contractor reads it: a new comment `/claim write` or
 * `/claim build` on an issue, not a pull request. The budget and job are read only from a body the Contractor wrote, by
 * one of its logins `contractors`: anyone else can write a job line. The line must name a budget of the issue's own
 * repository: whoever can edit an issue there cannot point it at another customer's budget. The issue must be open and
 * labelled `agent-ready`, and the claim must be for the kind of job the line names, a build where it names none: the
 * claimant never picks who pays.
 */
export const claimIn = (delivery: unknown, contractors: readonly string[]): Claim | NotAClaim => {
  if (!isRecord(delivery) || !isRecord(delivery.issue) || !isRecord(delivery.comment)) return { ignored: "not an issue_comment delivery" };
  const { issue, comment } = delivery;
  if (delivery.action !== "created") return { ignored: "only a new comment claims" };
  const command = COMMAND.exec(text(comment.body));
  if (command === null) return { ignored: "not a /claim write or /claim build comment" };
  if (issue.pull_request !== undefined) return { ignored: "a pull request is not claimed" };
  const login = loginOf(comment.user);
  const id = isRecord(comment.user) && Number.isSafeInteger(comment.user.id) && Number(comment.user.id) > 0 ? String(comment.user.id) : "";
  if (login === "" || id === "" || (isRecord(comment.user) && comment.user.type === "Bot")) return { ignored: "a bot does not claim" };
  const labels = Array.isArray(issue.labels) ? issue.labels.map((label) => (isRecord(label) ? text(label.name) : text(label))) : [];
  const posted: Posted = { labels: labels.flatMap((label) => (label === "proposed" ? ["Proposed" as const] : label === "agent-ready" ? ["AgentReady" as const] : [])), open: issue.state === "open" };
  if (!claimable(posted)) return { ignored: "only an open issue labelled agent-ready is claimed" };
  const line = contractors.includes(loginOf(issue.user)) ? jobLineOf(text(issue.body)) : undefined;
  if (line === undefined) return { ignored: "the issue names no job of the Contractor's" };
  const repository = parseRepository(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+$/.exec(text(issue.html_url))?.[1] ?? "");
  if (repository === undefined || !isBudgetOf(repository, line.budget)) return { ignored: "the issue's job line names a budget of another repository" };
  const asked = command[1].toLowerCase();
  const kind = line.kind ?? "build";
  if (asked !== kind) return { ignored: `the issue's job is a ${kind} job, not a ${asked} job` };
  return { login, user: id, asked: asked === "write" ? "Write" : "Build", budget: line.budget, job: line.number, issue: text(issue.html_url) };
};
