import { type MergeEvidence, parseEvidence } from "../src/hedera/calls.ts";
import { type Issue, issueOf } from "../src/github/issues.ts";

/**
 * The GitHub App: its id and slug, the secret it signs webhook deliveries with, the private key it mints installation
 * tokens with, its OAuth client for sign-in, the key sessions are signed with, and GitHub's hosts in place of its own.
 */
export interface GitHubEnv {
  readonly GITHUB_APP_ID: string;
  readonly GITHUB_APP_SLUG: string;
  readonly GITHUB_WEBHOOK_SECRET?: string;
  readonly GITHUB_APP_PRIVATE_KEY?: string;
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly SESSION_SECRET: string;
  readonly GITHUB_WEB?: string;
  readonly GITHUB_API?: string;
  readonly CONTRACTOR_LOGIN?: string;
}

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

/** A call to GitHub's REST API, as `token` (a user's, the App's JWT, or an installation's). */
const api = (env: Pick<GitHubEnv, "GITHUB_API">, path: string, token: string, method: "GET" | "POST" = "GET"): Promise<Response> =>
  request(`${env.GITHUB_API ?? API}${path}`, token, method);

const NEXT = /<([^>]+)>;\s*rel="next"/;

/** Every entry of a listing GitHub pages, following its `Link` header only to GitHub's own API, or undefined when a page is refused or malformed. */
const listing = async (env: Pick<GitHubEnv, "GITHUB_API">, path: string, token: string, key?: string): Promise<unknown[] | undefined> => {
  const root = env.GITHUB_API ?? API;
  const entries: unknown[] = [];
  for (let next: string | undefined = `${root}${path}`; next !== undefined; ) {
    const response = await request(next, token);
    const body: unknown = await response.json().catch(() => undefined);
    const page = key === undefined ? body : isRecord(body) ? body[key] : undefined;
    if (!response.ok || !Array.isArray(page)) return undefined;
    entries.push(...page);
    next = NEXT.exec(response.headers.get("link") ?? "")?.[1];
    if (next !== undefined && !next.startsWith(`${root}/`)) return undefined;
  }
  return entries;
};

export const MAX_WEBHOOK_BYTES = 4_194_304;
const SIGNATURE = /^sha256=([0-9a-f]{64})$/;
const SLUG = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

/** A repository as GitHub names it: `private` unless GitHub says plainly that it is public. */
export interface Repository {
  readonly id: number;
  readonly fullName: string;
  readonly private: boolean;
}

/** What a verified delivery asks of the installations: only what the App's installation and repository events say, nothing else. */
export type Change =
  | { readonly kind: "installed"; readonly installation: number; readonly account: string; readonly repositories: readonly Repository[] }
  | { readonly kind: "uninstalled"; readonly installation: number }
  | { readonly kind: "suspended"; readonly installation: number; readonly suspended: boolean }
  | { readonly kind: "granted"; readonly installation: number; readonly account: string; readonly repositories: readonly Repository[] }
  | { readonly kind: "revoked"; readonly installation: number; readonly repositories: readonly Repository[] }
  | { readonly kind: "moved"; readonly repository: Repository }
  | { readonly kind: "deleted"; readonly repository: number };

/** A pull request GitHub says was closed, merged or not: who merged it, by user id, the head commit and base branch its check is read on, and, once merged, what proves it: its link, merge commit and merge time. */
export interface Closed {
  readonly installation: number;
  readonly repository: Repository;
  readonly number: number;
  readonly merged: boolean;
  readonly intoDefaultBranch: boolean;
  readonly mergedBy: number | undefined;
  readonly head: string;
  readonly base: string;
  readonly evidence: MergeEvidence | undefined;
}

/** A commit whose checks or statuses GitHub says changed. */
export interface Checked {
  readonly installation: number;
  readonly repository: Repository;
  readonly sha: string;
}

/** A pull request GitHub says was opened, reopened, edited or given a new head commit: where its criteria are reported. */
export interface Pulled {
  readonly installation: number;
  readonly repository: Repository;
  readonly number: number;
}

/** A new comment GitHub says was written on an issue or pull request, or a new issue: where to answer it, and the delivery as GitHub sent it, which a claim or a posted job is read from. */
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
  | { readonly kind: "pulled"; readonly pull: Pulled }
  | { readonly kind: "checked"; readonly commit: Checked }
  | { readonly kind: "ignored"; readonly event: string };

const hexBytes = (hex: string): Uint8Array<ArrayBuffer> => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

/** Whether `signature`, GitHub's `X-Hub-Signature-256`, is the HMAC-SHA256 of exactly `body` under `secret`, compared in constant time. */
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

/** A repository renamed, transferred, made private or public, or deleted: the new name and visibility of one already granted. */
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

/** A commit of a repository the App is installed on, as a `check_suite` or `status` delivery names it. */
const checkedIn = (payload: Record<string, unknown>, sha: unknown): Delivery | undefined => {
  const installation = installationIn(payload);
  const [repository] = repositoriesIn([payload.repository]) ?? [];
  if (installation === undefined || repository === undefined || typeof sha !== "string" || !SHA.test(sha)) return undefined;
  return { kind: "checked", commit: { installation: installation.id, repository, sha } };
};

// spec/work/index.md, "Story: Report criteria on a pull request"
/** The actions of a pull request after which what it closes or its head may have changed, so its criteria are read again. */
const REPORTED_ACTIONS = new Set(["opened", "reopened", "synchronize", "edited", "ready_for_review"]);

/** A pull request whose criteria are to be reported: its repository and number. */
const pulledIn = (payload: Record<string, unknown>): Delivery | undefined => {
  const installation = installationIn(payload);
  const [repository] = repositoriesIn([payload.repository]) ?? [];
  const number = isRecord(payload.pull_request) ? payload.pull_request.number : undefined;
  if (installation === undefined || repository === undefined || !Number.isSafeInteger(number) || (number as number) <= 0) return undefined;
  return { kind: "pulled", pull: { installation: installation.id, repository, number: number as number } };
};

/** A pull request closed, merged or not, with what reading its merge and its check needs. */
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
  return { kind: "closed", pull: { installation: installation.id, repository, number: number as number, merged, intoDefaultBranch, mergedBy, head, base, evidence } };
};

/**
 * A new comment on an issue, or a new issue, of a repository the App is installed on, as an `issue_comment` or `issues`
 * delivery names it: only a comment just created or an issue just opened is read, never an edit.
 */
const commentedIn = (payload: Record<string, unknown>, event: string, action: string): Delivery | undefined => {
  if (payload.action !== action) return { kind: "ignored", event: `${event}.${String(payload.action)}` };
  const installation = installationIn(payload);
  const [repository] = repositoriesIn([payload.repository]) ?? [];
  const issue = isRecord(payload.issue) ? payload.issue.number : undefined;
  if (installation === undefined || repository === undefined || !Number.isSafeInteger(issue) || (issue as number) <= 0) return undefined;
  return { kind: "commented", comment: { installation: installation.id, repository, issue: issue as number, delivery: payload } };
};

/** What a delivery GitHub signed asks of the Contractor, or undefined when its payload is not what GitHub sends for its event. */
export const deliveryOf = (event: string, payload: unknown): Delivery | undefined => {
  if (!["installation", "installation_repositories", "repository", "pull_request", "check_suite", "status", "issue_comment", "issues"].includes(event)) return { kind: "ignored", event };
  if (!isRecord(payload)) return undefined;
  if (event === "status") return checkedIn(payload, payload.sha);
  if (typeof payload.action !== "string") return undefined;
  if (event === "issue_comment") return commentedIn(payload, event, "created");
  if (event === "issues") return commentedIn(payload, event, "opened");
  if (event === "pull_request") {
    if (payload.action === "closed") return closedIn(payload);
    return REPORTED_ACTIONS.has(payload.action) ? pulledIn(payload) : { kind: "ignored", event: `${event}.${payload.action}` };
  }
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

/** `owner/name`, lower-cased, when the two path segments name a GitHub repository. */
export const slugOf = (owner: string, name: string): string | undefined => {
  const slug = `${owner}/${name}`;
  return SLUG.test(slug) ? slug.toLowerCase() : undefined;
};

const derLength = (length: number): number[] =>
  length < 0x80 ? [length] : length < 0x100 ? [0x81, length] : [0x82, length >> 8, length & 0xff];

/** A PKCS#1 RSA key, as GitHub hands out an App's private key, wrapped as the PKCS#8 WebCrypto imports. */
const pkcs8Of = (pkcs1: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octets = [0x04, ...derLength(pkcs1.length)];
  const inner = [0x02, 0x01, 0x00, ...algorithm, ...octets];
  return Uint8Array.from([0x30, ...derLength(inner.length + pkcs1.length), ...inner, ...pkcs1]);
};

const signingKey = (stored: string): Promise<CryptoKey> => {
  const pem = stored.replace(/\\n/g, "\n");
  const pkcs1 = pem.includes("BEGIN RSA PRIVATE KEY");
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", pkcs1 ? pkcs8Of(der) : der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
};

/** The App's own JWT: issued a minute back for clock drift, good for nine minutes, signed with its private key. */
export const appJwt = async (appId: string, pem: string, now = Date.now()): Promise<string> => {
  const seconds = Math.floor(now / 1000);
  const encode = (value: unknown) => base64url(encoder.encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: /^\d+$/.test(appId) ? Number(appId) : appId })}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signingKey(pem), encoder.encode(unsigned));
  return `${unsigned}.${base64url(new Uint8Array(signature))}`;
};

export type Minted =
  | { readonly kind: "token"; readonly token: string; readonly expiresAt: string }
  | { readonly kind: "unconfigured" }
  | { readonly kind: "refused"; readonly status: number };

/** A token for one installation, exchanged for the App's JWT: what the Contractor reads and writes that installation's repositories with. */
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

/**
 * The permission the GitHub user with id `user` has on the repository `slug`, read with an installation's token, or
 * undefined where they have none: the login is looked up by the id a link is kept under, and the permission counts only
 * while that login is still the id's.
 */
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

/** The JSON GitHub answers at `path` with an installation's token, "missing" when it answers 404, or undefined when it answers anything else unreadable. */
const readJson = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, path: string): Promise<unknown> => {
  const answer = await api(env, path, token);
  if (answer.status === 404) return "missing";
  return answer.ok ? answer.json().catch(() => undefined) : undefined;
};

const issuesIn = (raws: readonly unknown[]): Issue[] => raws.flatMap((raw) => issueOf(raw) ?? []);

const ISSUE_LISTS = ["state=all&sort=updated&per_page=100", "state=open&labels=agent-ready&per_page=100"];

/** The issues of `slug` the public pages show, read with an installation's token: the hundred updated last and every open `agent-ready` one, newest first; undefined when GitHub does not list them. */
export const publicIssues = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string): Promise<Issue[] | undefined> => {
  const lists = await Promise.all(ISSUE_LISTS.map((query) => readJson(env, token, `/repos/${slug}/issues?${query}`)));
  if (!lists.every(Array.isArray)) return undefined;
  const byNumber = new Map(issuesIn(lists.flat()).map((issue) => [issue.number, issue]));
  return [...byNumber.values()].sort((a, b) => b.updated.localeCompare(a.updated));
};

/** Issue `number` of `slug`, read with an installation's token: "missing" when GitHub has no such issue, or it is a pull request; undefined when GitHub fails. */
export const publicIssue = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, number: number): Promise<Issue | "missing" | undefined> => {
  const raw = await readJson(env, token, `/repos/${slug}/issues/${number}`);
  return raw === undefined ? undefined : raw === "missing" ? raw : (issueOf(raw) ?? "missing");
};

/** The open `agent-ready` issues `login` opened with a job line, in any repository GitHub's search shows the installation, newest first; undefined when GitHub fails. */
export const postedJobs = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, login: string): Promise<Issue[] | undefined> => {
  const query = encodeURIComponent(`label:agent-ready is:issue is:open author:${login} "Contractor budget"`);
  const found = await readJson(env, token, `/search/issues?q=${query}&sort=updated&per_page=100`);
  return isRecord(found) && Array.isArray(found.items) ? issuesIn(found.items) : undefined;
};
/** Whether the GitHub user with id `user` has admin rights on the repository `slug`. */
export const isAdmin = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, user: string): Promise<boolean> =>
  (await permissionOf(env, token, slug, user)) === "admin";

/** Whether the GitHub user with id `user` can read the repository `slug`. */
export const canRead = async (env: Pick<GitHubEnv, "GITHUB_API">, token: string, slug: string, user: string): Promise<boolean> =>
  (await permissionOf(env, token, slug, user)) !== undefined;

/** An installation of the App as GitHub lists it now: the repositories it grants, undefined where GitHub would not list them. */
export interface Listed {
  readonly installation: number;
  readonly account: string;
  readonly suspended: boolean;
  readonly repositories: readonly Repository[] | undefined;
}

/** Every installation of the App and the repositories each grants, as GitHub says now; a suspended one is not asked, since it grants nothing. */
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
const SESSION_MS = 3_600_000;
const STATE_SECONDS = 600;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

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

/** A path on this site to come back to after sign-in, never another site's. */
const returnPath = (value: string | null): string => (value !== null && /^\/(?![/\\])[\x21-\x7e]*$/.test(value) ? value : "/link");

const decoded = (text: string): string | null => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

/** Whether the App's OAuth client is configured: until it is, nobody can sign in with GitHub. */
export const signInConfigured = (env: GitHubEnv): boolean => Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

/** Sends the browser to GitHub to sign in through the App, with a state only this browser holds. */
export const startSignIn = (env: GitHubEnv, url: URL): Response => {
  const state = crypto.randomUUID();
  const to = new URL("/login/oauth/authorize", env.GITHUB_WEB ?? WEB);
  to.searchParams.set("client_id", env.GITHUB_CLIENT_ID ?? "");
  to.searchParams.set("redirect_uri", new URL("/api/github/callback", url).toString());
  to.searchParams.set("state", state);
  const back = encodeURIComponent(returnPath(url.searchParams.get("return")));
  return new Response(null, { status: 302, headers: { location: to.toString(), "set-cookie": setCookie(STATE, `${state}.${back}`, STATE_SECONDS) } });
};

/** A GitHub user: the login they go by now, and the id GitHub never gives anyone else, which a link is kept under. */
export interface GitHubUser {
  readonly login: string;
  readonly id: string;
}

/** The GitHub user a user token belongs to, or undefined where GitHub does not take it. */
const userFor = async (env: GitHubEnv, token: string): Promise<GitHubUser | undefined> => {
  const answer = await api(env, "/user", token);
  if (!answer.ok) return undefined;
  const { login, id } = (await answer.json()) as { login?: unknown; id?: unknown };
  return typeof login === "string" && LOGIN.test(login) && Number.isSafeInteger(id) && Number(id) > 0 ? { login, id: String(id) } : undefined;
};

/**
 * Finishes sign-in: the code GitHub sent back is exchanged for the user's token only when the state is this browser's,
 * and the session names the user GitHub says the token is for, never one the request names.
 */
export const finishSignIn = async (env: GitHubEnv, request: Request, url: URL): Promise<Response> => {
  const held = cookie(request, STATE) ?? "";
  const dot = held.indexOf(".");
  const state = dot < 0 ? held : held.slice(0, dot);
  const back = dot < 0 ? "" : held.slice(dot + 1);
  const code = url.searchParams.get("code");
  const refused = (error: string) => new Response(JSON.stringify({ ok: false, error }), { status: 401, headers: { "content-type": "application/json" } });
  if (!state || !code || !sameText(state, url.searchParams.get("state") ?? "")) return refused("sign-in was not started from this browser");
  const exchanged = await fetch(new URL("/login/oauth/access_token", env.GITHUB_WEB ?? WEB), {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code }),
  });
  const { access_token: token } = (exchanged.ok ? await exchanged.json() : {}) as { access_token?: unknown };
  const user = typeof token === "string" ? await userFor(env, token) : undefined;
  if (user === undefined) return refused("GitHub did not sign you in");
  const signed = `${user.login}.${user.id}.${Date.now() + SESSION_MS}`;
  const session = `${signed}.${await hmac(env.SESSION_SECRET, signed)}`;
  const headers = new Headers({ location: returnPath(decoded(back)) });
  headers.append("set-cookie", setCookie(SESSION, session, SESSION_MS / 1000));
  headers.append("set-cookie", setCookie(STATE, "", 0));
  return new Response(null, { status: 302, headers });
};

/** The GitHub user this request's session signs in, or undefined where it has none, or one not signed by this Worker, or expired. */
export const sessionUser = async (env: GitHubEnv, request: Request): Promise<GitHubUser | undefined> => {
  const [login, id, expires, signature] = (cookie(request, SESSION) ?? "").split(".");
  if (!login || !id || !expires || !signature || !LOGIN.test(login) || !/^[1-9]\d*$/.test(id) || !(Number(expires) > Date.now())) return undefined;
  return sameText(signature, await hmac(env.SESSION_SECRET, `${login}.${id}.${expires}`)) ? { login, id } : undefined;
};
