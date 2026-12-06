export interface GitHubEnv {
  readonly GITHUB_APP_ID: string;
  readonly GITHUB_APP_SLUG: string;
  readonly GITHUB_API: string;
  readonly GITHUB_WEBHOOK_SECRET?: string;
  readonly GITHUB_APP_PRIVATE_KEY?: string;
  readonly CONTRACTOR_LOGIN?: string;
}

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

/** A pull request GitHub says was closed, merged or not: who merged it, by user id, and the head commit and base branch its check is read on. */
export interface Closed {
  readonly installation: number;
  readonly repository: Repository;
  readonly number: number;
  readonly merged: boolean;
  readonly intoDefaultBranch: boolean;
  readonly mergedBy: number | undefined;
  readonly head: string;
  readonly base: string;
}

/** A commit whose checks or statuses GitHub says changed. */
export interface Checked {
  readonly installation: number;
  readonly repository: Repository;
  readonly sha: string;
}

export type Delivery =
  | { readonly kind: "change"; readonly change: Change }
  | { readonly kind: "closed"; readonly pull: Closed }
  | { readonly kind: "checked"; readonly commit: Checked }
  | { readonly kind: "ignored"; readonly event: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hexBytes = (hex: string): Uint8Array<ArrayBuffer> => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

/** Whether `signature`, GitHub's `X-Hub-Signature-256`, is the HMAC-SHA256 of exactly `body` under `secret`, compared in constant time. */
export const signedBy = async (secret: string, body: Uint8Array<ArrayBuffer>, signature: string | null): Promise<boolean> => {
  const hex = SIGNATURE.exec(signature ?? "")?.[1];
  if (hex === undefined) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, hexBytes(hex), body);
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
  const intoDefaultBranch = base === defaultBranch;
  return { kind: "closed", pull: { installation: installation.id, repository, number: number as number, merged, intoDefaultBranch, mergedBy, head, base } };
};

/** What a delivery GitHub signed asks of the Contractor, or undefined when its payload is not what GitHub sends for its event. */
export const deliveryOf = (event: string, payload: unknown): Delivery | undefined => {
  if (!["installation", "installation_repositories", "repository", "pull_request", "check_suite", "status"].includes(event)) return { kind: "ignored", event };
  if (!isRecord(payload)) return undefined;
  if (event === "status") return checkedIn(payload, payload.sha);
  if (typeof payload.action !== "string") return undefined;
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

/** `owner/name`, lower-cased, when the two path segments name a GitHub repository. */
export const slugOf = (owner: string, name: string): string | undefined => {
  const slug = `${owner}/${name}`;
  return SLUG.test(slug) ? slug.toLowerCase() : undefined;
};

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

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
  const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: /^\d+$/.test(appId) ? Number(appId) : appId })}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signingKey(pem), new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64url(new Uint8Array(signature))}`;
};

export type Minted =
  | { readonly kind: "token"; readonly token: string; readonly expiresAt: string }
  | { readonly kind: "unconfigured" }
  | { readonly kind: "refused"; readonly status: number };

/** A token for one installation, exchanged for the App's JWT: what the Contractor reads and writes that installation's repositories with. */
export const installationToken = async (env: GitHubEnv, installation: number): Promise<Minted> => {
  if (env.GITHUB_APP_PRIVATE_KEY === undefined) return { kind: "unconfigured" };
  const response = await fetch(`${env.GITHUB_API}/app/installations/${installation}/access_tokens`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY)}`,
      "user-agent": "smart-contractor",
      "x-github-api-version": "2022-11-28",
    },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (response.status !== 201 || !isRecord(body) || typeof body.token !== "string" || typeof body.expires_at !== "string") {
    return { kind: "refused", status: response.status };
  }
  return { kind: "token", token: body.token, expiresAt: body.expires_at };
};

export const installUrl = (env: GitHubEnv): string => `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;
