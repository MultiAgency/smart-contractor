// spec/work/index.md, "Story: Link an agent's accounts"

/** What GitHub sign-in through the App takes: its OAuth client, the key sessions are signed with, and GitHub's hosts in place of its own. */
export interface GitHubEnv {
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly SESSION_SECRET: string;
  readonly GITHUB_WEB?: string;
  readonly GITHUB_API?: string;
}

const SESSION = "sc_session";
const STATE = "sc_oauth";
const SESSION_MS = 3_600_000;
const STATE_SECONDS = 600;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

const encoder = new TextEncoder();

const hmac = async (secret: string, text: string): Promise<string> => {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Buffer.from(await crypto.subtle.sign("HMAC", key, encoder.encode(text))).toString("base64url");
};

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
  const to = new URL("/login/oauth/authorize", env.GITHUB_WEB ?? "https://github.com");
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
  const answer = await fetch(new URL("/user", env.GITHUB_API ?? "https://api.github.com"), {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "smart-contractor" },
  });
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
  const exchanged = await fetch(new URL("/login/oauth/access_token", env.GITHUB_WEB ?? "https://github.com"), {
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
