// spec/index.md, "Story: Fund a budget"; spec/index.md, "Story: Pay what is owed"; spec/index.md, "Story: Get back what is not spent"; spec/index.md, "Story: Trust the money"
import solc from "solc";

/** The escrow on Hedera testnet: USDC's token address, the JSON-RPC relay, and the release caps, in USDC's smallest unit. */
export const testnetEscrow = {
  usdc: "0x0000000000000000000000000000000000068cda",
  rpc: "https://testnet.hashio.io/api",
  chainId: 296,
  maxJobs: 3,
  maxReleasePerCall: 100_000_000n,
  maxReleasePerDay: 500_000_000n,
} as const;

/** What `solc` makes of one contract: its ABI and the bytecode that deploys it. */
export interface Compiled {
  readonly abi: readonly unknown[];
  readonly bytecode: string;
}

interface SolcOutput {
  readonly errors?: readonly { readonly severity: string; readonly formattedMessage: string }[];
  readonly contracts: Record<string, Record<string, { readonly abi: unknown[]; readonly evm: { readonly bytecode: { readonly object: string } } }>>;
}

/** Each contract in `sources` (file name to Solidity), compiled as the testnet spike was: Solidity 0.8.28 for Cancun, optimized. */
export const compile = (sources: Record<string, string>): Record<string, Compiled> => {
  const input = {
    language: "Solidity",
    sources: Object.fromEntries(Object.entries(sources).map(([name, content]) => [name, { content }])),
    settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input))) as SolcOutput;
  const errors = (output.errors ?? []).filter((error) => error.severity === "error");
  if (errors.length > 0) throw new Error(errors.map((error) => error.formattedMessage).join("\n"));
  return Object.fromEntries(
    Object.values(output.contracts).flatMap((file) => Object.entries(file).map(([name, contract]) => [name, { abi: contract.abi, bytecode: `0x${contract.evm.bytecode.object}` }])),
  );
};
