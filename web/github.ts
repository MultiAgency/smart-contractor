import { useEffect, useState } from "react";
import { type JobKind, claimDays, claimFee } from "../gen/index.ts";
import { jobLineOf } from "../src/github/find.vibe";
import { type Issue, isOpenJob } from "../src/github/issues.ts";
import { config } from "./config.ts";

export type { Issue };

export type Read<T> = { readonly kind: "loading" } | { readonly kind: "found"; readonly value: T; readonly updating: boolean } | { readonly kind: "failed"; readonly error: string; readonly retry: () => void };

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
  const asked = fetch(path, { credentials: "same-origin", signal: AbortSignal.timeout(8000) }).catch(() => {
    throw new Error("Couldn't reach the Contractor within 8 seconds");
  }).then(async (answer) => {
    const body = (await answer.json().catch(() => undefined)) as (T & { readonly error?: string }) | undefined;
    if (answer.status === 404) throw new Error(body?.error ?? "No such issue or repository");
    if (!answer.ok || body === undefined) throw new Error("Couldn't read GitHub just now; try again in a minute");
    return body;
  });
  asked.catch(() => cache.delete(path));
  cache.set(path, { at: Date.now(), asked });
  return asked;
};

const repositoryPath = (owner: string, repo: string) => `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`;

export const openJobs = () =>
  config.contractorLogin === "" ? Promise.resolve([]) : get<{ readonly jobs: readonly Issue[] }>("/api/github/jobs").then(({ jobs }) => jobs);

export const repositoryIssues = (owner: string, repo: string) => get<{ readonly issues: readonly Issue[] }>(repositoryPath(owner, repo)).then(({ issues }) => issues);

export const openJobIssues = (owner: string, repo: string) => repositoryIssues(owner, repo).then((issues) => issues.filter(isOpenJob));

export const oneIssue = (owner: string, repo: string, number: number) => get<Issue>(`${repositoryPath(owner, repo)}/${number}`);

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

export const keyedLines = (lines: readonly string[]) => {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const count = (seen.get(line) ?? 0) + 1;
    seen.set(line, count);
    return { line, key: `${count}:${line}` };
  });
};

export const stage = (issue: Issue) => (issue.state === "closed" ? "Closed" : issue.labels.includes("agent-ready") ? "Open" : issue.labels.includes("proposed") ? "Draft" : "Other");

export const plain = (text: string) => text.replace(/\*\*|`/g, "");
