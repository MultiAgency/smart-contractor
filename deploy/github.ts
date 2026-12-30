import { type MergeEvidence, parseEvidence } from "../src/chain/calls.ts";
import type { Contractor } from "../src/github/claim.ts";
import { type Issue, issueOf } from "../src/github/issues.ts";
import { appJwt } from "../src/github/app-jwt.ts";
import { escape, page } from "./page.ts";

export interface GitHubEnv {
  readonly GITHUB_APP_ID: string;
  readonly GITHUB_APP_SLUG: string;
  readonly GITHUB_APP_USER_ID: string;
  readonly GITHUB_WEBHOOK_SECRET?: string;
  readonly GITHUB_APP_PRIVATE_KEY?: string;
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly SESSION_SECRET: string;
  readonly GITHUB_WEB?: string;
  readonly GITHUB_API?: string;
  readonly CONTRACTOR_LOGIN?: string;
  readonly CONTRACTOR_ID?: string;
}

export const contractors = (env: Pick<GitHubEnv, "GITHUB_APP_SLUG" | "GITHUB_APP_USER_ID" | "CONTRACTOR_LOGIN" | "CONTRACTOR_ID">): Contractor[] =>
  [
    { id: Number(env.GITHUB_APP_USER_ID), login: `${env.GITHUB_APP_SLUG}[bot]` },
    ...(env.CONTRACTOR_LOGIN && env.CONTRACTOR_ID ? [{ id: Number(env.CONTRACTOR_ID), login: env.CONTRACTOR_LOGIN }] : []),
  ].filter(({ id }, at, all) => Number.isSafeInteger(id) && id > 0 && all.findIndex((other) => other.id === id) === at);

const WEB = "https://github.com";
const API = "https://api.github.com";

const encoder = new TextEncoder();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

const hmacKey = (secret: string, usage: "sign" | "verify"): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

const request = (url: string, token: string, method: "GET" | "POST" = "GET"): Promise<Response> =>
  fetch(url, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "user-agent": "smart-contractor",
      "x-github-api-version": "2022-11-28",
    },
  });

const api = (env: Pick<GitHubEnv, "GITHUB_API">, path: string, token: string, method: "GET" | "POST" = "GET"): Promise<Response> =>
  request(`${env.GITHUB_API ?? API}${path}`, token, method);

const NEXT = /<([^>]+)>;\s*rel="next"/;

async function* pages(env: Pick<GitHubEnv, "GITHUB_API">, path: string, token: string, key?: string) {
  const root = env.GITHUB_API ?? API;
  for (let next: string | undefined = `${root}${path}`; next !== undefined; ) {
    const response = await request(next, token);
    const body: unknown = await response.json().catch(() => undefined);
    const page = key === undefined ? body : isRecord(body) ? body[key] : undefined;
    if (!response.ok || !Array.isArray(page)) {
      yield undefined;
      return;
    }
    yield page as unknown[];
    next = NEXT.exec(response.headers.get("link") ?? "")?.[1];
    if (next !== undefined && !next.startsWith(`${root}/`)) {
      yield undefined;
      return;
    }
  }
}

const listing = async (env: Pick<GitHubEnv, "GITHUB_API">, path: string, token: string, key?: string): Promise<unknown[] | undefined> => {
  const entries: unknown[] = [];
  for await (const page of pages(env, path, token, key)) {
    if (page === undefined) return undefined;
    entries.push(...page);
  }
  return entries;
};

export const MAX_WEBHOOK_BYTES = 4_194_304;
const SIGNATURE = /^sha256=([0-9a-f]{64})$/;
const SLUG = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

export interface Repository {
  readonly id: number;
  readonly fullName: string;
  readonly private: boolean;
}

export type Change =
  | { readonly kind: "installed"; readonly installation: number; readonly account: string; readonly repositories: readonly Repository[] }
  | { readonly kind: "uninstalled"; readonly installation: number }
  | { readonly kind: "suspended"; readonly installation: number; readonly suspended: boolean }
  | { readonly kind: "granted"; readonly installation: number; readonly account: string; readonly repositories: readonly Repository[] }
  | { readonly kind: "revoked"; readonly installation: number; readonly repositories: readonly Repository[] }
  | { readonly kind: "moved"; readonly repository: Repository }
  | { readonly kind: "deleted"; readonly repository: number };

export interface Closed {
  readonly installation: number;
  readonly repository: Repository;
  readonly number: number;
  readonly merged: boolean;
  readonly intoDefaultBranch: boolean;
  readonly author: number | undefined;
  readonly mergedBy: number | undefined;
  readonly head: string;
  readonly base: string;
  readonly evidence: MergeEvidence | undefined;
}

export interface Checked {
  readonly installation: number;
  readonly repository: Repository;
  readonly sha: string;
}

export interface Commented {
  readonly installation: number;
  readonly repository: Repository;
  readonly issue: number;
  readonly delivery: Record<string, unknown>;
}

export type Delivery =
  | { readonly kind: "change"; readonly change: Change }
  | { readonly kind: "commented"; readonly comment: Commented }
  | { readonly kind: "closed"; readonly pull: Closed }
  | { readonly kind: "checked"; readonly commit: Checked }
  | { readonly kind: "ignored"; readonly event: string };

const hexBytes = (hex: string): Uint8Array<ArrayBuffer> => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

export const signedBy = async (secret: string, body: Uint8Array<ArrayBuffer>, signature: string | null): Promise<boolean> => {
  const hex = SIGNATURE.exec(signature ?? "")?.[1];
  if (hex === undefined) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), hexBytes(hex), body);
};

const repositoriesIn = (value: unknown): Repository[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const repositories = value.flatMap((entry) =>
    isRecord(entry) && Number.isSafeInteger(entry.id) && typeof entry.full_name === "string" && SLUG.test(entry.full_name)
      ? [{ id: entry.id as number, fullName: entry.full_name.toLowerCase(), private: entry.private !== false }]
      : [],
  );
  return repositories.length === value.length ? repositories : undefined;
};

const installationIn = (payload: Record<string, unknown>): { id: number; account: string } | undefined => {
  const { installation } = payload;
  if (!isRecord(installation) || !Number.isSafeInteger(installation.id) || (installation.id as number) <= 0) return undefined;
  const account = isRecord(installation.account) && typeof installation.account.login === "string" ? installation.account.login : "";
  return { id: installation.id as number, account };
};

const MOVES = new Set(["renamed", "transferred", "privatized", "publicized"]);

const repositoryDelivery = (action: string, payload: Record<string, unknown>): Delivery | undefined => {
  if (action !== "deleted" && !MOVES.has(action)) return { kind: "ignored", event: `repository.${action}` };
  const [repository] = repositoriesIn([payload.repository]) ?? [];
  if (repository === undefined) return undefined;
  return action === "deleted"
    ? { kind: "change", change: { kind: "deleted", repository: repository.id } }
    : { kind: "change", change: { kind: "moved", repository } };
};

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const userId = (user: unknown): number | undefined => (isRecord(user) && Number.isSafeInteger(user.id) && (user.id as number) > 0 ? (user.id as number) : undefined);

const checkedIn = (payload: Record<string, unknown>, sha: unknown): Delivery | undefined => {
  const installation = installationIn(payload);
  const [repository] = repositoriesIn([payload.repository]) ?? [];
  if (installation === undefined || repository === undefined || typeof sha !== "string" || !SHA.test(sha)) return undefined;
  return { kind: "checked", commit: { installation: installation.id, repository, sha } };
};

const closedIn = (payload: Record<string, unknown>): Delivery | undefined => {
  const installation = installationIn(payload);
  const [repository] = repositoriesIn([payload.repository]) ?? [];
  const { pull_request: pull, repository: named } = payload;
  if (installation === undefined || repository === undefined || !isRecord(pull) || !isRecord(pull.head) || !isRecord(pull.base)) return undefined;
  const defaultBranch = isRecord(named) ? named.default_branch : undefined;
  const { number, merged, head, base } = { number: pull.number, merged: pull.merged, head: pull.head.sha, base: pull.base.ref };
  if (!Number.isSafeInteger(number) || typeof merged !== "boolean" || typeof head !== "string" || !SHA.test(head)) return undefined;
  if (typeof base !== "string" || base.length === 0 || base.length > 255 || typeof defaultBranch !== "string") return undefined;
  const mergedBy = userId(pull.merged_by);
  if (merged && mergedBy === undefined) return undefined;
  const evidence = merged ? parseEvidence({ pullRequest: pull.html_url, mergeCommit: pull.merge_commit_sha, mergedAt: pull.merged_at }) : undefined;
  if (merged && evidence === undefined) return undefined;
  const intoDefaultBranch = base === defaultBranch;
  return { kind: "closed", pull: { installation: installation.id, repository, number: number as number, merged, intoDefaultBranch, author: userId(pull.user), mergedBy, head, base, evidence } };
};

const commentedIn = (payload: Record<string, unknown>, event: string, action: string): Delivery | undefined => {
  if (payload.action !== action) return { kind: "ignored", event: `${event}.${String(payload.action)}` };
  const installation = installationIn(payload);
  const [repository] = repositoriesIn([payload.repository]) ?? [];
  const issue = isRecord(payload.issue) ? payload.issue.number : undefined;
  if (installation === undefined || repository === undefined || !Number.isSafeInteger(issue) || (issue as number) <= 0) return undefined;
  return { kind: "commented", comment: { installation: installation.id, repository, issue: issue as number, delivery: payload } };
};

export const deliveryOf = (event: string, payload: unknown): Delivery | undefined => {
  if (!["installation", "installation_repositories", "repository", "pull_request", "check_suite", "status", "issue_comment", "issues"].includes(event)) return { kind: "ignored", event };
  if (!isRecord(payload)) return undefined;
  if (event === "status") return checkedIn(payload, payload.sha);
  if (typeof payload.action !== "string") return undefined;
  if (event === "issue_comment") return commentedIn(payload, event, "created");
  if (event === "issues") return commentedIn(payload, event, "opened");
  if (event === "pull_request") return payload.action === "closed" ? closedIn(payload) : { kind: "ignored", event: `${event}.${payload.action}` };
  if (event === "check_suite") {
    if (payload.action !== "completed") return { kind: "ignored", event: `${event}.${payload.action}` };
    return checkedIn(payload, isRecord(payload.check_suite) ? payload.check_suite.head_sha : undefined);
  }
  if (event === "repository") return repositoryDelivery(payload.action, payload);
  const installation = installationIn(payload);
  if (installation === undefined) return undefined;
  const { id, account } = installation;
  if (event === "installation") {
    switch (payload.action) {
      case "created": {
        const repositories = repositoriesIn(payload.repositories ?? []);
        return repositories && { kind: "change", change: { kind: "installed", installation: id, account, repositories } };
      }
      case "deleted":
        return { kind: "change", change: { kind: "uninstalled", installation: id } };
      case "suspend":
      case "unsuspend":
        return { kind: "change", change: { kind: "suspended", installation: id, suspended: payload.action === "suspend" } };
      default:
        return { kind: "ignored", event: `${event}.${payload.action}` };
    }
  }
  const added = repositoriesIn(payload.repositories_added ?? []);
  const removed = repositoriesIn(payload.repositories_removed ?? []);
  if (added === undefined || removed === undefined) return undefined;
  if (payload.action === "added") return { kind: "change", change: { kind: "granted", installation: id, account, repositories: added } };
  if (payload.action === "removed") return { kind: "change", change: { kind: "revoked", installation: id, repositories: removed } };
  return { kind: "ignored", event: `${event}.${payload.action}` };
};

export const slugOf = (owner: string, name: string): string | undefined => {
  const slug = `${owner}/${name}`;
  return SLUG.test(slug) ? slug.toLowerCase() : undefined;
};

export type Minted =
  | { readonly kind: "token"; readonly token: string; readonly expiresAt: string }
  | { readonly kind: "unconfigured" }
  | { readonly kind: "refused"; readonly status: number };

export const installationToken = async (
  env: Pick<GitHubEnv, "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY" | "GITHUB_API">,
  installation: number,
): Promise<Minted> => {
  if (env.GITHUB_APP_PRIVATE_KEY === undefined) return { kind: "unconfigured" };
  const response = await api(env, `/app/installations/${installation}/access_tokens`, await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY), "POST");
  const body: unknown = await response.json().catch(() => undefined);
  if (response.status !== 201 || !isRecord(body) || typeof body.token !== "string" || typeof body.expires_at !== "string") {
    return { kind: "refused", status: response.status };
  }
  return { kind: "token", token: body.token, expiresAt: body.expires_at };
};

const permissionOf = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, user: string): Promise<string | undefined> => {
  const found = await api(env, `/user/${user}`, token);
  if (found.status === 404) return undefined;
  if (!found.ok) throw new Error(`GitHub answered ${found.status} for user ${user}`);
  const { login } = (await found.json()) as { login?: unknown };
  if (typeof login !== "string" || !LOGIN.test(login)) return undefined;
  const asked = await api(env, `/repos/${slug}/collaborators/${login}/permission`, token);
  if (asked.status === 404) return undefined;
  if (!asked.ok) throw new Error(`GitHub answered ${asked.status} for ${login}'s permission on ${slug}`);
  const body: unknown = await asked.json();
  return isRecord(body) && typeof body.permission === "string" && body.permission !== "none" && isRecord(body.user) && String(body.user.id) === user ? body.permission : undefined;
};

const readJson = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, path: string): Promise<unknown> => {
  const answer = await api(env, path, token);
  if (answer.status === 404) return "missing";
  return answer.ok ? answer.json().catch(() => undefined) : undefined;
};

const issueIn = (slug: string, raw: unknown): Issue | undefined => {
  const issue = issueOf(raw);
  return issue && `${issue.owner}/${issue.repo}`.toLowerCase() === slug ? issue : undefined;
};

const issueList = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, query: string, limit?: number): Promise<Issue[] | undefined> => {
  const issues = new Map<number, Issue>();
  for await (const page of pages(env, `/repos/${slug}/issues?${query}&per_page=100`, token)) {
    if (page === undefined) return undefined;
    for (const row of page) {
      const issue = issueIn(slug, row);
      if (issue !== undefined) issues.set(issue.number, issue);
      if (issues.size === limit) return [...issues.values()];
    }
  }
  return [...issues.values()];
};

export const approvedIssues = (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string) => issueList(env, token, slug, "state=open&labels=agent-ready");

export const recentIssues = (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string) => issueList(env, token, slug, "state=all&sort=updated", 100);

export const publicIssue = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, number: number): Promise<Issue | "missing" | undefined> => {
  const raw = await readJson(env, token, `/repos/${slug}/issues/${number}`);
  if (raw === undefined || raw === "missing") return raw;
  const issue = issueIn(slug, raw);
  return issue?.number === number ? issue : "missing";
};

// spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App"
export const issueComments = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, number: number): Promise<unknown[] | undefined> => {
  const comments: unknown[] = [];
  for await (const page of pages(env, `/repos/${slug}/issues/${number}/comments?per_page=100`, token)) {
    if (page === undefined) return undefined;
    comments.push(...page);
  }
  return comments;
};

export const isAdmin = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, user: string): Promise<boolean> =>
  (await permissionOf(env, token, slug, user)) === "admin";

export const canRead = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, user: string): Promise<boolean> =>
  (await permissionOf(env, token, slug, user)) !== undefined;

export interface Listed {
  readonly installation: number;
  readonly account: string;
  readonly suspended: boolean;
  readonly repositories: readonly Repository[] | undefined;
}

export const installationsOf = async (
  env: Pick<GitHubEnv, "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY" | "GITHUB_API">,
): Promise<Listed[] | undefined> => {
  if (env.GITHUB_APP_PRIVATE_KEY === undefined) return undefined;
  const entries = await listing(env, "/app/installations?per_page=100", await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY));
  if (entries === undefined) return undefined;
  const listed: Listed[] = [];
  for (const entry of entries) {
    const found = installationIn({ installation: entry });
    if (found === undefined || !isRecord(entry)) continue;
    const suspended = entry.suspended_at !== null && entry.suspended_at !== undefined;
    const minted = suspended ? undefined : await installationToken(env, found.id);
    const page = minted?.kind === "token" ? await listing(env, "/installation/repositories?per_page=100", minted.token, "repositories") : undefined;
    listed.push({ installation: found.id, account: found.account, suspended, repositories: page && repositoriesIn(page) });
  }
  return listed;
};

export const installUrl = (env: Pick<GitHubEnv, "GITHUB_APP_SLUG">): string => `${WEB}/apps/${env.GITHUB_APP_SLUG}/installations/new`;

// spec/work/index.md, "Story: Link an agent's accounts"

const SESSION = "sc_session";
const STATE = "sc_oauth";
export const SESSION_MS = 3_600_000;
const STATE_SECONDS = 600;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const EXCHANGE_TRIES = 5;
const EXCHANGE_PAUSE_MS = 300;

const hmac = async (secret: string, text: string): Promise<string> =>
  base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(text))));

const sameText = (a: string, b: string): boolean => {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
};

const cookie = (request: Request, name: string): string | undefined =>
  (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);

const setCookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;

const returnPath = (value: string | null): string => (value !== null && /^\/(?![/\\])[\x21-\x7e]*$/.test(value) ? value : "/link");

const decoded = (text: string): string | null => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

export const signInConfigured = (env: GitHubEnv): boolean => Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

export const startSignIn = (env: GitHubEnv, url: URL): Response => {
  const state = crypto.randomUUID();
  const to = new URL("/login/oauth/authorize", env.GITHUB_WEB ?? WEB);
  to.searchParams.set("client_id", env.GITHUB_CLIENT_ID ?? "");
  to.searchParams.set("redirect_uri", new URL("/api/github/callback", url).toString());
  to.searchParams.set("state", state);
  const back = encodeURIComponent(returnPath(url.searchParams.get("return")));
  return new Response(null, { status: 302, headers: { location: to.toString(), "set-cookie": setCookie(STATE, `${state}.${back}`, STATE_SECONDS) } });
};

export interface GitHubUser {
  readonly login: string;
  readonly id: string;
}

const userFor = async (env: GitHubEnv, token: string): Promise<GitHubUser | string> => {
  const answer = await api(env, "/user", token);
  if (!answer.ok) return `reading the login answered status ${answer.status}`;
  const { login, id } = (await answer.json()) as { login?: unknown; id?: unknown };
  return typeof login === "string" && LOGIN.test(login) && Number.isSafeInteger(id) && Number(id) > 0 ? { login, id: String(id) } : "the login it answered is not one we accept";
};

// spec/index.md, "Story: Choose a repository"
const administered = async (env: GitHubEnv, token: string): Promise<Repository[] | undefined> => {
  const installations = await listing(env, "/user/installations?per_page=100", token, "installations");
  if (installations === undefined) return undefined;
  const ids = installations.flatMap((entry) => (isRecord(entry) && Number.isSafeInteger(entry.id) && (entry.suspended_at ?? null) === null ? [Number(entry.id)] : []));
  const read = await Promise.all(
    ids.map(async (id) => {
      const rows = await listing(env, `/user/installations/${id}/repositories?per_page=100`, token, "repositories").catch(() => undefined);
      return rows && repositoriesIn(rows.filter((row) => isRecord(row) && isRecord(row.permissions) && row.permissions.admin === true));
    }),
  );
  const found = read.filter((repositories) => repositories !== undefined);
  return ids.length > 0 && found.length === 0 ? undefined : found.flat();
};

const forDashboard = (path: string): boolean => /^\/app(?:[/?]|$)/.test(path);

export const finishSignIn = async (env: GitHubEnv, request: Request, url: URL, keep: (user: string, repositories: readonly Repository[] | undefined) => Promise<void>): Promise<Response> => {
  const held = cookie(request, STATE) ?? "";
  const dot = held.indexOf(".");
  const state = dot < 0 ? held : held.slice(0, dot);
  const back = dot < 0 ? "" : held.slice(dot + 1);
  const code = url.searchParams.get("code");
  const refused = async (error: string) =>
    (await sessionUser(env, request)) === undefined
      ? new Response(
          page(
            "Not signed in",
            `<h1>You are not signed in</h1>
<p>${escape(`${error.charAt(0).toUpperCase()}${error.slice(1)}`)}.</p>
<p><a href="/api/github/login?return=${encodeURIComponent(returnPath(decoded(back)))}">Try again</a> · <a href="/">Home</a></p>`,
          ),
          { status: 401, headers: { "content-type": "text/html; charset=utf-8" } },
        )
      : new Response(null, { status: 302, headers: { location: returnPath(decoded(back)) } });
  if (!state || !code || !sameText(state, url.searchParams.get("state") ?? "")) return refused("sign-in was not started from this browser");
  const exchange = () =>
    fetch(new URL("/login/oauth/access_token", env.GITHUB_WEB ?? WEB), {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", "user-agent": "smart-contractor" },
      body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code }),
    });
  let exchanged = await exchange();
  for (let tries = 1; exchanged.status === 429 && tries < EXCHANGE_TRIES; tries++) {
    await new Promise((resolve) => setTimeout(resolve, EXCHANGE_PAUSE_MS));
    exchanged = await exchange();
  }
  const { access_token: token, error } = (exchanged.ok ? await exchanged.json() : {}) as { access_token?: unknown; error?: unknown };
  const user = typeof token === "string" ? await userFor(env, token) : exchanged.ok ? `the code exchange answered ${typeof error === "string" ? error : "no token"}` : `the code exchange answered status ${exchanged.status}`;
  if (typeof user === "string") return refused(`GitHub did not sign you in: ${user}`);
  const location = returnPath(decoded(back));
  if (typeof token === "string" && forDashboard(location)) {
    const repositories = await administered(env, token).catch(() => undefined);
    await keep(user.id, repositories).catch(() => undefined);
  }
  const headers = new Headers({ location });
  headers.append("set-cookie", setCookie(SESSION, await sessionOf(env, user, SESSION_MS), SESSION_MS / 1000));
  headers.append("set-cookie", setCookie(STATE, `.${back}`, STATE_SECONDS));
  return new Response(null, { status: 302, headers });
};

const sessionOf = async (env: GitHubEnv, user: GitHubUser, lifetimeMs: number): Promise<string> => {
  const signed = `${user.login}.${user.id}.${Date.now() + lifetimeMs}`;
  return `${signed}.${await hmac(env.SESSION_SECRET, signed)}`;
};

// spec/index.md, "Story: Reach the Contractor over HTTP"
export const endSession = (): Response => new Response(null, { status: 204, headers: { "set-cookie": setCookie(SESSION, "", 0) } });

export const sessionCookie = async (env: GitHubEnv, user: GitHubUser): Promise<string> => `${SESSION}=${await sessionOf(env, user, 60_000)}`;

export const sessionUser = async (env: GitHubEnv, request: Request): Promise<GitHubUser | undefined> => {
  const [login, id, expires, signature] = (cookie(request, SESSION) ?? "").split(".");
  if (!login || !id || !expires || !signature || !LOGIN.test(login) || !/^[1-9]\d*$/.test(id) || !(Number(expires) > Date.now())) return undefined;
  return sameText(signature, await hmac(env.SESSION_SECRET, `${login}.${id}.${expires}`)) ? { login, id } : undefined;
};
