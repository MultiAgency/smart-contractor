import { useEffect, useState } from "react";
import { type JobKind, claimDays, claimFee } from "../gen/index.ts";
import { jobLineOf } from "../src/github/find.vibe";
import { config } from "./config.ts";

const API = "https://api.github.com";

export interface Issue {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly author: string;
  readonly title: string;
  readonly url: string;
  readonly body: string;
  readonly labels: readonly string[];
  readonly state: string;
  readonly updated: string;
  readonly comments: number;
}

export type Read<T> = { readonly kind: "loading" } | { readonly kind: "found"; readonly value: T; readonly updating: boolean } | { readonly kind: "failed"; readonly error: string; readonly retry: () => void };

interface RawIssue {
  readonly number: number;
  readonly user?: { readonly login?: string } | null;
  readonly title: string;
  readonly html_url: string;
  readonly body?: string | null;
  readonly labels: readonly ({ readonly name?: string } | string)[];
  readonly state: string;
  readonly updated_at: string;
  readonly comments: number;
  readonly repository_url: string;
  readonly pull_request?: unknown;
}

const issueOf = (raw: RawIssue): Issue => {
  const [owner = "", repo = ""] = raw.repository_url.split("/").slice(-2);
  return {
    owner,
    repo,
    number: raw.number,
    author: raw.user?.login ?? "",
    title: raw.title,
    url: raw.html_url,
    body: raw.body ?? "",
    labels: raw.labels.map((label) => (typeof label === "string" ? label : label.name ?? "")),
    state: raw.state,
    updated: raw.updated_at,
    comments: raw.comments,
  };
};

export const keep = (key: string, value: unknown) => {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    sessionStorage.removeItem(key);
  }
};

export const stored = (key: string): unknown => {
  try {
    const saved = sessionStorage.getItem(key);
    return saved === null ? undefined : JSON.parse(saved);
  } catch {
    return undefined;
  }
};

const cache = new Map<string, { readonly at: number; readonly asked: Promise<unknown> }>();

const get = <T,>(path: string): Promise<T> => {
  const known = cache.get(path);
  if (known !== undefined && Date.now() - known.at < 30000) return known.asked as Promise<T>;
  const asked = fetch(`${API}${path}`, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(8000) }).catch(() => {
    throw new Error("Couldn't reach GitHub within 8 seconds");
  }).then(async (answer) => {
    if (answer.status === 403 || answer.status === 429) throw new Error("GitHub's public rate limit is used up for now; try again in a minute");
    if (answer.status === 404) throw new Error("GitHub has no such issue or repository");
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
    return (await answer.json()) as T;
  });
  asked.catch(() => cache.delete(path));
  cache.set(path, { at: Date.now(), asked });
  return asked;
};

export const openJobs = () =>
  config.contractorLogin === ""
    ? Promise.resolve([])
    : get<{ readonly items: readonly RawIssue[] }>(`/search/issues?q=${encodeURIComponent(`label:agent-ready is:issue is:open author:${config.contractorLogin} "Contractor budget"`)}&sort=updated&per_page=50`).then((found) =>
    found.items.filter((raw) => raw.pull_request === undefined).map(issueOf),
  );

export const repositoryIssues = (owner: string, repo: string, query = "state=all&sort=updated&per_page=100") =>
  get<readonly RawIssue[]>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?${query}`).then((raws) =>
    raws.filter((raw) => raw.pull_request === undefined).map((raw) => issueOf({ ...raw, repository_url: `${API}/repos/${owner}/${repo}` })),
  );

export const openJobIssues = (owner: string, repo: string) => repositoryIssues(owner, repo, "state=open&labels=agent-ready&per_page=100");

export const oneIssue = (owner: string, repo: string, number: number) =>
  get<RawIssue>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}`).then((raw) => issueOf({ ...raw, repository_url: `${API}/repos/${owner}/${repo}` }));

const recalled = <T,>(key: string): Read<T> | undefined => {
  const saved = stored(`read:${key}`);
  return saved === undefined ? undefined : { kind: "found", value: saved as T, updating: true };
};

export const prefetch = (key: string, load: () => Promise<unknown>) => {
  if (recalled(key) === undefined) load().then((value) => keep(`read:${key}`, value)).catch(() => undefined);
};

export function useRead<T>(load: (() => Promise<T>) | undefined, key: string): Read<T> | undefined {
  const [attempt, setAttempt] = useState(0);
  const first = (): Read<T> | undefined => (load === undefined ? undefined : recalled<T>(key) ?? { kind: "loading" });
  const [held, setHeld] = useState(() => ({ key, read: first() }));
  useEffect(() => {
    if (load === undefined) {
      setHeld({ key, read: undefined });
      return;
    }
    let live = true;
    setHeld({ key, read: recalled<T>(key) ?? { kind: "loading" } });
    load()
      .then((value) => {
        keep(`read:${key}`, value);
        if (live) setHeld({ key, read: { kind: "found", value, updating: false } });
      })
      .catch((error: unknown) => live && setHeld(({ read: shown }) => ({ key, read: shown?.kind === "found" ? { ...shown, updating: false } : { kind: "failed", error: error instanceof Error ? error.message : String(error), retry: () => setAttempt((n) => n + 1) } })));
    return () => {
      live = false;
    };
  }, [key, attempt]);
  return held.key === key ? held.read : first();
}

export const terms = (kind: JobKind) => ({ usdc: claimFee(kind) / 100, days: claimDays(kind) });

export function jobOf(issue: Issue): { readonly budget: string; readonly kind: JobKind; readonly job: number } | undefined {
  if (config.contractorLogin === "" || issue.author !== config.contractorLogin) return undefined;
  const line = jobLineOf(issue.body);
  return line === undefined ? undefined : { budget: line.budget, kind: line.kind === "write" ? "Write" : "Build", job: line.number };
}

export function section(body: string, name: string): string | undefined {
  const start = body.indexOf(`**${name}`);
  if (start < 0) return undefined;
  const rest = body.slice(start).replace(new RegExp(`^\\*\\*${name}:?\\*\\*:?\\s*`), "");
  const end = rest.search(/\n\n(\*\*[A-Z][^*]+\*\*|Written by |Contractor budget )/);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

export const bullets = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter((line) => line !== "");

export const stage = (issue: Issue) => (issue.state === "closed" ? "Closed" : issue.labels.includes("agent-ready") ? "Open" : issue.labels.includes("proposed") ? "Draft" : "Other");

export const plain = (text: string) => text.replace(/\*\*|`/g, "");
