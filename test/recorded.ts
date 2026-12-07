import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

export interface Reply { status?: number; headers?: Partial<Record<string, string>>; body: unknown }

export interface Asked { method: string; url: string; body: string }

export function recorded(replies: Record<string, Reply[]>): { layer: Layer.Layer<HttpClient.HttpClient>; asked: Asked[] } {
  const queues = new Map(Object.entries(replies).map(([key, list]) => [key, [...list]]));
  const asked: Asked[] = [];
  const client = HttpClient.make((request, url) => {
    const body = request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
    asked.push({ method: request.method, url: url.href, body });
    const queue = queues.get(`${request.method} ${url.href}`) ?? [];
    const reply = queue.length > 1 ? queue.shift() : queue[0];
    const response = reply === undefined
      ? new Response("not recorded", { status: 404 })
      : new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200, headers: Object.entries(reply.headers ?? {}).flatMap(([name, value]) => value === undefined ? [] : [[name, value] as [string, string]]) });
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  });
  return { layer: Layer.succeed(HttpClient.HttpClient, client), asked };
}
