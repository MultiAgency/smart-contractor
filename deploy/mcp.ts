// spec/index.md, "Story: Reach the Contractor over HTTP"
import * as generated from "../gen/index.ts";
import { StandardJsonSchemas } from "../gen/index.effect.vibe";
import { TRANSACTION_ID } from "../src/hedera/mirror.ts";

type Endpoint = (typeof generated.instances.Endpoint)[number];

interface JsonSchemaObject {
  readonly type: "object";
  readonly properties: Record<string, unknown>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  readonly endpoint: Endpoint;
}

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** What a budget id may be: it names one Durable Object, and stays one segment of a path. */
export const SAFE_ID = /^[a-zA-Z0-9._-]{1,64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const jsonSchema = (schema: (typeof StandardJsonSchemas)[keyof typeof StandardJsonSchemas]): Record<string, unknown> => {
  const document: unknown = schema["~standard"].jsonSchema.input({ target: "draft-2020-12" });
  return isRecord(document) ? Object.fromEntries(Object.entries(document).filter(([key]) => key !== "$schema")) : {};
};

/** A route's tool name: the name the spec gives its endpoint, without `Route`. */
const named = (endpoint: Endpoint): string => {
  const [name] = Object.entries(generated).find(([, value]) => value === endpoint) ?? [];
  if (name === undefined || !name.endsWith("Route")) throw new Error(`the spec names no endpoint ${endpoint.path}`);
  return name.slice(0, -"Route".length);
};

const BUDGET_ID = { type: "string", description: "The budget's id: `<owner>-<repo>-<yyyy-ww>`.", pattern: SAFE_ID.source };

/** The steps recorded from the client account's confirmed event for the budget, whose body names only the transaction that made it. */
const FROM_CHAIN: Partial<Record<string, string>> = { fund: "Funded", stop: "Stopped" };

const accountTransaction = (does: string) => ({
  ...jsonSchema(StandardJsonSchemas.TxId),
  pattern: TRANSACTION_ID.source,
  description: `The Hedera transaction id of the client account's \`${does}\` call for this budget, e.g. 0.0.1234@1700000000.000000000.`,
});

interface Variant {
  readonly properties: Record<string, unknown>;
  readonly required: readonly string[];
}

/** Each event's fields as the spec's Event schema gives them, by the event's type. */
const variants = (): Map<string, Variant> => {
  const document = jsonSchema(StandardJsonSchemas.Event);
  const found = new Map<string, Variant>();
  for (const variant of Array.isArray(document.anyOf) ? document.anyOf : []) {
    if (!isRecord(variant) || !isRecord(variant.properties) || !Array.isArray(variant.required)) continue;
    const type = variant.properties.type;
    const [name] = isRecord(type) && Array.isArray(type.enum) ? type.enum : [];
    if (typeof name === "string") found.set(name, { properties: variant.properties, required: variant.required.filter((key) => typeof key === "string") });
  }
  return found;
};

/** What a step's body carries: its event's fields, but its type, which the route names, and its sender, which sign-in names. */
const carries = (variant: Variant): Variant => ({
  properties: Object.fromEntries(Object.entries(variant.properties).filter(([key]) => key !== "type" && key !== "who")),
  required: variant.required.filter((key) => key !== "type" && key !== "who"),
});

const objectSchema = ({ properties, required }: Variant): JsonSchemaObject => ({
  type: "object",
  properties: { id: BUDGET_ID, ...properties },
  required: ["id", ...required],
  additionalProperties: false,
});

/**
 * One tool for each route of the spec but `retain`, whose payment is signed into a header a tool call does not carry:
 * reading a budget, and each step with the fields its body carries. `fund`'s and `stop`'s bodies name only the client account transaction that made them.
 */
export const tools: readonly Tool[] = (() => {
  const events = variants();
  return generated.instances.Endpoint.flatMap((endpoint): Tool[] => {
    if (endpoint.does === "retain") return [];
    if (endpoint.method === "Get") {
      return [{ name: named(endpoint), description: "A budget's state, jobs, money and log. Open to anyone who has its id.", inputSchema: objectSchema({ properties: {}, required: [] }), endpoint }];
    }
    const variant = events.get(endpoint.does);
    if (variant === undefined) throw new Error(`the spec's Event has no ${endpoint.does}`);
    const event = FROM_CHAIN[endpoint.does];
    const body = event === undefined ? carries(variant) : { properties: { transaction: accountTransaction(endpoint.does) }, required: ["transaction"] };
    const description = `${endpoint.method.toUpperCase()} ${endpoint.path}: sends \`${endpoint.does}\` as the ${endpoint.as}${event === undefined ? ", with the bearer token of that role" : `, recorded from the client account's confirmed ${event} event, sent by the account that signed it, with a customer bearer token or a GitHub sign-in linked to that account`}.`;
    return [{ name: named(endpoint), description, inputSchema: objectSchema(body), endpoint }];
  });
})();

type Id = string | number | null;

const reply = (id: Id, result: unknown) => ({ jsonrpc: "2.0", id, result });
const failure = (id: Id, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

/** The HTTP request a tool call stands for: the tool's route for the budget it names, with the caller's sign-in and the rest of its arguments as the body. */
const routed = (tool: Tool, args: Record<string, unknown>, origin: string, authorization: string | null): Request | string => {
  const { id, ...body } = args;
  if (typeof id !== "string" || !SAFE_ID.test(id) || id === "." || id === "..") return "id: a budget's id, of letters, digits, '.', '_' and '-'";
  const headers = new Headers(authorization === null ? {} : { authorization });
  const url = new URL(tool.endpoint.path.replace(":id", encodeURIComponent(id)), origin);
  if (tool.endpoint.method === "Get") return new Request(url, { method: "GET", headers });
  headers.set("content-type", "application/json");
  return new Request(url, { method: tool.endpoint.method.toUpperCase(), headers, body: JSON.stringify(body) });
};

/**
 * The answer to one JSON-RPC message of the MCP Streamable HTTP transport, or undefined for a notification. A tool call
 * is sent to the route it stands for through `serve`, so it is answered by the same rules, refusals and sign-in.
 */
export const answer = async (message: unknown, origin: string, authorization: string | null, serve: (request: Request) => Promise<Response>) => {
  if (!isRecord(message) || message.jsonrpc !== "2.0") return failure(null, -32600, "not a JSON-RPC 2.0 request");
  if (typeof message.method !== "string") return "result" in message || "error" in message ? undefined : failure(null, -32600, "not a JSON-RPC 2.0 request");
  if (!("id" in message)) return undefined;
  const id: Id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
  const params = isRecord(message.params) ? message.params : {};
  switch (message.method) {
    case "initialize": {
      const asked = params.protocolVersion;
      return reply(id, {
        protocolVersion: typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "smart-contractor", version: "1" },
        instructions: "Each tool is one route of the Contractor's HTTP API, answered as that route answers. Steps are sent with the HTTP header `Authorization: Bearer <token>` for the role the tool names.",
      });
    }
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = tools.find(({ name }) => name === params.name);
      if (tool === undefined) return failure(id, -32602, `no tool ${String(params.name)}`);
      const request = routed(tool, isRecord(params.arguments) ? params.arguments : {}, origin, authorization);
      if (typeof request === "string") return failure(id, -32602, request);
      const response = await serve(request).catch((error: unknown) => {
        console.error("mcp", tool.name, error);
        return new Response(JSON.stringify({ error: "internal error" }), { status: 500 });
      });
      const text = await response.text();
      const body: unknown = JSON.parse(text);
      return reply(id, { content: [{ type: "text", text }], structuredContent: { status: response.status, body }, isError: !response.ok });
    }
    default:
      return failure(id, -32601, `no method ${message.method}`);
  }
};
