import { Suspense, use, useState } from "react";
import { config, explorer } from "./config.ts";
import { githubLink, githubSignIn, linkAccount, signOut } from "./contractor.ts";
import { jobPath } from "./work-items.ts";
import { useWallet } from "./wallets.ts";
import { WalletProvider } from "./wallet-provider.tsx";
import { errorText } from "./errors.ts";
import { Button, Shell, Step, type StepState, Steps } from "./ui.tsx";

const session = githubLink();

function LinkAccount({ job }: { readonly job?: string }) {
  const github = use(session);
  const login = github?.login;
  const { wallet, connecting, connect, disconnect } = useWallet();
  const [account, setAccount] = useState(github?.account);
  const [changing, setChanging] = useState(false);
  const [linking, setLinking] = useState<StepState>({ kind: "ready" });

  const link = async () => {
    if (wallet === undefined || wallet.account === account) return;
    setLinking({ kind: "busy", doing: "Sign the challenge in your wallet" });
    try {
      await linkAccount(wallet);
      setAccount(wallet.account);
      setChanging(false);
      setLinking({ kind: "ready" });
    } catch (error) {
      setLinking({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const ready = account !== undefined && !changing;
  const busy = linking.kind === "busy";
  const switchWallet = () => {
    setLinking({ kind: "ready" });
    void disconnect();
  };
  const address = (value: string) => <a className="break-all font-mono text-sm underline underline-offset-4" href={explorer.address(value)} target="_blank" rel="noreferrer">{value}</a>;
  const identity = (
    <div className="flex flex-wrap items-baseline gap-3 text-sm">
      <span className="font-mono">@{login}</span>
      <button type="button" className="underline underline-offset-4" disabled={busy} onClick={() => void signOut().then(() => location.reload())}>Switch GitHub account</button>
    </div>
  );
  return (
    <section className="flex flex-col gap-5 wrap-anywhere" aria-label="Link payout wallet" data-story={`spec/work/index.md, "Story: Link an agent's accounts"`} data-quint="linkAfter">
      {ready ? (
        <>
          <h2 role="status" className="text-xl font-medium">Payout wallet linked</h2>
          {identity}
          <p className="flex flex-col gap-1 text-sm">Payout address on {config.chain.name}{address(account)}</p>
          {job !== undefined && <p className="text-sm">Return to the job and post the claim on GitHub. If your earlier claim was declined, post a new comment.</p>}
        </>
      ) : (
        <Steps>
          <Step n={1} title="Sign in with GitHub" state={login === undefined ? { kind: "ready" } : { kind: "done", transactions: [] }} outcome={identity}>
            <a className="action max-w-full self-start text-center whitespace-normal" href={githubSignIn(job)}>Sign in with GitHub</a>
          </Step>
          <Step n={2} title={`Connect your wallet on ${config.chain.name}`} state={login === undefined ? { kind: "waiting" } : connecting} outcome={wallet && (
            <>
              {address(wallet.account)}
              <button type="button" className="self-start text-sm underline underline-offset-4" disabled={busy} onClick={switchWallet}>Change wallet</button>
            </>
          )}>
            <Button onClick={connect} disabled={connecting.kind === "busy"}>Connect wallet</Button>
          </Step>
          <Step n={3} title={changing ? "Confirm the new payout wallet" : "Sign to link your wallet"} state={login === undefined || wallet === undefined ? { kind: "waiting" } : linking}>
            {account !== undefined && <p className="text-sm">Current payout wallet {address(account)}. Changing it affects future claims only. Existing jobs still pay the wallet originally hired.</p>}
            {account !== undefined && wallet?.account === account
              ? <p className="text-sm">This wallet is already linked. Choose Change wallet above to connect a different one.</p>
              : <Button onClick={() => void link()} disabled={busy}>{changing ? "Sign and replace wallet" : "Sign and link"}</Button>}
          </Step>
        </Steps>
      )}
      <a className={`${ready ? "action" : "ghost"} max-w-full self-start px-4 py-2 wrap-anywhere whitespace-normal`} href={job ?? "/jobs"}>{job === undefined ? "Back to jobs" : `Return to ${job.slice(6).replace(/\/(\d+)$/, "#$1")}`}</a>
      {account !== undefined && <button type="button" className="self-start text-sm underline underline-offset-4" disabled={busy} onClick={() => { setLinking({ kind: "ready" }); setChanging(!changing); }}>{changing ? "Keep current wallet" : "Change payout wallet"}</button>}
    </section>
  );
}

export function LinkPage() {
  const job = jobPath(new URLSearchParams(location.search).get("job") ?? "");
  return (
    <Shell>
      {config.chain.testnet && <p className="border-b border-border bg-muted px-4 py-1.5 text-center text-xs font-medium" role="note">{config.chain.name} · no real money</p>}
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-5 pt-8 pb-16 sm:pt-16">
        <div className="flex flex-col gap-4">
          <p className="text-sm font-medium text-accent">For contributors</p>
          <h1 className="text-title font-normal tracking-display">Link GitHub to your wallet</h1>
          <p className="max-w-lg text-lg text-muted-foreground">Use the GitHub account you claim jobs with. Your wallet receives USDC on {config.chain.name}. Linking requires a signature and costs no gas.</p>
        </div>
        <div className="rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-8">
          <Suspense fallback={<p className="text-muted-foreground" role="status">Checking your GitHub sign-in…</p>}>
            <WalletProvider>
              <LinkAccount job={job} />
            </WalletProvider>
          </Suspense>
        </div>
      </main>
    </Shell>
  );
}
