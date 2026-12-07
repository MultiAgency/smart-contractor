// spec/index.md, "Story: Trust the money"

export interface Chain {
  readonly name: string;
  readonly testnet: boolean;
  readonly rpc: string;
  readonly explorer: string;
  readonly usdc: { readonly address: string; readonly name: string; readonly version: string };
  readonly facilitator?: string;
}

export const DEFAULT_CHAIN = "eip155:84532";

export const CHAINS: Readonly<Record<string, Chain>> = {
  "eip155:84532": {
    name: "Base Sepolia",
    testnet: true,
    rpc: "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    usdc: { address: "0x036cbd53842c5426634e7929541ec2318f3dcf7e", name: "USDC", version: "2" },
    facilitator: "https://x402.org/facilitator",
  },
  "eip155:8453": {
    name: "Base",
    testnet: false,
    rpc: "https://mainnet.base.org",
    explorer: "https://basescan.org",
    usdc: { address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", name: "USD Coin", version: "2" },
  },
};
