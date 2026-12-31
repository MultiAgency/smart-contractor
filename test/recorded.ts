import { generateKeyPairSync, verify } from "node:crypto";
import { gzipSync } from "node:zlib";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

export interface Reply { status?: number; headers?: Partial<Record<string, string>>; body: unknown }

export interface Asked { method: string; url: string; body: string; authorization: string }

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
      : new Response(typeof reply.body === "string" ? reply.body : reply.body instanceof Uint8Array ? Uint8Array.from(reply.body) : JSON.stringify(reply.body), { status: reply.status ?? 200, headers: Object.entries(reply.headers ?? {}).flatMap(([name, value]) => value === undefined ? [] : [[name, value] as [string, string]]) });
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  });
  return { layer: Layer.succeed(HttpClient.HttpClient, client), asked };
}

export function packed(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const entry = (name: string, type: string, text: string) => {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name, 0, 100);
    header.write(body.length.toString(8).padStart(11, "0"), 124);
    header.write(type, 156);
    return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
  };
  const longer = (path: string) => {
    const record = ` path=${path}\n`;
    return entry("pax", "x", `${record.length + String(record.length + 3).length}${record}`);
  };
  const entries = Object.entries(files).flatMap(([path, text]) => {
    const name = `acme-widgets-abc1234/${path}`;
    return name.length > 100 ? [longer(name), entry(name.slice(0, 100), "0", text)] : [entry(name, "0", text)];
  });
  return new Uint8Array(gzipSync(Buffer.concat([entry("pax_global_header", "g", "52 comment=abc"), ...entries, Buffer.alloc(1024)])));
}

const appKey = generateKeyPairSync("rsa", { modulusLength: 2048 });

export const testApp = { id: "6062487", key: appKey.privateKey.export({ type: "pkcs1", format: "pem" }).toString() };

export function appSigned(jwt: string): boolean {
  const [header, payload, signature] = jwt.split(".");
  if (header === undefined || payload === undefined || signature === undefined) return false;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as { iss: unknown };
  return claims.iss === Number(testApp.id) && verify("sha256", Buffer.from(`${header}.${payload}`), appKey.publicKey, Buffer.from(signature, "base64url"));
}
