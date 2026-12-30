// spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App"
import type { JobKind, JobPost } from "../../gen/index.ts";

export interface Issue {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly author: string;
  readonly title: string;
  readonly url: string;
  readonly body: string;
  readonly writeUp?: string;
  readonly labels: readonly string[];
  readonly state: string;
  readonly updated: string;
  readonly comments: number;
}

export interface Offer {
  readonly kind: JobKind;
  readonly fee: number;
  readonly due: string;
}

export interface PostedIssue extends Issue {
  readonly jobs: readonly (Omit<JobPost, "issue"> & { readonly claimable: boolean; readonly offer?: Offer })[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const REPOSITORY_URL = /\/repos\/([^/]+)\/([^/]+)$/;

export const issueOf = (raw: unknown): Issue | undefined => {
  if (!isRecord(raw) || raw.pull_request !== undefined || typeof raw.repository_url !== "string") return undefined;
  const { number, title, html_url: url, state, updated_at: updated, comments, labels } = raw;
  const [, owner, repo] = REPOSITORY_URL.exec(raw.repository_url) ?? [];
  if (owner === undefined || repo === undefined || !Number.isSafeInteger(number) || typeof title !== "string" || typeof url !== "string") return undefined;
  if (typeof state !== "string" || typeof updated !== "string" || !Number.isSafeInteger(comments) || !Array.isArray(labels)) return undefined;
  return {
    owner,
    repo,
    number: number as number,
    author: isRecord(raw.user) && typeof raw.user.login === "string" ? raw.user.login : "",
    title,
    url,
    body: typeof raw.body === "string" ? raw.body : "",
    labels: labels.map((label: unknown) => (typeof label === "string" ? label : isRecord(label) && typeof label.name === "string" ? label.name : "")),
    state,
    updated,
    comments: comments as number,
  };
};

export const isOpenJob = (issue: Issue): boolean => issue.state === "open" && issue.labels.includes("agent-ready");
