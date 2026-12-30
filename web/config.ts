import { CHAINS, DEFAULT_CHAIN } from "../src/chain/chains.ts";
import { retainerUsdc } from "../src/retainer.ts";

const env = import.meta.env;
const caip2 = env.VITE_CHAIN ?? DEFAULT_CHAIN;
const known = CHAINS[caip2];
const chainId = Number(/^eip155:(\d+)$/.exec(caip2)?.[1] ?? Number.NaN);
if (!Number.isSafeInteger(chainId)) throw new Error(`VITE_CHAIN is not an EVM chain: ${caip2}`);

const address = (value: string | undefined) => (value ?? "").toLowerCase();

const repository = "https://github.com/MultiAgency/smart-contractor";

export const config = {
  agency: "MultiAgency",
  ownRepositories: ["agency-builder/toolkit", "MultiAgency/smart-contractor"],
  chain: {
    caip2,
    id: chainId,
    name: known?.name ?? `chain ${chainId}`,
    testnet: known?.testnet ?? false,
    rpc: env.VITE_CHAIN_RPC ?? known?.rpc ?? "",
    explorer: env.VITE_EXPLORER ?? known?.explorer ?? "https://sepolia.basescan.org",
  },
  usdc: {
    address: address(env.VITE_USDC_ADDRESS ?? known?.usdc.address),
    name: env.VITE_USDC_NAME ?? known?.usdc.name ?? "",
    version: env.VITE_USDC_VERSION ?? known?.usdc.version ?? "",
  },
  clientAccountAddress: address(env.VITE_CLIENT_ACCOUNT_ADDRESS),
  retiredClientAccounts: (JSON.parse(env.VITE_RETIRED_CLIENT_ACCOUNTS || "[]") as readonly { readonly address: string }[]).map((entry) => address(entry.address)),
  commerceAddress: address(env.VITE_COMMERCE_ADDRESS),
  booksAddress: address(env.VITE_BOOKS_ADDRESS),
  multiAgencyAccount: address(env.VITE_MULTIAGENCY_ACCOUNT),
  privyAppId: env.VITE_PRIVY_APP_ID ?? "",
  retainer: { usdc: retainerUsdc(env.RETAINER_USDC), price: retainerUsdc(env.RETAINER_USDC).toFixed(2), per: "week" },
  githubApp: { name: "General Contractor", install: "https://github.com/apps/general-contractor/installations/new" },
  usdcDecimals: 6,
  links: {
    repository,
    economics: `${repository}#economic-model`,
    board: "https://github.com/orgs/MultiAgency/projects/7",
  },
} as const;

export const explorer = {
  transaction: (hash: string) => `${config.chain.explorer}/tx/${hash}`,
  address: (account: string) => `${config.chain.explorer}/address/${account}`,
};

export const toUnits = (usdc: number) => BigInt(Math.round(usdc * 10 ** config.usdcDecimals));
