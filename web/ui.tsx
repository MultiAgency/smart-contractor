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

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The page frame: the mark, the docs links and the footer every page shares. */
export function Shell({ children }: { readonly children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-5">
        <a href="/" className="flex items-center gap-2 font-semibold tracking-tight whitespace-nowrap">
          <Mark />
          Smart Contractor
        </a>
        <nav className="flex items-center gap-4 text-sm whitespace-nowrap text-muted-foreground sm:gap-5">
          <a className="hover:text-foreground" href={config.links.readme}>README</a>
          <a className="hover:text-foreground" href="/link">Link GitHub</a>
        </nav>
      </header>
      {children}
      <footer className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 border-t border-border px-5 py-8 text-sm text-muted-foreground">
        <span>By <a className="hover:text-foreground" href="https://github.com/MultiAgency">MultiAgency</a></span>
        <a className="hover:text-foreground" href={config.links.readme}>Setup, architecture and economics</a>
        {config.hcsTopic === "" ? (
          <span>HCS topic: soon</span>
        ) : (
          <a className="hover:text-foreground" href={hashscan.topic(config.hcsTopic)}>HCS topic {config.hcsTopic}</a>
        )}
        <a className="hover:text-foreground" href="/llms.txt">llms.txt</a>
        <a className="hover:text-foreground" href={config.links.board}>Board</a>
      </footer>
    </div>
  );
}

function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 text-primary">
      <rect x="2" y="2" width="20" height="20" rx="6" fill="currentColor" />
      <path d="M7 12.5l3.2 3.2L17 8.8" fill="none" stroke="var(--color-primary-foreground)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const dot: Record<StepState["kind"], string> = {
  waiting: "border-border text-muted-foreground",
  ready: "border-primary text-primary",
  busy: "border-primary text-primary animate-pulse",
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
    <li className="relative flex gap-4 pb-8 last:pb-0" data-proto-id={`step-${n}`}>
      <span
        aria-label={`Step ${n}, ${stateName[state.kind]}`}
        className={`z-10 flex size-8 shrink-0 items-center justify-center rounded-full border-2 bg-background text-sm font-semibold ${dot[state.kind]}`}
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
            <span className="break-all font-mono text-primary underline underline-offset-2">{transaction.id}</span>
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
