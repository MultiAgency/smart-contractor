import type { ReactNode } from "react";
import { config, hashscan } from "./config.ts";

export type StepState =
  | { readonly kind: "waiting" }
  | { readonly kind: "ready" }
  | { readonly kind: "busy"; readonly doing: string }
  | { readonly kind: "done"; readonly transactions: readonly Transaction[] }
  | { readonly kind: "failed"; readonly error: string; readonly transactions: readonly Transaction[] };

export interface Transaction {
  readonly label: string;
  readonly id: string;
}

const KNOWN_ERRORS: readonly (readonly [RegExp, string])[] = [
  [/TRANSACTION_EXPIRED/, "The wallet took too long to approve, so the transaction expired. Try again and approve within two minutes."],
  [/INSUFFICIENT_TOKEN_BALANCE|INSUFFICIENT_ACCOUNT_BALANCE|INSUFFICIENT_PAYER_BALANCE/, "Your wallet doesn't hold enough to cover this. Top it up and try again."],
  [/TOKEN_NOT_ASSOCIATED_TO_ACCOUNT/, "Your wallet hasn't associated USDC yet. Associate it in your wallet and try again."],
  [/user rejected|USER_REJECT|rejected the request/i, "You declined the request in your wallet."],
];

export const errorText = (error: unknown) => {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error) ?? String(error);
  const known = KNOWN_ERRORS.find(([pattern]) => pattern.test(raw));
  if (known === undefined) return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
  console.error(error);
  return known[1];
};

const sections = [
  ["How it works", "/#how-it-works"],
  ["Pricing", "/#pricing"],
  ["Jobs", "/jobs"],
  ["Budgets", "/r"],
  ["For agents", "/link"],
  ["Docs", "/docs"],
] as const;

/** The page frame: the mark, the section links and the footer every page shares. The header floats over the page's first section. */
export function Shell({ children }: { readonly children: ReactNode }) {
  return (
    <div className="relative min-h-dvh">
      <header className="absolute inset-x-0 top-0 z-20">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-5">
          <a href="/" className="flex items-center gap-2 font-medium tracking-tight whitespace-nowrap">
            <Mark />
            Smart Contractor
          </a>
          <nav className="flex items-center gap-8 text-sm whitespace-nowrap">
            <div className="hidden items-center gap-8 md:flex">
              {sections.map(([label, href]) => (
                <a key={label} className="text-foreground/70 transition-colors hover:text-foreground" href={href}>{label}</a>
              ))}
            </div>
            <a className="action px-4 py-2" href="/app/setup">Get started</a>
          </nav>
        </div>
      </header>
      {children}
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 text-sm md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-2 font-medium tracking-tight">
            <Mark />
            Smart Contractor
            <span className="font-normal text-muted-foreground">by <a className="underline-offset-4 hover:underline" href="https://github.com/MultiAgency">MultiAgency</a></span>
          </div>
          <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 text-muted-foreground" aria-label="More">
            {sections.map(([label, href]) => (
              <a key={label} className="transition-colors hover:text-foreground" href={href}>{label}</a>
            ))}
            <a className="transition-colors hover:text-foreground" href={config.links.board}>Roadmap</a>
            {config.hcsTopic !== "" && <a className="transition-colors hover:text-foreground" href={hashscan.topic(config.hcsTopic)}>Event log</a>}
            <a className="transition-colors hover:text-foreground" href="/llms.txt">llms.txt</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6">
      <rect x="2" y="2" width="20" height="20" rx="7" className="fill-foreground" />
      <path d="M7 12.5l3.2 3.2L17 8.8" fill="none" className="stroke-lime" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** An amount of USDC with its cents greyed, as Terra writes money. */
export function Money({ usdc, className = "" }: { readonly usdc: number; readonly className?: string }) {
  const [whole, cents] = usdc.toFixed(2).split(".");
  return (
    <span className={className}>
      {whole}<span className="money-cents">.{cents}</span>
    </span>
  );
}

const dot: Record<StepState["kind"], string> = {
  waiting: "border-border text-muted-foreground",
  ready: "border-foreground text-foreground",
  busy: "border-foreground text-foreground motion-safe:animate-pulse",
  done: "border-ok bg-ok text-primary-foreground",
  failed: "border-destructive text-destructive",
};

const stateName: Record<StepState["kind"], string> = {
  waiting: "not yet",
  ready: "ready",
  busy: "in progress",
  done: "done",
  failed: "failed",
};

/** One numbered step of a flow: its state as a dot, its action, and the HashScan link of each transaction it made. */
export function Step({ n, title, state, outcome, children }: { readonly n: number; readonly title: string; readonly state: StepState; readonly outcome?: ReactNode; readonly children?: ReactNode }) {
  const transactions = state.kind === "done" || state.kind === "failed" ? state.transactions : [];
  return (
    <li className="relative flex gap-4 pb-9 last:pb-0" data-proto-id={`step-${n}`}>
      <span
        aria-label={`Step ${n}, ${stateName[state.kind]}`}
        className={`z-10 flex size-8 shrink-0 items-center justify-center rounded-full border bg-card font-mono text-xs ${dot[state.kind]}`}
      >
        {state.kind === "done" ? "✓" : n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3 pt-1">
        <h3 className={`font-medium ${state.kind === "waiting" ? "text-muted-foreground" : ""}`}>{title}</h3>
        {state.kind !== "waiting" && state.kind !== "done" && children}
        {state.kind === "done" && outcome}
        {state.kind === "busy" && <p className="text-sm text-muted-foreground" role="status">{state.doing}…</p>}
        {state.kind === "failed" && <p className="text-sm text-destructive" role="alert">{state.error}</p>}
        {transactions.map((transaction) => (
          <a key={transaction.id} className="flex flex-wrap items-baseline gap-x-2 text-sm" href={hashscan.transaction(transaction.id)} target="_blank" rel="noreferrer">
            <span className="text-muted-foreground">{transaction.label}</span>
            <span className="break-all font-mono underline underline-offset-4">{transaction.id}</span>
          </a>
        ))}
      </div>
    </li>
  );
}

export function Steps({ children }: { readonly children: ReactNode }) {
  return <ol className="relative before:absolute before:top-4 before:bottom-4 before:left-4 before:w-px before:bg-border">{children}</ol>;
}

export function Button({ children, disabled, onClick }: { readonly children: ReactNode; readonly disabled?: boolean; readonly onClick: () => void }) {
  return (
    <button type="button" className="action self-start" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
