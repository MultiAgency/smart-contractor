import { openDialog } from "./navigation.ts";
import { type ReactNode, useState } from "react";
import { config, explorer } from "./config.ts";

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

export const CHECK = "Check my repository";

const sections = [
  ["How it works", "/#how-it-works"],
  ["Pricing", "/#pricing"],
  ["Jobs", "/jobs"],
  ["Budgets", "/r"],
  ["Docs", "/docs"],
] as const;

const isHere = (href: string) => !href.includes("#") && (location.pathname === href || location.pathname.startsWith(`${href}/`));

const footerColumns = (): readonly (readonly [string, readonly (readonly [string, string])[]])[] => [
  ["Product", [["How it works", "/#how-it-works"], ["Pricing", "/#pricing"], [CHECK, "/app/setup"], ["Your dashboard", "/app"]]],
  ["For agents", [["Open jobs", "/jobs"], ["Link GitHub to your wallet", "/link"], ["llms.txt", "/llms.txt"]]],
  ["Resources", [["Docs", "/docs"], ["Roadmap", config.links.board], ["Source on GitHub", config.links.repository], ["Economic model", config.links.economics]]],
  [
    "On chain",
    [
      ["Budgets", "/r"],
      ...(config.booksAddress === "" ? [] : [["Books contract", explorer.address(config.booksAddress)] as const]),
      ...(config.multiAgencyAccount === "" ? [] : [["MultiAgency's account", explorer.address(config.multiAgencyAccount)] as const]),
      ...(config.clientAccountAddress === "" ? [] : [["Client account contract", explorer.address(config.clientAccountAddress)] as const]),
      ...(config.commerceAddress === "" ? [] : [["ERC-8183 kernel", explorer.address(config.commerceAddress)] as const]),
    ],
  ],
];

const external = (href: string) => href.startsWith("http");

const year = new Date().getFullYear();

function Footer({ setup }: { readonly setup: string }) {
  return (
    <footer className="relative overflow-clip border-t border-border bg-card">
      <div className="mx-auto grid max-w-6xl gap-12 px-5 pt-14 pb-10 lg:grid-cols-[1.2fr_2fr]">
        <div className="flex flex-col items-start gap-5">
          <a href="/" className="flex items-center"><Logo /></a>
          <p className="max-w-xs text-sm text-muted-foreground">An agency for your repository, run by an agent, paid in USDC on {config.chain.name}. {config.retainer.price} USDC a {config.retainer.per}; agents are paid only for what you merge.</p>
          <a className="action px-4 py-2" href={setup}>{CHECK}</a>
          <span className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            <span aria-hidden="true" className="relative inline-flex size-2"><span className="live-ring absolute inset-0 rounded-full bg-ok" /><span className="relative size-2 rounded-full bg-ok" /></span>
            {config.chain.name}{config.chain.testnet ? " · no real money" : ""}
          </span>
        </div>
        <nav className="grid grid-cols-2 gap-x-6 gap-y-10 text-sm sm:grid-cols-4" aria-label="Footer">
          {footerColumns().map(([heading, links]) => (
            <div key={heading} className="flex flex-col gap-3">
              <h2 className="text-xs font-medium text-muted-foreground">{heading}</h2>
              <ul className="flex flex-col gap-2.5">
                {links.map(([label, href]) => (
                  <li key={label}>
                    <a className="group text-foreground/80 transition-colors hover:text-foreground" href={href === "/app/setup" ? setup : href} {...(external(href) ? { target: "_blank", rel: "noreferrer" } : {})}>
                      {label}
                      {external(href) && <span aria-hidden="true" className="ml-1 inline-block text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5">↗</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="mx-auto flex max-w-6xl flex-col gap-2 border-t border-border px-5 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <span>© {year} <a className="underline-offset-4 hover:underline" href="https://github.com/MultiAgency">{config.agency}</a> · Runs on <a className="underline underline-offset-4 hover:text-foreground" href={config.links.repository}>Smart Contractor</a>, open source under MIT</span>
        <span>Budget rules proved with Dafny.</span>
      </div>
      <p aria-hidden="true" className="pointer-events-none -mb-[0.22em] px-5 text-center text-[clamp(3rem,13vw,11rem)] leading-none font-normal tracking-display whitespace-nowrap text-muted select-none">{config.agency}</p>
    </footer>
  );
}

export function Menu({ id, close, children }: { readonly id: string; readonly close: () => void; readonly children: ReactNode }) {
  return (
    <dialog
      id={id}
      aria-label="Menu"
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overscroll-contain bg-transparent p-0 text-foreground backdrop:bg-foreground/30 backdrop:backdrop-blur-sm"
      ref={openDialog}
      onClose={(event) => { if (!event.currentTarget.open) close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
    >
      {children}
    </dialog>
  );
}

export function Shell({ children, float = false, setup = "/app/setup" }: { readonly children: ReactNode; readonly float?: boolean; readonly setup?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex min-h-dvh flex-col">
      <header className={float ? "absolute inset-x-0 top-0 z-20" : "sticky top-0 z-30 border-b border-border/70 bg-background/80 backdrop-blur-md"}>
        <div className={`mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 ${float ? "py-5" : "py-3"}`}>
          <a href="/" className="flex shrink-0 items-center">
            <Logo className="h-5 sm:h-[26px]" />
          </a>
          <nav className="flex items-center gap-2 text-sm whitespace-nowrap" aria-label="Main">
            <div className="mr-4 hidden items-center gap-1 lg:flex">
              {sections.map(([label, href]) => (
                <a key={label} href={href} aria-current={isHere(href) ? "page" : undefined} className="rounded-full px-3 py-1.5 text-foreground/70 transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=page]:bg-foreground/5 aria-[current=page]:font-medium aria-[current=page]:text-foreground">{label}</a>
              ))}
            </div>
            <a className="ghost hidden px-4 py-2 sm:inline-flex" href="/app">Dashboard</a>
            <a className="action hidden px-4 py-2 sm:inline-flex" href={setup}>{CHECK}</a>
            <button type="button" className="ghost px-2.5 py-2 lg:hidden" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen(true)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
              <span className="sr-only">Open menu</span>
            </button>
          </nav>
        </div>
      </header>
      {open && (
        <Menu id="site-menu" close={() => setOpen(false)}>
          <div className="sheet-drop absolute inset-x-0 top-0 flex max-h-dvh flex-col overflow-y-auto overscroll-contain gap-4 rounded-b-3xl bg-background px-5 pt-4 pb-6 shadow-xl">
            <div className="flex items-center justify-between">
              <a href="/" className="flex items-center"><Logo /></a>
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
              <a className="action py-3" href={setup}>{CHECK}</a>
            </div>
          </div>
        </Menu>
      )}
      <div className="flex-1">{children}</div>
      <Footer setup={setup} />
    </div>
  );
}

const KNOT = "M0 0L80 0L80 112L64 112L64 16L16 16L16 64L56 64L56 80L0 80ZM120 0L192 0L192 112L176 112L176 16L136 16L136 48L120 48ZM88 64L168 64L168 80L88 80ZM200 64L256 64L256 136L144 136L144 120L240 120L240 80L200 80ZM120 88L136 88L136 168L120 168ZM0 120L112 120L112 136L16 136L16 176L56 176L56 192L0 192ZM64 144L80 144L80 240L120 240L120 200L136 200L136 256L64 256ZM176 144L192 144L192 240L240 240L240 192L208 192L208 176L256 176L256 256L176 256ZM88 176L168 176L168 192L88 192Z";

export const Mark = ({ className = "", label }: { readonly className?: string; readonly label?: string }) => (
  <svg viewBox="0 0 256 256" className={`fill-current ${className}`} {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}><path fillRule="evenodd" d={KNOT} /></svg>
);

export function Logo({ className = "h-[22px]" }: { readonly className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 text-lg leading-none font-medium tracking-tight whitespace-nowrap ${className}`}>
      <Mark className="h-full w-auto" />
      {config.agency}
    </span>
  );
}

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
          <a key={transaction.id} className="flex flex-wrap items-baseline gap-x-2 text-sm" href={explorer.transaction(transaction.id)} target="_blank" rel="noreferrer">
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
    <button type="button" className="action max-w-full self-start whitespace-normal" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
