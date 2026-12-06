const networks = {
  testnet: {
    caip2: "hedera:testnet",
    hashscan: "https://hashscan.io/testnet",
    mirror: "https://testnet.mirrornode.hedera.com",
    usdc: "0.0.429274",
    facilitator: { url: "https://api.testnet.blocky402.com", feePayer: "0.0.7162784" },
  },
  mainnet: {
    caip2: "hedera:mainnet",
    hashscan: "https://hashscan.io/mainnet",
    mirror: "https://mainnet-public.mirrornode.hedera.com",
    usdc: "0.0.456858",
    facilitator: { url: "https://api.blocky402.com", feePayer: "0.0.10571514" },
  },
} as const;

export type NetworkName = keyof typeof networks;

const networkName: NetworkName = import.meta.env.VITE_HEDERA_NETWORK === "mainnet" ? "mainnet" : "testnet";

const repository = "https://github.com/MultiAgency/smart-contractor";

export const config = {
  networkName,
  network: networks[networkName],
  walletConnectProjectId: import.meta.env.VITE_WALLETCONNECT_PROJECT_ID ?? "",
  hcsTopic: import.meta.env.VITE_HCS_TOPIC ?? "",
  clientAccountContract: import.meta.env.VITE_CLIENT_ACCOUNT_CONTRACT ?? "",
  clientAccountAddress: import.meta.env.VITE_CLIENT_ACCOUNT_ADDRESS ?? "",
  retiredClientAccounts: (import.meta.env.VITE_RETIRED_CLIENT_ACCOUNTS ?? "").split(",").filter((id: string) => id !== ""),
  multiAgencyAccount: import.meta.env.VITE_MULTIAGENCY_ACCOUNT ?? "",
  contractorLogin: import.meta.env.VITE_CONTRACTOR_LOGIN ?? "",
  retainer: { usdc: 8, per: "week" },
  githubApp: { name: "General Contractor", install: "https://github.com/apps/general-contractor/installations/new" },
  usdcDecimals: 6,
  links: {
    repository,
    economics: `${repository}#economic-model`,
    board: "https://github.com/orgs/MultiAgency/projects/7",
  },
} as const;

export const hashscan = {
  transaction: (id: string) => `${config.network.hashscan}/transaction/${id}`,
  account: (id: string) => `${config.network.hashscan}/account/${id}`,
  contract: (id: string) => `${config.network.hashscan}/contract/${id}`,
  topic: (id: string) => `${config.network.hashscan}/topic/${id}`,
};

export const toUnits = (usdc: number) => BigInt(Math.round(usdc * 10 ** config.usdcDecimals));
