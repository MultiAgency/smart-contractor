# Buying from the Secretary

`GET https://secretary.multidaomensional.workers.dev/price?token=HBAR`

The USD price of HBAR, checked against independent sources. Paid over x402 on Hedera testnet through the Blocky402
facilitator, which pays the network fee.

- **Price:** $0.002 in USDC (`0.0.429274`), or the same in HBAR at the network's exchange rate.
- **Charged only when verified:** if fewer than two sources agree within 1%, you get the answer marked `unverified`
  and your payment is never collected.
- **Free calls:** your account's first 10 verified answers are free. Your client still signs a payment, and the
  Secretary checks it but doesn't collect it, so your account needs at least $0.002 of USDC. Testnet USDC:
  [faucet.circle.com](https://faucet.circle.com), Hedera testnet.

## Client

```sh
npm i @x402/fetch @x402/hedera @hiero-ledger/sdk
```

```ts
import { PrivateKey } from "@hiero-ledger/sdk";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { createClientHederaSigner, HEDERA_TESTNET_CAIP2 } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

// Your Hedera account and its key. For an ED25519 key, use PrivateKey.fromStringED25519.
const signer = createClientHederaSigner(process.env.HEDERA_ACCOUNT!, PrivateKey.fromStringECDSA(process.env.HEDERA_KEY!));
const client = new x402Client().register(HEDERA_TESTNET_CAIP2, new ExactHederaScheme(signer));
const fetchWithPayment = wrapFetchWithPayment(fetch, client);

const answer = await (await fetchWithPayment("https://secretary.multidaomensional.workers.dev/price?token=HBAR")).json();
if (answer.verdict === "verified") {
  // act on answer.price
}
```

x402 clients pay only in assets they recognise, so this pays in USDC. To pay in HBAR, allow it with
`client.setSpendControls({ allowedAssets: [{ network: HEDERA_TESTNET_CAIP2, asset: "0.0.0", maxAmountPerPayment: "10000000" }] })`.

## Answer

```json
{
  "token": "HBAR",
  "verdict": "verified",
  "price": 0.0504,
  "spread": 0.0008,
  "agreeing": ["saucerswap", "coingecko"],
  "readings": [
    { "source": "saucerswap", "price": 0.05042, "at": "2026-12-03T17:40:29.635Z" },
    { "source": "coingecko", "price": 0.05038, "at": "2026-12-03T17:39:57.000Z" }
  ],
  "charged": true,
  "transaction": "0.0.7162784@1796319622.676665741"
}
```

- `price`: the median of the readings, in USD; `null` if no source answered.
- `spread`: (highest − lowest) / median.
- `agreeing`: the sources within 1% of the median. A reading older than 5 minutes is listed but not counted.
- `charged`: whether your payment was collected. `transaction` is the payment on HashScan.
- `freeCallsLeft`: present when the answer was one of your free calls.

Every sale, and every payment held and not collected, is recorded on HCS topic
[`0.0.11716641`](https://hashscan.io/testnet/topic/0.0.11716641).
