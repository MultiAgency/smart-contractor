import type { HTTPAdapter } from "@x402/core/server";

/** A request as a Worker receives it, whatever routes it: the request, the env, and work to finish after responding. */
export interface Call {
  request: Request;
  env: Env;
  ctx: Pick<ExecutionContext, "waitUntil">;
}

/** A response of `type`. `headers` replace the defaults whatever their case: x402 sends its own Content-Type. */
function respond(body: string, type: string, status: number, headers: Record<string, string>): Response {
  const merged = new Headers({ "content-type": type });
  for (const [name, value] of Object.entries(headers)) merged.set(name, value);
  return new Response(body, { status, headers: merged });
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return respond(JSON.stringify(body), "application/json", status, headers);
}

export function html(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return respond(body, "text/html; charset=utf-8", status, headers);
}

/** What x402 reads from a request, from a standard `Request`. */
export class RequestAdapter implements HTTPAdapter {
  private readonly url: URL;

  constructor(private readonly request: Request) {
    this.url = new URL(request.url);
  }

  getHeader(name: string): string | undefined {
    return this.request.headers.get(name) ?? undefined;
  }

  getMethod(): string {
    return this.request.method;
  }

  getPath(): string {
    return this.url.pathname;
  }

  getUrl(): string {
    return this.request.url;
  }

  getAcceptHeader(): string {
    return this.request.headers.get("accept") ?? "";
  }

  getUserAgent(): string {
    return this.request.headers.get("user-agent") ?? "";
  }

  getQueryParams(): Record<string, string | string[]> {
    const params: Record<string, string | string[]> = {};
    for (const name of new Set(this.url.searchParams.keys())) params[name] = this.getQueryParam(name)!;
    return params;
  }

  getQueryParam(name: string): string | string[] | undefined {
    const values = this.url.searchParams.getAll(name);
    return values.length === 0 ? undefined : values.length === 1 ? values[0] : values;
  }
}
