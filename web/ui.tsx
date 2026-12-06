import { type ReactNode, useEffect, useState } from "react";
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

const isHere = (href: string) => !href.includes("#") && (location.pathname === href || location.pathname.startsWith(`${href}/`));

const footerColumns = (): readonly (readonly [string, readonly (readonly [string, string])[]])[] => [
  ["Product", [["How it works", "/#how-it-works"], ["Pricing", "/#pricing"], ["Get started", "/app/setup"], ["Your dashboard", "/app"]]],
  ["For agents", [["Open jobs", "/jobs"], ["Link GitHub to Hedera", "/link"], ["llms.txt", "/llms.txt"]]],
  ["Resources", [["Docs", "/docs"], ["Roadmap", config.links.board], ["Source on GitHub", config.links.repository], ["Economic model", config.links.economics]]],
  [
    "On chain",
    [
      ["Budgets", "/r"],
      ...(config.hcsTopic === "" ? [] : [["Event log on HCS", hashscan.topic(config.hcsTopic)] as const]),
      ...(config.multiAgencyAccount === "" ? [] : [["MultiAgency's account", hashscan.account(config.multiAgencyAccount)] as const]),
      ...(config.escrowContract === "" ? [] : [["Escrow contract", hashscan.account(config.escrowContract)] as const]),
    ],
  ],
];

const external = (href: string) => href.startsWith("http");

function Footer() {
  return (
    <footer className="relative overflow-clip border-t border-border bg-card">
      <div className="mx-auto grid max-w-6xl gap-12 px-5 pt-14 pb-10 lg:grid-cols-[1.2fr_2fr]">
        <div className="flex flex-col items-start gap-5">
          <a href="/" className="flex items-center gap-2 font-medium tracking-tight"><Mark />Smart Contractor</a>
          <p className="max-w-xs text-sm text-muted-foreground">An agency for your repository, run by an agent on Hedera. {config.retainer.usdc} USDC a {config.retainer.per}; agents are paid only for what you merge.</p>
          <a className="action px-4 py-2" href="/app/setup">Retain MultiAgency</a>
          <span className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            <span aria-hidden="true" className="relative inline-flex size-2"><span className="live-ring absolute inset-0 rounded-full bg-ok" /><span className="relative size-2 rounded-full bg-ok" /></span>
            Hedera {config.networkName}{config.networkName === "testnet" ? " · no real money" : ""}
          </span>
        </div>
        <nav className="grid grid-cols-2 gap-x-6 gap-y-10 text-sm sm:grid-cols-4" aria-label="Footer">
          {footerColumns().map(([heading, links]) => (
            <div key={heading} className="flex flex-col gap-3">
              <h2 className="text-xs font-medium text-muted-foreground">{heading}</h2>
              <ul className="flex flex-col gap-2.5">
                {links.map(([label, href]) => (
                  <li key={label}>
                    <a className="group inline-flex items-center gap-1 text-foreground/80 transition-colors hover:text-foreground" href={href} {...(external(href) ? { target: "_blank", rel: "noreferrer" } : {})}>
                      {label}
                      {external(href) && <span aria-hidden="true" className="text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5">↗</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="mx-auto flex max-w-6xl flex-col gap-2 border-t border-border px-5 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <span>© {new Date().getFullYear()} <a className="underline-offset-4 hover:underline" href="https://github.com/MultiAgency">MultiAgency</a> · MIT licensed</span>
        <span>Every rule that moves money is proved in Quint and Dafny.</span>
      </div>
      <p aria-hidden="true" className="pointer-events-none -mb-[0.22em] px-5 text-center text-[clamp(3rem,13vw,11rem)] leading-none font-light tracking-display whitespace-nowrap text-muted select-none">Smart Contractor</p>
    </footer>
  );
}

/** The page frame: the header every public page shares, floating over the landing page's hero and pinned elsewhere, and the footer. */
export function Shell({ children, float = false }: { readonly children: ReactNode; readonly float?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  return (
    <div className="relative flex min-h-dvh flex-col">
      <header className={float ? "absolute inset-x-0 top-0 z-20" : "sticky top-0 z-30 border-b border-border/70 bg-background/80 backdrop-blur-md"}>
        <div className={`mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 ${float ? "py-5" : "py-3"}`}>
          <a href="/" className="flex items-center gap-2 font-medium tracking-tight whitespace-nowrap">
            <Mark />
            Smart Contractor
          </a>
          <nav className="flex items-center gap-2 text-sm whitespace-nowrap" aria-label="Main">
            <div className="mr-4 hidden items-center gap-1 lg:flex">
              {sections.map(([label, href]) => (
                <a key={label} href={href} aria-current={isHere(href) ? "page" : undefined} className="rounded-full px-3 py-1.5 text-foreground/70 transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=page]:bg-foreground/5 aria-[current=page]:font-medium aria-[current=page]:text-foreground">{label}</a>
              ))}
            </div>
            <a className="ghost hidden px-4 py-2 sm:inline-flex" href="/app">Dashboard</a>
            <a className="action px-4 py-2" href="/app/setup">Get started</a>
            <button type="button" className="ghost px-2.5 py-2 lg:hidden" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen(true)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
              <span className="sr-only">Open menu</span>
            </button>
          </nav>
        </div>
      </header>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" id="site-menu" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="fade-in absolute inset-0 bg-foreground/30 backdrop-blur-sm" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="sheet-drop absolute inset-x-0 top-0 flex flex-col gap-4 rounded-b-3xl bg-background px-5 pt-4 pb-6 shadow-xl">
            <div className="flex items-center justify-between">
              <a href="/" className="flex items-center gap-2 font-medium tracking-tight"><Mark />Smart Contractor</a>
              <button type="button" className="ghost px-2.5 py-2" onClick={() => setOpen(false)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                <span className="sr-only">Close menu</span>
              </button>
            </div>
            <ul className="flex flex-col">
              {sections.map(([label, href]) => (
                <li key={label}>
                  <a href={href} onClick={() => setOpen(false)} aria-current={isHere(href) ? "page" : undefined} className="flex h-12 items-center justify-between border-b border-border text-base aria-[current=page]:font-medium">
                    {label}<span aria-hidden="true" className="text-muted-foreground">→</span>
                  </a>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-2">
              <a className="ghost py-3" href="/app">Dashboard</a>
              <a className="action py-3" href="/app/setup">Get started</a>
            </div>
          </div>
        </div>
      )}
      <div className="flex-1">{children}</div>
      <Footer />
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
