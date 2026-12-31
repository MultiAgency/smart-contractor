import { spawn } from "node:child_process";
import { createHash, createHmac, generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { x402Facilitator } from "@x402/core/facilitator";
import { decodePaymentRequiredHeader, decodePaymentSignatureHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { toFacilitatorEvmSigner } from "@x402/evm";
import { ExactEvmScheme as ExactEvmClient } from "@x402/evm/exact/client";
import { ExactEvmScheme as ExactEvmFacilitator } from "@x402/evm/exact/facilitator";
import { statementText } from "../src/chain/link.ts";
import { ContractFactory, type HDNodeWallet, Interface, JsonRpcProvider, NonceManager, Signature, type TransactionRequest, Transaction, Wallet, toUtf8String, zeroPadValue } from "ethers";
import { createWalletClient, http, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { resolveStage } from "vibestack/alchemy";
import Stack, { kvProviders } from "../alchemy.run.ts";
import { installationToken } from "./github.ts";
import { type Budget, grace, jobAt } from "../gen/index.ts";
import type { Message } from "../src/chain/books.vibe";
import { type ContractCall, type FundingAuthorization, REFUND_GAS, SETTLE_GAS, decodeCall, fundData, fundingIn, fundingTyped, refundRefusal, refundUncommittedData, settleData, weekEnd } from "../src/chain/calls.ts";
import { TRANSACTION_HASH, rpc } from "../src/chain/rpc.ts";
import { EVERY_QUARTER_HOUR } from "./crons.ts";
import { present } from "../src/present.ts";
import { clientAccountCaps, compile } from "../src/chain/solidity.ts";
import { budgetId, parseRepository } from "../src/github/repository.ts";
import { type Sent, replay } from "../src/ledger.ts";

const pause = (ms: number) => Effect.runPromise(Effect.sleep(`${ms} millis`));
const listening = (server: ReturnType<typeof createServer>) =>
  new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
const freePort = async () => {
  const probe = createServer();
  const port = Number(new URL(await listening(probe)).port);
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

const anvilPort = await freePort();
const HISTORY = 2_000;
const anvil = spawn("anvil", ["--port", String(anvilPort), "--block-time", "1", "--slots-in-an-epoch", "1", "--timestamp", String(Math.floor(Date.now() / 1000) - HISTORY), "--silent"], { stdio: "ignore" });
const ANVIL = `http://127.0.0.1:${anvilPort}`;
const chain = new JsonRpcProvider(ANVIL, 31337, { staticNetwork: true, pollingInterval: 100 });
for (let tries = 0; (await chain.getBlockNumber().catch(() => undefined)) === undefined; tries++) {
  if (tries > 100) throw new Error(`anvil did not start on ${ANVIL}`);
  await pause(100);
}
await chain.send("anvil_mine", [`0x${HISTORY.toString(16)}`, "0x1"]);

type Person = HDNodeWallet;
const senders = new WeakMap<Person, NonceManager>();
const person = async (): Promise<Person> => {
  const wallet = Wallet.createRandom().connect(chain);
  await chain.send("anvil_setBalance", [wallet.address, `0x${(10n ** 21n).toString(16)}`]);
  senders.set(wallet, new NonceManager(wallet));
  return wallet;
};
const sender = (wallet: Person) => present(senders.get(wallet), `the sender of ${wallet.address}`);
const addressOf = (wallet: Person) => wallet.address.toLowerCase();
const sent = (wallet: Person, request: TransactionRequest) =>
  sender(wallet)
    .sendTransaction(request)
    .catch((error: unknown) => {
      sender(wallet).reset();
      throw error;
    });
const mined = async (wallet: Person, to: string, data: string, extra: TransactionRequest = {}) => {
  const sending = await sent(wallet, { to, data, ...extra });
  await sending.wait();
  return sending.hash.toLowerCase();
};
const reverting = async (wallet: Person, to: string, data: string) => {
  const sending = await sent(wallet, { to, data, gasLimit: 500_000n });
  await expect(sending.wait()).rejects.toThrow();
  return sending.hash.toLowerCase();
};

const source = (file: string) => readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8");
const compiled = compile({
  "ClientAccount.sol": source("contracts/ClientAccount.sol"),
  "AgenticCommerce.sol": source("contracts/AgenticCommerce.sol"),
  "Books.sol": source("contracts/Books.sol"),
  "TestUsdc.sol": source("test/fixtures/TestUsdc.sol"),
});
const usdcAbi = new Interface(compiled.TestUsdc.abi as never);
const accountAbi = new Interface(compiled.ClientAccount.abi as never);
const commerceAbi = new Interface(compiled.AgenticCommerce.abi as never);
const booksAbi = new Interface(compiled.Books.abi as never);

const [DEPLOYER, OPERATOR, REVENUE, FACILITATOR, CUSTOMER_WALLET, UNLINKED_WALLET, STRANGER_WALLET, AGENT_WALLET, WRITER_WALLET, REFUSED_WALLET, BROKEN_WALLET] = await Promise.all(
  Array.from({ length: 11 }, person),
);
const ADMINS = new Map(await Promise.all(["4001", "4002", "4003"].map(async (login) => [login, await person()] as const)));
const admin = (login: string) => present(ADMINS.get(login), `admin ${login}`);
const deployed = async (name: string, ...args: unknown[]) => {
  const { abi, bytecode } = present(compiled[name], `the compiled ${name}`);
  const contract = await new ContractFactory(abi as never, bytecode, sender(DEPLOYER)).deploy(...args);
  await contract.waitForDeployment();
  return (await contract.getAddress()).toLowerCase();
};
const USDC = await deployed("TestUsdc");
const COMMERCE = await deployed("AgenticCommerce", USDC);
const CLIENT_ACCOUNT = await deployed("ClientAccount", USDC, OPERATOR.address, DEPLOYER.address, COMMERCE, clientAccountCaps.maxFeePerJob, clientAccountCaps.maxCommitPerDay);
const UNLISTED_ACCOUNT = await deployed("ClientAccount", USDC, OPERATOR.address, DEPLOYER.address, COMMERCE, clientAccountCaps.maxFeePerJob, clientAccountCaps.maxCommitPerDay);
const BOOKS = await deployed("Books", OPERATOR.address, DEPLOYER.address);
const RETIRED_COMMERCE = await deployed("AgenticCommerce", USDC);
const RETIRED_ACCOUNT = await deployed("ClientAccount", USDC, OPERATOR.address, DEPLOYER.address, RETIRED_COMMERCE, clientAccountCaps.maxFeePerJob, clientAccountCaps.maxCommitPerDay);

const ALLOWANCE = 1_000_000_000n;
const approveData = (spender: string, units: bigint) => usdcAbi.encodeFunctionData("approve", [spender, units]);
const funders = [CUSTOMER_WALLET, UNLINKED_WALLET, STRANGER_WALLET, ...ADMINS.values()];
const inOrder = async (wallet: Person, calls: readonly { readonly to: string; readonly data: string }[]) => {
  const sending = await Promise.all(calls.map((call) => sent(wallet, call)));
  await Promise.all(sending.map((each) => each.wait()));
};
await inOrder(DEPLOYER, [
  ...[...funders, REVENUE].map((wallet) => ({ to: USDC, data: usdcAbi.encodeFunctionData("mint", [wallet.address, 10n ** 12n]) })),
  { to: USDC, data: usdcAbi.encodeFunctionData("refuse", [REFUSED_WALLET.address, true]) },
]);
await inOrder(REVENUE, [{ to: USDC, data: approveData(OPERATOR.address, ALLOWANCE) }]);

const settlements: string[] = [];
const facilitatorFaults = new Map<string, "lose the reply" | "fail after landing" | "refuse after landing">();
const lostReplies = new Map<string, { readonly payload: PaymentPayload; readonly requirements: PaymentRequirements }>();
const facilitatorAccount = privateKeyToAccount(FACILITATOR.privateKey as `0x${string}`);
const facilitatorClient = createWalletClient({ account: facilitatorAccount, chain: foundry, transport: http(ANVIL), pollingInterval: 100 }).extend(publicActions);
const facilitation = new x402Facilitator().register(
  "eip155:31337",
  new ExactEvmFacilitator(
    toFacilitatorEvmSigner({
      address: facilitatorAccount.address,
      getCode: (args) => facilitatorClient.getCode(args),
      readContract: (args) => facilitatorClient.readContract({ ...args, args: args.args ?? [] } as never),
      verifyTypedData: (args) => facilitatorClient.verifyTypedData(args as never),
      writeContract: (args) => facilitatorClient.writeContract({ ...args, args: args.args } as never),
      sendTransaction: (args) => facilitatorClient.sendTransaction(args),
      waitForTransactionReceipt: (args) => facilitatorClient.waitForTransactionReceipt(args),
    }),
  ),
);
const nonceOf = (payload: PaymentPayload) => (payload.payload as { authorization: { nonce: string } }).authorization.nonce.toLowerCase();
const facilitatorServer = createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const reply = (body: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value)));
    void (async () => {
      if (request.url === "/supported") return reply(facilitation.getSupported());
      const { paymentPayload, paymentRequirements } = JSON.parse(raw) as { paymentPayload: PaymentPayload; paymentRequirements: PaymentRequirements };
      if (request.url === "/verify") return reply(await facilitation.verify(paymentPayload, paymentRequirements));
      const nonce = nonceOf(paymentPayload);
      settlements.push(nonce);
      const fault = facilitatorFaults.get(nonce);
      if (fault === "lose the reply") {
        lostReplies.set(nonce, { payload: paymentPayload, requirements: paymentRequirements });
        return response.destroy();
      }
      const settled = await facilitation.settle(paymentPayload, paymentRequirements);
      if (fault === "fail after landing") return reply({ success: false, errorReason: "transaction_failed", errorMessage: "the receipt timed out", transaction: "", network: paymentRequirements.network });
      if (fault === "refuse after landing") return reply({ success: false, errorReason: "invalid_transaction_state", errorMessage: "the transaction state is invalid", transaction: "", network: paymentRequirements.network });
      return reply(settled);
    })();
  });
});
process.env.FACILITATOR_URL = await listening(facilitatorServer);
const landLate = async (nonce: string) => {
  const lost = lostReplies.get(nonce);
  if (lost === undefined) throw new Error(`no payment ${nonce} lost its reply`);
  expect(await facilitation.settle(lost.payload, lost.requirements)).toMatchObject({ success: true });
};

interface Broadcast {
  readonly hash: string;
  readonly from: string;
  readonly to: string;
  readonly data: string;
}
const broadcasts = new Map<string, Broadcast>();
const refusedBroadcasts: Broadcast[] = [];
const refusals: { readonly refuse: (sent: Broadcast) => boolean; readonly once: boolean }[] = [];
const refuseBroadcasts = (refuse: (sent: Broadcast) => boolean, once = true) => {
  const refusal = { refuse, once };
  refusals.push(refusal);
  return () => void refusals.splice(refusals.indexOf(refusal), 1);
};
const stopsBeforeCommit = new Map<string, Person>();
const stopping = new Map<string, Promise<string>>();
const kernelShows = new Map<bigint, number>();
let safeHeld: string | undefined;
const holdSafe = () =>
  Effect.promise(async () => {
    safeHeld = `0x${(await chain.getBlockNumber()).toString(16)}`;
    return Effect.sync(() => void (safeHeld = undefined));
  });
const GET_JOB = present(commerceAbi.getFunction("getJob"), "getJob").selector;
let rateLimited = 0;
const limitRate = (requests: number) => void (rateLimited = requests);
const logReads = { refused: false, reading: 0, most: 0, windows: 0 };
const relayed = async (body: string) => (await fetch(ANVIL, { method: "POST", headers: { "content-type": "application/json" }, body })).text();
const chainProxy = createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    void (async () => {
      const asked = JSON.parse(raw) as { id: unknown; method: string; params: unknown[] };
      const answer = (text: string) => response.writeHead(200, { "content-type": "application/json" }).end(text);
      if (rateLimited > 0) {
        rateLimited -= 1;
        if (rateLimited % 2 === 0) return response.writeHead(429).end();
        return answer(JSON.stringify({ jsonrpc: "2.0", id: asked.id, error: { code: -32007, message: "25/second request limit reached" } }));
      }
      const reading = asked.method === "eth_getLogs";
      if (reading) {
        logReads.reading += 1;
        logReads.most = Math.max(logReads.most, logReads.reading);
        logReads.windows += 1;
        const { fromBlock = "earliest", toBlock = "latest" } = asked.params[0] as { fromBlock?: string; toBlock?: string };
        const tip = await chain.getBlockNumber();
        const at = (tag: string) => (tag === "earliest" ? 0 : /^0x/.test(tag) ? Number(tag) : tip);
        const refusal = at(toBlock) - at(fromBlock) > 200 ? "eth_getLogs is limited to a 200 range" : logReads.refused ? "over rate limit" : undefined;
        if (refusal !== undefined) {
          logReads.reading -= 1;
          return answer(JSON.stringify({ jsonrpc: "2.0", id: asked.id, error: { code: -32614, message: refusal } }));
        }
      }
      if (asked.method === "eth_sendRawTransaction") {
        const transaction = Transaction.from(asked.params[0] as string);
        const sent = { hash: present(transaction.hash, "the sent transaction's hash").toLowerCase(), from: present(transaction.from, "the sent transaction's sender").toLowerCase(), to: (transaction.to ?? "").toLowerCase(), data: transaction.data.toLowerCase() };
        const refusal = refusals.find(({ refuse }) => refuse(sent));
        if (refusal !== undefined) {
          if (refusal.once) refusals.splice(refusals.indexOf(refusal), 1);
          refusedBroadcasts.push(sent);
          return answer(JSON.stringify({ jsonrpc: "2.0", id: asked.id, error: { code: -32003, message: "insufficient funds for gas * price + value" } }));
        }
        broadcasts.set(sent.hash, sent);
        const decoded = sent.to === CLIENT_ACCOUNT ? decodeCall(sent.data) : undefined;
        const committing = decoded?.fn === "commit" ? present(decoded.words[1], "the committed budget's key") : undefined;
        const stopper = committing === undefined ? undefined : stopsBeforeCommit.get(committing);
        if (committing !== undefined && stopper !== undefined) {
          stopsBeforeCommit.delete(committing);
          stopping.set(sent.hash, mined(stopper, CLIENT_ACCOUNT, accountAbi.encodeFunctionData("stop", [`0x${committing}`])));
        }
        await stopping.get(sent.hash);
      }
      const safe = asked.method === "eth_getBlockByNumber" && asked.params[0] === "safe" && safeHeld !== undefined;
      const text = await relayed(safe ? JSON.stringify({ ...asked, params: [safeHeld, ...asked.params.slice(1)] }) : raw);
      if (reading) logReads.reading -= 1;
      const call = asked.method === "eth_call" ? (asked.params[0] as { to?: string; data?: string }) : undefined;
      if (call?.to?.toLowerCase() !== COMMERCE || !call.data?.startsWith(GET_JOB)) return answer(text);
      const [jobId] = commerceAbi.decodeFunctionData("getJob", call.data) as unknown as [bigint];
      const status = kernelShows.get(jobId);
      if (status === undefined) return answer(text);
      const relayedAnswer = JSON.parse(text) as { result: string };
      const [job] = commerceAbi.decodeFunctionResult("getJob", relayedAnswer.result);
      const shown = commerceAbi.encodeFunctionResult("getJob", [{ ...(job as { toObject(): object }).toObject(), status }]);
      return answer(JSON.stringify({ ...relayedAnswer, result: shown }));
    })();
  });
});

process.env.CHAIN = "eip155:31337";
process.env.CHAIN_RPC = await listening(chainProxy);
process.env.USDC_ADDRESS = USDC;
process.env.USDC_NAME = "USDC";
process.env.USDC_VERSION = "2";
process.env.CONTRACTOR_ACCOUNT = addressOf(REVENUE);
process.env.OPERATOR_KEY = OPERATOR.privateKey;
process.env.BOOKS_ADDRESS = BOOKS;
process.env.CLIENT_ACCOUNT_ADDRESS = CLIENT_ACCOUNT;
process.env.COMMERCE_ADDRESS = COMMERCE;
process.env.RETAINER_USDC = "8";
process.env.RETIRED_CLIENT_ACCOUNTS = JSON.stringify([{ address: RETIRED_ACCOUNT, commerce: RETIRED_COMMERCE }]);

const AGENT = addressOf(AGENT_WALLET);

const WRITER = addressOf(WRITER_WALLET);
const REFUSED = addressOf(REFUSED_WALLET);
const BROKEN = addressOf(BROKEN_WALLET);
const CUSTOMER = addressOf(CUSTOMER_WALLET);
process.env.CUSTOMER_ACCOUNT = CUSTOMER;
const UNLINKED = addressOf(UNLINKED_WALLET);
const OPERATOR_ADDRESS = addressOf(OPERATOR);
const REVENUE_ADDRESS = addressOf(REVENUE);
const ACP = { Open: 0, Funded: 1, Submitted: 2, Completed: 3, Rejected: 4, Expired: 5 } as const;
const UNITS_PER_CENT = 10_000n;
const TRANSFER = present(usdcAbi.getEvent("Transfer"), "Transfer").topicHash;
const LOGGED = present(booksAbi.getEvent("Logged"), "Logged").topicHash;

const untimed = (log: readonly Sent[]) => log.filter(({ event }) => event.type !== "tick");
const hashOf = (budget: string) => createHash("sha256").update(budget).digest("hex");
const word = (value: bigint) => value.toString(16).padStart(64, "0");

const CONTRACTOR_LOGIN = "acme-contractor";
process.env.CONTRACTOR_LOGIN = CONTRACTOR_LOGIN;
process.env.CONTRACTOR_ID = "110";
process.env.GITHUB_CLIENT_ID = "Iv1.test";
process.env.GITHUB_CLIENT_SECRET = "github-client-secret";
const githubApp = generateKeyPairSync("rsa", { modulusLength: 2048 });
process.env.GITHUB_APP_PRIVATE_KEY = githubApp.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const gitHubClosing = new Map<string, unknown[]>();
const gitHubRuns = new Map<string, { name: string; status: string; conclusion: string | null }[]>();
const gitHubFailing = new Set<string>();
const minted: { installation: string; iss: unknown; lifetime: number }[] = [];
const gitHubComments: { path: string; body: string; token: string | undefined }[] = [];
const gitHubOpened: { path: string; title: string; body: string; labels: string[] }[] = [];
const githubIds = new Map([["em-agent", 101], ["cy-agent", 102], ["eve-agent", 103], ["acme-owner", 104], ["acme-admin-4001", 105], ["acme-admin-4002", 106], ["acme-admin-4003", 107], ["lu-agent", 108], ["jo-agent", 109], [CONTRACTOR_LOGIN, 110], ["general-contractor[bot]", 364949984]]);
const repositoryAdmins = new Map<string, readonly string[]>();
const gitHubReads = new Map<string, unknown>();
const gitHubRequests: string[] = [];
const repositoryReaders = new Map<string, readonly string[]>();
const backfilled = `backfilled-${Date.now()}`;
const installedOnGitHub = new Map<number, string>();
const ALERT_REPOSITORY = "MultiAgency/smart-contractor";
const alertIssues: { number: number; title: string; body: string; state: "open" | "closed"; labels: string[]; comments: string[]; token: string | undefined }[] = [];
const alertLabels = new Set<string>();
const reconciling = Promise.withResolvers<void>();
const listedInstallations = () => [
  [{ id: 900_001, account: { login: backfilled }, suspended_at: null }],
  [
    { id: 900_002, account: { login: backfilled }, suspended_at: "2026-12-01T00:00:00Z" },
    ...[...installedOnGitHub].map(([id, login]) => ({ id, account: { login }, suspended_at: null })),
  ],
];
const listedRepositories = new Map([
  ["ghs_installation_900001", [[{ id: 9001, full_name: `${backfilled}/tools`, private: false }], [{ id: 9002, full_name: `${backfilled}/vault`, private: true }]]],
  ["ghs_installation_900002", [[{ id: 9003, full_name: `${backfilled}/frozen`, private: false }]]],
]);
const appSigned = (authorization: string | undefined) => {
  const [header, payload, signature] = (authorization ?? "").replace(/^Bearer /, "").split(".");
  const signed =
    header !== undefined && payload !== undefined && signature !== undefined && verify("sha256", Buffer.from(`${header}.${payload}`), githubApp.publicKey, Buffer.from(signature, "base64url"));
  return signed ? (JSON.parse(Buffer.from(payload, "base64url").toString()) as { iss: unknown; iat: number; exp: number }) : undefined;
};
type FakeOption = { id: string; name: string; color?: string; description?: string };
type FakeProject = { id: string; owner: string; title: string; url: string; public: boolean; options: FakeOption[]; job: boolean; items: Map<string, { id: string; job?: string; column?: string }> };
const gitHubBoards = { organizations: new Set(["acme"]), forbidden: new Set<string>(), owners: [] as string[], searched: [] as string[], projects: [] as FakeProject[], failNext: 0, gone: new Set<string>(), goneAsked: [] as string[], hidden: new Set<string>() };
let fakeOptionIds = 0;
const refusedByGitHub = (type: string, message: string) => Object.assign(new Error(message), { type });
const projectNode = (project: FakeProject) => ({
  id: project.id,
  title: project.title,
  url: project.url,
  public: project.public,
  fields: { nodes: [{ id: `${project.id}/status`, name: "Status", options: project.options }, ...(project.job ? [{ id: `${project.id}/job`, name: "Job" }] : [])] },
});
const projectsReply = (query: string, variables: Record<string, string>): unknown => {
  const project = gitHubBoards.projects.find((each) => each.id === variables.project || `${each.id}/status` === variables.field);
  if (query.includes("repositoryOwner(")) {
    gitHubBoards.owners.push(variables.owner);
    gitHubBoards.searched.push(variables.title);
    if (!gitHubBoards.organizations.has(variables.owner)) return { repository: { isPrivate: gitHubBoards.hidden.has(`${variables.owner}/${variables.name}`) }, repositoryOwner: { __typename: "User" } };
    const matching = gitHubBoards.projects.filter((each) => each.owner === variables.owner && each.title.includes(variables.title));
    const from = Number(variables.after ?? 0);
    const nodes = matching.slice(from, from + 100).map(projectNode);
    return { repository: { isPrivate: gitHubBoards.hidden.has(`${variables.owner}/${variables.name}`) }, repositoryOwner: { __typename: "Organization", id: `O_${variables.owner}`, projectsV2: { pageInfo: { hasNextPage: from + 100 < matching.length, endCursor: String(from + 100) }, nodes } } };
  }
  if (query.includes("createProjectV2(")) {
    const owner = variables.owner.slice(2);
    const made: FakeProject = { id: `PVT_${gitHubBoards.projects.length + 1}`, owner, title: variables.title, url: `https://github.com/orgs/${owner}/projects/${gitHubBoards.projects.length + 1}`, public: true, options: [{ id: "todo", name: "Todo" }], job: false, items: new Map() };
    gitHubBoards.projects.push(made);
    return { createProjectV2: { projectV2: projectNode(made) } };
  }
  if (project === undefined) throw new Error(`no project for ${query}`);
  if (query.includes("updateProjectV2Field(")) {
    project.options = (variables.options as unknown as (Omit<FakeOption, "id"> & { id?: string })[]).map((option) => ({ ...option, id: option.id ?? `${project.id}/${option.name}/${++fakeOptionIds}` }));
    for (const item of project.items.values()) if (!project.options.some((option) => option.name === item.column)) item.column = undefined;
    return { updateProjectV2Field: { projectV2Field: { options: project.options } } };
  }
  if (query.includes("updateProjectV2(")) {
    project.public = !query.includes("public: false");
    return { updateProjectV2: { projectV2: { id: project.id } } };
  }
  if (query.includes("createProjectV2Field(")) {
    project.job = true;
    return { createProjectV2Field: { projectV2Field: { id: `${project.id}/job` } } };
  }
  if (query.includes("addProjectV2ItemById(")) {
    if (gitHubBoards.gone.has(variables.content)) {
      gitHubBoards.goneAsked.push(variables.content);
      throw refusedByGitHub("NOT_FOUND", `Could not resolve to a node with the global id of '${variables.content}'`);
    }
    const item = project.items.get(variables.content) ?? { id: `${project.id}/${variables.content}` };
    project.items.set(variables.content, item);
    return { addProjectV2ItemById: { item: { id: item.id } } };
  }
  if (!query.includes("updateProjectV2ItemFieldValue(")) throw new Error(`unexpected ${query}`);
  const item = [...project.items.values()].find((each) => each.id === variables.item);
  if (item === undefined) throw refusedByGitHub("NOT_FOUND", `Could not resolve to a node with the global id of '${variables.item}'`);
  if (variables.text !== undefined) item.job = variables.text;
  else item.column = project.options.find((option) => option.id === variables.option)?.name ?? (() => { throw refusedByGitHub("VALIDATION", "The single select option Id does not belong to the field"); })();
  return { updateProjectV2ItemFieldValue: { projectV2Item: { id: item.id } } };
};
const graphqlRequest = (raw: string) => {
  const { query, variables } = JSON.parse(raw) as { query: string; variables?: Record<string, unknown> };
  const named = typeof variables?.owner === "string" && typeof variables.name === "string" ? ` /repos/${variables.owner}/${variables.name}` : "";
  return `POST /graphql ${/^\s*(\w+)/.exec(query)?.[1]}${named}`;
};
const exchangedCodes = new Set<string>();
const limitedCodes = new Set<string>();
const userInstallations = new Map<string, Record<string, readonly object[]>>();
const github = createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const reply = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    gitHubRequests.push(request.url === "/graphql" ? graphqlRequest(raw) : `${request.method} ${request.url}`);
    if (request.method === "POST" && request.url === "/login/oauth/access_token") {
      const { client_id, client_secret, code } = JSON.parse(raw) as { client_id: string; client_secret: string; code: string };
      if (code.includes("~") && !limitedCodes.has(code)) {
        limitedCodes.add(code);
        return response.writeHead(429, { "content-type": "text/plain", "retry-after": "300" }).end("Access to this site has been restricted.");
      }
      const known = client_id === "Iv1.test" && client_secret === "github-client-secret" && code.startsWith("code-") && !exchangedCodes.has(code);
      exchangedCodes.add(code);
      return reply(200, known ? { access_token: `token-${code.slice(5).split("~")[0]}` } : { error: "bad_verification_code" });
    }
    const minting = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(request.url ?? "");
    if (request.method === "POST" && minting) {
      const claims = appSigned(request.headers.authorization);
      if (claims === undefined) return reply(401, {});
      minted.push({ installation: minting[1] ?? "", iss: claims.iss, lifetime: claims.exp - claims.iat });
      const token = listedRepositories.has(`ghs_installation_${minting[1]}`) ? `ghs_installation_${minting[1]}` : "ghs_installation";
      return reply(201, { token, expires_at: "2026-12-05T13:00:00Z" });
    }
    const listing = /^\/(app\/installations|installation\/repositories)\?per_page=100(?:&page=(\d+))?$/.exec(request.url ?? "");
    if (request.method === "GET" && listing) {
      const page = Number(listing[2] ?? "1");
      const answer = () => {
        const pages =
          listing[1] === "app/installations"
            ? appSigned(request.headers.authorization) && listedInstallations()
            : listedRepositories.get((request.headers.authorization ?? "").replace(/^Bearer /, ""));
        if (pages === undefined) return reply(401, { message: "Bad credentials" });
        const next = page < pages.length ? { link: `<${process.env.GITHUB_API}/${listing[1]}?per_page=100&page=${page + 1}>; rel="next"` } : {};
        const entries = pages[page - 1] ?? [];
        response.writeHead(200, { "content-type": "application/json", ...next });
        return response.end(JSON.stringify(listing[1] === "app/installations" ? entries : { total_count: entries.length, repositories: entries }));
      };
      if (listing[1] === "app/installations" && page === 1) return void reconciling.promise.then(answer);
      return answer();
    }
    if (request.method === "POST" && request.url === "/graphql") {
      const { query, variables } = JSON.parse(raw) as { query: string; variables: Record<string, string> };
      if (!query.includes("pullRequest(")) {
        if (gitHubBoards.failNext > 0) {
          gitHubBoards.failNext -= 1;
          return reply(200, { data: null, errors: [{ message: "Something went wrong while executing your query." }] });
        }
        if (query.includes("repositoryOwner(") && gitHubBoards.forbidden.has(variables.owner)) {
          gitHubBoards.owners.push(variables.owner);
          return reply(200, { data: { repositoryOwner: null }, errors: [{ type: "FORBIDDEN", message: "Resource not accessible by integration" }] });
        }
        try {
          return reply(200, { data: projectsReply(query, variables) });
        } catch (error) {
          if (!(error instanceof Error && "type" in error)) throw error;
          return reply(200, { data: null, errors: [{ type: error.type, message: error.message }] });
        }
      }
      const { owner, name, number } = variables as unknown as { owner: string; name: string; number: number };
      const nodes = gitHubClosing.get(`${owner}/${name}#${number}`);
      return reply(200, { data: { repository: { pullRequest: nodes === undefined ? null : { closingIssuesReferences: { nodes } } } } });
    }
    const alerting = new RegExp(`^/repos/${ALERT_REPOSITORY}/(labels(?:/([^/?]+))?|issues(?:\\?labels=alert&state=all&per_page=100|/(\\d+)(/comments)?)?)$`).exec(request.url ?? "");
    if (alerting && request.headers.authorization === "Bearer ghs_installation") {
      if (gitHubFailing.has(request.url ?? "")) return reply(502, { message: "Server Error" });
      const [, , label, number, comments] = alerting;
      const issue = alertIssues.find((found) => String(found.number) === number);
      if (request.method === "GET" && label !== undefined) return alertLabels.has(label) ? reply(200, { name: label }) : reply(404, { message: "Not Found" });
      if (request.method === "POST" && alerting[1] === "labels") {
        alertLabels.add((JSON.parse(raw) as { name: string }).name);
        return reply(201, {});
      }
      if (request.method === "GET" && alerting[1]?.startsWith("issues?")) {
        return reply(200, alertIssues.filter((found) => found.labels.includes("alert")).map(({ number, title, state }) => ({ number, title, state })));
      }
      if (request.method === "POST" && alerting[1] === "issues") {
        const { title, body, labels } = JSON.parse(raw) as { title: string; body: string; labels: string[] };
        alertIssues.push({ number: alertIssues.length + 1, title, body, state: "open", labels, comments: [], token: request.headers.authorization });
        return reply(201, { number: alertIssues.length, html_url: `https://github.com/${ALERT_REPOSITORY}/issues/${alertIssues.length}` });
      }
      if (request.method === "PATCH" && issue !== undefined && comments === undefined) {
        issue.state = (JSON.parse(raw) as { state: "open" | "closed" }).state;
        return reply(200, {});
      }
      if (request.method === "POST" && issue !== undefined && comments !== undefined) {
        issue.comments.push((JSON.parse(raw) as { body: string }).body);
        return reply(201, { html_url: `https://github.com/${ALERT_REPOSITORY}/issues/${issue.number}#issuecomment-${issue.comments.length}` });
      }
    }
    if (request.method === "POST" && /^\/repos\/[^/]+\/[^/]+\/issues$/.test(request.url ?? "") && request.headers.authorization === "Bearer ghs_installation") {
      const { title, body, labels } = JSON.parse(raw) as { title: string; body: string; labels: string[] };
      gitHubOpened.push({ path: request.url ?? "", title, body, labels });
      return reply(201, { number: 100 + gitHubOpened.length, html_url: `https://github.com${request.url?.replace("/repos", "")}/${100 + gitHubOpened.length}` });
    }
    const commenting = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(request.url ?? "");
    if (request.method === "POST" && commenting) {
      if (gitHubFailing.has(request.url ?? "")) return reply(502, { message: "Server Error" });
      gitHubComments.push({ path: request.url ?? "", body: (JSON.parse(raw) as { body: string }).body, token: request.headers.authorization });
      return reply(201, { html_url: `https://github.com${request.url?.replace("/repos", "").replace("/comments", "")}#issuecomment-${gitHubComments.length}` });
    }
    const ci = /^\/repos\/[^/]+\/[^/]+\/(?:commits\/([0-9a-f]{40})\/(check-runs|status)|rules\/branches\/main|branches\/main)(?:\?per_page=100)?$/.exec(request.url ?? "");
    if (request.method === "GET" && ci) {
      if (ci[2] === "check-runs" && gitHubFailing.has(ci[1] ?? "")) return reply(502, { message: "Server Error" });
      if (ci[2] === "check-runs") return reply(200, { total_count: gitHubRuns.get(ci[1] ?? "")?.length ?? 0, check_runs: (gitHubRuns.get(ci[1] ?? "") ?? []).map((run, index) => ({ id: index + 1, ...run })) });
      if (ci[2] === "status") return reply(200, { state: "pending", total_count: 0, statuses: [] });
      return reply(200, request.url?.includes("/rules/") ? [] : { name: "main" });
    }
    if (request.method === "GET" && request.url?.startsWith("/search/issues?") && request.headers.authorization?.startsWith("Bearer ghs_installation")) {
      return reply(200, gitHubReads.get(request.url) ?? { total_count: 0, items: [] });
    }
    const installed = request.method === "GET" && request.headers.authorization === "Bearer ghs_installation";
    if (installed && gitHubReads.has(request.url ?? "")) {
      const read = gitHubReads.get(request.url ?? "");
      if (Array.isArray(read) && read.length > 100 && request.url?.includes("/issues?")) {
        response.writeHead(200, { "content-type": "application/json", link: `<${process.env.GITHUB_API}${request.url}&page=2>; rel="next"` });
        return response.end(JSON.stringify(read.slice(0, 100)));
      }
      return typeof read === "string" ? response.writeHead(200, { "content-type": "text/plain" }).end(read) : reply(200, read);
    }
    if (installed && request.url?.endsWith("/issues?state=open&labels=agent-ready&per_page=100")) return reply(200, []);
    const byId = /^\/user\/(\d+)$/.exec(request.url ?? "");
    if (installed && byId) {
      const login = [...githubIds].find(([, id]) => String(id) === byId[1])?.[0];
      return login === undefined ? reply(404, { message: "Not Found" }) : reply(200, { login, id: Number(byId[1]) });
    }
    const permission = /^\/repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(request.url ?? "");
    if (installed && permission) {
      if (gitHubFailing.has(request.url ?? "")) return reply(502, { message: "Server Error" });
      if (gitHubFailing.has(permission[1] ?? "")) return reply(502, { message: "Server Error" });
      const id = githubIds.get(permission[2] ?? "");
      if (id === undefined) return reply(404, { message: "Not Found" });
      const admin = repositoryAdmins.get(permission[1] ?? "")?.includes(permission[2] ?? "") === true;
      const reader = repositoryReaders.get(permission[1] ?? "")?.includes(permission[2] ?? "") === true;
      const granted = admin ? "admin" : reader ? "read" : "none";
      return reply(200, { permission: granted, role_name: granted, user: { login: permission[2], id } });
    }
    const token = /^Bearer token-(\S+)$/.exec(request.headers.authorization ?? "");
    const own = /^\/user\/installations(?:\/(\d+)\/repositories)?\?per_page=100$/.exec(request.url ?? "");
    if (own && token) {
      if (gitHubFailing.has("/user/installations")) return reply(502, {});
      if (own[1] === "13") return reply(403, { message: "This installation has been suspended" });
      const all = userInstallations.get(token[1]) ?? {};
      return reply(200, own[1] === undefined ? { installations: Object.keys(all).map((id) => ({ id: Number(id) })) } : { repositories: all[own[1]] ?? [] });
    }
    if (request.url === "/user" && token) return reply(200, { login: token[1], id: githubIds.get(token[1]) });
    return reply(401, { message: "Bad credentials" });
  });
});
await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
process.env.GITHUB_WEB = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
process.env.GITHUB_API = process.env.GITHUB_WEB;

// spec/index.md, "Story: Fund a budget"
const authorizedFunding = async (funder: Person, account: string, budgetKey: string, units: bigint, periodEnd: number, chainId = 31_337) => {
  const authorization: FundingAuthorization = {
    usdc: { address: USDC, name: "USDC", version: "2" },
    chainId,
    account,
    customer: addressOf(funder),
    budgetKey,
    units,
    periodEnd,
    validAfter: (await chain.getBlock("latest").then((block) => present(block, "the latest block").timestamp)) - 600,
  };
  const { domain, types: { ReceiveWithAuthorization }, message } = fundingTyped(authorization);
  return { authorization, signature: await funder.signTypedData(domain, { ReceiveWithAuthorization: [...ReceiveWithAuthorization] }, message) };
};
const signedFundData = async (funder: Person, account: string, budgetKey: string, units: bigint, periodEnd: number) => {
  const { authorization, signature } = await authorizedFunding(funder, account, budgetKey, units, periodEnd);
  return fundData(authorization, signature);
};
const fundInAccount = ({ funds, units, periodEnd, account = CLIENT_ACCOUNT, funder = CUSTOMER_WALLET }: { funds: string; units: bigint; periodEnd: number; account?: string; funder?: Person }) =>
  Effect.promise(async () => mined(funder, account, await signedFundData(funder, account, funds, units, periodEnd)));
const unsentFunding = ({ funds, units, periodEnd, funder = CUSTOMER_WALLET }: { funds: string; units: bigint; periodEnd: number; funder?: Person }) =>
  Effect.promise(async () => {
    const data = await signedFundData(funder, CLIENT_ACCOUNT, funds, units, periodEnd);
    const signer = sender(funder);
    const nonce = signer.getNonce("pending");
    signer.increment();
    const raw = await signer.signTransaction(await signer.populateTransaction({ to: CLIENT_ACCOUNT, data, nonce: await nonce }));
    const transaction = present(Transaction.from(raw).hash, "the signed transaction's hash").toLowerCase();
    return { transaction, land: Effect.promise(async () => void (await (await chain.broadcastTransaction(raw)).wait())) };
  });

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
const keyOf = (base: string, budget: string) =>
  HttpClient.get(`${base}/api/budgets/${budget}`).pipe(
    Effect.flatMap((response) => response.json),
    Effect.map((body) => (body as { readonly key: string }).key),
  );

const stopInAccount = ({ key, funder = CUSTOMER_WALLET }: { key: string; funder?: Person }) =>
  Effect.promise(() => mined(funder, CLIENT_ACCOUNT, accountAbi.encodeFunctionData("stop", [`0x${key}`])));

interface AccountCallOnChain {
  readonly fn: string;
  readonly job: number;
  readonly words: readonly string[];
  readonly transaction: string;
  readonly from: string;
  readonly to: string;
  readonly ran: boolean;
}
const accountCalls = (key: string) =>
  Effect.promise(async () => {
    const made: AccountCallOnChain[] = [];
    for (const sent of broadcasts.values()) {
      const decoded = sent.to === CLIENT_ACCOUNT ? decodeCall(sent.data) : undefined;
      if (decoded === undefined || decoded.words[1] !== key) continue;
      const receipt = await chain.getTransactionReceipt(sent.hash);
      if (receipt === null) continue;
      const job = decoded.fn === "refundUncommitted" ? 0 : Number(BigInt(`0x${decoded.words[2]}`));
      made.push({ fn: decoded.fn, job, words: decoded.words, transaction: sent.hash, from: sent.from, to: sent.to, ran: receipt.status === 1 });
    }
    return made;
  });
const accountCallsUntil = (key: string, found: (made: readonly AccountCallOnChain[]) => boolean, what: string) =>
  accountCalls(key).pipe(
    Effect.filterOrFail(found, () => new Error(what)),
    Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }),
  );

const accountJob = (customer: string, key: string, job: number, account = CLIENT_ACCOUNT) =>
  Effect.promise(async () => {
    const [jobId, status] = accountAbi.decodeFunctionResult("jobs", await chain.call({ to: account, data: accountAbi.encodeFunctionData("jobs", [customer, `0x${key}`, job]) })) as unknown as [bigint, bigint];
    return { jobId, status: Number(status) };
  });
const ACCOUNT_JOB = { Unhired: 0, Committed: 1, Released: 2, Refunded: 3 } as const;

const paidTo = (account: string) =>
  Effect.promise(async () =>
    Promise.all(
      (await chain.getLogs({ address: USDC, topics: [TRANSFER, null, zeroPadValue(account, 32)], fromBlock: 0 })).map(async (log) => ({
        transaction: log.transactionHash.toLowerCase(),
        sender: present(await chain.getTransaction(log.transactionHash), "the paying transaction").from.toLowerCase(),
        from: `0x${present(log.topics[1], "the transfer's sender topic").slice(26)}`,
        value: BigInt(log.data),
      })),
    ),
  );

const booksOf = (key: string) =>
  Effect.promise(async () =>
    Promise.all(
      (await chain.getLogs({ address: BOOKS, topics: [LOGGED, `0x${key}`], fromBlock: 0 })).map(async (log) => {
        const text = toUtf8String(present(booksAbi.parseLog(log), "the books log").args.message as string);
        return { transaction: log.transactionHash.toLowerCase(), writer: present(await chain.getTransaction(log.transactionHash), "the books transaction").from.toLowerCase(), text, message: JSON.parse(text) as Message };
      }),
    ),
  );
const booksUntil = (key: string, enough: number, what: string) =>
  booksOf(key).pipe(
    Effect.filterOrFail((written) => written.length >= enough, () => new Error(what)),
    Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }),
  );

const payer = (wallet: Person) => ({
  address: wallet.address as `0x${string}`,
  signTypedData: ({ domain, types, message }: { domain: Record<string, unknown>; types: Record<string, unknown>; message: Record<string, unknown> }) => {
    const { EIP712Domain: _, ...signed } = types;
    return wallet.signTypedData(domain, signed as never, message) as Promise<`0x${string}`>;
  },
});
const pay = async (requirements: PaymentRequirements, wallet: Person, { amount = requirements.amount, validFor = requirements.maxTimeoutSeconds }: { amount?: string; validFor?: number } = {}): Promise<string> => {
  const { payload } = await new ExactEvmClient(payer(wallet)).createPaymentPayload(2, { ...requirements, amount, maxTimeoutSeconds: validFor });
  return encodePaymentSignatureHeader({ x402Version: 2, accepted: requirements, payload } as PaymentPayload);
};
const paymentNonce = (payment: string) => nonceOf(decodePaymentSignatureHeader(payment));
const AUTHORIZATION_USED = present(usdcAbi.getEvent("AuthorizationUsed"), "AuthorizationUsed").topicHash;
const paidIn = ({ wallet, nonce }: { readonly wallet: Person; readonly nonce: string }) =>
  Effect.promise(async () => {
    const [used] = await chain.getLogs({ address: USDC, topics: [AUTHORIZATION_USED, zeroPadValue(wallet.address, 32), nonce], fromBlock: 0 });
    return used?.transactionHash.toLowerCase();
  });

const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const providers = await kvProviders(import.meta.url);

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers,
  dev: true,
  sidecar: false,
  stage,
});

const WEBHOOK_SECRET = "the App's webhook secret";
process.env.GITHUB_WEBHOOK_SECRET = WEBHOOK_SECRET;

process.env.CONTRACTOR_MODEL = "test-model";
process.env.NEARAI_API_KEY = "test-key";
process.env.NEARAI_BASE_URL = `${process.env.GITHUB_WEB}/nearai`;

const stack = beforeAll(deploy(Stack));
afterAll(destroy(Stack));
afterAll(Effect.sync(() => void facilitatorServer.close()));
afterAll(Effect.sync(() => void chainProxy.close()));
afterAll(Effect.sync(() => void github.close()));
afterAll(Effect.sync(() => void anvil.kill()));

const signIn = async (base: string, login: string): Promise<string> => {
  const started = await fetch(`${base}/api/github/login?return=/link`, { redirect: "manual" });
  const state = new URL(started.headers.get("location") ?? "").searchParams.get("state") ?? "";
  const cookie = (headers: Headers, name: string) => headers.getSetCookie().map((line) => line.split(";")[0]).find((pair) => pair.startsWith(`${name}=`)) ?? "";
  const done = await fetch(`${base}/api/github/callback?code=code-${login}~${state}&state=${state}`, { redirect: "manual", headers: { cookie: cookie(started.headers, "sc_oauth") } });
  return cookie(done.headers, "sc_session");
};

// spec/index.md, "Story: Reach the Contractor over HTTP"
const mcpSignIn = async (base: string, login: string, decision: "approve" | "deny") => {
  const session = await signIn(base, login);
  const redirect = "http://127.0.0.1:9/callback";
  const registered = await fetch(`${base}/api/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Test <client>", redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  const { client_id: client } = (await registered.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const asked = new URL(`${base}/api/oauth/authorize`);
  const query = { response_type: "code", client_id: client, redirect_uri: redirect, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s1", scope: "contractor", resource: `${base}/api/mcp` };
  for (const [name, value] of Object.entries(query)) asked.searchParams.set(name, value);
  const signedOut = await fetch(asked, { redirect: "manual" });
  const page = await fetch(asked, { redirect: "manual", headers: { cookie: session } });
  const html = await page.text();
  const consent = page.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");
  const handle = present(/name="handle" value="([^"]+)"/.exec(html)?.[1], "the consent form's handle");
  const answered = await fetch(asked, { method: "POST", redirect: "manual", headers: { cookie: `${session}; ${consent}`, origin: base, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ handle, decision }) });
  const back = new URL(answered.headers.get("location") ?? redirect);
  const code = back.searchParams.get("code");
  const exchanged = code === null ? undefined : await fetch(`${base}/api/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: client, code_verifier: verifier, resource: `${base}/api/mcp` }),
  });
  const token = exchanged === undefined ? undefined : ((await exchanged.json()) as { access_token?: string }).access_token;
  return { signedOut: { status: signedOut.status, location: signedOut.headers.get("location") }, page: { status: page.status, html }, back: { origin: back.origin, error: back.searchParams.get("error"), state: back.searchParams.get("state") }, token };
};

const linkAs = (base: string, login: string, wallet: Person) =>
  Effect.promise(async () => {
    const account = addressOf(wallet);
    const session = await signIn(base, login);
    const json = { "content-type": "application/json", cookie: session };
    const asked = (await (await fetch(`${base}/api/link/challenge`, { method: "POST", headers: json, body: JSON.stringify({ account }) })).json()) as { challenge: string };
    const signature = await wallet.signMessage(asked.challenge);
    const linked = await fetch(`${base}/api/link`, { method: "POST", headers: json, body: JSON.stringify({ account, challenge: asked.challenge, signature }) });
    expect(linked.status).toBe(200);
  });

const linkCustomer = (base: string) => linkAs(base, "acme-owner", CUSTOMER_WALLET);

let installations = 0;
const installRepository = (base: string, slug: string, admins: readonly string[] = ["acme-owner"], isPrivate = false, id = Date.now() * 100 + (installations++ % 100)) =>
  Effect.promise(async () => {
    repositoryAdmins.set(slug, admins);
    const body = JSON.stringify({ action: "created", installation: { id, account: { login: slug.split("/")[0] } }, repositories: [{ id, full_name: slug, private: isPrivate }] });
    const delivered = await fetch(`${base}/api/github/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "installation", "x-hub-signature-256": hmac(WEBHOOK_SECRET, body) },
      body,
    });
    expect(delivered.status).toBe(200);
    installedOnGitHub.set(id, present(slug.split("/")[0], `the owner of ${slug}`));
    return budgetId(present(parseRepository(slug), `the repository ${slug}`), new Date());
  });

const fund = (base: string, budget: string, body: unknown, headers?: Record<string, string>) =>
  Effect.gen(function* () {
    const as = headers ?? { authorization: `Bearer ${Redacted.value((yield* stack).bearerTokens.Customer)}` };
    const response = yield* HttpClient.post(`${base}/api/budgets/${budget}/fund`, { body: HttpBody.jsonUnsafe(body), headers: as });
    return { status: response.status, body: yield* response.json };
  });

const retainAs = (base: string, budget: string, wallet: Person) =>
  Effect.gen(function* () {
    const retain = (headers: Record<string, string> = {}) => HttpClient.post(`${base}/api/budgets/${budget}/retain`, { body: HttpBody.jsonUnsafe({}), headers });
    const unpaid = yield* retain();
    const [requirements] = decodePaymentRequiredHeader(unpaid.headers["payment-required"]).accepts;
    yield* unpaid.text;
    const paid = yield* retain({ "payment-signature": yield* Effect.promise(() => pay(present(requirements, "the payment requirements"), wallet)) });
    return { status: paid.status, body: (yield* paid.json) as Record<string, unknown> };
  });

const retainAsCustomer = (base: string, budget: string) =>
  Effect.gen(function* () {
    const paid = yield* retainAs(base, budget, CUSTOMER_WALLET);
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ budget: { customer: CUSTOMER } });
  });

// spec/balance/account.md, "Only a linked admin of the repository retains its current window, once, and that retainer is the window's allowance for write and starter jobs"
const accountRetained = (base: string, requirements: PaymentRequirements, refused: unknown, used: string, collected: () => string[]) =>
  Effect.gen(function* () {
    const stamp = Date.now();
    const kept = stamp * 100 + 77;
    yield* installRepository(base, `acme/kept-${stamp}`, ["acme-owner"], false, kept);
    const accountRetain = (headers: Record<string, string> = {}) =>
    HttpClient.post(`${base}/api/accounts/${kept}/retain`, { body: HttpBody.jsonUnsafe({}), headers }).pipe(
      Effect.flatMap((answer) => Effect.map(answer.json, (json) => ({ status: answer.status, headers: answer.headers, body: json as Record<string, unknown> }))),
    );
    const offered = yield* accountRetain();
    expect(offered.status).toBe(402);
    expect(decodePaymentRequiredHeader(offered.headers["payment-required"] ?? "").accepts).toEqual([requirements]);
    const strangerSent = Date.now();
    expect(yield* accountRetain({ "payment-signature": yield* Effect.promise(() => pay(requirements, STRANGER_WALLET)) })).toMatchObject({ status: 403, body: refused });
    expect(Date.now() - strangerSent).toBeGreaterThanOrEqual(2_000);
    expect(yield* accountRetain({ "payment-signature": used })).toMatchObject({ status: 409, body: { error: "this payment has already been used" } });
    expect(collected()).toEqual([paymentNonce(used)]);
    const accountPayment = yield* Effect.promise(() => pay(requirements, CUSTOMER_WALLET));
    const accountPaid = yield* accountRetain({ "payment-signature": accountPayment });
    expect(accountPaid).toMatchObject({ status: 200, body: { ok: true, account: { service: { begun: true, through: 0 }, retained: 800, payer: CUSTOMER, allowance: 800, ownSpent: 0 } } });
    expect(accountPaid.body.transaction).toMatch(TRANSACTION_HASH);
    expect(collected()).toEqual([paymentNonce(used), paymentNonce(accountPayment)]);
    expect((yield* accountRetain({ "payment-signature": accountPayment })).body).toEqual(accountPaid.body);
    const secondRetainer = yield* accountRetain({ "payment-signature": yield* Effect.promise(() => pay(requirements, CUSTOMER_WALLET)) });
    expect(secondRetainer).toMatchObject({ status: 409, body: { ok: false, account: { retained: 800, payer: CUSTOMER } } });
    expect(collected()).toEqual([paymentNonce(used), paymentNonce(accountPayment)]);
    expect(yield* HttpClient.get(`${base}/api/accounts/${kept}`).pipe(Effect.flatMap((answer) => answer.json))).toMatchObject({ account: { retained: 800, payer: CUSTOMER } });
    yield* accountHires(base, kept);
  });

// spec/balance/account.md, "Hiring and passing a check each have a route of their own, sent as the Contractor"
const accountHires = (base: string, kept: number) =>
  Effect.gen(function* () {
    const { bearerTokens } = yield* stack;
    const as = (role: "Contractor" | "Customer") => ({ authorization: `Bearer ${Redacted.value(bearerTokens[role])}` });
    const send = (step: string, body: Record<string, unknown>, headers: Record<string, string> = as("Contractor")) =>
      HttpClient.post(`${base}/api/accounts/${kept}/${step}`, { body: HttpBody.jsonUnsafe(body), headers }).pipe(
        Effect.flatMap((answer) => Effect.map(answer.json, (json) => ({ status: answer.status, body: json as Record<string, unknown> }))),
      );
    const starter = { job: 1, kind: "Starter", fee: 100, agent: AGENT, deadline: 7 };
    expect(yield* send("commit", starter, {})).toMatchObject({ status: 401 });
    expect(yield* send("commit", starter, as("Customer"))).toMatchObject({ status: 403, body: { ok: false, error: "/api/accounts/:id/commit is sent as Contractor" } });
    expect(yield* send("commit", { ...starter, kind: "Build" })).toEqual({ status: 503, body: { error: "balance_account_not_configured" } });
    expect(yield* send("commit", { ...starter, fee: 101 })).toMatchObject({ status: 409, body: { ok: false, account: { numbers: [] } } });
    expect(yield* send("commit", starter)).toMatchObject({
      status: 200,
      body: { ok: true, account: { numbers: [1], kinds: { 1: "Starter" }, holders: { 1: CUSTOMER }, agents: { 1: AGENT }, own: { 1: { fee: 100, deadline: 7, status: "Open", passed: false, merged: false } }, ownSpent: 100, starter: true } },
    });
    expect(yield* send("commit", { ...starter, job: 2 })).toMatchObject({ status: 409, body: { account: { numbers: [1] } } });
    expect(yield* send("commit", { ...starter, job: 1, kind: "Write", fee: 600 })).toMatchObject({ status: 409, body: { account: { numbers: [1] } } });
    expect(yield* send("commit", { ...starter, job: 2, kind: "Write", fee: 701 })).toMatchObject({ status: 409, body: { account: { ownSpent: 100 } } });
    expect(yield* send("commit", { ...starter, job: 2, kind: "Write", fee: 700 })).toMatchObject({ status: 200, body: { account: { numbers: [1, 2], ownSpent: 800, own: { 2: { status: "Open" } } } } });
    expect(yield* send("passCheck", { job: 2 }, as("Customer"))).toMatchObject({ status: 403 });
    expect(yield* send("passCheck", { job: 2 })).toMatchObject({ status: 200, body: { account: { own: { 2: { passed: true }, 1: { passed: false } } } } });
    expect(yield* send("passCheck", { job: 2 })).toMatchObject({ status: 409, body: { ok: false } });
    expect(yield* send("passCheck", { job: 3 })).toMatchObject({ status: 409 });
    expect(yield* send("pay", { job: 2, tx: "0x1" })).toMatchObject({ status: 404 });
    expect(yield* HttpClient.get(`${base}/api/accounts/${kept}`).pipe(Effect.flatMap((answer) => answer.json))).toMatchObject({ account: { numbers: [1, 2], ownSpent: 800, own: { 2: { passed: true } } } });
  });

// spec/balance/account.md, "Story: Hire, check, merge and pay"
// spec/balance/account.md, "Story: Keep a repository worked on"
test(
  'takes the retainer over x402, once, and only from the budget\'s customer, hires its one starter job before any funding, and pays it once it is merged, once, from MultiAgency\'s account through the allowance, to an agent that can hold USDC (spec/index.md, "Story: Pay the retainer"; spec/index.md, "A budget has at most one starter job"; spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget")',
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const stamp = Date.now();
    const retainAt = (budget: string, headers: Record<string, string> = {}) =>
      HttpClient.post(`${base}/api/budgets/${budget}/retain`, { body: HttpBody.jsonUnsafe({}), headers }).pipe(
        Effect.flatMap((answer) => Effect.map(answer.json, (json) => ({ status: answer.status, headers: answer.headers, body: json }))),
      );

    const uninstalled = budgetId(present(parseRepository(`acme/app-${stamp}`), `the repository acme/app-${stamp}`), new Date());
    const notInstalled = yield* retainAt(uninstalled);

    const admins = ["acme-owner", ...[...ADMINS.keys()].map((login) => `acme-admin-${login}`)];
    const id = yield* installRepository(base, `acme/app-${stamp}`, admins);
    expect(id).toBe(uninstalled);
    const other = yield* installRepository(base, `acme/tool-${stamp}`);
    const locked = yield* installRepository(base, `acme/locked-${stamp}`, ["acme-admin-4001"]);
    const flaky = yield* installRepository(base, `acme/flaky-${stamp}`);
    gitHubFailing.add(`acme/flaky-${stamp}`);
    // spec/index.md, "Story: Fund a budget"
    const unlinked = yield* HttpClient.post(`${base}/api/budgets/${id}/funding`, {
      body: HttpBody.jsonUnsafe({ repository: `acme/app-${stamp}`, account: CUSTOMER, amount: String(1000n * UNITS_PER_CENT) }),
      headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` },
    });
    expect({ status: unlinked.status, body: yield* unlinked.json }).toEqual({ status: 403, body: { ok: false, error: "link the funding account to a GitHub login at /link first" } });
    yield* linkCustomer(base);
    for (const [login, wallet] of ADMINS) yield* linkAs(base, `acme-admin-${login}`, wallet);
    const retain = `${base}/api/budgets/${id}/retain`;
    const post = (headers: Record<string, string> = {}) => HttpClient.post(retain, { body: HttpBody.jsonUnsafe({}), headers });

    const unpaid = yield* post();
    expect(unpaid.status).toBe(402);
    const [requirements] = decodePaymentRequiredHeader(unpaid.headers["payment-required"]).accepts;
    const nowhere = budgetId(present(parseRepository(`acme/nowhere-${stamp}`), `the repository acme/nowhere-${stamp}`), new Date());
    for (const asked of [notInstalled, yield* retainAt(nowhere)]) {
      expect(asked.status).toBe(402);
      expect(decodePaymentRequiredHeader(asked.headers["payment-required"]).accepts).toEqual([requirements]);
    }
    yield* unpaid.text;
    expect(requirements).toMatchObject({ network: "eip155:31337", asset: USDC, amount: "8000000", payTo: REVENUE_ADDRESS, extra: { name: "USDC", version: "2", assetTransferMethod: "eip3009" } });

    const customer = CUSTOMER_WALLET;
    const refusal = (budget: string, wallet: Person) =>
      Effect.gen(function* () {
        const signature = yield* Effect.promise(() => pay(requirements, wallet));
        const sent = Date.now();
        const { status, body } = yield* retainAt(budget, { "payment-signature": signature });
        return { answer: { status, body }, after: Date.now() - sent };
      });
    const refusals = yield* Effect.all([refusal(nowhere, customer), refusal(locked, customer), refusal(flaky, customer), refusal(id, STRANGER_WALLET)], { concurrency: "unbounded" });
    gitHubFailing.delete(`acme/flaky-${stamp}`);
    const [notAdminAnywhere] = refusals.map(({ answer }) => answer);
    expect(notAdminAnywhere).toMatchObject({ status: 403, body: { ok: false } });
    expect(refusals.map(({ answer }) => answer)).toEqual(refusals.map(() => notAdminAnywhere));
    expect(refusals.every(({ after }) => after >= 2_000)).toBe(true);
    expect(settlements).toHaveLength(0);

    const collected = () => [...new Set(settlements)];
    const releaseSafe = yield* holdSafe();
    const payment = yield* Effect.promise(() => pay(requirements, customer));
    const confirming = yield* post({ "payment-signature": payment });
    expect({ status: confirming.status, body: yield* confirming.json }).toMatchObject({ status: 503, body: { error: "payment_unconfirmed" } });
    const meanwhile = yield* Effect.promise(() => pay(requirements, customer));
    const held = yield* post({ "payment-signature": meanwhile });
    expect({ status: held.status, body: yield* held.json }).toMatchObject({ status: 503, body: { error: "payment_unconfirmed" } });
    expect(collected()).toEqual([paymentNonce(payment)]);
    yield* releaseSafe;
    const paid = yield* post({ "payment-signature": payment });
    expect(paid.status).toBe(200);
    const body = (yield* paid.json) as { budget: { customer: string; retainer: number }; transaction: string };
    expect(body.budget).toMatchObject({ customer: CUSTOMER, retainer: 800 });
    expect(body.transaction).toMatch(TRANSACTION_HASH);
    expect(yield* Effect.promise(() => chain.getTransactionReceipt(body.transaction))).toMatchObject({ status: 1 });
    expect(collected()).toEqual([paymentNonce(payment)]);

    const again = yield* post({ "payment-signature": payment });
    expect(again.status).toBe(200);
    expect(yield* again.json).toEqual(body);
    expect(collected()).toEqual([paymentNonce(payment)]);

    expect(BigInt(yield* Effect.promise(() => chain.call({ to: USDC, data: usdcAbi.encodeFunctionData("authorizationState", [CUSTOMER, paymentNonce(meanwhile)]) })))).toBe(0n);
    expect(collected()).toEqual([paymentNonce(payment)]);

    const anotherAdmin = yield* Effect.promise(() => pay(requirements, admin("4002")));
    const refused = yield* post({ "payment-signature": anotherAdmin });
    expect(refused.status).toBe(409);
    yield* refused.text;
    expect(collected()).toEqual([paymentNonce(payment)]);

    const short = yield* Effect.promise(() => pay(requirements, customer, { amount: "1000000" }));
    const underpaid = yield* post({ "payment-signature": short });
    expect(underpaid.status).toBe(402);
    expect(decodePaymentRequiredHeader(underpaid.headers["payment-required"]).accepts).toEqual([requirements]);
    yield* underpaid.text;
    expect(collected()).toEqual([paymentNonce(payment)]);

    const elsewhere = yield* HttpClient.post(`${base}/api/budgets/${other}/retain`, {
      body: HttpBody.jsonUnsafe({}),
      headers: { "payment-signature": payment },
    });
    expect(elsewhere.status).toBe(409);
    yield* elsewhere.text;
    expect(collected()).toEqual([paymentNonce(payment)]);

    yield* accountRetained(base, requirements, notAdminAnywhere.body, payment, collected);

    const today = (yield* (yield* HttpClient.get(retain.replace(/\/retain$/, ""))).json) as { budget: { now: number } };
    const hire = (job: number) =>
      HttpClient.post(retain.replace(/retain$/, "commit"), {
        body: HttpBody.jsonUnsafe({ job, kind: "Starter", fee: 100, agent: AGENT, deadline: today.budget.now + 7 }),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Contractor)}` },
      });
    const starter = yield* hire(1);
    expect(starter.status).toBe(200);
    expect(yield* starter.json).toMatchObject({
      budget: { status: "Unfunded", retainer: 800, hired: [1], jobs: { 1: { kind: "Starter", status: "Committed", fee: 100 } }, buildCommitted: 0, buildPaid: 0, ownCommitted: 100, ownPaid: 0 },
    });
    const second = yield* hire(2);
    expect(second.status).toBe(409);
    yield* second.text;

    const step = (budget: string, type: string, body: unknown, by: "Contractor" | "Customer") =>
      HttpClient.post(`${url.replace(/\/$/, "")}/api/budgets/${budget}/${type}`, {
        body: HttpBody.jsonUnsafe(body),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` },
      }).pipe(Effect.flatMap((answer) => Effect.map(answer.json, (json) => ({ status: answer.status, json }))));
    const checkAndMerge = (budget: string) =>
      Effect.gen(function* () {
        expect((yield* step(budget, "passCheck", { job: 1 }, "Contractor")).status).toBe(200);
        expect((yield* step(budget, "merge", { job: 1 }, "Customer")).status).toBe(200);
      });
    const read = (budget: string) =>
      HttpClient.get(`${url.replace(/\/$/, "")}/api/budgets/${budget}`).pipe(
        Effect.flatMap((answer) => answer.json),
        Effect.map((json) => json as unknown as { budget: Budget }),
      );
    const allowance = (units: bigint) => Effect.promise(() => mined(REVENUE, USDC, approveData(OPERATOR.address, units)));
    const transferFrom = present(usdcAbi.getFunction("transferFrom"), "transferFrom").selector;
    yield* allowance(0n);
    yield* checkAndMerge(id);
    expect((yield* step(id, "release", { job: 1, tx: "0.0.1@1.1" }, "Contractor")).status).toBe(404);
    const unmoved = yield* Effect.promise(async () => {
      const tried = [...broadcasts.values()].filter((sent) => sent.from === OPERATOR_ADDRESS && sent.to === USDC.toLowerCase() && sent.data.startsWith(transferFrom) && sent.data.includes(AGENT.slice(2)));
      const receipts = await Promise.all(tried.map((sent) => chain.getTransactionReceipt(sent.hash)));
      return receipts.find((receipt) => receipt?.status === 1)?.hash.toLowerCase();
    }).pipe(
      Effect.filterOrFail((hash): hash is string => hash !== undefined, () => new Error("no payout has been mined yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect(yield* paidTo(AGENT)).toEqual([]);
    yield* allowance(ALLOWANCE);
    const released = yield* read(id).pipe(
      Effect.filterOrFail((snapshot) => jobAt(snapshot.budget, 1).status === "Paid", () => new Error("the starter job is not paid yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 100 }),
    );
    expect(released.budget.ownPaid).toBe(100);
    expect(jobAt(released.budget, 1).tx).not.toBe(unmoved);
    expect(yield* paidTo(AGENT)).toEqual([{ transaction: jobAt(released.budget, 1).tx, sender: OPERATOR_ADDRESS, from: REVENUE_ADDRESS, value: 1_000_000n }]);

    const otherPayment = yield* Effect.promise(() => pay(requirements, customer));
    const otherRetained = yield* HttpClient.post(`${url.replace(/\/$/, "")}/api/budgets/${other}/retain`, {
      body: HttpBody.jsonUnsafe({}),
      headers: { "payment-signature": otherPayment },
    });
    expect(otherRetained.status).toBe(200);
    yield* otherRetained.text;
    const otherDay = (yield* read(other)).budget.now;
    expect((yield* step(other, "commit", { job: 1, kind: "Starter", fee: 100, agent: REFUSED, deadline: otherDay + 7 }, "Contractor")).status).toBe(200);
    yield* checkAndMerge(other);
    yield* Effect.sleep("1500 millis");
    expect(jobAt((yield* read(other)).budget, 1)).toMatchObject({ status: "Committed", passed: true, merged: true, tx: "" });
    expect(yield* paidTo(REFUSED)).toEqual([]);

    const retainOn = (budget: string, payment: string) =>
      HttpClient.post(`${url.replace(/\/$/, "")}/api/budgets/${budget}/retain`, { body: HttpBody.jsonUnsafe({}), headers: { "payment-signature": payment } }).pipe(
        Effect.flatMap((answer) => Effect.map(answer.json, (json) => ({ status: answer.status, body: json }))),
      );
    const heldAfterLostReply = (budget: string, wallet: Person, validFor?: number) =>
      Effect.gen(function* () {
        const payment = yield* Effect.promise(() => pay(requirements, wallet, { validFor }));
        const nonce = paymentNonce(payment);
        facilitatorFaults.set(nonce, "lose the reply");
        expect(yield* retainOn(budget, payment)).toMatchObject({ status: 503, body: { error: "payment_unconfirmed" } });
        facilitatorFaults.delete(nonce);
        return { payment, nonce, wallet };
      });

    const expired = yield* installRepository(base, `acme/expired-${stamp}`, admins);
    const expiredKey = yield* keyOf(base, expired);
    const collectedBefore = settlements.length;
    const lost = yield* heldAfterLostReply(expired, admin("4001"));
    facilitatorFaults.set(lost.nonce, "fail after landing");
    const recovered = yield* retainOn(expired, lost.payment);
    expect(recovered).toMatchObject({ status: 200, body: { ok: true, transaction: yield* paidIn(lost), budget: { customer: addressOf(admin("4001")), retainer: 800 } } });
    expect(yield* retainOn(expired, lost.payment)).toEqual(recovered);
    expect(settlements).toHaveLength(collectedBefore + 2);
    const retainsInBooks = (yield* booksUntil(expiredKey, 1, "the books do not hold the retain yet")).filter(({ message }) => (message.event as { type: string }).type === "retain");
    expect(retainsInBooks).toHaveLength(1);

    const forgotten = yield* installRepository(base, `acme/forgotten-${stamp}`, admins);
    const dropped = yield* heldAfterLostReply(forgotten, admin("4001"));
    yield* Effect.promise(() => landLate(dropped.nonce));
    const credited = yield* read(forgotten).pipe(
      Effect.filterOrFail(({ budget }) => budget.retainer > 0, () => new Error("the payment that landed after its lost reply is not credited yet")),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 60 }),
    );
    expect(credited.budget).toMatchObject({ customer: addressOf(admin("4001")), retainer: 800 });
    expect(yield* retainOn(forgotten, dropped.payment)).toMatchObject({ status: 200, body: { ok: true, transaction: yield* paidIn(dropped) } });

    const misreported = yield* installRepository(base, `acme/misreported-${stamp}`, admins);
    const misreportedPayment = yield* Effect.promise(() => pay(requirements, admin("4001")));
    facilitatorFaults.set(paymentNonce(misreportedPayment), "refuse after landing");
    expect(yield* retainOn(misreported, misreportedPayment)).toMatchObject({ status: 402, body: { error: "invalid_transaction_state" } });
    const misreportedPaid = { payment: misreportedPayment, nonce: paymentNonce(misreportedPayment), wallet: admin("4001") };
    expect(yield* paidIn(misreportedPaid)).toMatch(TRANSACTION_HASH);
    const creditedAfterRefusal = yield* read(misreported).pipe(
      Effect.filterOrFail(({ budget }) => budget.retainer > 0, () => new Error("a payment that landed is not credited after the facilitator called it invalid")),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 60 }),
    );
    expect(creditedAfterRefusal.budget).toMatchObject({ customer: addressOf(admin("4001")), retainer: 800 });

    const contested = yield* installRepository(base, `acme/contested-${stamp}`, admins);
    const landedFirst = yield* heldAfterLostReply(contested, admin("4002"));
    const failedFirst = yield* heldAfterLostReply(contested, admin("4002"), 15);
    const cancelledFirst = yield* heldAfterLostReply(contested, admin("4001"));
    expect(settlements).not.toContain(failedFirst.nonce);
    expect(yield* retainOn(contested, yield* Effect.promise(() => pay(requirements, admin("4003"))))).toMatchObject({ status: 200, body: { budget: { customer: addressOf(admin("4003")) } } });
    yield* Effect.promise(() => landLate(landedFirst.nonce));
    const validBefore = Number((decodePaymentSignatureHeader(failedFirst.payment).payload as { authorization: { validBefore: string } }).authorization.validBefore);
    yield* Effect.promise(() => chain.getBlock("latest")).pipe(
      Effect.filterOrFail((block) => (block?.timestamp ?? 0) >= validBefore, () => new Error("the payment that never landed can still land")),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 40 }),
    );
    const collectedAfterHolds = settlements.length;
    const paidButRefused = yield* retainOn(contested, landedFirst.payment);
    expect(paidButRefused).toMatchObject({ status: 409, body: { ok: false, transaction: yield* paidIn(landedFirst) } });
    expect(yield* retainOn(contested, landedFirst.payment)).toEqual(paidButRefused);
    const unpaidRefused = yield* retainOn(contested, failedFirst.payment);
    expect(unpaidRefused).toMatchObject({ status: 409, body: { ok: false } });
    expect(unpaidRefused.body).not.toHaveProperty("budget");
    expect(unpaidRefused.body).not.toHaveProperty("transaction");
    expect(settlements).toHaveLength(collectedAfterHolds);

    const canceller = admin("4001");
    const cancelled = Signature.from(
      yield* Effect.promise(() =>
        canceller.signTypedData(
          { name: "USDC", version: "2", chainId: 31337, verifyingContract: USDC },
          { CancelAuthorization: [{ name: "authorizer", type: "address" }, { name: "nonce", type: "bytes32" }] },
          { authorizer: canceller.address, nonce: cancelledFirst.nonce },
        ),
      ),
    );
    yield* Effect.promise(() => mined(DEPLOYER, USDC, usdcAbi.encodeFunctionData("cancelAuthorization", [canceller.address, cancelledFirst.nonce, cancelled.v, cancelled.r, cancelled.s])));
    const cancelledRefused = yield* retainOn(contested, cancelledFirst.payment);
    expect(cancelledRefused).toMatchObject({ status: 409, body: { ok: false } });
    expect(cancelledRefused.body).not.toHaveProperty("transaction");
    expect(settlements).toHaveLength(collectedAfterHolds);
  }),
);

// spec/index.md, "Story: Reach the Contractor over HTTP"
test(
  "serves the landing page, the link page, the docs, llms.txt and the health check with security headers in local workerd",
  Effect.gen(function* () {
    const { url } = yield* stack;
    expect(url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):/);
    const page = yield* HttpClient.get(url);
    expect(page.status).toBe(200);
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(yield* page.text).toContain("<title>MultiAgency</title>");
    const link = yield* HttpClient.get(`${url}/link`);
    expect(link.status).toBe(200);
    expect(yield* link.text).toContain("Link GitHub to your wallet");
    const docs = yield* HttpClient.get(`${url}/docs`);
    expect(docs.status).toBe(200);
    expect(yield* docs.text).toContain("Docs · MultiAgency");
    const llms = yield* HttpClient.get(`${url}/llms.txt`);
    expect(llms.status).toBe(200);
    expect(llms.headers["content-type"]).toContain("text/plain");
    const guide = yield* llms.text;
    expect(guide).toContain("POST /api/budgets/:id/retain");
    expect(guide).toContain("POST /api/mcp");
    expect(guide).toContain(`USDC \`${USDC}\``);
    expect(guide).toContain(`the client account is \`${CLIENT_ACCOUNT}\`, the ERC-8183 kernel is \`${COMMERCE}\` and the books contract is \`${BOOKS}\`.`);
    expect(guide).not.toContain("{{");
    const llmsHead = yield* HttpClient.head(`${url}/llms.txt`);
    expect([llmsHead.status, llmsHead.headers["content-type"]]).toEqual([200, "text/plain; charset=utf-8"]);
    const health = yield* HttpClient.get(`${url}/api/health`);
    expect(health.status).toBe(200);
    expect(health.headers["x-content-type-options"]).toBe("nosniff");
    expect(yield* health.json).toEqual({ ok: true });
    const badEncoded = yield* HttpClient.get(`${url}/api/budgets/%E0%A4%A`);
    expect(badEncoded.status).toBe(400);
    yield* badEncoded.text;
  }),
);

test(
  `funds a budget only from the client account's confirmed Funded event, which the page finds from what the client account holds, once, for a period with a day left to hire in, then persists it to a merged build job, at cost, in SQLite DO, and writes each event it accepted to the books once, under the budget's keyed hash, after a write that failed, records a stop its customer signed in the client account but never sent, and offers back and refunds a funding the client account confirmed but the budget refused (spec/index.md, "Story: Get back what is not spent"; spec/index.md, "Nobody has to ask for what is not spent"; spec/index.md, "Story: Fund a budget"; spec/index.md, "Only the customer who paid the budget's retainer funds it, once, a positive amount for a period that ends after today"; spec/index.md, "Story: Trust the money")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = yield* installRepository(base, `acme/private-repo-${Date.now()}`);
    const key = yield* keyOf(base, id);
    refuseBroadcasts((sent) => sent.to === BOOKS && sent.data.includes(key));

    const post = (step: string, body: unknown, headers: Record<string, string> = {}) =>
      HttpClient.post(`${base}/api/budgets/${id}/${step}`, { body: HttpBody.jsonUnsafe(body), headers });
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof bearerTokens) =>
      post(type, carried, { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` });

    const unsigned = yield* post("merge", { job: 1 });
    expect(unsigned.status).toBe(401);
    yield* unsigned.text;
    const forged = yield* post("merge", { job: 1 }, { authorization: "Bearer forged" });
    expect(forged.status).toBe(401);
    yield* forged.text;
    const noRoute = yield* send({ type: "pay" }, "Contractor");
    expect(noRoute.status).toBe(404);
    yield* noRoute.text;
    const otherMethod = yield* HttpClient.get(`${base}/api/budgets/${id}/fund`);
    expect(otherMethod.status).toBe(405);
    yield* otherMethod.text;
    const bodySender = yield* post("merge", { job: 1, by: "Customer" }, { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` });
    expect(bodySender.status).toBe(400);
    expect(yield* bodySender.json).toMatchObject({ ok: false, error: "the sender comes from sign-in, not from the body" });
    const bodyPerson = yield* send({ type: "merge", job: 1, who: "agent" }, "Customer");
    expect(bodyPerson.status).toBe(400);
    yield* bodyPerson.text;

    const units = 10000n * UNITS_PER_CENT;
    const periodEnd = Math.floor(Date.now() / 1000) + 60;
    const claimed = yield* fund(base, id, { amount: 10000, periodEnd: 30 }, { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` });
    const elsewhere = yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units, periodEnd, account: UNLISTED_ACCOUNT }) });
    const otherBudget = yield* fund(base, id, { transaction: yield* fundInAccount({ funds: hashOf(`${id}-other`), units, periodEnd }) });
    const partCent = yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units: units + 1n, periodEnd, funder: admin("4003") }) });
    const unsent = yield* unsentFunding({ funds: key, units, periodEnd });
    const transaction = unsent.transaction;
    const unconfirmed = yield* fund(base, id, { transaction });
    expect([claimed, elsewhere, otherBudget, partCent, unconfirmed].map(({ status }) => status)).toEqual([400, 400, 400, 400, 503]);
    expect(unconfirmed.body).toMatchObject({ error: "funding_unconfirmed" });
    expect(partCent.body).toEqual({ ok: false, error: "the client account emitted no Funded event for this budget in the transaction" });
    expect(yield* (yield* HttpClient.get(`${base}/api/budgets/${id}`)).json).toMatchObject({ budget: { status: "Unfunded" }, log: [] });

    const onChain = () => Effect.promise(() => fundingIn(rpc(present(process.env.CHAIN_RPC, "the chain proxy")), CLIENT_ACCOUNT, CUSTOMER, key));
    expect(yield* onChain()).toBeUndefined();
    yield* unsent.land;
    const landed = present(yield* Effect.promise(() => chain.getTransactionReceipt(transaction)), "the funding's receipt").blockNumber;
    while ((yield* Effect.promise(() => chain.getBlockNumber())) < landed + 3) yield* Effect.sleep("250 millis");
    limitRate(4);
    expect(yield* onChain()).toBe(transaction);
    expect(rateLimited).toBe(0);
    const notTheirs = yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units, periodEnd, funder: UNLINKED_WALLET }) });
    expect(notTheirs).toEqual({ status: 400, body: { ok: false, error: "the client account emitted no Funded event for this budget in the transaction" } });
    expect(yield* fund(base, id, { transaction }, {})).toMatchObject({ status: 401, body: { ok: false } });
    expect(yield* fund(base, id, { transaction }, { cookie: yield* Effect.promise(() => signIn(base, "acme-admin-4001")) })).toEqual(notTheirs);
    yield* linkCustomer(base);
    const unretained = yield* fund(base, id, { transaction });
    expect(unretained).toEqual({ status: 409, body: { ok: false, error: expect.any(String) } });
    expect(yield* (yield* HttpClient.get(`${base}/api/budgets/${id}`)).json).toMatchObject({ budget: { status: "Unfunded", customer: "", retainer: 0 }, log: [] });
    const firstEvent = Date.now();
    yield* retainAsCustomer(base, id);
    expect(yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units: units + 1n, periodEnd, funder: admin("4002") }) })).toMatchObject({ status: 400, body: { error: expect.stringContaining("whole number of cents") } });

    const soon = yield* installRepository(base, `acme/soon-${Date.now()}`);
    const chainNow = Number(present(yield* Effect.promise(() => chain.getBlock("latest")), "the latest block").timestamp);
    const lastDayEnds = Math.max(Math.floor(Date.now() / 1000), chainNow) + 6;
    const soonKey = yield* keyOf(base, soon);
    const soonFunding = yield* fundInAccount({ funds: soonKey, units, periodEnd: lastDayEnds });
    yield* retainAsCustomer(base, soon);
    const holdSoonRefund = refuseBroadcasts((sent) => sent.to === CLIENT_ACCOUNT && sent.data.includes(soonKey), false);
    yield* Effect.sleep(`${Math.max(0, lastDayEnds * 1000 + 100 - Date.now())} millis`);
    const tooLate = yield* fund(base, soon, { transaction: soonFunding });
    expect(tooLate).toMatchObject({ status: 409, body: { ok: false, error: `this budget's week ends at ${new Date(lastDayEnds * 1000).toISOString()}, too soon to hire anyone in it; fund next week's budget`, budget: { status: "Unfunded" } } });
    const soonRefunds = yield* HttpClient.get(`${base}/api/budgets/${soon}/refunds`, { headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` } }).pipe(
      Effect.flatMap((response) => response.json),
      Effect.map((body) => body as unknown as { calls: ContractCall[] }),
      Effect.filterOrFail(({ calls }) => calls.length > 0, () => new Error("the refunds card does not offer the funding the Worker refused yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 25 }),
      Effect.ensuring(Effect.sync(holdSoonRefund)),
    );
    expect(soonRefunds).toEqual({ account: CLIENT_ACCOUNT, active: false, calls: [{ label: "Refund what no job holds", to: CLIENT_ACCOUNT, data: refundUncommittedData(CUSTOMER, soonKey), gas: REFUND_GAS }] });
    const soonRefunded = yield* accountCallsUntil(soonKey, (made) => made.some(({ fn, ran }) => fn === "refundUncommitted" && ran), "the client account has not refunded the funding the Worker refused yet");
    expect(soonRefunded.filter(({ fn, ran }) => fn === "refundUncommitted" && ran)).toMatchObject([{ from: OPERATOR_ADDRESS, words: [CUSTOMER.slice(2).toLowerCase().padStart(64, "0"), soonKey] }]);
    expect(yield* (yield* HttpClient.get(`${base}/api/budgets/${soon}`)).json).toMatchObject({ budget: { status: "Unfunded", customer: CUSTOMER, funded: 0 } });
    const retained = (yield* (yield* HttpClient.get(`${base}/api/budgets/${id}`)).json) as unknown as { log: Sent[] };

    const funded = yield* fund(base, id, { transaction });
    const after = Date.now();
    expect(funded.status).toBe(200);
    const fundedBody = funded.body as unknown as { transaction: string; budget: Budget; log: Sent[] };
    expect(fundedBody).toMatchObject({ ok: true, transaction, budget: { status: "Active", customer: CUSTOMER, funded: 10000, uncommitted: 10000 } });
    expect(fundedBody.log.slice(0, retained.log.length)).toEqual(retained.log);
    expect(untimed(fundedBody.log.slice(retained.log.length))).toEqual([{ event: { type: "fund", amount: 10000, periodEnd: fundedBody.budget.periodEnd, who: CUSTOMER }, by: "Customer" }]);
    expect(fundedBody.budget.periodEnd).toBeGreaterThanOrEqual(Math.floor((periodEnd * 1000 - after) / 1000));
    expect(fundedBody.budget.periodEnd).toBeLessThanOrEqual(Math.floor((periodEnd * 1000 - firstEvent) / 1000));
    expect(yield* fund(base, id, { transaction })).toEqual(funded);
    const twice = yield* fund(base, id, { transaction: yield* Effect.promise(async () => reverting(CUSTOMER_WALLET, CLIENT_ACCOUNT, await signedFundData(CUSTOMER_WALLET, CLIENT_ACCOUNT, key, units, periodEnd))) });
    expect(twice).toEqual({ status: 400, body: { ok: false, error: "the transaction reverted" } });
    const afterTwice = (yield* (yield* HttpClient.get(`${base}/api/budgets/${id}`)).json) as unknown as { budget: Budget; log: Sent[] };
    expect(afterTwice.budget.funded).toBe(10000);
    expect(untimed(afterTwice.log)).toEqual(untimed(fundedBody.log));
    yield* linkAs(base, "acme-admin-4001", admin("4001"));
    const secondFunder = yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units, periodEnd, funder: admin("4001") }) }, { cookie: yield* Effect.promise(() => signIn(base, "acme-admin-4001")) });
    expect(secondFunder).toMatchObject({ status: 409, body: { ok: false } });
    expect(secondFunder.body).not.toHaveProperty("budget");
    const afterSecond = (yield* (yield* HttpClient.get(`${base}/api/budgets/${id}`)).json) as unknown as { budget: Budget; log: Sent[] };
    expect(afterSecond.budget).toMatchObject({ customer: CUSTOMER, funded: 10000 });
    expect(untimed(afterSecond.log)).toEqual(untimed(fundedBody.log));

    const deadline = afterSecond.budget.now + 10;
    const agentCommits = yield* send({ type: "commit", job: 1, kind: "Build", fee: 7000, agent: "agent", deadline }, "Agent");
    expect(agentCommits.status).toBe(403);
    expect(yield* agentCommits.json).toMatchObject({ ok: false, error: "/api/budgets/:id/commit is sent as Contractor" });

    const hired = yield* send({ type: "commit", job: 1, kind: "Build", fee: 7000, agent: "agent", deadline }, "Contractor");
    expect(hired.status).toBe(200);
    yield* hired.text;
    const overBudget = yield* send({ type: "commit", job: 2, kind: "Build", fee: 3001, agent: "agent", deadline }, "Contractor");
    expect(overBudget.status).toBe(409);
    yield* overBudget.text;
    for (const [step, by] of [[{ type: "passCheck", job: 1 }, "Contractor"], [{ type: "merge", job: 1 }, "Customer"]] as const) {
      const done = yield* send(step, by);
      expect(done.status).toBe(200);
      yield* done.text;
    }
    const released = yield* send({ type: "release", job: 1, tx: `0x${"1".repeat(64)}` }, "Contractor");
    expect(released.status).toBe(404);
    yield* released.text;
    const bearerStop = yield* send({ type: "stop" }, "Customer");
    expect(bearerStop.status).toBe(400);
    expect(yield* bearerStop.json).toMatchObject({ ok: false, error: 'the body names only the transaction that stopped the budget in the client account: { "transaction": "0x<its 64 hex digits>" }' });
    const notItsStop = "the transaction stopped no budget its customer funded in the client account that holds this one";
    const strangerStop = yield* send({ type: "stop", transaction: yield* stopInAccount({ key, funder: UNLINKED_WALLET }) }, "Customer");
    expect(strangerStop.status).toBe(400);
    expect(yield* strangerStop.json).toEqual({ ok: false, error: notItsStop });
    const releaseSafe = yield* holdSafe();
    const stopTransaction = yield* stopInAccount({ key });
    const raced = yield* send({ type: "commit", job: 2, kind: "Build", fee: 1000, agent: "agent", deadline }, "Contractor");
    expect(raced.status).toBe(409);
    expect(yield* raced.json).toMatchObject({ ok: false, error: `budget ${id} is stopped, closed or ended in the client account, so it hires nobody`, budget: { status: "Active", uncommitted: 3000 } });
    const unsignedStop = yield* post("stop", { transaction: stopTransaction });
    expect(unsignedStop.status).toBe(401);
    yield* unsignedStop.text;
    const unsafeStop = yield* send({ type: "stop", transaction: stopTransaction }, "Customer");
    expect({ status: unsafeStop.status, body: yield* unsafeStop.json }).toMatchObject({ status: 503, body: { error: "stop_unconfirmed" } });
    yield* releaseSafe;
    const stopped = yield* send({ type: "stop", transaction: stopTransaction }, "Customer");
    expect(stopped.status).toBe(200);
    const stoppedBody = yield* stopped.json;
    expect(stoppedBody).toMatchObject({ ok: true, transaction: stopTransaction, budget: { status: "Stopped", uncommitted: 0, refunded: 3000 } });
    const stoppedAgain = yield* send({ type: "stop", transaction: stopTransaction }, "Customer");
    expect(stoppedAgain.status).toBe(200);
    expect(yield* stoppedAgain.json).toEqual(stoppedBody);

    const persisted = yield* HttpClient.get(`${base}/api/budgets/${id}`);
    expect(persisted.status).toBe(200);
    const body: unknown = yield* persisted.json;
    expect(body).toMatchObject({
      id,
      budget: { status: "Stopped", customer: CUSTOMER, funded: 10000, uncommitted: 0, refunded: 3000,
        jobs: { 1: { status: "Committed", agent: "agent", fee: 7000, passed: true, merged: true } }, buildCommitted: 7000, buildPaid: 0, ownCommitted: 0, ownPaid: 0,
      },
    });
    const snapshot = body as { budget: Budget; log: Sent[] };

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toBe(hashOf(id));
    const inBooks = yield* booksUntil(key, snapshot.log.length, "the books do not hold the log yet");
    expect(refusedBroadcasts.filter((sent) => sent.to === BOOKS && sent.data.includes(key))).toHaveLength(1);
    expect(inBooks.every(({ writer, text }) => writer === OPERATOR_ADDRESS && !text.includes("private-repo"))).toBe(true);
    const messages = inBooks.map(({ message }) => message);
    expect(messages.map(({ seq }) => seq)).toEqual(messages.map((_, index) => index + 1));
    const replayed = messages.slice(0, snapshot.log.length).map(({ event, by }) => ({ event, by }) as Sent);
    expect(messages[0]).toEqual({ v: 1, budget: key, seq: 1, event: snapshot.log[0].event, by: "Customer" });
    expect(replayed).toEqual(snapshot.log);
    expect(replay(replayed)).toEqual(snapshot.budget);
    const writtenIn = [...new Set(inBooks.map(({ transaction }) => transaction))];
    yield* HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((answer) => answer.json),
      Effect.filterOrFail((served) => JSON.stringify((served as { written: string[] }).written) === JSON.stringify(writtenIn), () => new Error("the budget does not name every books write yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 25 }),
    );

    const quiet = yield* installRepository(base, `acme/quiet-${Date.now()}`);
    const quietKey = yield* keyOf(base, quiet);
    yield* retainAsCustomer(base, quiet);
    expect((yield* fund(base, quiet, { transaction: yield* fundInAccount({ funds: quietKey, units, periodEnd: Math.floor(Date.now() / 1000) + 120 }) })).status).toBe(200);
    const quietStop = yield* stopInAccount({ key: quietKey });
    const recorded = yield* HttpClient.get(`${base}/api/budgets/${quiet}`).pipe(
      Effect.flatMap((answer) => answer.json),
      Effect.map((served) => served as unknown as { budget: Budget; log: Sent[] }),
      Effect.filterOrFail(({ budget }) => budget.status === "Stopped", () => new Error("the stop is not recorded yet")),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 60 }),
    );
    expect(recorded.budget).toMatchObject({ status: "Stopped", funded: 10000, uncommitted: 0, refunded: 10000 });
    expect(untimed(recorded.log).slice(-1)).toEqual([{ event: { type: "stop", who: CUSTOMER }, by: "Customer" }]);
    const sentLate = yield* HttpClient.post(`${base}/api/budgets/${quiet}/stop`, { body: HttpBody.jsonUnsafe({ transaction: quietStop }), headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` } });
    expect({ status: sentLate.status, body: yield* sentLate.json }).toMatchObject({ status: 200, body: { ok: true, transaction: quietStop, budget: { status: "Stopped" } } });
  }),
);

const Clocked = Schema.Struct({
  budget: Schema.Struct({ now: Schema.Number }),
  log: Schema.Array(Schema.Struct({ event: Schema.Struct({ type: Schema.String, days: Schema.optional(Schema.Number) }), by: Schema.String })),
});
const decodeClocked = Schema.decodeUnknownEffect(Clocked);
const tickDays = (snapshot: typeof Clocked.Type) =>
  snapshot.log.flatMap((sent) => (sent.event.type === "tick" ? [{ days: sent.event.days, by: sent.by }] : []));

test(
  `advances each budget's day from the clock, which expires a job past its deadline and grace and ends the period, and has the client account refund what is uncommitted, with nobody asking (spec/index.md, "Time passes"; spec/index.md, "Anyone expires a hired job not released by its deadline and grace; a build job's fee is refunded to the customer"; spec/index.md, "Nobody has to ask for what is not spent")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = yield* installRepository(base, `acme/clock-${Date.now()}`);
    const key = yield* keyOf(base, id);
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof bearerTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, {
        body: HttpBody.jsonUnsafe(carried),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const read = HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(decodeClocked),
    );

    yield* linkCustomer(base);
    const start = (Math.floor(Date.now() / 1000) + 2) * 1000;
    const periodEnd = start / 1000 + 9;
    const transaction = yield* fundInAccount({ funds: key, units: 10000n * UNITS_PER_CENT, periodEnd });
    yield* Effect.sleep(`${Math.max(0, start - Date.now())} millis`);
    const before = Date.now();
    yield* retainAsCustomer(base, id);
    const funded = yield* fund(base, id, { transaction });
    const after = Date.now();
    expect(funded).toMatchObject({ status: 200, body: { budget: { now: 0 } } });
    const endDay = (funded.body as { budget: { periodEnd: number } }).budget.periodEnd;
    const dayAt = (accepted: number) => Math.floor((periodEnd * 1000 - accepted) / 1000);
    expect(endDay).toBeGreaterThanOrEqual(dayAt(after));
    expect(endDay).toBeLessThanOrEqual(dayAt(before));
    expect(endDay).toBeGreaterThanOrEqual(5);
    const hired = yield* send({ type: "commit", job: 1, kind: "Build", fee: 4000, agent: "agent", deadline: 2 }, "Contractor");
    expect(hired.status).toBe(200);
    const tooEarly = yield* send({ type: "expire", job: 1 }, "Customer");
    expect(tooEarly.status).toBe(409);

    const pastGrace = yield* read.pipe(
      Effect.filterOrFail((clocked) => clocked.log.some(({ event }) => event.type === "endPeriod"), () => new Error("the period has not ended yet")),
      Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 40 }),
    );
    expect(pastGrace.budget.now).toBeGreaterThanOrEqual(6);
    const dayOf = (type: string) =>
      pastGrace.log.reduce<{ day: number; at?: number }>(({ day, at }, { event }) => ({ day: day + (event.type === "tick" ? (event.days ?? 0) : 0), at: at ?? (event.type === type ? day : undefined) }), { day: 0 }).at;
    expect([dayOf("expire"), dayOf("endPeriod")]).toEqual([2 + grace + 1, endDay + 1]);

    expect(pastGrace.log.filter(({ event }) => event.type === "expire" || event.type === "endPeriod")).toEqual([
      { event: { type: "expire" }, by: "Contractor" },
      { event: { type: "endPeriod" }, by: "Contractor" },
    ]);
    const books = yield* HttpClient.get(`${base}/api/budgets/${id}`).pipe(Effect.flatMap((response) => response.json));
    expect(books).toMatchObject({ budget: { status: "Ended", uncommitted: 0, refunded: 10000, jobs: { 1: { status: "Expired" } } } });
    expect((yield* send({ type: "endPeriod" }, "Customer")).status).toBe(409);
    const settled = pastGrace;

    const refunded = yield* accountCallsUntil(key, (made) => made.some(({ fn }) => fn === "refundUncommitted"), "the client account has not refunded what is uncommitted yet");
    expect(refunded.filter(({ fn }) => fn === "refundUncommitted")).toMatchObject([{ job: 0, ran: true, from: OPERATOR_ADDRESS }]);
    yield* Effect.sleep("1100 millis");
    const refused = yield* send({ type: "expire", job: 1 }, "Customer");
    expect(refused.status).toBe(409);
    const afterRefusal = yield* decodeClocked(refused.body);
    expect(afterRefusal.budget.now).toBeGreaterThan(settled.budget.now);

    yield* Effect.sleep("1500 millis");
    const later = yield* read;
    expect(later.budget.now).toBeGreaterThan(afterRefusal.budget.now);

    const ticks = tickDays(later);
    expect(ticks.every((tick) => tick.by === "Contractor" && (tick.days ?? 0) > 0)).toBe(true);
    expect(ticks.reduce((days, tick) => days + (tick.days ?? 0), 0)).toBe(later.budget.now);
  }),
);

const storeOf = (className: string, name: string) => {
  const local = path.resolve(import.meta.dirname, "../.alchemy/local");
  const files = readdirSync(local)
    .filter((dir) => dir.endsWith(`-${className}`) && statSync(path.join(local, dir)).birthtimeMs >= performance.timeOrigin)
    .map((dir) => {
      const key = createHash("sha256").update(dir).digest();
      const id = createHmac("sha256", key).update(name).digest().subarray(0, 16);
      return path.join(local, dir, `${Buffer.concat([id, createHmac("sha256", key).update(id).digest().subarray(0, 16)]).toString("hex")}.sqlite`);
    })
    .filter((file) => existsSync(file));
  expect(files).toHaveLength(1);
  return new DatabaseSync(files[0] as string, { timeout: 5_000 });
};

const inStore = (className: string, name: string, edit: (db: DatabaseSync) => void) =>
  Effect.sync(() => {
    const db = storeOf(className, name);
    try {
      edit(db);
    } finally {
      db.close();
    }
  });

const rewriteAccountPeriod = (id: string, transaction: string, statement: string) =>
  inStore("BudgetLedgerDO", id, (db) => {
    expect(db.prepare("SELECT 1 FROM fundings WHERE transaction_id = ?").get(transaction)).toBeDefined();
    db.exec(statement);
  });

const awaitWithoutMerge = (row: { budget: string; job: number; repository: number; sha: string; installation: number; slug: string }) =>
  inStore("MergeWatchDO", "merges", (db) => {
    db.prepare("INSERT INTO awaiting (budget, job, repository, sha, base, installation, slug, expires, tries, retry_at) VALUES (?, ?, ?, ?, 'main', ?, ?, ?, 0, NULL)").run(
      row.budget,
      row.job,
      row.repository,
      row.sha,
      row.installation,
      row.slug,
      Date.now() + 60_000,
    );
  });

// spec/index.md, "Story: Be told before money stops moving"
const installAlerts = (base: string) => installRepository(base, ALERT_REPOSITORY);

const alertsTitled = (title: string) => alertIssues.filter((issue) => issue.title === title);

const alerted = (title: string, comments = 0) =>
  Effect.sync(() => alertsTitled(title)).pipe(
    Effect.filterOrFail(
      (found) => found.some((issue) => issue.state === "open" && issue.comments.length === comments),
      () => new Error(`no open alert titled ${title} with ${comments} comments`),
    ),
    Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
  );

const hmac = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

const deliverAt = (base: string, event: string, payload: unknown) =>
  HttpClient.post(`${base}/api/github/webhook`, {
    body: HttpBody.text(JSON.stringify(payload), "application/json"),
    headers: { "x-github-event": event, "x-hub-signature-256": hmac(WEBHOOK_SECRET, JSON.stringify(payload)) },
  }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body: body as Record<string, unknown> }))));

const openedIssue = (repository: { id: number; full_name: string }, issue: number, budget: string, job: number, kind: "" | "write " = "", author = CONTRACTOR_LOGIN, authorId = githubIds.get(author)) => ({
  action: "opened",
  installation: { id: 4243 },
  repository: { ...repository, private: false, default_branch: "main" },
  issue: { number: issue, node_id: `I_${issue}`, state: "open", labels: [], user: { login: author, id: authorId }, body: `## Goal\nShip it.\n\nContractor budget ${budget} ${kind}job ${job}`, html_url: `https://github.com/${repository.full_name}/issues/${issue}` },
});

const claimComment = (repository: { id: number; full_name: string }, issue: number, budget: string, job: number, login: string) => {
  const opened = openedIssue(repository, issue, budget, job);
  return { ...opened, action: "created", issue: { ...opened.issue, labels: [{ name: "agent-ready" }] }, comment: { body: "/claim build", user: { login, id: githubIds.get(login), type: "User" } } };
};

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
test(
  "refuses a webhook GitHub did not sign, records which repositories each installation of the App grants, as its signed deliveries say and as GitHub lists them, follows a repository renamed, transferred, made private or public, or deleted, and never confirms a private repository to anyone who asks",
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    const owner = `acme-${Date.now()}`;
    const installation = Date.now();
    const deliver = (event: string, payload: unknown, signature = hmac(WEBHOOK_SECRET, JSON.stringify(payload))) =>
      HttpClient.post(`${base}/api/github/webhook`, {
        body: HttpBody.text(JSON.stringify(payload), "application/json"),
        headers: { "x-github-event": event, ...(signature === "" ? {} : { "x-hub-signature-256": signature }) },
      }).pipe(
        Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))),
        Effect.tap(({ status }) =>
          Effect.sync(() => {
            const { action, installation: at } = payload as { action?: unknown; installation?: { id: number; account?: { login: string } } };
            if (event !== "installation" || status !== 200 || at === undefined) return;
            if (action === "created") installedOnGitHub.set(at.id, at.account?.login ?? "");
            if (action === "deleted") installedOnGitHub.delete(at.id);
          }),
        ),
      );
    const answer = (slug: string) => HttpClient.get(`${base}/api/github/repos/${slug}`).pipe(Effect.flatMap((response) => response.json));
    const installed = (name: string) => answer(`${owner}/${name}`).pipe(Effect.map((body) => (body as { installed: boolean }).installed));
    const repo = (id: number, name: string, secret = false) => ({ id, full_name: `${owner}/${name}`, private: secret });
    const at = { installation: { id: installation, account: { login: owner } } };
    const unmarked = { id: 6, full_name: `${owner}/unmarked` };
    const created = { action: "created", ...at, repositories: [repo(1, "Widgets"), repo(2, "gadgets"), repo(5, "secret", true), unmarked] };
    const move = (action: string, repository: unknown) => deliver("repository", { action, repository, ...at });

    expect(yield* HttpClient.get(`${base}/api/github/repos/${owner}/widgets`).pipe(Effect.flatMap((response) => response.json))).toEqual({
      repository: `${owner}/widgets`,
      installed: false,
      install: "https://github.com/apps/general-contractor/installations/new",
    });
    expect(yield* deliver("installation", created, "")).toMatchObject({ status: 401, body: { ok: false } });
    expect((yield* deliver("installation", created, hmac("a guessed secret", JSON.stringify(created)))).status).toBe(401);
    expect((yield* deliver("installation", created, hmac(WEBHOOK_SECRET, JSON.stringify({ ...created, repositories: [] })))).status).toBe(401);
    expect((yield* deliver("installation", created, "sha256=zz")).status).toBe(401);
    expect(yield* installed("widgets")).toBe(false);

    expect(yield* deliver("installation", created)).toEqual({ status: 200, body: { ok: true, applied: true } });
    expect([yield* installed("widgets"), yield* installed("Gadgets")]).toEqual([true, true]);
    expect(yield* deliver("installation", created)).toEqual({ status: 200, body: { ok: true, applied: false } });
    const unknown = (slug: string) => ({ repository: slug, installed: false, install: "https://github.com/apps/general-contractor/installations/new" });
    expect([yield* answer(`${owner}/secret`), yield* answer(`${owner}/unmarked`), yield* answer(`${owner}/nothing`)]).toEqual([
      unknown(`${owner}/secret`),
      unknown(`${owner}/unmarked`),
      unknown(`${owner}/nothing`),
    ]);

    const removed = { action: "removed", ...at, repositories_added: [], repositories_removed: [repo(2, "gadgets")] };
    expect((yield* deliver("installation_repositories", removed)).status).toBe(200);
    const added = { action: "added", ...at, repositories_added: [repo(3, "gizmos")], repositories_removed: [] };
    expect((yield* deliver("installation_repositories", added)).status).toBe(200);
    expect([yield* installed("widgets"), yield* installed("gadgets"), yield* installed("gizmos")]).toEqual([true, false, true]);

    expect((yield* deliver("installation", { action: "suspend", ...at })).status).toBe(200);
    expect(yield* installed("widgets")).toBe(false);
    expect((yield* deliver("installation", { action: "unsuspend", ...at })).status).toBe(200);
    expect(yield* installed("widgets")).toBe(true);

    expect((yield* move("privatized", repo(1, "widgets", true))).status).toBe(200);
    expect(yield* installed("widgets")).toBe(false);
    expect((yield* move("publicized", repo(1, "widgets"))).status).toBe(200);
    expect((yield* move("publicized", repo(5, "secret"))).status).toBe(200);
    expect([yield* installed("widgets"), yield* installed("secret")]).toEqual([true, true]);
    expect((yield* move("renamed", repo(3, "doohickeys"))).status).toBe(200);
    expect([yield* installed("gizmos"), yield* installed("doohickeys")]).toEqual([false, true]);
    const elsewhere = `${owner}-moved/widgets`;
    expect((yield* move("transferred", { id: 1, full_name: elsewhere, private: false })).status).toBe(200);
    expect([yield* installed("widgets"), (yield* answer(elsewhere)) as unknown]).toEqual([false, { ...unknown(elsewhere), installed: true }]);
    expect((yield* move("renamed", repo(99, "stranger"))).status).toBe(200);
    expect(yield* installed("stranger")).toBe(false);
    const regranted = { action: "added", ...at, repositories_added: [repo(7, "gizmos")], repositories_removed: [] };
    expect((yield* deliver("installation_repositories", regranted)).status).toBe(200);
    expect((yield* move("renamed", repo(3, "gizmos"))).status).toBe(200);
    expect([yield* installed("gizmos"), yield* installed("doohickeys")]).toEqual([true, false]);
    expect((yield* move("deleted", repo(3, "gizmos"))).status).toBe(200);
    expect(yield* installed("gizmos")).toBe(false);
    expect(yield* move("edited", repo(5, "secret"))).toEqual({ status: 202, body: { ok: true, ignored: "repository.edited" } });
    expect((yield* move("renamed", { id: 5, full_name: "../escape", private: false })).status).toBe(400);

    expect((yield* deliver("installation", { action: "deleted", ...at })).status).toBe(200);
    expect([yield* answer(elsewhere), yield* installed("secret")]).toEqual([unknown(elsewhere), false]);
    expect(yield* deliver("installation", created)).toEqual({ status: 200, body: { ok: true, applied: false } });
    expect(yield* installed("widgets")).toBe(false);

    const stale = { action: "created", installation: { id: installation + 1, account: { login: owner } }, repositories: [repo(8, "stale")] };
    expect(yield* deliver("installation", stale)).toEqual({ status: 200, body: { ok: true, applied: true } });
    expect(yield* installed("stale")).toBe(true);
    installedOnGitHub.delete(stale.installation.id);
    reconciling.resolve();
    const backfill = (name: string) => answer(`${backfilled}/${name}`).pipe(Effect.map((body) => (body as { installed: boolean }).installed));
    yield* backfill("tools").pipe(
      Effect.filterOrFail((found) => found, () => new Error("the installation GitHub lists is not reconciled yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect([yield* backfill("vault"), yield* backfill("frozen"), yield* installed("stale")]).toEqual([false, false, false]);

    expect(yield* deliver("ping", { zen: "Keep it logically awesome." })).toEqual({ status: 202, body: { ok: true, ignored: "ping" } });
    expect((yield* deliver("installation", { action: "created", repositories: [] })).status).toBe(400);
    expect((yield* deliver("installation", { action: "created", ...at, repositories: [{ id: 4, full_name: "../escape" }] })).status).toBe(400);
    const badPath = yield* HttpClient.get(`${base}/api/github/repos/bad_owner/widgets`);
    expect(badPath.status).toBe(400);
    yield* badPath.text;
    const getHook = yield* HttpClient.get(`${base}/api/github/webhook`);
    expect(getHook.status).toBe(405);
    yield* getHook.text;
  }),
);

test(
  'reads merges and checks only from signed pull request, check suite and status deliveries: a pull request closed without merging, or merged by a user who linked no account, records nothing, and a commit no merge waits on reads nothing (spec/work/index.md, "Story: Read merges and checks")',
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const deliver = (event: string, payload: unknown, signature = hmac(WEBHOOK_SECRET, JSON.stringify(payload))) =>
      HttpClient.post(`${base}/api/github/webhook`, {
        body: HttpBody.text(JSON.stringify(payload), "application/json"),
        headers: { "x-github-event": event, "x-hub-signature-256": signature },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const budget = `merges-${Date.now()}`;
    const at = { installation: { id: 4242 }, repository: { id: 7, full_name: `acme-${Date.now()}/widgets`, private: false, default_branch: "main" } };
    const head = "a".repeat(40);
    const pull = (merged: boolean, extra: Record<string, unknown> = {}) => ({
      action: "closed",
      ...at,
      pull_request: {
        number: 12,
        merged,
        merged_by: merged ? { id: 501, login: "em" } : null,
        head: { sha: head },
        base: { ref: "main" },
        html_url: `https://github.com/${at.repository.full_name}/pull/12`,
        merge_commit_sha: merged ? "b".repeat(40) : null,
        merged_at: merged ? "2026-12-06T10:00:00Z" : null,
        body: `Closes #8. Contractor budget ${budget} job 1`,
        ...extra,
      },
    });

    expect((yield* deliver("pull_request", pull(true), hmac("a guessed secret", JSON.stringify(pull(true))))).status).toBe(401);
    expect(yield* deliver("pull_request", { ...pull(true), action: "opened" })).toEqual({ status: 202, body: { ok: true, ignored: "pull_request.opened" } });
    expect(yield* deliver("pull_request", pull(false))).toEqual({ status: 202, body: { ok: true, ignored: "pull_request.closed without a merge" } });
    expect(yield* deliver("pull_request", pull(true))).toEqual({ status: 200, body: { ok: true, merged: [], passed: [], unlinked: 501 } });
    expect((yield* deliver("pull_request", pull(true, { merged_by: null }))).status).toBe(400);
    expect((yield* deliver("pull_request", pull(true, { head: { sha: "not-a-commit" } }))).status).toBe(400);
    expect((yield* deliver("pull_request", pull(true, { merge_commit_sha: null }))).status).toBe(400);
    expect((yield* deliver("pull_request", pull(true, { html_url: "https://example.com/acme/widgets/pull/12" }))).status).toBe(400);
    expect((yield* deliver("pull_request", pull(true, { base: { ref: "" } }))).status).toBe(400);
    expect((yield* deliver("pull_request", { ...pull(true), repository: { id: 7, full_name: at.repository.full_name, private: false } })).status).toBe(400);

    expect(yield* deliver("check_suite", { action: "completed", ...at, check_suite: { head_sha: head } })).toEqual({ status: 200, body: { ok: true, passed: [] } });
    expect(yield* deliver("check_suite", { action: "requested", ...at, check_suite: { head_sha: head } })).toEqual({
      status: 202,
      body: { ok: true, ignored: "check_suite.requested" },
    });
    expect((yield* deliver("check_suite", { action: "completed", ...at, check_suite: {} })).status).toBe(400);
    expect(yield* deliver("status", { ...at, sha: head, state: "success", context: "ci" })).toEqual({ status: 200, body: { ok: true, passed: [] } });
    expect((yield* deliver("status", { ...at, sha: "HEAD", state: "success" })).status).toBe(400);
    expect((yield* deliver("status", { sha: head, state: "success" })).status).toBe(400);

    const read = yield* HttpClient.get(`${base}/api/budgets/${budget}`, { headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Contractor)}` } }).pipe(Effect.flatMap((response) => response.json));
    expect((read as { log: unknown[] }).log).toEqual([]);
  }),
);

test(
  `records a check that passes after the deadline day of a job merged by it, until the job expires, read again by the alarm with no delivery repeated (spec/work/index.md, "Story: Read merges and checks"; spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"; spec/work/index.md, "A check passes only when the latest run of every check and every status on the merged pull request's head commit completed and succeeded, at least one did, and every check its base branch requires is among them")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const repository = `acme-${Date.now()}/late`;
    yield* installAlerts(base);
    const id = yield* installRepository(base, repository);
    const key = yield* keyOf(base, id);
    const repositoryId = 8_000 + (Date.now() % 1_000);
    const head = "d".repeat(40);
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof bearerTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, {
        body: HttpBody.jsonUnsafe(carried),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const read = HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.map((json) => (json as unknown as { budget: Budget }).budget),
    );

    yield* linkCustomer(base);
    yield* retainAsCustomer(base, id);
    expect((yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units: 10000n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 120 }) })).status).toBe(200);
    const today = (yield* read).now;
    expect((yield* send({ type: "commit", job: 1, kind: "Write", fee: 100, agent: AGENT, deadline: today + 1 }, "Contractor")).status).toBe(200);
    expect((yield* send({ type: "commit", job: 2, kind: "Write", fee: 100, agent: AGENT, deadline: today + 1 }, "Contractor")).status).toBe(200);

    expect(yield* deliverAt(base, "issues", openedIssue({ id: repositoryId, full_name: repository }, 5, id, 1, "write "))).toMatchObject({ status: 200, body: { recorded: true } });
    expect(yield* deliverAt(base, "issues", openedIssue({ id: repositoryId, full_name: repository }, 6, id, 3, "write "))).toMatchObject({ status: 200, body: { recorded: true } });
    gitHubClosing.set(`${repository}#5`, [{ number: 5, repository: { databaseId: repositoryId } }]);
    gitHubRuns.set(head, [{ name: "ci", status: "completed", conclusion: "success" }]);
    const unmerged = "e".repeat(40);
    gitHubRuns.set(unmerged, [{ name: "ci", status: "completed", conclusion: "success" }]);
    const suite = { action: "completed", installation: { id: 4244 }, repository: { id: repositoryId, full_name: repository, private: false, default_branch: "main" }, check_suite: { head_sha: unmerged } };
    const checkSuite = HttpClient.post(`${base}/api/github/webhook`, {
      body: HttpBody.text(JSON.stringify(suite), "application/json"),
      headers: { "x-github-event": "check_suite", "x-hub-signature-256": hmac(WEBHOOK_SECRET, JSON.stringify(suite)) },
    }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    expect(yield* checkSuite).toEqual({ status: 200, body: { ok: true, passed: [] } });
    yield* awaitWithoutMerge({ budget: id, job: 2, repository: repositoryId, sha: unmerged, installation: 4244, slug: repository });
    expect(yield* checkSuite).toEqual({ status: 200, body: { ok: true, passed: [] } });
    expect(jobAt(yield* read, 2)).toMatchObject({ merged: false, passed: false });

    gitHubFailing.add(head);
    const merged = {
      action: "closed",
      installation: { id: 4244 },
      repository: { id: repositoryId, full_name: repository, private: false, default_branch: "main" },
      pull_request: { number: 5, merged: true, merged_by: { id: githubIds.get("acme-owner"), login: "acme-owner" }, head: { sha: head }, base: { ref: "main" }, html_url: `https://github.com/${repository}/pull/5`, merge_commit_sha: "5".repeat(40), merged_at: "2026-12-06T10:00:00Z" },
    };
    const delivered = yield* HttpClient.post(`${base}/api/github/webhook`, {
      body: HttpBody.text(JSON.stringify(merged), "application/json"),
      headers: { "x-github-event": "pull_request", "x-hub-signature-256": hmac(WEBHOOK_SECRET, JSON.stringify(merged)) },
    }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    expect(delivered).toMatchObject({ status: 502, body: { error: "github_unavailable" } });

    const late = yield* read.pipe(
      Effect.filterOrFail((budget) => budget.now > today + 1, () => new Error("the job's deadline day has not ended yet")),
      Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 50 }),
    );
    expect(jobAt(late, 1)).toMatchObject({ merged: true, passed: false });
    const [checkAlert] = yield* alerted(`Check reads keep failing for budget ${key}`);
    expect(checkAlert.body).toContain(`budget \`${key}\``);
    expect(checkAlert.body).not.toContain(repository);
    gitHubFailing.delete(head);
    const checked = yield* read.pipe(
      Effect.filterOrFail((budget) => jobAt(budget, 1).passed, () => new Error("the check that passed after the deadline day is not recorded yet")),
      Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 20 }),
    );
    expect(jobAt(checked, 1).status).not.toBe("Expired");

    const stale = "f".repeat(40);
    const taken = "0".repeat(40);
    gitHubRuns.set(stale, [{ name: "ci", status: "completed", conclusion: "success" }]);
    gitHubRuns.set(taken, [{ name: "ci", status: "in_progress", conclusion: null }]);
    expect((yield* send({ type: "commit", job: 3, kind: "Write", fee: 100, agent: AGENT, deadline: checked.now + 5 }, "Contractor")).status).toBe(200);
    yield* awaitWithoutMerge({ budget: id, job: 3, repository: repositoryId, sha: stale, installation: 4244, slug: repository });
    gitHubClosing.set(`${repository}#6`, [{ number: 6, repository: { databaseId: repositoryId } }]);
    const mergedLater = {
      ...merged,
      pull_request: { ...merged.pull_request, number: 6, head: { sha: taken }, html_url: `https://github.com/${repository}/pull/6`, merge_commit_sha: "6".repeat(40) },
    };
    const deliveredLater = yield* HttpClient.post(`${base}/api/github/webhook`, {
      body: HttpBody.text(JSON.stringify(mergedLater), "application/json"),
      headers: { "x-github-event": "pull_request", "x-hub-signature-256": hmac(WEBHOOK_SECRET, JSON.stringify(mergedLater)) },
    }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    expect(deliveredLater).toEqual({ status: 200, body: { ok: true, merged: [{ budget: id, job: 3 }], passed: [] } });
    yield* Effect.sleep("500 millis");
    expect(jobAt(yield* read, 3)).toMatchObject({ merged: true, passed: false });
    gitHubRuns.set(taken, [{ name: "ci", status: "completed", conclusion: "failure" }, { name: "ci", status: "completed", conclusion: "success" }]);
    const passedLater = yield* read.pipe(
      Effect.filterOrFail((budget) => jobAt(budget, 3).passed, () => new Error("the check of the merge the budget took, failed once and passed on its rerun, is not recorded yet")),
      Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 20 }),
    );
    expect(jobAt(passedLater, 3).merged).toBe(true);
  }),
);

test(
  `answers that nothing is due on a budget no configured client account holds, as one funded in a client account no longer listed (spec/index.md, "Nobody has to ask for what is not spent")`,
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = yield* installRepository(base, `acme/unlisted-${Date.now()}`);
    const key = yield* keyOf(base, id);
    yield* linkCustomer(base);
    yield* retainAsCustomer(base, id);
    const transaction = yield* fundInAccount({ funds: key, units: 300n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 120 });
    expect((yield* fund(base, id, { transaction })).status).toBe(200);
    yield* rewriteAccountPeriod(id, transaction, `UPDATE escrow_period SET account = '${UNLISTED_ACCOUNT}'`);

    const refunds = yield* HttpClient.get(`${base}/api/budgets/${id}/refunds`).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    expect(refunds).toEqual({ status: 200, body: { calls: [] } });
  }),
);

test(
  `pays a build job of a budget funded in a retired client account through that account and its own kernel, asks its refund there, and hires no more build jobs from it (spec/index.md, "Story: Pay what is owed"; spec/index.md, "A build job is hired only from a budget held in the current client account, before its period ends there")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const repository = `acme/retired-${Date.now()}`;
    const repositoryId = Date.now() * 10 + 3;
    const id = yield* installRepository(base, repository, ["acme-owner"], false, repositoryId);
    const send = (type: string, carried: unknown, by: keyof typeof bearerTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, { body: HttpBody.jsonUnsafe(carried), headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` } }).pipe(
        Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body: body as Record<string, unknown> }))),
      );
    const read = HttpClient.get(`${base}/api/budgets/${id}`).pipe(Effect.flatMap((response) => response.json), Effect.map((json) => (json as unknown as { budget: Budget }).budget));
    yield* linkCustomer(base);
    yield* retainAsCustomer(base, id);
    const key = yield* keyOf(base, id);
    const funding = { funds: key, units: 5000n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 600 };
    const transaction = yield* fundInAccount(funding);
    expect((yield* fund(base, id, { transaction })).status).toBe(200);
    yield* fundInAccount({ ...funding, account: RETIRED_ACCOUNT });

    const hire = (job: number) => Effect.flatMap(read, ({ now }) => send("commit", { job, kind: "Build", fee: 2000, agent: AGENT, deadline: now + 30 }, "Contractor"));
    expect((yield* hire(1)).status).toBe(200);
    yield* accountCallsUntil(key, (made) => made.some(({ fn, ran }) => fn === "commit" && ran), "the job is not committed in the client account yet");
    const committing = accountAbi.encodeFunctionData("commit", [CUSTOMER, `0x${key}`, 1, AGENT, 2000n * UNITS_PER_CENT, funding.periodEnd, "a job hired before the account was retired"]);
    const contractedTo = (contractor: string) => accountAbi.encodeFunctionData("setContractor", [contractor]);
    for (const data of [contractedTo(DEPLOYER.address), committing, contractedTo(OPERATOR.address)]) yield* Effect.promise(() => mined(DEPLOYER, RETIRED_ACCOUNT, data));
    yield* rewriteAccountPeriod(id, transaction, `UPDATE escrow_period SET account = '${RETIRED_ACCOUNT}'`);
    expect(yield* hire(2)).toMatchObject({ status: 409, body: { error: expect.stringContaining("held in an earlier client account") } });
    const { jobId } = yield* accountJob(CUSTOMER, key, 1, RETIRED_ACCOUNT).pipe(
      Effect.filterOrFail(({ status }) => status === ACCOUNT_JOB.Committed, () => new Error("the job is not committed in the retired client account yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }),
    );
    const pullRequest = `https://github.com/${repository}/pull/1`;
    expect((yield* send("passCheck", { job: 1 }, "Contractor")).status).toBe(200);
    expect((yield* send("merge", { job: 1 }, "Customer")).status).toBe(200);
    expect((yield* send("merged", { job: 1, pullRequest, mergeCommit: "1".repeat(40), mergedAt: "2026-12-10T10:00:00Z" }, "Contractor")).status).toBe(200);

    const paid = yield* read.pipe(
      Effect.filterOrFail((budget) => jobAt(budget, 1).status === "Paid", () => new Error("the job is not paid from the retired client account yet")),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 60 }),
    );
    expect(yield* paidTo(AGENT)).toContainEqual({ transaction: jobAt(paid, 1).tx, sender: OPERATOR_ADDRESS, from: RETIRED_COMMERCE, value: 20_000_000n });
    expect(yield* accountJob(CUSTOMER, key, 1, RETIRED_ACCOUNT)).toEqual({ jobId, status: ACCOUNT_JOB.Released });
    const refunds = yield* HttpClient.get(`${base}/api/budgets/${id}/refunds`).pipe(Effect.flatMap((response) => response.json));
    expect(refunds).toMatchObject({ account: RETIRED_ACCOUNT });

    yield* linkAs(base, "lu-agent", AGENT_WALLET);
    expect(yield* deliverAt(base, "issues", openedIssue({ id: repositoryId, full_name: repository }, 2, id, 2))).toMatchObject({ status: 200, body: { recorded: true } });
    const refused = yield* deliverAt(base, "issue_comment", claimComment({ id: repositoryId, full_name: repository }, 2, id, 2, "lu-agent"));
    expect(refused).toMatchObject({ status: 409, body: { error: "this budget is held in an earlier client account, so it cannot hire a build job: what is not spent goes back to its customer" } });
    expect((yield* read).hired).toEqual([1]);
    gitHubComments.splice(0);
  }),
);

test(
  `holds the fee of a job whose merged pull request the hired login did not open, saying so on the pull request and telling MultiAgency, until the Contractor sends the merge (spec/work/index.md, "A merge pays on its own only when the login hired for the job opened the pull request; any other waits for MultiAgency")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const repository = `acme/held-${Date.now()}`;
    const repositoryId = Date.now() * 10 + 7;
    const id = yield* installRepository(base, repository, ["acme-owner"], false, repositoryId);
    const key = yield* keyOf(base, id);
    const named = { id: repositoryId, full_name: repository };
    const onRepository = { installation: { id: 4243 }, repository: { ...named, private: false, default_branch: "main" } };
    const job = HttpClient.get(`${base}/api/budgets/${id}`).pipe(Effect.flatMap((response) => response.json), Effect.map((json) => jobAt((json as unknown as { budget: Budget }).budget, 1)));
    yield* linkCustomer(base);
    yield* retainAsCustomer(base, id);
    expect((yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units: 1000n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 600 }) })).status).toBe(200);
    yield* linkAs(base, "lu-agent", AGENT_WALLET);
    expect(yield* deliverAt(base, "issues", openedIssue(named, 1, id, 1))).toMatchObject({ status: 200, body: { recorded: true } });
    expect(yield* deliverAt(base, "issue_comment", claimComment(named, 1, id, 1, "lu-agent"))).toMatchObject({ status: 200, body: { hired: { job: 1, kind: "Build", agent: AGENT } } });
    gitHubComments.splice(0);

    const alertsPath = `/repos/${ALERT_REPOSITORY}/issues`;
    yield* installAlerts(base);
    gitHubFailing.add(alertsPath);
    const head = "d".repeat(40);
    const { pull } = yield* mergePullOnGitHub(base, { onRepository, repository, repositoryId }, 9, 1, head, "eve-agent");
    expect(gitHubComments.splice(0)).toEqual([{ path: `/repos/${repository}/issues/9/comments`, body: expect.stringContaining("Job 1 is not paid yet: the GitHub account hired for it did not open this pull request."), token: "Bearer ghs_installation" }]);
    const title = `Job 1 of budget ${key} was merged from a pull request its hired login did not open`;
    expect(alertsTitled(title)).toEqual([]);
    gitHubFailing.delete(alertsPath);
    yield* HttpClient.get(`${base}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(EVERY_QUARTER_HOUR)}`).pipe(
      Effect.andThen(Effect.sync(() => alertsTitled(title))),
      Effect.filterOrFail((found) => found.length > 0, () => new Error("the held fee is not told yet")),
      Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 40 }),
    );
    expect(alertsTitled(title)).toMatchObject([{ state: "open", labels: ["alert"] }]);
    expect(alertsTitled(title)[0]?.body).not.toContain("held-");
    expect(yield* deliverAt(base, "check_suite", { action: "completed", ...onRepository, check_suite: { head_sha: head } })).toMatchObject({ status: 200, body: { passed: [] } });
    yield* Effect.sleep("2 seconds");
    expect(yield* job).toMatchObject({ status: "Committed", merged: true, passed: false });

    const sent = yield* HttpClient.post(`${base}/api/budgets/${id}/merged`, {
      body: HttpBody.jsonUnsafe({ job: 1, pullRequest: pull, mergeCommit: "9".repeat(40), mergedAt: "2026-12-06T09:00:00Z" }),
      headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Contractor)}` },
    });
    expect(sent.status).toBe(200);
    expect(yield* job.pipe(
      Effect.filterOrFail(({ status }) => status === "Paid", () => new Error("the held job is not paid yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }),
    )).toMatchObject({ passed: true, agent: AGENT });
  }),
);

test(
  `tells at once of a payment the client account refuses, for a job nobody submitted (spec/index.md, "Story: Pay what is owed")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = yield* installRepository(base, `acme/refused-${Date.now()}`);
    const key = yield* keyOf(base, id);
    const send = (type: string, carried: unknown, by: keyof typeof bearerTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, { body: HttpBody.jsonUnsafe(carried), headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` } }).pipe(Effect.map(({ status }) => status));
    const refusing = (refused: boolean) => Effect.promise(() => mined(DEPLOYER, USDC, usdcAbi.encodeFunctionData("refuse", [BROKEN, refused])));
    yield* installAlerts(base);
    yield* linkCustomer(base);
    yield* retainAsCustomer(base, id);
    expect((yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units: 5000n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 600 }) })).status).toBe(200);
    const now = yield* HttpClient.get(`${base}/api/budgets/${id}`).pipe(Effect.flatMap((response) => response.json), Effect.map((json) => (json as unknown as { budget: Budget }).budget.now));
    expect(yield* send("commit", { job: 1, kind: "Build", fee: 200, agent: BROKEN, deadline: now + 30 }, "Contractor")).toBe(200);
    yield* accountCallsUntil(key, (made) => made.some(({ fn, ran }) => fn === "commit" && ran), "the build job is not committed in the client account yet");
    yield* refusing(true);
    expect(yield* send("passCheck", { job: 1 }, "Contractor")).toBe(200);
    expect(yield* send("merge", { job: 1 }, "Customer")).toBe(200);
    expect(yield* send("merged", { job: 1, pullRequest: "https://github.com/acme/refused/pull/1", mergeCommit: "1".repeat(40), mergedAt: "2026-12-10T10:00:00Z" }, "Contractor")).toBe(200);
    const title = `A client account call reverted for budget ${key}`;
    const [told] = yield* Effect.sync(() => alertsTitled(title)).pipe(
      Effect.filterOrFail((found) => found.length > 0, () => new Error("the refused payment is not told yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }),
    );
    expect(told?.body).toContain(`The client account reverted the release call for job 1 of budget \`${key}\``);
    yield* refusing(false);
  }),
);

test(
  `expires a build job whose commit a stop in the client account beat, merged or not, and records that stop though nobody sent it, so the books refund the whole budget as the client account did (spec/index.md, "Story: Get back what is not spent"; spec/index.md, "Anyone expires a hired job not released by its deadline and grace; a build job's fee is refunded to the customer")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = yield* installRepository(base, `acme/race-${Date.now()}`);
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof bearerTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, {
        body: HttpBody.jsonUnsafe(carried),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const read = HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.map((json) => (json as unknown as { budget: Budget }).budget),
    );

    yield* linkCustomer(base);
    yield* retainAsCustomer(base, id);
    const key = yield* keyOf(base, id);
    expect((yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units: 5000n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 120 }) })).status).toBe(200);
    stopsBeforeCommit.set(key, CUSTOMER_WALLET);
    expect((yield* send({ type: "commit", job: 1, kind: "Build", fee: 2000, agent: AGENT, deadline: (yield* read).now + 3 }, "Contractor")).status).toBe(200);
    const refused = yield* accountCallsUntil(key, (made) => made.some(({ fn }) => fn === "commit"), "the commit has not reached the client account yet");
    expect(refused).toMatchObject([{ fn: "commit", ran: false }]);
    expect(stopsBeforeCommit.has(key)).toBe(false);
    expect((yield* send({ type: "passCheck", job: 1 }, "Contractor")).status).toBe(200);
    expect((yield* send({ type: "merge", job: 1 }, "Customer")).status).toBe(200);

    const expired = yield* read.pipe(
      Effect.filterOrFail((budget) => jobAt(budget, 1).status === "Expired" && budget.status === "Stopped", () => new Error("the job has not expired, or the stop is not recorded, yet")),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 30 }),
    );
    expect(expired).toMatchObject({ status: "Stopped", uncommitted: 0, refunded: 5000, buildCommitted: 0, buildPaid: 0, jobs: { 1: { merged: true, passed: true, status: "Expired" } } });
    expect((yield* accountCalls(key)).filter(({ fn }) => fn !== "commit")).toEqual([]);
  }),
);

const sessionsAt = (base: string) => {
  const call = (path: string, init: RequestInit = {}) =>
    Effect.promise(async () => {
      const response = await fetch(`${base}${path}`, { redirect: "manual", ...init });
      const text = await response.text();
      const html = response.headers.get("content-type")?.startsWith("text/html") === true;
      return { status: response.status, headers: response.headers, text, body: (text === "" || html ? undefined : JSON.parse(text)) as Record<string, unknown> | undefined };
    });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    call(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
  const cookieOf = (headers: Headers, name: string) =>
    headers.getSetCookie().map((line) => line.split(";")[0]).find((pair) => pair.startsWith(`${name}=`)) ?? "";
  const signIn = (login: string) =>
    Effect.gen(function* () {
      const started = yield* call("/api/github/login?return=/app/setup");
      expect(started.status).toBe(302);
      const to = new URL(started.headers.get("location") ?? "");
      expect(`${to.origin}${to.pathname}`).toBe(`${process.env.GITHUB_WEB}/login/oauth/authorize`);
      expect(to.searchParams.get("client_id")).toBe("Iv1.test");
      const state = to.searchParams.get("state") ?? "";
      const oauth = cookieOf(started.headers, "sc_oauth");
      const elsewhere = yield* call(`/api/github/callback?code=code-${login}&state=${state}`);
      expect(elsewhere).toMatchObject({ status: 401, text: expect.stringContaining("<p>Sign-in was not started from this browser.</p>") });
      const forgedState = yield* call(`/api/github/callback?code=code-${login}&state=guessed`, { headers: { cookie: oauth } });
      expect(forgedState.status).toBe(401);
      const callback = `/api/github/callback?code=code-${login}~${state}&state=${state}`;
      const done = yield* call(callback, { headers: { cookie: oauth } });
      expect(done.status).toBe(302);
      expect(limitedCodes.has(`code-${login}~${state}`)).toBe(true);
      expect(done.headers.get("location")).toBe("/app/setup");
      const session = cookieOf(done.headers, "sc_session");
      const reloaded = yield* call(callback, { headers: { cookie: `${cookieOf(done.headers, "sc_oauth")}; ${session}` } });
      expect(reloaded.status).toBe(302);
      expect(reloaded.headers.get("location")).toBe("/app/setup");
      expect(reloaded.headers.getSetCookie()).toEqual([]);
      expect((yield* call(callback, { headers: { cookie: `${oauth}; ${session}` } })).headers.get("location")).toBe("/app/setup");
      expect(yield* call(callback, { headers: { cookie: oauth } })).toMatchObject({ status: 401, text: expect.stringContaining(`<p>GitHub did not sign you in: the code exchange answered bad_verification_code.</p>\n<p><a href="/api/github/login?return=%2Fapp%2Fsetup">Try again</a>`) });
      const replayed = yield* call(`/api/github/callback?code=used&state=${state}`, { headers: { cookie: `${oauth}; ${session}` } });
      expect([replayed.status, replayed.headers.get("location")]).toEqual([302, "/app/setup"]);
      return session;
    });
  const challengeFor = (session: string, account: string) =>
    post("/api/link/challenge", { account }, { cookie: session }).pipe(Effect.map(({ body }) => String(body?.challenge)));
  const sign = (wallet: Person, challenge: string) => wallet.signMessage(challenge);
  const webhook = (event: string, payload: unknown) =>
    post("/api/github/webhook", payload, { "x-github-event": event, "x-hub-signature-256": hmac(WEBHOOK_SECRET, JSON.stringify(payload)) });
  const page = (slug: string, session = "") => call(`/api/github/repos/${slug}/jobs`, session === "" ? {} : { headers: { cookie: session } });
  return { call, post, signIn, challengeFor, sign, webhook, page };
};

const linkAgents = (base: string) =>
  Effect.gen(function* () {
    const { call, post, signIn, challengeFor, sign } = sessionsAt(base);
    expect((yield* call("/api/github/session")).status).toBe(401);
    expect((yield* post("/api/link/challenge", { account: AGENT })).status).toBe(401);
    expect((yield* call("/api/github/session", { headers: { cookie: "sc_session=em-agent.101.99999999999999.forged" } })).status).toBe(401);

    const em = yield* signIn("em-agent");
    expect((yield* call("/api/github/session", { headers: { cookie: em } })).body).toEqual({ login: "em-agent", account: null });
    const out = yield* post("/api/github/logout", {}, { cookie: em });
    expect([out.status, out.headers.getSetCookie()]).toEqual([204, ["sc_session=; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=0"]]);
    const challenge = yield* challengeFor(em, AGENT);
    expect(challenge).toContain(`@em-agent to account ${AGENT}`);
    const signed = yield* Effect.promise(() => sign(AGENT_WALLET, challenge));
    const forged = yield* post("/api/link", { account: AGENT, challenge, signature: yield* Effect.promise(() => sign(Wallet.createRandom(), challenge)) }, { cookie: em });
    expect(forged.status).toBe(401);
    const otherAccount = yield* post("/api/link", { account: WRITER, challenge, signature: yield* Effect.promise(() => sign(WRITER_WALLET, challenge)) }, { cookie: em });
    expect(otherAccount.status).toBe(409);
    const unsigned = yield* post("/api/link", { account: AGENT, challenge, signature: signed });
    expect(unsigned.status).toBe(401);
    expect((yield* call("/api/github/session", { headers: { cookie: em } })).body).toEqual({ login: "em-agent", account: null });
    const linked = yield* post("/api/link", { account: AGENT, challenge, signature: signed }, { cookie: em });
    expect(linked).toMatchObject({ status: 200, body: { ok: true, login: "em-agent", account: AGENT } });
    const replayed = yield* post("/api/link", { account: AGENT, challenge, signature: signed }, { cookie: em });
    expect(replayed.status).toBe(409);
    expect((yield* post("/api/link/challenge", { account: "0.0.7777" }, { cookie: em })).status).toBe(400);
    expect((yield* post("/api/link", { account: "0.0.7777", challenge, signature: signed }, { cookie: em })).status).toBe(400);
    expect((yield* call("/api/github/session", { headers: { cookie: em } })).body).toEqual({ login: "em-agent", account: AGENT });

    const cy = yield* signIn("cy-agent");
    const cyChallenge = yield* challengeFor(cy, WRITER);
    const cyLinked = yield* post("/api/link", { account: WRITER, challenge: cyChallenge, signature: yield* Effect.promise(() => sign(WRITER_WALLET, cyChallenge)) }, { cookie: cy });
    expect(cyLinked).toMatchObject({ status: 200, body: { account: WRITER } });

    return em;
  });

// spec/index.md, "Story: Choose a repository"; spec/index.md, "A repository is listed only to a signed-in admin of it, or to anyone once it is public with a job posted, and only while it has the App"
test(
  `lists to a signed-in admin the repositories GitHub says they administer and the App is installed on, read at their sign-in and forgotten when they sign out, and to anyone only the public ones with a job posted (spec/index.md, "A repository is listed only to a signed-in admin of it, or to anyone once it is public with a job posted, and only while it has the App")`,
  Effect.gen(function* () {
    const base = (yield* stack).url.replace(/\/$/, "");
    const { call, post, signIn: signInAtSetup, webhook } = sessionsAt(base);
    const stamp = Date.now();
    const [open, secret, readable, removed] = ["open", "secret", "readable", "removed"].map((name, at) => ({ id: stamp * 100 + 60 + at, full_name: `acme/${name}-${stamp}`, private: name === "secret" }));
    for (const repo of [open, secret, readable]) yield* installRepository(base, repo.full_name, ["acme-owner"], repo.private, repo.id);
    const granted = (repo: object, admin: boolean) => ({ ...repo, permissions: { admin, pull: true } });
    userInstallations.set("acme-owner", { 11: [granted(open, true), granted(readable, false)], 12: [granted(secret, true), granted(removed, true)], 13: [] });
    const mine = (cookie: string) => call("/api/github/repositories", { headers: { cookie } });
    const names = (body: unknown) => (body as { readonly repositories: readonly { readonly slug: string }[] }).repositories.map(({ slug }) => slug);

    expect(yield* mine("")).toMatchObject({ status: 401 });
    gitHubFailing.add("/user/installations");
    expect((yield* mine(yield* signInAtSetup("acme-owner"))).body).toEqual({ repositories: null });
    gitHubFailing.delete("/user/installations");
    const owner = yield* signInAtSetup("acme-owner");
    const listed = yield* mine(owner);
    expect([listed.body, listed.headers.get("cache-control")]).toEqual([{ repositories: [{ slug: open.full_name, private: false }, { slug: secret.full_name, private: true }] }, "private, no-store"]);
    gitHubFailing.add("/user/installations");
    expect((yield* mine(yield* signInAtSetup("acme-owner"))).body).toEqual({ repositories: null });
    gitHubFailing.delete("/user/installations");
    expect((yield* mine(yield* signInAtSetup("acme-owner"))).body).toEqual(listed.body);
    expect((yield* mine(yield* signInAtSetup("eve-agent"))).body).toEqual({ repositories: [] });
    expect((yield* post("/api/github/logout", {}, { cookie: owner })).status).toBe(204);
    expect((yield* mine(owner)).body).toEqual({ repositories: null });

    const ours = [open, secret, readable].map((repo) => repo.full_name);
    const browsed = call("/api/github/repos").pipe(Effect.map(({ body }) => names(body).filter((slug) => ours.includes(slug))));
    expect(yield* browsed).toEqual([]);
    for (const repo of [open, secret]) {
      const budget = budgetId(present(parseRepository(repo.full_name), repo.full_name), new Date());
      expect(yield* webhook("issues", openedIssue({ id: repo.id, full_name: repo.full_name }, 1, budget, 1))).toMatchObject({ status: 200, body: { recorded: true } });
    }
    expect(yield* browsed).toEqual([open.full_name]);
  }),
);

// spec/index.md, "Story: Pay what is owed"
const mergePullOnGitHub = (
  base: string,
  on: { readonly onRepository: object; readonly repository: string; readonly repositoryId: number },
  number: number,
  issue: number,
  head: string,
  author = "em-agent",
) => {
  const pull = `https://github.com/${on.repository}/pull/${number}`;
  gitHubClosing.set(`${on.repository}#${number}`, [{ number: issue, repository: { databaseId: on.repositoryId } }]);
  gitHubRuns.set(head, [{ name: "ci", status: "completed", conclusion: "success" }]);
  const merged = { number, merged: true, user: { id: githubIds.get(author), login: author }, merged_by: { id: githubIds.get("acme-owner"), login: "acme-owner" }, head: { sha: head }, base: { ref: "main" }, html_url: pull, merge_commit_sha: String(number).repeat(40).slice(0, 40), merged_at: "2026-12-06T09:00:00Z" };
  return sessionsAt(base).webhook("pull_request", { action: "closed", ...on.onRepository, pull_request: merged }).pipe(
    Effect.tap((answer) => Effect.sync(() => expect(answer).toMatchObject({ status: 200, body: { merged: [{ job: issue }] } }))),
    Effect.map(() => ({ pull })),
  );
};

// spec/index.md, "Story: Pay what is owed"
const writtenIssueOpened = (repository: string, pull: number) => {
  gitHubReads.set(`/repos/${repository}/pulls/${pull}/files?per_page=100`, [{ filename: "README.md", status: "modified" }, { filename: "issues/materials.md", status: "added" }]);
  gitHubReads.set(`/repos/${repository}/labels/proposed`, { name: "proposed" });
  gitHubReads.set(`/repos/${repository}/labels/agent-ready`, { name: "agent-ready" });
  gitHubReads.set(`/repos/${repository}/labels/requested`, { name: "requested" });
  gitHubReads.set(`/repos/${repository}/contents/issues/materials.md?ref=${String(pull).repeat(40)}`, "# List three materials\n\nAdd `notes/materials.txt` naming three materials.\n");
  return Effect.sync(() => gitHubOpened.filter(({ path }) => path === `/repos/${repository}/issues`).map(({ title, body, labels }) => ({ title, body, labels }))).pipe(
    Effect.filterOrFail((opened) => opened.length > 0, () => new Error("the written issue is not opened yet")),
    Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 25 }),
  );
};

const writeJobPaid = (at: {
  readonly opened: Effect.Effect<unknown>;
  readonly claimed: Effect.Effect<unknown>;
  readonly merged: Effect.Effect<{ readonly pull: string }>;
  readonly budget: Effect.Effect<Budget, unknown>;
}) =>
  Effect.gen(function* () {
    expect(yield* at.opened).toMatchObject({ status: 200, body: { posted: { job: 5, kind: "Write" }, recorded: true } });
    expect(yield* at.claimed).toMatchObject({ status: 200, body: { hired: { job: 5, kind: "Write", agent: WRITER } } });
    const merged = yield* at.merged;
    yield* at.budget.pipe(
      Effect.filterOrFail((budget) => jobAt(budget, 5).status === "Paid", () => new Error("the write job is not paid yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    return merged;
  });

// spec/work/index.md, "Story: Link an agent's accounts"
const linkInClaim = (base: string, contractor: Record<string, string>, deliver: (body: string, action: string, at: string) => unknown) =>
  Effect.gen(function* () {
    const { call, post, signIn, webhook } = sessionsAt(base);
    const jo = Wallet.createRandom();
    const joAccount = jo.address.toLowerCase();
    const statement = (account: string) => statementText("jo-agent", account);
    const stated = (account: string, signature: string, at: string, action = "created") => deliver(`/claim build ${account} ${signature}`, action, at);
    const signature = yield* Effect.promise(() => jo.signMessage(statement(joAccount)));
    const forged = yield* webhook("issue_comment", stated(joAccount, yield* Effect.promise(() => Wallet.createRandom().signMessage(statement(joAccount))), "2026-12-09T10:00:00Z"));
    expect(forged).toMatchObject({ status: 401, body: { reply: `@jo-agent: the signature is not ${joAccount}'s personal_sign of "${statement(joAccount)}".` } });
    expect(yield* webhook("issue_comment", stated(joAccount, signature, "2026-12-09T10:01:00Z", "edited"))).toMatchObject({ status: 202, body: { ignored: "issue_comment.edited" } });
    expect(yield* post("/api/claims", stated(joAccount, signature, "2026-12-09T10:02:00Z"), contractor)).toMatchObject({ status: 403, body: { error: "an account is linked only from a comment GitHub delivers" } });
    expect(yield* webhook("issue_comment", stated(joAccount, signature, "2026-12-09T10:02:00Z"))).toMatchObject({ status: 409, body: { error: "job 1 is already claimed" } });
    const jos = yield* signIn("jo-agent");
    expect((yield* call("/api/github/session", { headers: { cookie: jos } })).body).toEqual({ login: "jo-agent", account: joAccount });
    const earlier = Wallet.createRandom();
    const earlierAccount = earlier.address.toLowerCase();
    const replayed = yield* webhook("issue_comment", stated(earlierAccount, yield* Effect.promise(() => earlier.signMessage(statement(earlierAccount))), "2026-12-09T09:00:00Z"));
    expect(replayed).toMatchObject({ status: 409, body: { error: "a newer link stands" } });
    expect((yield* call("/api/github/session", { headers: { cookie: jos } })).body).toEqual({ login: "jo-agent", account: joAccount });
    expect(gitHubComments.splice(0).map(({ body }) => body)).toEqual([
      `@jo-agent: the signature is not ${joAccount}'s personal_sign of "${statement(joAccount)}".`,
      `@jo-agent: your login is now linked to ${joAccount}, but job 1 is already claimed.`,
      "@jo-agent: your login was linked again after this comment was written: claim again with the account you want paid.",
    ]);
  });

const boardsElsewhere = (base: string) =>
  Effect.gen(function* () {
    const { call } = sessionsAt(base);
    const personal = `solo-${Date.now()}/app`;
    const personalId = yield* installRepository(base, personal);
    yield* retainAsCustomer(base, personalId);
    yield* Effect.sync(() => gitHubBoards.owners.filter((owner) => owner === personal.split("/")[0]).length).pipe(
      Effect.filterOrFail((asked) => asked > 0, () => new Error("the personal repository's owner is not asked about yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect(gitHubBoards.projects.filter((project) => project.owner === personal.split("/")[0])).toEqual([]);
    expect((yield* call(`/api/budgets/${personalId}`)).body).toMatchObject({ board: null });

    const locked = `locked-${Date.now()}`;
    gitHubBoards.organizations.add(locked);
    gitHubBoards.forbidden.add(locked);
    const lockedId = yield* installRepository(base, `${locked}/app`);
    yield* retainAsCustomer(base, lockedId);
    yield* Effect.sync(() => gitHubBoards.owners.filter((owner) => owner === locked).length).pipe(
      Effect.filterOrFail((asked) => asked > 0, () => new Error("the organization that refuses the App is not asked yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect((yield* call(`/api/budgets/${lockedId}`)).body).toMatchObject({ board: null });
    gitHubBoards.forbidden.delete(locked);
    yield* call(`/api/budgets/${lockedId}`).pipe(
      Effect.filterOrFail(({ body }) => typeof body?.board === "string" && body.board.includes(`/orgs/${locked}/`), () => new Error("the board refused before is not asked for again yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
  });

const keptPrivateBoard = (base: string, em: string) =>
  Effect.gen(function* () {
    const { call, signIn, webhook, page } = sessionsAt(base);
    const kept = `acme/kept-${Date.now()}`;
    const keptRepository = Date.now() * 100 + 99;
    const keptTitle = `Contractor jobs ${keptRepository}`;
    const ours = ["Proposed", "Hired", "Merged", "Paid", "Expired"];
    for (let archived = 0; archived < 100; archived++) {
      gitHubBoards.projects.push({ id: `PVT_archived_${archived}`, owner: "acme", title: `${keptTitle} (archived ${archived})`, url: `https://github.com/orgs/acme/projects/archived-${archived}`, public: false, options: [], job: true, items: new Map() });
    }
    const customers = { id: "PVT_kept", owner: "acme", title: keptTitle, url: "https://github.com/orgs/acme/projects/kept", public: true, options: [...ours, "Blocked"].reverse().map((name) => ({ id: `kept/${name}`, name })), job: true, items: new Map([["I_other", { id: "PVT_kept/I_other", job: "other#1", column: "Blocked" }]]) };
    gitHubBoards.projects.push(customers);
    const keptId = yield* installRepository(base, kept, ["acme-owner"], false, keptRepository);
    gitHubBoards.gone.add("I_77");
    expect(yield* webhook("issues", openedIssue({ id: keptRepository, full_name: kept }, 77, keptId, 1))).toMatchObject({ status: 200, body: { recorded: true } });
    yield* retainAsCustomer(base, keptId);
    yield* call(`/api/budgets/${keptId}`).pipe(
      Effect.filterOrFail(({ body }) => body?.board === customers.url, ({ body }) => new Error(`the budget shows board ${String(body?.board)}`)),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect(gitHubBoards.projects.filter((project) => project.title === keptTitle)).toHaveLength(1);
    expect(customers.options.map((option) => option.name)).toEqual([...ours, "Blocked"].reverse());
    expect(customers.items.get("I_other")).toMatchObject({ column: "Blocked" });
    expect(customers.public).toBe(true);
    yield* Effect.sleep("3 seconds");
    expect(gitHubBoards.goneAsked).toEqual(["I_77"]);
    expect(customers.items.has("I_77")).toBe(false);
    const account = (repository: number, session = "") => call(`/api/accounts/${repository}`, session === "" ? {} : { headers: { cookie: session } });
    const open = yield* account(keptRepository);
    expect(open).toMatchObject({ status: 200, body: { account: { now: 0, owners: [], numbers: [], service: { begun: false } } } });
    expect(open.headers.get("cache-control")).toBe("no-store");
    expect((yield* call(`/api/accounts/${keptRepository}`, { method: "DELETE" })).status).toBe(405);
    expect((yield* account(0)).status).toBe(400);
    gitHubBoards.hidden.add(kept);
    expect(yield* webhook("repository", { action: "privatized", installation: { id: keptRepository }, repository: { id: keptRepository, full_name: kept, private: true } })).toMatchObject({ status: 200 });
    expect(customers.public).toBe(false);
    const stranger = yield* page(kept);
    expect(stranger).toMatchObject({ status: 401, body: { ok: false, signIn: `/api/github/login?return=${encodeURIComponent(`/r/${kept}`)}` } });
    expect(stranger.headers.get("cache-control")).toBe("private, no-store");
    expect((yield* page("acme/never-installed")).status).toBe(401);
    expect((yield* page(kept, em)).status).toBe(404);
    expect((yield* page("acme/never-installed", em)).status).toBe(404);
    const unseen = yield* account(keptRepository);
    expect(unseen).toMatchObject({ status: 401, body: { ok: false } });
    expect(unseen.headers.get("cache-control")).toBe("private, no-store");
    expect((yield* account(keptRepository + 1)).body).toEqual(unseen.body);
    expect(yield* account(keptRepository, em)).toMatchObject({ status: 404, body: (yield* account(keptRepository + 1, em)).body });
    repositoryReaders.set(kept, ["em-agent", "acme-owner"]);
    expect(yield* account(keptRepository, em)).toMatchObject({ status: 200, body: { account: { now: 0, owners: [] } } });
    expect(yield* page(kept, em)).toMatchObject({ status: 200, body: { ok: true, repository: kept, private: true, jobs: [{ budget: keptId, job: 1, kind: "Build", column: "Proposed", issue: `https://github.com/${kept}/issues/77`, agent: null, paid: null, escrow: null }] } });
    yield* linkCustomer(base);
    expect(yield* page(kept, yield* signIn("acme-owner"))).toMatchObject({ status: 200, body: { jobs: [{ budget: keptId, job: 1, agent: "", paid: null }] } });
  });

type PublishedJob = { budget: string; job: number; kind: string; column: string; issue: string; pullRequest: string | null; paid: string | null; due: string | null; expires: string | null; escrow: unknown };

function expectPublishedJobs(jobs: PublishedJob[], repository: string, id: string, [first, third]: (string | undefined)[]) {
  expect(jobs.map(({ budget, job, kind, column, issue, expires, escrow }) => [budget, job, kind, column, issue, expires === null ? null : new Date(expires).toISOString() === expires, escrow])).toEqual([
    [id, 1, "Build", "Paid", `https://github.com/${repository}/issues/1`, true, { chain: "eip155:31337", contract: COMMERCE, job: first }],
    [id, 2, "Write", "Expired", `https://github.com/${repository}/issues/2`, true, null],
    [id, 3, "Build", "Paid", `https://github.com/${repository}/issues/3`, true, { chain: "eip155:31337", contract: COMMERCE, job: third }],
    [id, 4, "Write", "Proposed", `https://github.com/${repository}/issues/4`, null, null],
    [id, 5, "Write", "Paid", `https://github.com/${repository}/issues/5`, true, null],
  ]);
  for (const job of jobs) {
    if (job.expires === null) expect(job.due).toBeNull();
    else expect(Date.parse(job.expires) - Date.parse(job.due ?? "")).toBe(grace * 1_000);
  }
}

// spec/work/index.md, "Story: Approve an issue"
// spec/balance/account.md, "Story: Reach a repository's account over HTTP"
test(
  `links a GitHub login to an account only with a GitHub sign-in or a new claim comment GitHub delivers, and the account's own signature, never from an older comment, then hires the linked account on the first claim of a job the Contractor recorded posting on the claimed issue, whatever its text says now, answering every claim a person comments with what to do next or, once per reason, why nobody was hired, at the terms of its kind, offers anyone the client account's settle of a job it no longer holds open, and pays it once merged, with each job the Contractor posts a card on its repository's board, in its job's column, and listed on the repository's page, a private one's only for a signed-in login that can read it (spec/index.md, "Story: See where each job stands"; spec/index.md, "A private repository's jobs are shown only to a signed-in GitHub login that can read the repository"; spec/index.md, "A budget has a board only once its retainer is paid"; spec/index.md, "A job's card is in one column by the job's status: proposed until hired, hired until merged, merged until paid, then paid or expired"; spec/work/index.md, "Story: Link an agent's accounts"; spec/work/index.md, "A link is stored only when both GitHub's word for the login and the account's signature check out, and changes only with a newer one of each"; spec/index.md, "Story: Claim a job"; spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"; spec/index.md, "Story: Fund a budget"; spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget"; spec/index.md, "Nobody has to ask for what is not spent")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const { call, post, signIn, webhook, page } = sessionsAt(base);
    const em = yield* linkAgents(base);
    const repository = `acme/claims-${Date.now()}`;
    const repositoryId = 7_000 + (Date.now() % 1_000);
    const id = yield* installRepository(base, repository, ["acme-owner"], false, repositoryId);
    const key = yield* keyOf(base, id);
    yield* linkCustomer(base);
    gitHubBoards.failNext = 1;
    yield* retainAsCustomer(base, id);

    const contractor = { authorization: `Bearer ${Redacted.value(bearerTokens.Contractor)}` };
    const onRepository = { installation: { id: 4243 }, repository: { id: repositoryId, full_name: repository, private: false, default_branch: "main" } };
    const delivery = (login: string, comment: string, issue: number, at: { labels?: string[]; state?: string; body?: string } = {}) => ({
      action: "created",
      repository: onRepository.repository,
      issue: {
        state: at.state ?? "open",
        labels: (at.labels ?? ["proposed", "agent-ready"]).map((name) => ({ name })),
        user: { login: CONTRACTOR_LOGIN },
        body: at.body ?? `## Goal\nShip it.\n\nContractor budget ${id} job ${issue}`,
        number: issue,
        html_url: `https://github.com/${repository}/issues/${issue}`,
      },
      comment: { body: comment, user: { login, id: githubIds.get(login), type: "User" } },
    });
    const claim = (body: unknown, headers: Record<string, string> = contractor) => post("/api/claims", body, headers);

    const opened = (issue: number, job: number, kind: "" | "write " = "", author = CONTRACTOR_LOGIN, budget = id) => webhook("issues", openedIssue(onRepository.repository, issue, budget, job, kind, author));
    expect(yield* opened(1, 1)).toMatchObject({ status: 200, body: { posted: { issue: 1, budget: id, job: 1, kind: "Build" }, recorded: true } });
    expect(yield* opened(2, 2, "write ")).toMatchObject({ status: 200, body: { posted: { issue: 2, job: 2, kind: "Write" }, recorded: true } });
    expect(yield* opened(3, 3, "", "general-contractor[bot]")).toMatchObject({ status: 200, body: { posted: { issue: 3, job: 3, kind: "Build" }, recorded: true } });
    expect(yield* opened(8, 1)).toMatchObject({ status: 200, body: { posted: { issue: 8, job: 1 }, recorded: false } });
    const inPlace = { action: "created", ...onRepository, issue: { number: 4, node_id: "I_4", state: "open", labels: [], user: { login: "acme-owner" }, body: "It breaks.", html_url: `https://github.com/${repository}/issues/4` }, comment: { body: `### Fix it\n\nContractor budget ${id} write job 4`, user: { login: "acme-contractor-renamed", id: githubIds.get(CONTRACTOR_LOGIN), type: "Bot" } } };
    expect(yield* webhook("issue_comment", inPlace)).toMatchObject({ status: 200, body: { posted: { issue: 4, job: 4, kind: "Write" }, recorded: true } });
    const notPosted = [
      yield* webhook("issues", { ...openedIssue(onRepository.repository, 9, id, 9), action: "edited" }),
      ...(yield* Effect.forEach([["acme-owner", 104], [CONTRACTOR_LOGIN, 999], ["general-contractor[bot]", 999]] as const, ([login, user]) => webhook("issues", openedIssue(onRepository.repository, 9, id, 9, "", login, user)))),
      yield* opened(9, 9, "", CONTRACTOR_LOGIN, budgetId(present(parseRepository("acme/elsewhere"), "the repository acme/elsewhere"), new Date())),
    ];
    expect(notPosted.map(({ status, body }) => [status, body?.ignored])).toEqual([[202, "issues.edited"], [202, "not an issue_comment delivery"], [202, "not an issue_comment delivery"], [202, "not an issue_comment delivery"], [202, "not an issue_comment delivery"]]);
    const card = (job: number, kind: string) => `${id.slice(-7)} #${job} ${kind}`;
    const boardOf = (budget: string) => call(`/api/budgets/${budget}`).pipe(Effect.map(({ body }) => gitHubBoards.projects.find((project) => project.url === body?.board)));
    const sorted = (cards: Record<string, unknown>) => JSON.stringify(Object.entries(cards).sort(([a], [b]) => a.localeCompare(b)));
    const onBoard = (columns: Record<string, string>) =>
      boardOf(id).pipe(
        Effect.map((made) => Object.fromEntries([...(made?.items.values() ?? [])].map((item) => [item.job, item.column]))),
        Effect.filterOrFail((cards) => sorted(cards) === sorted(columns), (cards) => new Error(`the board shows ${JSON.stringify(cards)}`)),
        Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
      );
    yield* onBoard({ [card(1, "build")]: "Proposed", [card(2, "write")]: "Proposed", [card(3, "build")]: "Proposed", [card(4, "write")]: "Proposed" });
    const board = present(yield* boardOf(id), `the project board of ${id}`);
    expect(gitHubBoards.failNext).toBe(0);
    expect(board).toMatchObject({ owner: "acme", public: false, options: ["Proposed", "Hired", "Merged", "Paid", "Expired"].map((name) => ({ name })), job: true });
    expect(board.title).toMatch(/^Contractor jobs \d+$/);
    expect([board.title, ...[...board.items.values()].map((item) => item.job)].filter((text) => text?.includes(present(repository.split("/")[1], `the name of ${repository}`)) || text?.includes(id))).toEqual([]);
    const customersColumn = { id: "customers/blocked", name: "Blocked", color: "RED", description: "waiting on the customer" };
    board.options = [...board.options.filter((option) => option.name !== "Hired"), customersColumn];
    board.items.delete("I_1");

    expect((yield* claim(delivery("em-agent", "/claim build", 1), {})).status).toBe(401);
    expect((yield* claim(delivery("em-agent", "/claim build", 1), { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` })).status).toBe(403);
    const ignored = [
      yield* claim(delivery("em-agent", "/claim build", 1, { labels: ["proposed"] })),
      yield* claim(delivery("em-agent", "/claim build", 1, { state: "closed" })),
      yield* claim(delivery("em-agent", "I'd like to /claim build this", 1)),
      yield* claim(delivery("em-agent", "/claim write", 1, { body: `Contractor budget ${id} write job 1` })),
      yield* claim(delivery("em-agent", "/claim build", 2)),
      yield* claim(delivery("em-agent", "/claim build", 9)),
    ];
    expect(ignored.map(({ status, body }) => [status, body?.recorded])).toEqual([[202, false], [202, false], [202, false], [202, false], [202, false], [202, false]]);
    const notApproved = "only an open issue labelled agent-ready is claimed";
    expect(ignored.map(({ body }) => [body?.ignored, body?.reply])).toEqual([
      [notApproved, `@em-agent: ${notApproved}.`],
      [notApproved, undefined],
      ["not a /claim write or /claim build comment", undefined],
      ["this issue's job is a build job: comment /claim build to claim it", "@em-agent: this issue's job is a build job: comment /claim build to claim it."],
      ["this issue's job is a write job: comment /claim write to claim it", "@em-agent: this issue's job is a write job: comment /claim write to claim it."],
      ["the Contractor posted no job on this issue", "@em-agent: the Contractor posted no job on this issue."],
    ]);
    const recycled = { ...delivery("em-agent", "/claim build", 1), comment: { body: "/claim build", user: { login: "em-agent", id: 999, type: "User" } } };
    expect((yield* claim(recycled))).toMatchObject({ status: 409, body: { recorded: false } });
    const unlinked = yield* claim(delivery("eve-agent", "/claim build", 1));
    expect(unlinked).toMatchObject({ status: 409, body: { recorded: false } });
    expect(unlinked.body?.reply).toBe(`@eve-agent: [Link your payout wallet](${new URL(base).origin}/link?job=${repository}/1), then post a new /claim build comment. This comment did not reserve the job. For the CLI, sign "${statementText("eve-agent", "<your address>")}" with your account's key (personal_sign) and comment /claim build <your address> <signature>.`);
    expect((yield* claim(delivery("eve-agent", "/claim build", 1))).body?.reply).toBeUndefined();
    expect((yield* call(`/api/budgets/${id}`)).body).toMatchObject({ budget: { hired: [] } });

    const writeBeforeFunding = yield* claim(delivery("cy-agent", "/claim write", 2));
    expect(writeBeforeFunding.status).toBe(409);
    expect(writeBeforeFunding.body?.reply).toBe(`@cy-agent: ${String(writeBeforeFunding.body?.error)}.`);
    const buildBeforeFunding = yield* claim(delivery("em-agent", "/claim build", 1));
    expect(buildBeforeFunding).toMatchObject({ status: 409, body: { budget: { hired: [] }, reply: "@em-agent: the customer hasn't funded this budget, so nothing was reserved: claim again if they do." } });
    const units = 1000n * UNITS_PER_CENT;
    const asking = { repository, account: CUSTOMER, amount: String(units) };
    const owner = yield* signIn("acme-owner");
    const funding = (body: unknown, session = owner) => post(`/api/budgets/${id}/funding`, body, { cookie: session });
    const signedOut = yield* funding(asking, "");
    const notLinked = yield* funding({ ...asking, account: UNLINKED });
    const notTheirs = yield* funding(asking, yield* signIn("eve-agent"));
    const otherRepository = yield* funding({ ...asking, repository: "acme/elsewhere" });
    const partCent = yield* funding({ ...asking, amount: String(units + 1n) });
    expect([signedOut.status, notLinked.status, notTheirs.status, otherRepository.status, partCent.status]).toEqual([401, 403, 403, 409, 400]);
    yield* linkCustomer(base);
    const periodEnd = present(weekEnd(id), "the budget's week");
    const [authorized, stranger] = yield* Effect.promise(() => Promise.all([CUSTOMER_WALLET, STRANGER_WALLET].map((by) => authorizedFunding(by, CLIENT_ACCOUNT, key, units, periodEnd))));
    expect(yield* funding(asking)).toMatchObject({ status: 200, body: { periodEnd, sign: { domain: fundingTyped(authorized.authorization).domain, message: { ...fundingTyped(authorized.authorization).message, validAfter: expect.any(String) } } } });
    expect(yield* funding({ ...asking, validAfter: stranger.authorization.validAfter, signature: stranger.signature })).toMatchObject({ status: 409, body: { error: `the signature is not ${CUSTOMER}'s authorization of this funding` } });
    const customerSent = yield* Effect.promise(() => chain.getTransactionCount(CUSTOMER_WALLET.address));
    const relayed = yield* Effect.acquireUseRelease(holdSafe(), () => funding({ ...asking, validAfter: authorized.authorization.validAfter, signature: authorized.signature }), (release) => release);
    expect(relayed).toMatchObject({ status: 202, body: { ok: true, transaction: expect.stringMatching(/^0x[0-9a-f]{64}$/) } });
    const funded = yield* fund(base, id, { transaction: String(relayed.body?.transaction) });
    expect([funded.status, (yield* Effect.promise(() => chain.getTransaction(String(relayed.body?.transaction))))?.from, yield* Effect.promise(() => chain.getTransactionCount(CUSTOMER_WALLET.address))]).toEqual([200, OPERATOR.address, customerSent]);
    expect((yield* funding(asking))).toMatchObject({ status: 409, body: { ok: false } });
    const first = yield* claim(delivery("em-agent", "/claim build", 1, { body: `Contractor budget ${id} build job 3` }));
    expect(first.status).toBe(200);
    const hiredOn = (first.body as { budget: Budget }).budget;
    expect(first.body).toMatchObject({ hired: { job: 1, kind: "Build", fee: 1, agent: AGENT, deadline: Math.min(hiredOn.now + 5, hiredOn.periodEnd) } });
    expect(String(first.body?.reply)).toContain("@em-agent is hired for build job 1");
    expect(String(first.body?.reply)).toContain('Open a pull request from this GitHub account whose description says "Closes #1"');
    expect(String(first.body?.reply)).toContain(`[Check job status](${new URL(base).origin}/jobs/${repository}/1)`);
    expect(first.body?.associated).toBeUndefined();
    const second = yield* claim(delivery("cy-agent", "/claim build", 1));
    expect(second).toMatchObject({ status: 409, body: { error: "job 1 is already claimed", reply: "@cy-agent: job 1 is already claimed." } });
    expect(jobAt((second.body as { budget: Budget }).budget, 1)).toMatchObject({ agent: AGENT, fee: 1, deadline: Math.min(hiredOn.now + 5, hiredOn.periodEnd) });

    yield* linkInClaim(base, contractor, (body, action, at) => ({ ...onRepository, ...delivery("jo-agent", body, 1), action, comment: { ...delivery("jo-agent", body, 1).comment, created_at: at } }));

    const mergePull = (number: number, issue: number, head: string, author?: string) => mergePullOnGitHub(base, { onRepository, repository, repositoryId }, number, issue, head, author);
    const firstMerged = yield* mergePull(6, 1, "a".repeat(40));
    const paid = yield* call(`/api/budgets/${id}`).pipe(
      Effect.map(({ body }) => (body as { budget: Budget }).budget),
      Effect.filterOrFail((budget) => jobAt(budget, 1).status === "Paid", () => new Error("the first build job is not paid yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }),
    );
    expect((yield* paidTo(AGENT)).filter(({ transaction }) => transaction === jobAt(paid, 1).tx)).toEqual([{ transaction: jobAt(paid, 1).tx, sender: OPERATOR_ADDRESS, from: COMMERCE, value: 10_000n }]);

    const writer = yield* claim(delivery("cy-agent", "/claim write", 2));
    expect(writer.status).toBe(200);
    const writeBudget = (writer.body as { budget: Budget }).budget;
    expect(writer.body).toMatchObject({ hired: { job: 2, kind: "Write", fee: 1, agent: WRITER, deadline: Math.min(writeBudget.now + 2, writeBudget.periodEnd) } });
    expect(String(writer.body?.reply)).toContain("The pull request adds the issue you write as issues/<short-name>.md");
    const commentedClaim = { ...delivery("em-agent", "/claim build", 3, { body: `Contractor budget ${id} write job 7` }), ...onRepository };
    expect(yield* webhook("issue_comment", { ...commentedClaim, action: "edited" })).toMatchObject({ status: 202, body: { ignored: "issue_comment.edited" } });
    expect(yield* webhook("issue_comment", { ...commentedClaim, installation: undefined })).toMatchObject({ status: 400 });
    expect(gitHubComments).toEqual([]);
    const builder = yield* webhook("issue_comment", commentedClaim);
    expect(builder).toMatchObject({ status: 200, body: { hired: { job: 3, kind: "Build", fee: 1, agent: AGENT }, replied: `https://github.com/${repository}/issues/3#issuecomment-1` } });
    expect(gitHubComments).toEqual([{ path: `/repos/${repository}/issues/3/comments`, body: String(builder.body?.reply), token: "Bearer ghs_installation" }]);
    expect(String(builder.body?.reply)).toContain("@em-agent is hired for build job 3");
    expect(String(builder.body?.reply)).toContain(`[Check job status](${new URL(base).origin}/jobs/${repository}/3)`);
    const hiredDue = (builder.body?.hired as { due: string }).due;
    expect(String(builder.body?.reply)).toContain(`merged by ${hiredDue}`);
    expect(String(builder.body?.reply)).toContain(`The fee is paid to ${AGENT} once the customer merges it after a passing check.`);
    const taken = { ...delivery("cy-agent", "/claim build", 3), ...onRepository };
    gitHubFailing.add(`/repos/${repository}/issues/3/comments`);
    expect(yield* webhook("issue_comment", taken)).toMatchObject({ status: 409, body: { error: "job 3 is already claimed", replied: null } });
    gitHubFailing.delete(`/repos/${repository}/issues/3/comments`);
    expect(yield* webhook("issue_comment", taken)).toMatchObject({ status: 409, body: { error: "job 3 is already claimed", replied: `https://github.com/${repository}/issues/3#issuecomment-2` } });
    expect(yield* webhook("issue_comment", taken)).toMatchObject({ status: 409, body: { error: "job 3 is already claimed" } });
    expect(gitHubComments.map(({ body }) => body)).toEqual([String(builder.body?.reply), "@cy-agent: job 3 is already claimed."]);

    const onChain = (fn: string) => accountCalls(key).pipe(Effect.map((made) => made.filter((found) => found.job === 3 && found.fn === fn)));
    const committed = (yield* accountCallsUntil(key, (made) => made.some((found) => found.job === 3 && found.fn === "commit"), "the build job is not committed in the client account yet")).filter(({ job, fn }) => job === 3 && fn === "commit");
    expect(committed).toEqual([expect.objectContaining({ from: OPERATOR_ADDRESS, to: CLIENT_ACCOUNT, ran: true })]);
    const [customerWord, , , agentWord, feeWord, deadlineWord] = present(committed[0], "the commit call").words as [string, string, string, string, string, string];
    expect([`0x${customerWord.slice(24)}`, `0x${agentWord.slice(24)}`, BigInt(`0x${feeWord}`)]).toEqual([CUSTOMER, AGENT, 10_000n]);
    expect(Number(BigInt(`0x${deadlineWord}`))).toBeLessThanOrEqual(periodEnd);
    const refunds = call(`/api/budgets/${id}/refunds`).pipe(Effect.map(({ body }) => body as { calls: ContractCall[] }));
    expect(yield* refunds).toEqual({ account: CLIENT_ACCOUNT, active: true, calls: [] });
    const { jobId } = yield* accountJob(CUSTOMER, key, 3);
    kernelShows.set(jobId, ACP.Rejected);
    const owed = yield* refunds;
    expect(owed).toEqual({ account: CLIENT_ACCOUNT, active: true, calls: [{ label: "Settle job 3", to: CLIENT_ACCOUNT, data: settleData(CUSTOMER, key, 3), gas: SETTLE_GAS }] });
    expect(refundRefusal(owed.calls, CLIENT_ACCOUNT, key)).toBeUndefined();
    kernelShows.delete(jobId);

    const merge = { job: 3, pullRequest: `https://github.com/${repository}/pull/3`, mergeCommit: "3".repeat(40), mergedAt: "2026-12-06T10:00:00Z" };
    const [agentEth, releaseSafe] = [yield* Effect.promise(() => chain.getBalance(AGENT)), yield* holdSafe()];
    const head = "c".repeat(40);
    gitHubClosing.set(`${repository}#3`, [{ number: 3, repository: { databaseId: repositoryId } }]);
    gitHubRuns.set(head, [{ name: "ci", status: "completed", conclusion: "success" }]);
    const mergedOnGitHub = {
      action: "closed",
      ...onRepository,
      pull_request: { number: 3, merged: true, user: { id: githubIds.get("em-agent"), login: "em-agent" }, merged_by: { id: githubIds.get("acme-owner"), login: "acme-owner" }, head: { sha: head }, base: { ref: "main" }, html_url: merge.pullRequest, merge_commit_sha: merge.mergeCommit, merged_at: merge.mergedAt },
    };
    const releaseRefused = (sent: Broadcast) => sent.to === CLIENT_ACCOUNT && decodeCall(sent.data)?.fn === "complete" && decodeCall(sent.data)?.words[1] === key;
    refuseBroadcasts(releaseRefused);
    gitHubFailing.add(head);
    expect(yield* webhook("pull_request", mergedOnGitHub)).toMatchObject({ status: 502, body: { error: "github_unavailable" } });
    gitHubFailing.delete(head);
    const evidence = createHash("sha256").update(`${merge.pullRequest}\n${merge.mergeCommit}\n${merge.mergedAt}`).digest("hex");
    const checked = yield* call(`/api/budgets/${id}`).pipe(
      Effect.filterOrFail((read) => (read.body as { budget: Budget }).budget.jobs[3]?.passed === true, () => new Error("the check of the merged pull request is not recorded yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect(checked.body).toMatchObject({ budget: { jobs: { 3: { status: "Committed", merged: true, passed: true } } } });

    const relay = (body: unknown, by: "Contractor" | "Customer") => post(`/api/budgets/${id}/merged`, body, { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` });
    expect((yield* relay(merge, "Customer")).status).toBe(403);
    expect((yield* relay({ ...merge, pullRequest: "https://example.com/acme/app/pull/3" }, "Contractor")).status).toBe(400);
    expect((yield* relay({ ...merge, job: 1 }, "Contractor"))).toMatchObject({ status: 409, body: { ok: false } });

    yield* onChain("complete").pipe(Effect.filterOrFail((made) => made.some(({ ran }) => ran), () => new Error("the build job's complete has not run yet")), Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }));
    yield* Effect.sleep("1500 millis");
    expect(jobAt(((yield* call(`/api/budgets/${id}`)).body as { budget: Budget }).budget, 3).status).toBe("Committed");
    yield* releaseSafe;

    const built = yield* call(`/api/budgets/${id}`).pipe(
      Effect.map(({ body }) => (body as { budget: Budget }).budget),
      Effect.filterOrFail((budget) => jobAt(budget, 3).status === "Paid", () => new Error("the build job is not released yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 75 }),
    );
    expect(refusedBroadcasts.filter(releaseRefused)).toHaveLength(1);
    const releases = yield* onChain("complete");
    expect(releases).toEqual([expect.objectContaining({ ran: true, to: CLIENT_ACCOUNT, from: OPERATOR_ADDRESS, transaction: jobAt(built, 3).tx, words: [present(committed[0], "the commit call").words[0], key, word(3n), evidence] })]);
    expect(built).toMatchObject({ buildPaid: 2, buildCommitted: 0 });
    expect(yield* Effect.promise(() => chain.getBalance(AGENT))).toBe(agentEth);
    expect(yield* accountJob(CUSTOMER, key, 3)).toEqual({ jobId, status: ACCOUNT_JOB.Released });
    expect(yield* paidTo(AGENT)).toContainEqual({ transaction: jobAt(built, 3).tx, sender: OPERATOR_ADDRESS, from: COMMERCE, value: 10_000n });
    yield* Effect.sleep("1500 millis");
    expect(yield* onChain("complete")).toHaveLength(1);
    expect(yield* onChain("commit")).toHaveLength(1);
    expect(yield* onChain("settle")).toEqual([]);
    expect((yield* relay({ ...merge, mergeCommit: "4".repeat(40) }, "Contractor")).status).toBe(409);
    const written = writtenIssueOpened(repository, 7);
    const writeMerged = yield* writeJobPaid({ opened: opened(5, 5, "write "), claimed: claim(delivery("cy-agent", "/claim write", 5)), merged: mergePull(7, 5, "b".repeat(40), "cy-agent"), budget: call(`/api/budgets/${id}`).pipe(Effect.map(({ body }) => (body as { budget: Budget }).budget)) });
    expect(yield* written).toEqual([{ title: "List three materials", body: `Add \`notes/materials.txt\` naming three materials.\n\nWritten in ${writeMerged.pull} as \`issues/materials.md\`.`, labels: ["proposed"] }]);
    const finished = { [card(1, "build")]: "Paid", [card(2, "write")]: "Expired", [card(3, "build")]: "Paid", [card(4, "write")]: "Proposed", [card(5, "write")]: "Paid" };
    yield* onBoard(finished);
    const listed = yield* page(repository);
    expect(listed).toMatchObject({ status: 200, body: { ok: true, repository, private: false, contractors: [{ id: 364949984, login: "general-contractor[bot]" }, { id: 110, login: CONTRACTOR_LOGIN }] } });
    const jobs = listed.body?.jobs as PublishedJob[];
    expectPublishedJobs(jobs, repository, id, [(yield* accountJob(CUSTOMER, key, 1)).jobId, jobId].map(String));
    expect(jobs.find(({ job }) => job === 1)).toMatchObject({ pullRequest: firstMerged.pull, paid: expect.any(String) });
    expect(jobs.find(({ job }) => job === 5)).toMatchObject({ pullRequest: writeMerged.pull, paid: expect.any(String) });
    expect(jobs.find(({ job }) => job === 3)).toMatchObject({ pullRequest: merge.pullRequest, paid: expect.any(String), due: hiredDue });
    expect(jobs.find(({ job }) => job === 4)).toMatchObject({ pullRequest: null, paid: null });
    expect(gitHubBoards.projects.filter((project) => project.title === board.title)).toHaveLength(1);
    expect(board.options.map((option) => option.name)).toEqual(["Proposed", "Merged", "Paid", "Expired", "Blocked", "Hired"]);
    expect(board.options.find((option) => option.name === "Blocked")).toEqual(customersColumn);

    expect(yield* opened(10, 10)).toMatchObject({ status: 200, body: { recorded: true } });
    yield* onBoard({ ...finished, [card(10, "build")]: "Proposed" });
    expect((yield* call(`/api/budgets/${id}`)).body).toMatchObject({ board: board.url });

    yield* boardsElsewhere(base);
    yield* keptPrivateBoard(base, em);
  }),
);

test(
  'previews the work find-work would find, without a model, only to an admin of a repository the App is installed on, answering everyone else alike and no sooner than the refusal floor, writing nothing, and reading GitHub once in ten minutes (spec/index.md, "Story: Preview the work before paying"; spec/index.md, "A preview is answered only to an admin of a repository the App is installed on, and changes nothing")',
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    const stamp = Date.now();
    const slug = `acme/preview-${stamp}`;
    const absent = `acme/absent-${stamp}`;
    const web = `https://github.com/${slug}`;
    const repo = `/repos/${slug}`;
    gitHubReads.set(repo, { default_branch: "main" });
    gitHubReads.set(`${repo}/actions/runs?branch=main&per_page=100`, {
      workflow_runs: [{ name: "CI", path: ".github/workflows/ci.yml", html_url: `${web}/actions/runs/7`, status: "completed", conclusion: "failure", event: "push", workflow_id: 1, head_sha: "a".repeat(40) }],
    });
    const issue = (number: number, title: string, extra: Record<string, unknown> = {}) => ({ number, title, body: "", html_url: `${web}/issues/${number}`, state: "open", labels: [], assignees: [], user: { login: "acme-owner", id: githubIds.get("acme-owner") }, ...extra });
    gitHubReads.set(`${repo}/issues?state=all&per_page=100`, [
      issue(1, "Search is slow"),
      issue(2, "Dark mode"),
      issue(3, "Speed up search", { labels: [{ name: "proposed" }], user: { login: CONTRACTOR_LOGIN, id: githubIds.get(CONTRACTOR_LOGIN) }, body: `Make search fast.\n\nSource: ${web}/issues/1\n\nContractor budget B1 job 1` }),
      issue(4, "Taken", { assignees: [{ login: "em-agent" }] }),
    ]);
    gitHubReads.set(`${repo}/issues/comments?sort=created&direction=desc&per_page=100`, []);
    gitHubReads.set(`${repo}/git/trees/main?recursive=1`, { tree: [{ path: ".github", type: "tree" }, { path: ".github/workflows", type: "tree" }, { path: ".github/workflows/ci.yml", type: "blob" }] });
    gitHubReads.set(`${repo}/contents/.github/workflows/ci.yml?ref=main`, "on: push\njobs: {}\n");
    const id = yield* installRepository(base, slug, ["acme-owner"]);
    const flaky = `acme/flaky-${stamp}`;
    yield* installRepository(base, flaky, ["acme-owner"]);
    gitHubFailing.add(`/repos/${flaky}/collaborators/acme-owner/permission`);
    repositoryAdmins.set(absent, ["acme-owner"]);
    const [admin, stranger] = yield* Effect.promise(() => Promise.all([signIn(base, "acme-owner"), signIn(base, "cy-agent")]));
    const nowhere = `acme/nowhere-${stamp}`;
    const ours = (from: number) => gitHubRequests.slice(from).filter((request) => [slug, absent, flaky, nowhere].some((repository) => new RegExp(`/repos/${repository}(?:[/?]|$)`).test(request)));
    const asked = gitHubRequests.length;
    const previewOf = (repository: string, cookie?: string) =>
      Effect.gen(function* () {
        const started = Date.now();
        const response = yield* HttpClient.get(`${base}/api/github/repos/${repository}/preview`, { headers: cookie === undefined ? {} : { cookie } });
        const body = yield* response.json;
        return { status: response.status, body, ms: Date.now() - started };
      });

    const refusal = { status: 403, body: { ok: false, error: "only a GitHub login signed in here with admin rights on a repository the App is installed on sees its preview" } };
    const refusals = [[slug, undefined], [slug, stranger], [absent, admin], [absent, undefined], [nowhere, stranger], [flaky, admin]] as const;
    for (const { ms, ...answered } of yield* Effect.all(refusals.map(([repository, cookie]) => previewOf(repository, cookie)), { concurrency: "unbounded" })) {
      expect(answered).toEqual(refusal);
      expect(ms).toBeGreaterThanOrEqual(2_000);
    }

    const work = {
      status: 200,
      body: {
        repository: slug,
        candidates: [
          { source: "FailingRun", link: `${web}/actions/workflows/ci.yml`, title: "Fix the failing CI workflow on main" },
          { source: "OpenIssue", link: `${web}/issues/2`, title: "Dark mode" },
        ],
        warnings: [],
      },
    };
    const { ms: _first, ...first } = yield* previewOf(slug, admin);
    expect(first).toEqual(work);
    const reading = gitHubRequests.length;
    const { ms: _again, ...again } = yield* previewOf(slug, admin);
    expect(again).toEqual(work);
    expect(ours(reading)).toEqual([]);
    expect(ours(asked).filter((request) => !request.startsWith("GET "))).toEqual([]);
    expect(yield* booksOf(yield* keyOf(base, id))).toEqual([]);
    expect(yield* (yield* HttpClient.get(`${base}/api/budgets/${id}`)).json).toMatchObject({ budget: { status: "Unfunded", retainer: 0 }, log: [] });
  }),
);

test(
  `reads a public repository's issues, one issue and the open jobs the Contractor posted through the App's installation for the public pages, listing only jobs a claim would hire now, asking GitHub nothing again within ten minutes, and answers a private repository exactly as one without the App, asking GitHub nothing for it (spec/index.md, "Story: Reach the Contractor over HTTP"; spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const stamp = Date.now();
    const slug = `acme/board-${stamp}`;
    const boardId = stamp * 100 + 99;
    const budget = budgetId(present(parseRepository(slug), slug), new Date());
    const hidden = `acme/secret-${stamp}`;
    const absent = `acme/missing-${stamp}`;
    const raw = (repository: string, number: number, title: string, extra: Record<string, unknown> = {}) => ({
      number,
      title,
      body: "",
      html_url: `https://github.com/${repository}/issues/${number}`,
      repository_url: `${process.env.GITHUB_API}/repos/${repository}`,
      state: "open",
      labels: [],
      user: { login: "acme-owner" },
      updated_at: `2026-12-0${number}T00:00:00Z`,
      comments: 0,
      ...extra,
    });
    const posted = { labels: [{ name: "agent-ready" }], user: { login: CONTRACTOR_LOGIN }, body: `Contractor budget ${budget} job 1` };
    const job = raw(slug, 3, "Speed up search", posted);
    const hiddenJob = raw(hidden, 1, "Secret job", posted);
    const botJob = raw(slug, 5, "Cache the jobs board", { ...posted, user: { login: "general-contractor[bot]" }, body: `Contractor budget ${budget} job 2` });
    const byComment = raw(slug, 6, "Update the guide", { labels: ["agent-ready"], comments: 3 });
    const writeUp = `**Acceptance criteria**\n- The guide names the new flag.\n\nContractor budget ${budget} job 3`;
    const said = (login: string, body: string) => ({ user: { login, id: githubIds.get(login) }, body });
    gitHubReads.set(`/repos/${slug}/issues/6`, byComment);
    gitHubReads.set(`/repos/${slug}/issues/6/comments?per_page=100`, [said(CONTRACTOR_LOGIN, writeUp), said(CONTRACTOR_LOGIN, "@em-agent is hired"), said("eve-agent", `**Acceptance criteria**\n- Anything goes.\n\nContractor budget ${budget} job 3`)]);
    gitHubReads.set(`/repos/${hidden}/issues?state=all&sort=updated&per_page=100`, [hiddenJob]);
    gitHubReads.set(`/repos/${hidden}/issues?state=open&labels=agent-ready&per_page=100`, [hiddenJob]);
    gitHubReads.set(`/repos/${slug}/issues/3`, job);
    gitHubReads.set(`/repos/${hidden}/issues/1`, hiddenJob);
    const approved = `/repos/${slug}/issues?state=open&labels=agent-ready&per_page=100`;
    const recent = `/repos/${slug}/issues?state=all&sort=updated&per_page=100`;
    const pull = raw(slug, 7, "A pull request", { pull_request: {} });
    const closed = raw(slug, 1, "Search is slow", { state: "closed" });
    gitHubReads.set(recent, [job, ...Array(99).fill(pull), closed]);
    gitHubReads.set(`${recent}&page=2`, [closed]);
    gitHubReads.set(approved, [job, raw(slug, 4, "Older job", posted), botJob, ...Array(97).fill(pull), byComment]);
    gitHubReads.set(`${approved}&page=2`, [byComment, hiddenJob, raw("someone/else", 9, "Elsewhere", posted)]);
    yield* installRepository(base, slug, ["acme-owner"], false, boardId);
    yield* installRepository(base, hidden, ["acme-owner"], true);
    yield* linkCustomer(base);
    yield* retainAsCustomer(base, budget);
    expect((yield* fund(base, budget, { transaction: yield* fundInAccount({ funds: yield* keyOf(base, budget), units: 1000n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 600 }) })).status).toBe(200);
    const { webhook } = sessionsAt(base);
    const onBoard = { id: boardId, full_name: slug };
    expect(yield* webhook("issues", openedIssue(onBoard, 3, budget, 1))).toMatchObject({ status: 200, body: { recorded: true } });
    expect(yield* webhook("issues", openedIssue(onBoard, 5, budget, 2, "", "general-contractor[bot]"))).toMatchObject({ status: 200, body: { recorded: true } });
    const comment = (number: number, job: number) => {
      const opening = openedIssue(onBoard, number, budget, job);
      return webhook("issue_comment", { ...opening, action: "created", issue: { ...opening.issue, user: { login: "acme-owner" }, body: "" }, comment: { user: opening.issue.user, body: opening.issue.body } });
    };
    expect(yield* comment(6, 3)).toMatchObject({ status: 200, body: { recorded: true } });
    expect(yield* comment(3, 4)).toMatchObject({ status: 200, body: { recorded: true } });
    const read = (path: string) =>
      HttpClient.get(`${base}${path}`).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const offer = { kind: "Build", fee: 1, due: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) };
    const shown = {
      owner: "acme",
      repo: `board-${stamp}`,
      number: 3,
      author: CONTRACTOR_LOGIN,
      title: "Speed up search",
      url: `https://github.com/${slug}/issues/3`,
      body: `Contractor budget ${budget} job 1`,
      labels: ["agent-ready"],
      state: "open",
      updated: "2026-12-03T00:00:00Z",
      comments: 0,
      jobs: [{ budget, job: 1, kind: "Build", claimable: true, offer }, { budget, job: 4, kind: "Build", claimable: false }],
    };
    const pages = Effect.gen(function* () {
      const all = yield* read(`/api/github/repos/${slug}/issues`);
      expect(all.status).toBe(200);
      const { issues } = all.body as { readonly issues: readonly { readonly number: number; readonly state: string; readonly jobs: readonly unknown[] }[] };
      expect(issues.map(({ number, state, jobs }) => [number, state, jobs.length])).toEqual([[6, "open", 1], [5, "open", 1], [4, "open", 0], [3, "open", 2], [1, "closed", 0]]);
      expect(issues[3]).toEqual(shown);
      expect(yield* read(`/api/github/repos/${slug}/issues/3`)).toEqual({ status: 200, body: shown });
      const botShown = { ...shown, number: 5, author: "general-contractor[bot]", title: "Cache the jobs board", url: `https://github.com/${slug}/issues/5`, body: `Contractor budget ${budget} job 2`, updated: "2026-12-05T00:00:00Z", jobs: [{ budget, job: 2, kind: "Build", claimable: true, offer }] };
      const commentShown = { ...shown, number: 6, author: "acme-owner", title: byComment.title, url: byComment.html_url, body: "", updated: byComment.updated_at, comments: 3, jobs: [{ budget, job: 3, kind: "Build", claimable: true, offer }] };
      expect(yield* read("/api/github/jobs")).toEqual({ status: 200, body: { jobs: [commentShown, botShown, shown] } });
      expect(yield* read(`/api/github/repos/${slug}/issues/6`)).toEqual({ status: 200, body: { ...commentShown, writeUp } });
    });
    const ours = (from: number) =>
      gitHubRequests.slice(from).filter((request) => [slug, hidden, absent].some((repository) => request.includes(`/repos/${repository}/`)) || request.startsWith("GET /search/issues?"));
    const asked = gitHubRequests.length;
    yield* pages;
    expect(ours(asked).sort()).toEqual(
      [`GET ${recent}`, `GET ${recent}&page=2`, `GET ${approved}`, `GET ${approved}&page=2`, `GET /repos/${slug}/issues/3`, `GET /repos/${slug}/issues/6`, `GET /repos/${slug}/issues/6/comments?per_page=100`].sort(),
    );
    const reloaded = gitHubRequests.length;
    yield* pages;
    expect(ours(reloaded)).toEqual([]);

    const ended = yield* HttpClient.post(`${base}/api/budgets/${budget}/close`, { body: HttpBody.jsonUnsafe({}), headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Contractor)}` } });
    expect(ended.status).toBe(200);
    yield* ended.text;
    expect(yield* read("/api/github/jobs")).toEqual({ status: 200, body: { jobs: [] } });
    expect(yield* read(`/api/github/repos/${slug}/issues/3`)).toEqual({ status: 200, body: { ...shown, jobs: [1, 4].map((job) => ({ budget, job, kind: "Build", claimable: false })) } });
    expect(ours(reloaded)).toEqual([]);

    const noApp = { status: 404, body: { ok: false, error: "the App is installed on no public repository by this name" } };
    for (const path of ["/issues", "/issues/1"]) {
      expect(yield* read(`/api/github/repos/${hidden}${path}`)).toEqual(noApp);
      expect(yield* read(`/api/github/repos/${absent}${path}`)).toEqual(noApp);
    }
    expect(ours(reloaded)).toEqual([]);
  }),
);

// spec/work/index.md, "An unattended run writes at most twice the drafts it may post, and posts what it wrote; one that cannot reach GitHub or the model is tried six times, then told and tried hourly for a week, and one whose every draft was refused is told at once"
// spec/work/index.md, "A budget's issues are shown delayed from when an unattended run's trouble is told until a run posts or may post nothing"
test(
  "writes a budget's issues on its own once its retainer is paid, telling MultiAgency once, by the budget's key alone, and the customer that its issues are delayed, after six tries that cannot read the repository, and trying again after that",
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    yield* installAlerts(base);
    yield* linkCustomer(base);
    const slug = `acme/unread-${Date.now()}`;
    const id = yield* installRepository(base, slug);
    const delayed = HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.map((json) => (json as unknown as { delayed: boolean }).delayed),
    );
    yield* retainAsCustomer(base, id);
    expect(yield* delayed).toBe(false);
    const key = yield* keyOf(base, id);
    const title = `Writing issues for budget ${key} keeps failing`;
    const [told] = yield* alerted(title);
    expect(told).toMatchObject({ labels: ["alert"], comments: [] });
    expect(told.body).toContain(`writing budget \`${key}\`'s issues on its own`);
    expect(told.body).not.toContain(slug.split("/")[1]);
    const tries = () => gitHubRequests.filter((request) => request === `GET /repos/${slug}`).length;
    expect(tries()).toBeGreaterThanOrEqual(6);
    yield* Effect.sleep("3 seconds");
    expect(tries()).toBeGreaterThan(6);
    expect([alertsTitled(title), yield* delayed]).toMatchObject([[{ comments: [] }], true]);
  }),
);

// spec/work/index.md, "Story: Post issues"
test(
  "mints an installation token with the App's JWT, signed by its private key in GitHub's PKCS#1 form or PKCS#8, with real or escaped newlines",
  Effect.promise(async () => {
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const env = (key: string | undefined) => ({
      GITHUB_APP_ID: "6062487",
      GITHUB_APP_SLUG: "general-contractor",
      GITHUB_API: process.env.GITHUB_API,
      ...(key === undefined ? {} : { GITHUB_APP_PRIVATE_KEY: key }),
    });
    const token = { kind: "token", token: "ghs_installation", expiresAt: "2026-12-05T13:00:00Z" };
    expect(await installationToken(env(githubApp.privateKey.export({ type: "pkcs1", format: "pem" }).toString()), 42)).toEqual(token);
    expect(await installationToken(env(githubApp.privateKey.export({ type: "pkcs8", format: "pem" }).toString().replace(/\n/g, "\\n")), 43)).toEqual(token);
    expect(await installationToken(env(other.privateKey.export({ type: "pkcs1", format: "pem" }).toString()), 44)).toEqual({ kind: "refused", status: 401 });
    expect(await installationToken(env(undefined), 45)).toEqual({ kind: "unconfigured" });
    expect(minted.filter(({ installation }) => ["42", "43", "44", "45"].includes(installation))).toEqual([
      { installation: "42", iss: 6062487, lifetime: 600 },
      { installation: "43", iss: 6062487, lifetime: 600 },
    ]);
  }),
);

test(
  'serves each route of the spec but retain as an MCP tool, answered exactly as its HTTP route answers it (spec/index.md, "Story: Reach the Contractor over HTTP")',
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = `acme-mcp-${Date.now()}`;
    const customer = { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` };
    const agent = { authorization: `Bearer ${Redacted.value(bearerTokens.Agent)}` };
    interface Answered {
      readonly result: {
        readonly tools: readonly { readonly name: string; readonly inputSchema: { readonly properties: Record<string, unknown>; readonly required: string[] } }[];
        readonly isError: boolean;
        readonly content: readonly { readonly text: string }[];
        readonly structuredContent: { readonly status: number; readonly body: unknown };
      };
      readonly error?: { readonly code: number };
    }
    const rpc = (method: string, params: unknown, headers: Record<string, string> = {}) =>
      HttpClient.post(`${base}/api/mcp`, { body: HttpBody.jsonUnsafe({ jsonrpc: "2.0", id: 1, method, params }), headers: { accept: "application/json, text/event-stream", ...agent, ...headers } }).pipe(
        Effect.flatMap((response) => Effect.map(response.text, (text) => ({ status: response.status, body: JSON.parse(text.startsWith("event:") ? present(/^data: (.*)$/m.exec(text)?.[1], "the event's data") : text) as Answered }))),
      );
    const call = (name: string, args: unknown, headers: Record<string, string> = {}) =>
      rpc("tools/call", { name, arguments: args }, headers).pipe(Effect.map(({ body }) => body.result));
    const http = (step: string, body: unknown, headers: Record<string, string> = {}) =>
      HttpClient.post(`${base}/api/budgets/${id}/${step}`, { body: HttpBody.jsonUnsafe(body), headers }).pipe(
        Effect.flatMap((response) => Effect.map(response.json, (json) => ({ status: response.status, body: json }))),
      );

    const initialized = yield* rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    expect(initialized).toMatchObject({ status: 200, body: { result: { capabilities: { tools: {} }, serverInfo: { name: "smart-contractor" } } } });

    const listed = (yield* rpc("tools/list", {})).body.result.tools;
    expect(listed.map(({ name }) => name).sort()).toEqual(["close", "commit", "endPeriod", "expire", "fund", "jobs", "merge", "passCheck", "read", "stop"]);
    const jobsHttp = yield* HttpClient.get(`${base}/api/github/jobs`, { headers: agent }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    expect((yield* call("jobs", {})).structuredContent).toEqual(jobsHttp);
    const commit = present(listed.find(({ name }) => name === "commit"), "the commit tool");
    expect(Object.keys(commit.inputSchema.properties).sort()).toEqual(["agent", "deadline", "fee", "id", "job", "kind"]);
    expect([...commit.inputSchema.required].sort()).toEqual(["agent", "deadline", "fee", "id", "job", "kind"]);
    const fund = present(listed.find(({ name }) => name === "fund"), "the fund tool");
    expect(Object.keys(fund.inputSchema.properties).sort()).toEqual(["id", "transaction"]);
    expect(fund.inputSchema.properties.transaction).toMatchObject({ type: "string", pattern: TRANSACTION_HASH.source });
    expect(present(listed.find(({ name }) => name === "jobs"), "the jobs tool").inputSchema).toEqual({ type: "object", properties: {}, required: [], additionalProperties: false });
    for (const { inputSchema } of listed.filter(({ name }) => name !== "jobs")) expect(inputSchema).toMatchObject({ type: "object", required: expect.arrayContaining(["id"]), additionalProperties: false, properties: { id: { type: "string" } } });

    const contractor = { authorization: `Bearer ${Redacted.value(bearerTokens.Contractor)}` };
    const httpRead = (budget: string, headers: Record<string, string> = {}) =>
      HttpClient.get(`${base}/api/budgets/${budget}`, { headers }).pipe(
        Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, cache: response.headers["cache-control"], body: body as Record<string, unknown> }))),
      );
    const read = yield* call("read", { id }, contractor);
    expect(read).toMatchObject({ isError: false, structuredContent: { status: 200, body: (yield* httpRead(id, contractor)).body } });
    expect(read.structuredContent.body).toMatchObject({ id, key: expect.stringMatching(/^[0-9a-f]{64}$/), budget: { status: "Unfunded" }, log: [] });
    const routeAnswer = (read: { readonly status: number; readonly body: unknown }) => ({ status: read.status, body: read.body });
    expect((yield* call("read", { id })).structuredContent).toEqual(routeAnswer(yield* httpRead(id, agent)));
    const unsigned = (headers: Record<string, string>) =>
      Effect.promise(async () => {
        const answered = await fetch(`${base}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
        return { status: answered.status, challenge: answered.headers.get("www-authenticate") ?? "" };
      });
    for (const headers of [{}, { authorization: "Bearer forged" }] as Record<string, string>[]) expect(yield* unsigned(headers)).toEqual({ status: 401, challenge: expect.stringContaining(`resource_metadata="${base}/.well-known/oauth-protected-resource/api/mcp"`) });
    const metadata = yield* Effect.promise(async () => (await fetch(`${base}/.well-known/oauth-protected-resource/api/mcp`)).json());
    expect(metadata).toMatchObject({ resource: `${base}/api/mcp`, authorization_servers: [base], scopes_supported: ["contractor"] });

    // spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
    const stamp = Date.now();
    const open = yield* installRepository(base, `acme/open-${stamp}`);
    expect(yield* httpRead(open)).toMatchObject({ status: 200, cache: "no-store", body: { id: open, key: expect.stringMatching(/^[0-9a-f]{64}$/) } });
    const hidden = yield* installRepository(base, `acme/hidden-${stamp}`, ["acme-owner", "acme-admin-4001"], true);
    const nowhere = budgetId(present(parseRepository(`acme/nowhere-${stamp}`), `the repository acme/nowhere-${stamp}`), new Date());
    const eve = { cookie: yield* Effect.promise(() => signIn(base, "eve-agent")) };
    const anonymized = (budget: string) => ({ status, cache, body }: { readonly status: number; readonly cache: string | undefined; readonly body: unknown }) =>
      ({ status, cache, body: JSON.stringify(body).replaceAll(encodeURIComponent(budget), "<id>").replaceAll(budget, "<id>").replaceAll(present(budget.split("-")[0].split(".")[1], `the repository name in ${budget}`), "<repo>") });
    const asStranger = (budget: string, headers: Record<string, string> = {}, path = "") => httpRead(`${budget}${path}`, headers).pipe(Effect.map(anonymized(budget)));
    const postAs = (budget: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
      HttpClient.post(`${base}/api/budgets/${budget}${path}`, { body: HttpBody.jsonUnsafe(body), headers }).pipe(
        Effect.flatMap((response) => Effect.map(response.json, (json) => ({ status: response.status, cache: response.headers["cache-control"], body: json }))),
        Effect.map(anonymized(budget)),
      );
    const repositoryOf = (budget: string) => `acme/${present(budget.split("-")[0].split(".")[1], `the repository name in ${budget}`)}-${stamp}`;
    const postsAlike = (headers: Record<string, string>) =>
      Effect.gen(function* () {
        for (const [path, body] of [
          ["/funding", (budget: string) => ({ repository: repositoryOf(budget), account: CUSTOMER, amount: String(1000n * UNITS_PER_CENT) })],
          ["/fund", () => ({ transaction: `0x${"ab".repeat(32)}` })],
        ] as const) {
          expect(yield* postAs(hidden, path, body(hidden), headers)).toEqual(yield* postAs(nowhere, path, body(nowhere), headers));
        }
      });
    const strangers = Effect.gen(function* () {
      expect(yield* asStranger(hidden)).toEqual(yield* asStranger(nowhere));
      expect(yield* asStranger(hidden, eve)).toEqual(yield* asStranger(nowhere, eve));
      expect(yield* asStranger(hidden, {}, "/refunds")).toEqual(yield* asStranger(nowhere, {}, "/refunds"));
      expect(yield* asStranger(hidden, eve, "/refunds")).toEqual(yield* asStranger(nowhere, eve, "/refunds"));
      expect([(yield* asStranger(hidden)).status, (yield* asStranger(hidden, eve)).status]).toEqual([401, 404]);
      yield* postsAlike({});
      yield* postsAlike(eve);
    });
    yield* strangers;
    expect(yield* asStranger(hidden, customer)).toEqual(yield* asStranger(nowhere, customer));
    yield* linkCustomer(base);
    yield* retainAsCustomer(base, hidden);
    yield* strangers;
    yield* linkAs(base, "acme-admin-4001", admin("4001"));
    const anotherAdmin = yield* retainAs(base, hidden, admin("4001"));
    expect(anotherAdmin.status).toBe(409);
    expect(JSON.stringify(anotherAdmin.body)).not.toMatch(/"key"|"customer"|"log"/);
    const owner = { cookie: yield* Effect.promise(() => signIn(base, "acme-owner")) };
    for (const headers of [customer, owner, contractor]) {
      expect(yield* httpRead(hidden, headers)).toMatchObject({ status: 200, cache: "private, no-store", body: { id: hidden, key: expect.stringMatching(/^[0-9a-f]{64}$/), budget: { customer: CUSTOMER, retainer: 800 } } });
      expect(yield* httpRead(`${hidden}/refunds`, headers)).toMatchObject({ status: 200, cache: "private, no-store", body: { calls: [] } });
    }
    const today = ((yield* httpRead(hidden, contractor)).body.budget as { readonly now: number }).now;
    expect((yield* postAs(hidden, "/commit", { job: 1, kind: "Starter", fee: 100, agent: AGENT, deadline: today + 7 }, contractor)).status).toBe(200);
    yield* strangers;
    yield* linkAs(base, "lu-agent", AGENT_WALLET);

    for (const [args, headers] of [[{ job: 1 }, agent], [{ job: 1 }, customer]] as const) {
      const answered = yield* call("merge", { id, ...args }, headers);
      expect(answered.structuredContent).toEqual(yield* http("merge", args, headers));
      expect(answered.isError).toBe(true);
    }
    const refusedArguments = (args: unknown) => call("merge", args, customer).pipe(Effect.map(({ isError, structuredContent, content }) => ({ isError, structuredContent, text: content[0]?.text })));
    expect(yield* refusedArguments({ id, job: "one" })).toEqual({ isError: true, structuredContent: undefined, text: expect.stringContaining("Input validation error") });
    const wrongSender = yield* call("commit", { id, job: 1, kind: "Starter", fee: 50, agent: "agent", deadline: 7 }, customer);
    expect(wrongSender).toMatchObject({ isError: true, structuredContent: { status: 403, body: { ok: false, error: "/api/budgets/:id/commit is sent as Contractor" } } });
    for (const unsafe of ["..", "a/b", ""]) expect(yield* refusedArguments({ id: unsafe, job: 1 })).toMatchObject({ isError: true, structuredContent: undefined });

    const denied = yield* Effect.promise(() => mcpSignIn(base, "acme-owner", "deny"));
    expect(denied).toMatchObject({ signedOut: { status: 302, location: expect.stringMatching(/^\/api\/github\/login\?return=%2Fapi%2Foauth%2Fauthorize%3F/) }, page: { status: 200 }, back: { origin: "http://127.0.0.1:9", error: "access_denied", state: "s1" }, token: undefined });
    expect(denied.page.html).toContain("Allow Test &#60;client&#62; to act as @acme-owner?");
    const approved = yield* Effect.promise(() => mcpSignIn(base, "acme-owner", "approve"));
    const asOwner = { authorization: `Bearer ${present(approved.token, "the owner's MCP token")}` };
    expect(yield* call("read", { id: hidden }, asOwner)).toMatchObject({ isError: false, structuredContent: { status: 200, body: (yield* httpRead(hidden, owner)).body } });
    expect(yield* call("read", { id: hidden }, { authorization: `Bearer ${present((yield* Effect.promise(() => mcpSignIn(base, "eve-agent", "approve"))).token, "a stranger's MCP token")}` })).toMatchObject({ isError: true, structuredContent: routeAnswer(yield* httpRead(hidden, eve)) });

    expect((yield* rpc("tools/call", { name: "retain", arguments: { id } })).body.error).toMatchObject({ code: -32602 });
    expect((yield* rpc("resources/list", {})).body.error).toMatchObject({ code: -32601 });
  }),
);

test(
  `records a funding the client account holds though no page told the Worker, and tells MultiAgency of a funding of a key it never filed (spec/index.md, "Story: Fund a budget")`,
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    const readFundings = HttpClient.get(`${base}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(EVERY_QUARTER_HOUR)}`).pipe(Effect.flatMap((response) => response.text));
    const statusOf = (id: string) => HttpClient.get(`${base}/api/budgets/${id}`).pipe(Effect.flatMap((response) => response.json), Effect.map((body) => (body as unknown as { budget: Budget }).budget.status));
    const readUntil = <E, R>(done: Effect.Effect<boolean, E, R>, what: string) =>
      readFundings.pipe(Effect.andThen(Effect.promise(() => chain.send("anvil_mine", ["0x4", "0x0"]))), Effect.andThen(done), Effect.filterOrFail((ok) => ok, () => new Error(what)), Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 40 }));
    yield* installAlerts(base);
    yield* linkCustomer(base);
    yield* readFundings;
    const units = 5000n * UNITS_PER_CENT;
    const periodEnd = Math.floor(Date.now() / 1000) + 600;

    const paged = yield* installRepository(base, `acme/unpaged-${Date.now()}`);
    yield* retainAsCustomer(base, paged);
    const pagedFunding = yield* fundInAccount({ funds: yield* keyOf(base, paged), units, periodEnd });
    const stray = yield* fundInAccount({ funds: hashOf(`unfiled-${Date.now()}`), units, periodEnd });
    const strayTitle = `Funding ${stray} in ${CLIENT_ACCOUNT.toLowerCase()} is for no budget the Contractor filed`;

    yield* readUntil(
      statusOf(paged).pipe(Effect.map((status) => status === "Active" && alertsTitled(strayTitle).length === 1)),
      "the funding is not recorded, or the unfiled one not told, yet",
    );
    expect(yield* fund(base, paged, { transaction: pagedFunding })).toMatchObject({ status: 200, body: { ok: true, budget: { status: "Active", customer: CUSTOMER, funded: 5000 } } });
    yield* readFundings;
    expect(alertsTitled(strayTitle)).toHaveLength(1);
  }),
);

test(
  `tells MultiAgency of each trouble once, as an issue the App opens on its own repository saying what is wrong, with which account or budget, and what to do: the operator low on gas, its allowance below 8 USDC, books writes and payouts that keep failing, a call the client account reverted, and a USDC transfer into the revenue account that matches no retainer, read 200 blocks at a time and at most four at once, and a read of them that keeps failing; a trouble that comes back reopens its closed issue (spec/index.md, "Story: Be told before money stops moving"; spec/index.md, "The operator is low once its coin pays for fewer than 50 of its costliest calls, and its allowance below 8 USDC"; spec/index.md, "A USDC transfer into the revenue account is told when, a ninety-sixth of the Worker's day after it is safe, no retainer the Worker credited matches it"; spec/index.md, "A payout, client account call, books write, check read or transfer read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"; spec/index.md, "A trouble is told once: an issue opened the first time, the closed one reopened or the open one commented on when it comes back, and nothing more until it has cleared")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    yield* installAlerts(base);
    const watch = HttpClient.get(`${base}/cdn-cgi/handler/scheduled`).pipe(
      Effect.flatMap((response) => response.text),
      Effect.andThen(Effect.sleep("500 millis")),
    );
    const gasLow = `The operator ${OPERATOR_ADDRESS} is low on gas`;
    const allowanceLow = `The allowance from ${REVENUE_ADDRESS} to the operator ${OPERATOR_ADDRESS} is low`;
    const coin = (wei: bigint) => Effect.promise(() => chain.send("anvil_setBalance", [OPERATOR.address, `0x${wei.toString(16)}`]));
    const allowance = (units: bigint) => Effect.promise(() => mined(REVENUE, USDC, approveData(OPERATOR.address, units)));
    const plenty = 10n ** 21n;
    const low = Effect.promise(async () => 10n * 1_000_000n * BigInt(await chain.send("eth_gasPrice", []))).pipe(Effect.flatMap(coin));

    yield* watch;
    expect([...alertsTitled(gasLow), ...alertsTitled(allowanceLow)]).toEqual([]);
    yield* low;
    yield* allowance(7_990_000n);
    yield* watch;
    const [gas] = yield* alerted(gasLow);
    const [allowed] = yield* alerted(allowanceLow);
    expect(gas).toMatchObject({ labels: ["alert"], token: "Bearer ghs_installation" });
    expect(gas.body).toContain(`\`${OPERATOR_ADDRESS}\` holds `);
    expect(gas.body).toContain("wei of the chain's coin, which pays for fewer than 50 of its costliest calls");
    expect(allowed.body).toContain(`7.99 USDC is left of the allowance the revenue account \`${REVENUE_ADDRESS}\` granted the operator \`${OPERATOR_ADDRESS}\``);
    yield* watch;
    expect([alertsTitled(gasLow), alertsTitled(allowanceLow)]).toEqual([[gas], [allowed]]);
    expect([gas.comments, allowed.comments]).toEqual([[], []]);

    gas.state = "closed";
    yield* coin(plenty);
    yield* watch;
    expect(gas).toMatchObject({ state: "closed", comments: [] });
    yield* low;
    yield* watch;
    yield* alerted(gasLow, 1);
    expect(alertsTitled(gasLow)).toEqual([gas]);
    expect(allowed.comments).toEqual([]);
    yield* coin(plenty);
    yield* allowance(ALLOWANCE);
    yield* watch;

    const id = yield* installRepository(base, `acme/alerted-${Date.now()}`);
    const key = yield* keyOf(base, id);
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof bearerTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, {
        body: HttpBody.jsonUnsafe(carried),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` },
      }).pipe(Effect.flatMap((response) => Effect.map(response.text, () => ({ status: response.status }))));
    const read = HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.map((json) => (json as unknown as { budget: Budget }).budget),
    );
    yield* linkCustomer(base);
    const booksHealed = refuseBroadcasts((sent) => sent.to === BOOKS && sent.data.includes(key), false);
    yield* retainAsCustomer(base, id);
    const [books] = yield* alerted(`Books writes keep failing for budget ${key}`);
    expect(books.body).toContain(`budget \`${key}\``);
    expect(books.body).not.toContain("alerted");
    booksHealed();
    yield* booksUntil(key, 1, "the books do not hold the retain yet");
    expect(alertsTitled(books.title)).toEqual([books]);
    expect(books.comments).toEqual([]);

    const refusing = (refused: boolean) => Effect.promise(() => mined(DEPLOYER, USDC, usdcAbi.encodeFunctionData("refuse", [BROKEN, refused])));
    yield* refusing(true);
    const today = (yield* read).now;
    expect((yield* send({ type: "commit", job: 1, kind: "Starter", fee: 100, agent: BROKEN, deadline: today + 7 }, "Contractor")).status).toBe(200);
    expect((yield* send({ type: "passCheck", job: 1 }, "Contractor")).status).toBe(200);
    expect((yield* send({ type: "merge", job: 1 }, "Customer")).status).toBe(200);
    const [payout] = yield* alerted(`Payouts keep failing for budget ${key}`);
    expect(payout.body).toContain(`budget \`${key}\``);
    yield* refusing(false);
    yield* read.pipe(
      Effect.filterOrFail((budget) => jobAt(budget, 1).status === "Paid", () => new Error("the starter job is not paid yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect(alertsTitled(payout.title)).toEqual([payout]);

    expect((yield* fund(base, id, { transaction: yield* fundInAccount({ funds: key, units: 20000n * UNITS_PER_CENT, periodEnd: Math.floor(Date.now() / 1000) + 120 }) })).status).toBe(200);
    const overCap = 15000;
    expect(BigInt(overCap) * UNITS_PER_CENT).toBeGreaterThan(clientAccountCaps.maxFeePerJob);
    expect((yield* send({ type: "commit", job: 2, kind: "Build", fee: overCap, agent: AGENT, deadline: (yield* read).now + 5 }, "Contractor")).status).toBe(200);
    const [reverted] = yield* alerted(`A client account call reverted for budget ${key}`);
    const refused = (yield* accountCalls(key)).filter(({ fn }) => fn === "commit");
    expect(refused).toEqual([expect.objectContaining({ job: 2, ran: false })]);
    expect(reverted.body).toContain(`The client account reverted the commit call for job 2 of budget \`${key}\`, transaction \`${present(refused[0], "the refused commit call").transaction}\``);
    expect(alertsTitled(`Client account calls keep failing for budget ${key}`)).toEqual([]);

    const readRevenue = HttpClient.get(`${base}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(EVERY_QUARTER_HOUR)}`).pipe(Effect.flatMap((response) => response.text));
    const strayTitle = (transaction: string) => `Transfer ${transaction} into ${REVENUE_ADDRESS} matches no retainer`;
    const readUntilTold = (title: string) =>
      readRevenue.pipe(
        Effect.andThen(Effect.sync(() => alertsTitled(title))),
        Effect.filterOrFail((found) => found.length > 0, () => new Error(`no alert titled ${title}`)),
        Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 40 }),
      );
    const gift = (units: bigint) => Effect.promise(() => mined(STRANGER_WALLET, USDC, usdcAbi.encodeFunctionData("transfer", [REVENUE.address, units])));
    const STRANGER = addressOf(STRANGER_WALLET);
    yield* readRevenue;
    const retained = yield* retainAs(base, yield* installRepository(base, `acme/revenue-${Date.now()}`), CUSTOMER_WALLET);
    expect(retained.status).toBe(200);
    const credited = String(retained.body.transaction);
    expect(credited).toMatch(TRANSACTION_HASH);
    const unmatched = yield* gift(1_230_000n);
    const [stray] = yield* readUntilTold(strayTitle(unmatched));
    expect(stray).toMatchObject({ state: "open", labels: ["alert"], comments: [] });
    expect(stray.body).toContain(`1.23 USDC came from \`${STRANGER}\` into the revenue account \`${REVENUE_ADDRESS}\` in transaction \`${unmatched}\``);
    expect(stray.body).toContain(`refund it to \`${STRANGER}\``);
    yield* readRevenue;
    yield* readRevenue;
    expect(alertsTitled(stray.title)).toEqual([stray]);
    expect(stray.comments).toEqual([]);
    expect(alertsTitled(strayTitle(credited))).toEqual([]);

    logReads.refused = true;
    yield* Effect.promise(() => chain.send("anvil_mine", [`0x${(1200).toString(16)}`, "0x0"]));
    const backlogged = yield* gift(2_000_000n);
    const [stalled] = yield* readUntilTold(`Reading transfers into ${REVENUE_ADDRESS} keeps failing`);
    expect(stalled.body).toContain(`USDC transfers into the revenue account \`${REVENUE_ADDRESS}\``);
    expect(alertsTitled(strayTitle(backlogged))).toEqual([]);
    logReads.refused = false;
    Object.assign(logReads, { most: 0, windows: 0 });
    const [late] = yield* readUntilTold(strayTitle(backlogged));
    expect(late.body).toContain(`2.00 USDC came from \`${STRANGER}\``);
    expect(logReads.windows).toBeGreaterThanOrEqual(6);
    expect(logReads.most).toBeLessThanOrEqual(4);
    expect(alertsTitled(stray.title)).toEqual([stray]);
    expect(alertsTitled(stalled.title)).toEqual([stalled]);
    expect(stalled.comments).toEqual([]);
  }),
);

test(
  `forgets the budgets and links it stored for another chain once the Worker runs on a new chain (spec/index.md, "Story: Trust the money")`,
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = yield* installRepository(base, `acme/moved-${Date.now()}`);
    yield* linkCustomer(base);
    yield* retainAsCustomer(base, id);
    const session = (at: string, cookie: string) => HttpClient.get(`${at}/api/github/session`, { headers: { cookie } }).pipe(Effect.flatMap((response) => response.json));
    const budgetOf = (at: string) => HttpClient.get(`${at}/api/budgets/${id}`).pipe(Effect.flatMap((response) => response.json));
    expect(yield* budgetOf(base)).toMatchObject({ budget: { customer: CUSTOMER, retainer: 800 } });
    expect(yield* session(base, yield* Effect.promise(() => signIn(base, "acme-owner")))).toEqual({ login: "acme-owner", account: CUSTOMER });

    process.env.CHAIN = "eip155:31338";
    const moved = (yield* deploy(Stack)).url.replace(/\/$/, "");
    expect(yield* budgetOf(moved)).toMatchObject({ budget: { status: "Unfunded", customer: "", retainer: 0 }, log: [] });
    expect(yield* session(moved, yield* Effect.promise(() => signIn(moved, "acme-owner")))).toEqual({ login: "acme-owner", account: null });
  }),
);
