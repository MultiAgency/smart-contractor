import { useEffect, useState } from "react";
import { type PostedIssue as Issue, isOpenJob } from "../src/github/issues.ts";

export type { Issue };

export type Read<T> = { readonly kind: "loading" } | { readonly kind: "found"; readonly value: T } | { readonly kind: "failed"; readonly error: string; readonly retry: () => void };

const cache = new Map<string, Promise<unknown>>();

const get = <T,>(path: string): Promise<T> => {
  const known = cache.get(path);
  if (known !== undefined) return known as Promise<T>;
  const asked = fetch(path, { credentials: "same-origin", signal: AbortSignal.timeout(8000) }).catch(() => {
    throw new Error("Couldn't reach the Contractor within 8 seconds");
  }).then(async (answer) => {
    const body = (await answer.json().catch(() => undefined)) as (T & { readonly error?: string }) | undefined;
    if (answer.status === 404) throw new Error(body?.error ?? "No such issue or repository");
    if (!answer.ok || body == null) throw new Error("Couldn’t load issues from GitHub. Try again.");
    return body;
  }).finally(() => cache.delete(path));
  cache.set(path, asked);
  return asked;
};

const repositoryPath = (owner: string, repo: string) => `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`;

const issueList = (rows: readonly Issue[]): readonly Issue[] => {
  if (!Array.isArray(rows)) throw new Error("Couldn’t load issues from GitHub. Try again.");
  return rows as readonly Issue[];
};

export const openJobs = () => get<{ readonly jobs: readonly Issue[] }>("/api/github/jobs").then(({ jobs }) => issueList(jobs));

export const repositoryIssues = (owner: string, repo: string) => get<{ readonly issues: readonly Issue[] }>(repositoryPath(owner, repo)).then(({ issues }) => issueList(issues));

export const approvedJob = (issue: Issue) => isOpenJob(issue) && issue.jobs.length > 0;

export const oneIssue = (owner: string, repo: string, number: number) => get<Issue>(`${repositoryPath(owner, repo)}/${number}`);

export function useRead<T>(load: (() => Promise<T>) | undefined, key: string): Read<T> | undefined {
  const [attempt, setAttempt] = useState(0);
  const first = (): Read<T> | undefined => (load === undefined ? undefined : { kind: "loading" });
  const [held, setHeld] = useState(() => ({ key, read: first() }));
  useEffect(() => {
    if (load === undefined) {
      setHeld({ key, read: undefined });
      return;
    }
    let live = true;
    setHeld({ key, read: { kind: "loading" } });
    load()
      .then((value) => live && setHeld({ key, read: { kind: "found", value } }))
      .catch((error: unknown) => live && setHeld({ key, read: { kind: "failed", error: error instanceof Error ? error.message : String(error), retry: () => setAttempt((n) => n + 1) } }));
    return () => {
      live = false;
    };
  }, [key, attempt]);
  return held.key === key ? held.read : first();
}

export function section(body: string, name: string): string | undefined {
  const start = body.indexOf(`**${name}`);
  if (start < 0) return undefined;
  const rest = body.slice(start).replace(new RegExp(`^\\*\\*${name}:?\\*\\*:?\\s*`), "");
  const end = rest.search(/\n\n(\*\*[A-Z][^*]+\*\*|Written by |Contractor budget )/);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

export const writtenUp = (issue: Issue) => issue.writeUp ?? issue.body;

export const bullets = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter((line) => line !== "");

export const keyedLines = (lines: readonly string[]) => {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const count = (seen.get(line) ?? 0) + 1;
    seen.set(line, count);
    return { line, key: `${count}:${line}` };
  });
};

export const plain = (text: string) => text.replace(/\*\*|`/g, "");
