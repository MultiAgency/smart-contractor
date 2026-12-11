// spec/index.md, "Story: Reach the Contractor over HTTP"
import { AuthorizationError, CimdFetchError, type ConsentDescription, OAuthAuthorizationServer, OAuthResourceServer, insufficientScope } from "@cloudflare/workers-oauth-provider";
import { Effect } from "effect";
import { bearer } from "../src/sign-in.auth.vibe";
import { type GitHubEnv, type GitHubUser, sessionCookie, sessionUser, signInConfigured } from "./github.ts";
import { answer } from "./mcp.ts";

export interface OAuthEnv extends GitHubEnv {
  readonly OAUTH_KV: KVNamespace;
  readonly BEARER_TOKENS: string;
}

type Signed = { readonly user: GitHubUser } | { readonly bearer: string };

const SCOPE = "contractor";
const MCP = "/api/mcp";
const AUTHORIZE = "/api/oauth/authorize";
export const OAUTH_PATHS = ["/.well-known/oauth-authorization-server", "/api/oauth/token", "/api/oauth/register"];
export const MCP_METADATA = `/.well-known/oauth-protected-resource${MCP}`;

const authorizationServer = (origin: string) =>
  new OAuthAuthorizationServer<OAuthEnv>({
    issuer: origin,
    authorizeEndpoint: AUTHORIZE,
    tokenEndpoint: "/api/oauth/token",
    clientRegistrationEndpoint: "/api/oauth/register",
    resources: [`${origin}${MCP}`],
    scopesSupported: [SCOPE],
    clientIdMetadataDocumentEnabled: true,
  });

const resourceServer = (origin: string, serve: (request: Request) => Promise<Response>) =>
  new OAuthResourceServer<OAuthEnv, Signed>({
    resourceMetadata: { resource: `${origin}${MCP}`, authorization_servers: [origin], resource_name: "Smart Contractor" },
    requiredScopes: [SCOPE],
    validateToken: (env) => async (resource, token) => {
      if ((await Effect.runPromise(bearer(env.BEARER_TOKENS, `Bearer ${token}`))) !== undefined) return { props: { bearer: token }, audience: resource, scope: [SCOPE] };
      return authorizationServer(origin).validateToken<Signed>(resource, token, env);
    },
    handler: {
      fetch: async (request, env, ctx) => {
        if (!ctx.auth.scope.includes(SCOPE)) return insufficientScope(ctx.auth, [SCOPE]);
        const signed = ctx.props;
        const credential: Record<string, string> = "bearer" in signed ? { authorization: `Bearer ${signed.bearer}` } : { cookie: await sessionCookie(env, signed.user) };
        return answer(request, credential, serve);
      },
    },
  });

export const oauth = (request: Request, env: OAuthEnv, ctx: ExecutionContext): Promise<Response> => authorizationServer(new URL(request.url).origin).fetch(request, env, ctx);

export const mcp = (request: Request, env: OAuthEnv, ctx: ExecutionContext, serve: (request: Request) => Promise<Response>): Promise<Response> =>
  resourceServer(new URL(request.url).origin, serve).fetch(request, env, ctx);

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font-family:system-ui;max-width:34rem;margin:3rem auto;padding:0 1rem;line-height:1.5">${body}</body>`;

const consentPage = (details: ConsentDescription, handle: string, user: GitHubUser) =>
  page(
    `Allow ${escape(details.clientName)}?`,
    `<h1>Allow ${escape(details.clientName)} to act as @${escape(user.login)}?</h1>
<p>${details.clientDomain ? `Published by <strong>${escape(details.clientDomain)}</strong>.` : "This app registered itself: its name is not verified."} Access goes to <strong>${escape(details.redirectHost)}</strong>.</p>
${details.redirectIsLoopback ? "<p><strong>That is an app on your computer.</strong> Allow only if you just started signing in from it.</p>" : ""}
<p>It can use the Contractor's MCP tools as you: read the budgets you can read and send the steps you can send, as the site would for you.</p>
<form method="post"><input type="hidden" name="handle" value="${escape(handle)}">
<button name="decision" value="approve">Allow</button> <button name="decision" value="deny">Deny</button></form>`,
  );

const shown = (status: number, message: string) =>
  new Response(page("Sign-in refused", `<p>${escape(message)}</p>`), { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

export const authorize = async (request: Request, env: OAuthEnv): Promise<Response> => {
  if (!signInConfigured(env)) return shown(503, "GitHub sign-in is not configured here.");
  const url = new URL(request.url);
  const user = await sessionUser(env, request);
  const api = authorizationServer(url.origin).getOAuthApi(env);
  try {
    if (request.method === "GET") {
      if (user === undefined) return new Response(null, { status: 302, headers: { location: `/api/github/login?return=${encodeURIComponent(`${url.pathname}${url.search}`)}` } });
      const asked = await api.parseAuthRequest(request);
      const details = await api.describeConsent(asked);
      const consent = await api.beginConsent(asked);
      consent.headers.set("content-type", "text/html; charset=utf-8");
      return new Response(consentPage(details, consent.handle, user), { headers: consent.headers });
    }
    if (request.method !== "POST") return shown(405, "This page is opened, then answered with its form.");
    if (user === undefined) return shown(401, "Sign in with GitHub again, then start over from your app.");
    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "approve") return new Response(null, { status: 302, headers: (await api.denyConsent(request, handle)).headers });
    const approved = await api.approveConsent(request, handle);
    const { redirectTo } = await api.completeAuthorization({ request: approved.request, userId: user.id, metadata: { login: user.login }, scope: approved.request.scope, props: { user } });
    approved.headers.set("location", redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo !== undefined) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError) return shown(400, error.description);
    if (error instanceof CimdFetchError) return shown(400, "This app could not be verified.");
    throw error;
  }
};
