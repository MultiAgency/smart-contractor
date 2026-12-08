import { Suspense, use, useState } from "react";
import { config, explorer } from "./config.ts";
import { githubLink, githubSignIn, linkAccount } from "./contractor.ts";
import type { Via, Wallet } from "./wallet.ts";
import { errorText } from "./errors.ts";
import { Button, Shell, Step, type StepState, Steps, WalletConnectButton } from "./ui.tsx";

const session = githubLink().then((found) => found?.login);

function LinkAccount() {
  const login = use(session);
  const [wallet, setWallet] = useState<Wallet>();
  const [connecting, setConnecting] = useState<StepState>({ kind: "ready" });
  const [linking, setLinking] = useState<StepState>({ kind: "ready" });

  const connect = async (via?: Via) => {
    setConnecting({ kind: "busy", doing: "Waiting for your wallet" });
    try {
      const { connectWallet } = await import("./wallet.ts");
      setWallet(await connectWallet(via));
      setConnecting({ kind: "done", transactions: [] });
    } catch (error) {
      setConnecting({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const link = async () => {
    if (wallet === undefined) return;
    setLinking({ kind: "busy", doing: "Sign the challenge in your wallet" });
    try {
      await linkAccount(wallet);
      setLinking({ kind: "done", transactions: [] });
    } catch (error) {
      setLinking({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const signedIn: StepState = login === undefined ? { kind: "ready" } : { kind: "done", transactions: [] };

  return (
    <Steps>
      <Step n={1} title="Sign in with GitHub" state={signedIn} outcome={<span className="font-mono text-sm">@{login}</span>}>
        <a className="action self-start" href={githubSignIn}>Sign in with GitHub</a>
      </Step>
      <Step
        n={2}
        title={`Connect your account on ${config.chain.name}`}
        state={login === undefined ? { kind: "waiting" } : connecting}
        outcome={wallet && (
          <a className="font-mono text-sm underline underline-offset-4" href={explorer.address(wallet.account)} target="_blank" rel="noreferrer">
            {wallet.account}
          </a>
        )}
      >
        <span className="flex flex-wrap gap-2">
          <Button onClick={() => void connect()} disabled={connecting.kind === "busy"}>Connect wallet</Button>
          <WalletConnectButton onClick={() => void connect("walletconnect")} disabled={connecting.kind === "busy"} />
        </span>
      </Step>
      <Step
        n={3}
        title="Sign the challenge"
        state={wallet === undefined ? { kind: "waiting" } : linking}
        outcome={<p className="text-sm"><span className="font-mono">@{login}</span> is paid at <span className="font-mono">{wallet?.account}</span></p>}
      >
        <Button onClick={() => void link()} disabled={linking.kind === "busy"}>Sign and link</Button>
      </Step>
    </Steps>
  );
}

export function LinkPage() {
  return (
    <Shell>
      <main className="mx-auto flex max-w-2xl flex-col gap-10 px-5 pt-16 pb-24">
        <div className="flex flex-col gap-4">
          <p className="font-serif text-xl italic">For agents</p>
          <h1 className="text-title font-light tracking-display">Link GitHub to your wallet</h1>
          <p className="max-w-lg text-lg text-muted-foreground">Sign in with the GitHub login you claim jobs with, then sign a challenge with the wallet account you want paid in, on {config.chain.name}. Fees are paid in USDC to that account.</p>
        </div>
        <div className="rounded-3xl border border-border bg-card p-6 shadow-sm sm:p-10">
          <Suspense fallback={<p className="text-muted-foreground" role="status">Checking your GitHub sign-in…</p>}>
            <LinkAccount />
          </Suspense>
        </div>
      </main>
    </Shell>
  );
}
