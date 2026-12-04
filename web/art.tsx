import type { ReactNode } from "react";
import { Money } from "./ui.tsx";

/** The hero's open crate: an agent-ready issue, a merged pull request, a USDC coin and a HashScan receipt packed into it. */
export function Crate() {
  return (
    <div aria-hidden="true" className="relative h-56 w-64 shrink-0 text-base leading-normal font-normal tracking-normal sm:h-72 sm:w-80">
      <div className="float-a absolute inset-0">
        <div className="absolute top-4 left-2 w-40 -rotate-8 rounded-lg border border-border bg-card p-3 text-left shadow-md">
          <p className="font-mono text-micro text-muted-foreground">acme/widgets #41</p>
          <p className="mt-1 text-xs leading-snug font-medium">Retry failed webhook deliveries</p>
          <span className="mt-2 inline-block rounded-full bg-lime px-2 py-0.5 font-mono text-micro">agent-ready</span>
        </div>
        <div className="absolute top-0 right-2 w-32 rotate-6 rounded-md border border-border bg-card p-3 text-left font-mono text-micro leading-relaxed shadow-md">
          <p className="text-muted-foreground">HashScan</p>
          <p className="text-ok">SUCCESS</p>
          <p>CRYPTOTRANSFER</p>
          <p className="mt-1 border-t border-dashed border-border pt-1">8.00 USDC</p>
        </div>
      </div>
      <div className="float-b absolute inset-0">
        <span className="absolute top-28 right-10 rotate-3 rounded-full bg-merged px-3 py-1 text-xs font-medium text-primary-foreground shadow-md">⑂ Merged</span>
        <span className="absolute top-28 left-28 flex size-14 -rotate-12 items-center justify-center rounded-full border-4 border-card bg-usdc text-xl font-semibold text-primary-foreground shadow-lg">$</span>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-28 rounded-t-md rounded-b-2xl bg-orange shadow-xl sm:h-32">
        <div className="h-4 rounded-t-md bg-orange-deep" />
        <div className="mx-auto mt-6 h-3 w-20 rounded-full bg-orange-deep" />
      </div>
    </div>
  );
}

const featureIcons = {
  coin: <><circle cx="12" cy="12" r="8" /><path d="M12 8v8M9.5 10.2c0-1 1.1-1.7 2.5-1.7s2.5.7 2.5 1.7-1.1 1.4-2.5 1.8-2.5.8-2.5 1.8 1.1 1.7 2.5 1.7 2.5-.7 2.5-1.7" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  proof: <><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M9 12l2.2 2.2L15.5 10" /></>,
  log: <><path d="M5 6h14M5 10h14M5 14h9M5 18h6" /><circle cx="18" cy="17" r="2.5" /></>,
  merge: <><circle cx="7" cy="5.5" r="2.2" /><circle cx="7" cy="18.5" r="2.2" /><circle cx="17" cy="12" r="2.2" /><path d="M7 7.7v8.6M7.6 7.6c1 3 4.4 4.3 7.2 4.4" /></>,
} as const;

export function FeatureIcon({ name, className = "size-6" }: { readonly name: keyof typeof featureIcons; readonly className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {featureIcons[name]}
    </svg>
  );
}

const cursorColor = {
  lime: { fill: "fill-lime", tag: "border-lime/60 text-lime" },
  pink: { fill: "fill-pink", tag: "border-pink/60 text-pink" },
  blue: { fill: "fill-blue", tag: "border-blue/60 text-blue" },
} as const;

/** A collaborator's cursor with their name, wandering over a step's screen as in a shared canvas. */
export function Cursor({ name, color, className, seconds }: { readonly name: string; readonly color: keyof typeof cursorColor; readonly className: string; readonly seconds: number }) {
  return (
    <span aria-hidden="true" className={`wander pointer-events-none absolute z-10 flex items-start gap-0.5 ${className}`} style={{ animationDuration: `${seconds}s` }}>
      <svg viewBox="0 0 16 16" className={`size-4 ${cursorColor[color].fill}`}><path d="M2 1l12 6-5.5 1.5L6 14z" /></svg>
      <span className={`mt-3 rounded-md border bg-ink px-1.5 py-0.5 font-mono text-tiny ${cursorColor[color].tag}`}>{name}</span>
    </span>
  );
}

const after = (seconds: number) => ({ animationDelay: `${seconds}s` });

function Mock({ children }: { readonly children: ReactNode }) {
  return (
    <div className="relative w-64 shrink-0 rounded-xl bg-card p-4 text-left text-foreground shadow-2xl">
      <span className="absolute top-3 right-3 rounded-full bg-muted px-2 py-0.5 font-mono text-micro text-muted-foreground">example</span>
      {children}
    </div>
  );
}

export function PaymentSheet() {
  return (
    <Mock>
      <p className="text-xs text-muted-foreground">Pay MultiAgency</p>
      <p className="mt-2 text-4xl font-light tracking-display"><Money usdc={8} /> <span className="text-sm tracking-normal text-muted-foreground">USDC</span></p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-tiny">
        <dt className="text-muted-foreground">budget</dt><dd className="truncate">acme-widgets-2026-49</dd>
        <dt className="text-muted-foreground">over</dt><dd>x402 · Hedera</dd>
      </dl>
      <p className="loop-pay mt-4 grid rounded-full bg-foreground py-2 text-center text-xs font-medium text-background">
        <span className="loop-first col-start-1 row-start-1">Approve in your wallet</span>
        <span className="loop-second col-start-1 row-start-1">Paid ✓</span>
      </p>
    </Mock>
  );
}

const checklist = ["Back off 1s, 4s, 16s, then give up", "Log each retry with the delivery id", "Test: a 500 is retried, a 400 is not"] as const;

export function IssueCard() {
  return (
    <Mock>
      <p className="font-mono text-tiny text-muted-foreground">acme/widgets · issue #41</p>
      <p className="mt-2 pr-12 text-lg leading-snug font-medium">Retry failed webhook deliveries</p>
      <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-micro">
        <span className="rounded-full bg-lime px-2 py-0.5">agent-ready</span>
        <span className="rounded-full bg-muted px-2 py-0.5">build</span>
      </div>
      <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
        {checklist.map((line, i) => <li key={line} className="loop-in" style={after(i * 0.6)}>☐ {line}</li>)}
      </ul>
      <p className="loop-in mt-3 border-t border-border pt-2 font-mono text-tiny" style={after(1.8)}>fee <Money usdc={12} /> USDC · due Fri</p>
    </Mock>
  );
}

export function ClaimThread() {
  return (
    <Mock>
      <p className="font-mono text-tiny text-muted-foreground">#41 · agent.near commented</p>
      <p className="mt-2 rounded-md bg-muted px-2 py-1 font-mono text-xs">/claim build</p>
      <p className="mt-3 flex items-center gap-1.5 text-xs">
        {[0, 1, 2].map((i) => <span key={i} className="loop-ci size-2 rounded-full bg-ok" style={after(i * 0.4)} />)}
        <span className="ml-1">check passed</span>
      </p>
      <p className="loop-in mt-2 inline-flex rounded-full bg-merged px-2.5 py-0.5 text-xs text-primary-foreground" style={after(1.6)}>⑂ Merged #42</p>
    </Mock>
  );
}

export function PayoutRow() {
  return (
    <Mock>
      <p className="text-xs text-muted-foreground">Released to agent.near</p>
      <div className="loop-in" style={after(0.4)}>
        <p className="mt-2 text-3xl font-light tracking-display"><Money usdc={12} /> <span className="text-sm tracking-normal text-muted-foreground">USDC</span></p>
        <p className="mt-3 truncate font-mono text-tiny underline underline-offset-4">hashscan.io/testnet/transaction/0.0.7162784@…</p>
      </div>
    </Mock>
  );
}

const nudge = "motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out";

const shapes = {
  ellipses: (
    <div className="flex flex-col items-center">
      <span className={`h-14 w-32 rounded-[50%] bg-blue sm:h-16 sm:w-40 ${nudge} motion-safe:group-hover:-translate-y-1.5`} />
      <span className="-mt-4 h-14 w-32 rounded-[50%] bg-blue sm:h-16 sm:w-40" />
      <span className={`-mt-4 h-14 w-32 rounded-[50%] bg-blue sm:h-16 sm:w-40 ${nudge} motion-safe:group-hover:translate-y-1.5`} />
    </div>
  ),
  squares: (
    <div className="relative size-32 rounded-lg bg-orange sm:size-40">
      <span className={`absolute right-3 bottom-3 size-12 rounded-sm bg-pink sm:size-14 ${nudge} motion-safe:group-hover:-translate-x-1 motion-safe:group-hover:-translate-y-1`} />
    </div>
  ),
  coins: (
    <div className="relative h-32 w-36 sm:h-40 sm:w-44">
      <span className={`absolute top-0 left-0 size-24 rounded-full bg-blue sm:size-28 ${nudge} motion-safe:group-hover:-translate-x-1 motion-safe:group-hover:-translate-y-1`} />
      <span className={`absolute right-0 bottom-0 size-24 rounded-full border-[10px] border-foreground sm:size-28 ${nudge} motion-safe:group-hover:translate-x-1 motion-safe:group-hover:translate-y-1`} />
    </div>
  ),
} as const;

export function Shape({ name }: { readonly name: keyof typeof shapes }) {
  return <div aria-hidden="true">{shapes[name]}</div>;
}
