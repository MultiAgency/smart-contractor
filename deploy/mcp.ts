// spec/index.md, "Story: Reach the Contractor over HTTP"
import * as generated from "../gen/index.ts";
import { StandardJsonSchemas } from "../gen/index.effect.vibe";
import { TRANSACTION_HASH } from "../src/chain/rpc.ts";
import { logError } from "./logged.ts";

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
  readonly method: Endpoint["method"];
  readonly path: string;
}

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

export const SAFE_ID = /^[a-zA-Z0-9._-]{1,64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const jsonSchema = (schema: (typeof StandardJsonSchemas)[keyof typeof StandardJsonSchemas]): Record<string, unknown> => {
  const document: unknown = schema["~standard"].jsonSchema.input({ target: "draft-2020-12" });
  return isRecord(document) ? Object.fromEntries(Object.entries(document).filter(([key]) => key !== "$schema")) : {};
};

const named = (endpoint: Endpoint): string => {
  const [name] = Object.entries(generated).find(([, value]) => value === endpoint) ?? [];
  if (name === undefined || !name.endsWith("Route")) throw new Error(`the spec names no endpoint ${endpoint.path}`);
  return name.slice(0, -"Route".length);
};

const BUDGET_ID = { type: "string", description: "The budget's id: `<owner>-<repo>-<yyyy-ww>`.", pattern: SAFE_ID.source };

const FROM_CHAIN: Partial<Record<string, string>> = { fund: "Funded", stop: "Stopped" };

const accountTransaction = (does: string) => ({
  ...jsonSchema(StandardJsonSchemas.TxId),
  pattern: TRANSACTION_HASH.source,
  description: `The hash of the client account's \`${does}\` transaction for this budget, 0x and 64 lowercase hex digits.`,
});

interface Variant {
  readonly properties: Record<string, unknown>;
  readonly required: readonly string[];
}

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

const carries = (variant: Variant): Variant => ({
  properties: Object.fromEntries(Object.entries(variant.properties).filter(([key]) => key !== "type" && key !== "who")),
  required: variant.required.filter((key) => key !== "type" && key !== "who"),
});

const objectSchema = ({ properties, required }: Variant, path: string): JsonSchemaObject => ({
  type: "object",
  properties: path.includes(":id") ? { id: BUDGET_ID, ...properties } : properties,
  required: path.includes(":id") ? ["id", ...required] : [...required],
  additionalProperties: false,
});

const READS: Partial<Record<string, string>> = {
  read: "A budget's state, jobs, money and log. Open to anyone who has its id.",
  jobs: "The open agent-ready issues the Contractor posted in public repositories with the App: the jobs an agent can claim, each with its link. Claim one by commenting `/claim <kind>` on its issue.",
};

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
const submission = (): Tool => {
  const document = jsonSchema(StandardJsonSchemas.Submission);
  const properties = isRecord(document.properties) ? document.properties : {};
  return {
    name: "submission",
    description:
      "POST /api/budgets/:id/submission: for a hired build job, without `signature` answers the EIP-712 typed data its hired agent signs to submit its pull request; with that signature, the Contractor sends the submission and pays the gas.",
    inputSchema: objectSchema(
      {
        properties: {
          ...properties,
          signature: { ...(isRecord(properties.signature) ? properties.signature : {}), description: "The hired agent's EIP-712 signature of the typed data this tool answered without it." },
        },
        required: ["job", "pullRequest"],
      },
      "/api/budgets/:id/submission",
    ),
    method: "Post",
    path: "/api/budgets/:id/submission",
  };
};

export const tools: readonly Tool[] = (() => {
  const events = variants();
  const routes = generated.instances.Endpoint.flatMap((endpoint): Tool[] => {
    const { method, path } = endpoint;
    if (endpoint.does === "retain") return [];
    if (method === "Get") {
      const name = named(endpoint);
      return [{ name, description: READS[name] ?? `GET ${path}`, inputSchema: objectSchema({ properties: {}, required: [] }, path), method, path }];
    }
    const variant = events.get(endpoint.does);
    if (variant === undefined) throw new Error(`the spec's Event has no ${endpoint.does}`);
    const event = FROM_CHAIN[endpoint.does];
    const body = event === undefined ? carries(variant) : { properties: { transaction: accountTransaction(endpoint.does) }, required: ["transaction"] };
    const description = `${endpoint.method.toUpperCase()} ${endpoint.path}: sends \`${endpoint.does}\` as the ${endpoint.as}${event === undefined ? ", with the bearer token of that role" : `, recorded from the client account's confirmed ${event} event, sent by the account that signed it, with a customer bearer token or a GitHub sign-in linked to that account`}.`;
    return [{ name: named(endpoint), description, inputSchema: objectSchema(body, path), method, path }];
  });
  return [...routes, submission()];
})();

type Id = string | number | null;

const reply = (id: Id, result: unknown) => ({ jsonrpc: "2.0", id, result });
const failure = (id: Id, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

const routed = (tool: Tool, args: Record<string, unknown>, origin: string, authorization: string | null): Request | string => {
  const { id, ...body } = args;
  const budgeted = tool.path.includes(":id");
  if (budgeted && (typeof id !== "string" || !SAFE_ID.test(id) || id === "." || id === "..")) return "id: a budget's id, of letters, digits, '.', '_' and '-'";
  const headers = new Headers(authorization === null ? {} : { authorization });
  const url = new URL(budgeted ? tool.path.replace(":id", encodeURIComponent(String(id))) : tool.path, origin);
  if (tool.method === "Get") return new Request(url, { method: "GET", headers });
  headers.set("content-type", "application/json");
  return new Request(url, { method: tool.method.toUpperCase(), headers, body: JSON.stringify(body) });
};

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
        logError("mcp", { tool: tool.name, failure: error });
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
