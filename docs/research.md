# Research

Checked on 2026-12-03.

## Almost nobody sells to agents over x402 on Hedera

- **agentic.market:** 4 of 4,966 services accept Hedera, all alongside Base. The only crypto data among them is a
  $0.001 Bitcoin price with no recorded payers.
- **Blocky402's discovery list:** 4 testnet resources, all demos or `localhost`, and 2 mainnet, both an ID minter.
- **HOL Registry Broker**, Hedera's agent directory: 248 agents, the market-data ones mostly testnet or `localhost`
  leftovers. The closest to us: **Hive**, from an earlier Hedera hackathon, an orchestrator that hires specialist
  agents in HBAR (testnet, last seen March); and **supership**, an x402 procurement layer on Base that scores sellers
  by adoption, not by whether their answers are right.
- **Hackathon teams:** agentpay-hedera runs an x402 `/quote` service on Hedera testnet at 0.01 HBAR, and Mimir's
  council sells a forecast signal over x402 on Hedera.

## Price sources

| Source | Status |
|---|---|
| SaucerSwap `/tokens` | Works without a key. HBAR $0.05184 |
| CoinGecko `/simple/price` | Works without a key; rate-limited. HBAR $0.051833 |
| SaucerSwap QuoterV2 (`0.0.3949424`), simulated | Public mirror nodes answer HTTP 429; needs a provider such as QuickNode's free tier |
| Mirror node `/network/exchangerate` | HBAR only, $0.05104: the network's hourly fee rate, about 1.5% below the market |

## Building on it

- `@x402/hedera` 2.33.0 depends on `@hiero-ledger/sdk`. In a local Worker (wrangler 4.170, `nodejs_compat`) the SDK
  loads, the server scheme constructs, and a testnet node answers. Not yet tried on Cloudflare's deployed runtime.
- Blocky402 supports `hedera:testnet` (fee payer `0.0.7162784`) and `hedera:mainnet` (`0.0.10571514`).
- USDC is `0.0.429274` on testnet and `0.0.456858` on mainnet, 6 decimals; HBAR is `0.0.0`.

## Demand

- **Hedera:** a sample of 3,000 mainnet transactions was mostly automated transfers, the network's own health pings
  and arbitrage bots on SaucerSwap. Published figures: about $27m in stablecoins, and SaucerSwap about 97% of DEX
  activity.
- **agentic.market:** real demand (5 or more payers on an endpoint) is 1.4% of endpoints, and crypto data draws 40%
  of it. One seller already charges for a BTC price "billed only if three exchanges agree" (api.teppi.xyz, 31 payers).

## What this means

- Comparing free sources is exactly the "charge only if they agree" check, and costs almost nothing.
- Hedera's Smartest DeFi Agent prize rewards agents that pay for their own data over x402, and there is no one on
  Hedera to pay. Those teams are the first buyers, and their payments are the outside revenue Most Profitable Agent
  rewards.
- An orchestrator that hires agents on Hedera has been built before (Hive). What is new: paying agents only when their
  answers agree, with outside revenue and public books.
