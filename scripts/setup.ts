// Creates what the Secretary needs once per network: its ledger topic and, on testnet, a buyer to test it with.
// Idempotent: skips what already exists. Prints what to put in wrangler.jsonc; writes the buyer's key to .buyer.vars,
// apart from the Worker's own secrets in .dev.vars.
import { appendFileSync } from "node:fs";
import { AccountCreateTransaction, Hbar, PrivateKey, TopicCreateTransaction } from "@hiero-ledger/sdk";
import { network, secretary, vars } from "./hedera.ts";

const client = secretary();
const operatorKey = client.operatorPublicKey!;

try {
  if (vars.LEDGER_TOPIC) {
    console.log(`Ledger topic: ${vars.LEDGER_TOPIC}`);
  } else {
    // No admin key, so nobody can change or delete the books; only the Secretary's key can write to them.
    const receipt = await (
      await new TopicCreateTransaction().setTopicMemo("Secretary books").setSubmitKey(operatorKey).execute(client)
    ).getReceipt(client);
    console.log(`Ledger topic created: ${receipt.topicId}. Set LEDGER_TOPIC to it in wrangler.jsonc.`);
  }

  if (network !== "hedera:testnet") {
    console.log("No test buyer off testnet.");
  } else if (process.env.BUYER_ACCOUNT) {
    console.log(`Test buyer: ${process.env.BUYER_ACCOUNT}`);
  } else {
    const key = PrivateKey.generateECDSA();
    const receipt = await (
      await new AccountCreateTransaction()
        .setECDSAKeyWithAlias(key)
        .setInitialBalance(new Hbar(2))
        .setMaxAutomaticTokenAssociations(-1)
        .execute(client)
    ).getReceipt(client);
    appendFileSync(new URL("../.buyer.vars", import.meta.url).pathname, `BUYER_ACCOUNT=${receipt.accountId}\nBUYER_KEY=${key.toStringRaw()}\n`);
    console.log(`Test buyer created: ${receipt.accountId}, with 2 HBAR from the Secretary. Its key is in .buyer.vars.`);
  }
} finally {
  client.close();
}
