import { generateKeyPairSync, verify } from "node:crypto";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

/** One recorded answer: its status, 200 unless said, its headers, and its body, JSON unless it is already text. */
export interface Reply { status?: number; headers?: Partial<Record<string, string>>; body: unknown }

/** A request the recorded client was asked, with the body and the authorization it carried. */
export interface Asked { method: string; url: string; body: string; authorization: string }

/**
 * An HTTP client that answers each request with the next reply recorded for its method and URL, the last one again once
 * they are used up, and 404 for one not recorded, keeping every request it was asked.
 */
export function recorded(replies: Record<string, Reply[]>): { layer: Layer.Layer<HttpClient.HttpClient>; asked: Asked[] } {
  const queues = new Map(Object.entries(replies).map(([key, list]) => [key, [...list]]));
  const asked: Asked[] = [];
  const client = HttpClient.make((request, url) => {
    const body = request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
    asked.push({ method: request.method, url: url.href, body, authorization: request.headers.authorization ?? "" });
    const queue = queues.get(`${request.method} ${url.href}`) ?? [];
    const reply = queue.length > 1 ? queue.shift() : queue[0];
    const response = reply === undefined
      ? new Response("not recorded", { status: 404 })
      : new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200, headers: Object.entries(reply.headers ?? {}).flatMap(([name, value]) => value === undefined ? [] : [[name, value] as [string, string]]) });
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  });
  return { layer: Layer.succeed(HttpClient.HttpClient, client), asked };
}

const appKey = generateKeyPairSync("rsa", { modulusLength: 2048 });

/** A GitHub App for the recorded GitHub: its id, and its private key in GitHub's PKCS#1 form. */
export const testApp = { id: "6062487", key: appKey.privateKey.export({ type: "pkcs1", format: "pem" }).toString() };

/** Whether `jwt` is the test App's own: signed with its key, for its id. */
export function appSigned(jwt: string): boolean {
  const [header, payload, signature] = jwt.split(".");
  if (header === undefined || payload === undefined || signature === undefined) return false;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as { iss: unknown };
  return claims.iss === Number(testApp.id) && verify("sha256", Buffer.from(`${header}.${payload}`), appKey.publicKey, Buffer.from(signature, "base64url"));
}
