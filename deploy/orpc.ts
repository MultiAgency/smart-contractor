// spec/index.md, "Story: Reach the Contractor over HTTP"
import { COMMON_ORPC_ERROR_DEFS, ORPCError } from "@orpc/client";
import { oc, type } from "@orpc/contract";
import { implement } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type * as generated from "../gen/index.ts";
import { present } from "../src/present.ts";
import { type FromChain, type Serve, send, tools } from "./mcp.ts";

type Endpoint = (typeof generated.instances.Endpoint)[number];

type Carried<E extends Endpoint> = E["method"] extends "Get"
  ? Record<never, never>
  : E["does"] extends FromChain
    ? { readonly transaction: generated.TxId }
    : Omit<Extract<generated.Event, { type: E["does"] }>, "type" | "who">;

export type Input<E extends Endpoint> = { readonly id: string } & Carried<E>;

export const contract = {
  read: oc.input(type<Input<generated.ReadRoute>>()),
  fund: oc.input(type<Input<generated.FundRoute>>()),
  merge: oc.input(type<Input<generated.MergeRoute>>()),
  stop: oc.input(type<Input<generated.StopRoute>>()),
  expire: oc.input(type<Input<generated.ExpireRoute>>()),
  endPeriod: oc.input(type<Input<generated.EndPeriodRoute>>()),
  commit: oc.input(type<Input<generated.CommitRoute>>()),
  passCheck: oc.input(type<Input<generated.PassCheckRoute>>()),
  close: oc.input(type<Input<generated.CloseRoute>>()),
};

export interface Context {
  readonly origin: string;
  readonly authorization: string | null;
  readonly serve: Serve;
}

const codeOf = (status: number): string => Object.entries(COMMON_ORPC_ERROR_DEFS).find(([, defined]) => defined.status === status)?.[0] ?? `HTTP_${status}`;

const messageOf = (body: unknown): string | undefined =>
  typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : undefined;

const answer = async (name: keyof typeof contract, input: Readonly<Record<string, unknown>>, { origin, authorization, serve }: Context): Promise<unknown> => {
  const tool = present(tools.find((each) => each.name === name), `the route ${name}`);
  const sent = await send(tool, { ...input }, origin, authorization, serve, "rpc");
  if (typeof sent === "string") throw new ORPCError("BAD_REQUEST", { message: sent });
  if (sent.ok) return sent.body;
  throw new ORPCError(codeOf(sent.status), { status: sent.status, message: messageOf(sent.body), data: sent.body });
};

const os = implement(contract).$context<Context>();

const handler = new RPCHandler(
  os.router({
    read: os.read.handler(({ input, context }) => answer("read", input, context)),
    fund: os.fund.handler(({ input, context }) => answer("fund", input, context)),
    merge: os.merge.handler(({ input, context }) => answer("merge", input, context)),
    stop: os.stop.handler(({ input, context }) => answer("stop", input, context)),
    expire: os.expire.handler(({ input, context }) => answer("expire", input, context)),
    endPeriod: os.endPeriod.handler(({ input, context }) => answer("endPeriod", input, context)),
    commit: os.commit.handler(({ input, context }) => answer("commit", input, context)),
    passCheck: os.passCheck.handler(({ input, context }) => answer("passCheck", input, context)),
    close: os.close.handler(({ input, context }) => answer("close", input, context)),
  }),
);

export const PREFIX = "/api/rpc";

export const called = async (request: Request, context: Context): Promise<Response | undefined> => {
  const { matched, response } = await handler.handle(request, { prefix: PREFIX, context });
  return matched ? response : undefined;
};
