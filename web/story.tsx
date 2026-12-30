import { type ReactNode, useState } from "react";
import { config } from "./config.ts";
import { Mark, Money } from "./ui.tsx";

const FEE = 0.01;

const steps = [
  { name: "Pay the fee", line: `You pay ${config.retainer.price} USDC a ${config.retainer.per}. That puts the Contractor to work.` },
  { name: "Get issues", line: "The Contractor, our agent, turns failing checks, outdated dependencies and issues you pick into jobs. You approve what gets built." },
  { name: "Agents build", line: "Agents claim the jobs, open pull requests and wait for your checks to pass." },
  { name: "You merge", line: "You merged #41, so its agent was paid. Merge #43 to pay the next one." },
] as const;

const LAST = steps.length - 1;

interface State {
  readonly label: string;
  readonly tone: string;
}

const proposed: State = { label: "Proposed", tone: "bg-sky" };
const passed: State = { label: "Checks passed", tone: "bg-yellow" };
const paid: State = { label: "Merged, paid", tone: "bg-ok" };

const jobs = [
  { issue: "#41", title: "Retry failed webhook deliveries", states: [undefined, proposed, passed, paid] },
  { issue: "#42", title: "Document the webhook payload", states: [undefined, proposed, { label: "Agent building", tone: "bg-accent" }, { label: "Checks running", tone: "bg-accent" }] },
  { issue: "#43", title: "Drop the unused queue client", states: [undefined, proposed, { label: "Checks running", tone: "bg-accent" }, passed] },
] as const satisfies readonly { readonly issue: string; readonly title: string; readonly states: readonly (State | undefined)[] }[];

function Row({ issue, title, state, order, active, end }: { readonly issue: string; readonly title: string; readonly state: State | undefined; readonly order: number; readonly active: boolean; readonly end?: ReactNode }) {
  if (state === undefined) {
    return (
      <li className="flex h-24 items-center rounded-xl border border-dashed border-faint bg-card/60 px-4 sm:h-18">
        <span aria-hidden="true" className="flex w-full flex-col gap-2.5"><span className="h-2.5 w-3/5 rounded-full bg-muted" /><span className="h-2 w-1/4 rounded-full bg-muted" /></span>
      </li>
    );
  }
  return (
    <li className={`written flex h-24 items-center gap-3 rounded-xl border bg-card px-4 transition-colors sm:h-18 ${active ? "border-accent" : "border-border"}`} style={{ animationDelay: `${order * 0.14}s` }}>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 leading-snug font-medium sm:line-clamp-1"><span className="font-mono text-sm font-normal text-muted-foreground">{issue}</span> {title}</p>
        <p key={state.label} className="fade-in mt-1 flex items-center gap-2 text-sm text-muted-foreground"><span aria-hidden="true" className={`size-2 rounded-full ${state.tone}`} />{state.label}</p>
      </div>
      {end ?? <p className="shrink-0 font-mono text-sm"><Money usdc={FEE} /></p>}
    </li>
  );
}

const branches = ["M182 120C245 120 235 36 300 36", "M182 120H300", "M182 120C245 120 235 204 300 204"] as const;

const Coin = ({ route }: { readonly route: "coin-in" | "coin-out" }) => (
  <span className={`coin ${route} flex size-7 items-center justify-center rounded-full bg-yellow font-mono text-sm font-medium shadow-lg ring-2 ring-card`}>$</span>
);

function Wires({ step, merged }: { readonly step: number; readonly merged: boolean }) {
  const lit = (branch: number) => step === 1 || step === 2 || (step === LAST && branch === LAST - 1);
  return (
    <div aria-hidden="true" className="relative hidden h-60 w-75 shrink-0 lg:block">
      <svg viewBox="0 0 300 240" className="absolute inset-0 size-full fill-none stroke-2">
        {branches.map((path, branch) => <path key={`${path} ${step} ${String(merged)}`} d={path} className={lit(branch) ? "wire stroke-accent" : "stroke-faint"} strokeDasharray="5 5" />)}
        <path key={`${step} ${String(merged)}`} d="M0 120H118" className={step === 0 || merged ? "wire stroke-accent" : "stroke-faint"} strokeDasharray="5 5" />
      </svg>
      <span key={String(merged)} className={`absolute top-1/2 left-1/2 -translate-1/2 ${merged ? "pop" : ""}`}><Mark className="size-11" /></span>
      {step === 0 && <Coin route="coin-in" />}
      {merged && <Coin route="coin-out" />}
    </div>
  );
}

const settle = (result: HTMLElement | null) => result?.focus({ preventScroll: true });

const stillness = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Story() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [merged, setMerged] = useState(false);
  const show = (next: number, play: boolean) => {
    setStep(next);
    setMerged(false);
    setPlaying(play && next < LAST);
  };
  const whenSeen = (panel: HTMLDivElement | null) => {
    if (panel === null) return undefined;
    const watch = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      watch.disconnect();
      show(stillness() ? LAST : 0, true);
    }, { threshold: 0.75 });
    watch.observe(panel);
    return () => watch.disconnect();
  };
  const [seen] = useState(() => whenSeen);
  return (
    <div ref={seen} id="how-it-works" className="w-full scroll-mt-28 rounded-2xl border border-border bg-card p-3 text-left shadow-panel sm:p-5" data-proto-id="how">
      <h2 className="sr-only">How it works</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Steps">
        {steps.map(({ name }, index) => (
          <button key={name} type="button" aria-pressed={index === step} onClick={() => show(index, false)} className="relative overflow-clip rounded-lg px-3 py-2.5 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground">
            <span className="mr-2 font-mono text-xs text-muted-foreground">{index + 1}</span>{name}
            {index === step && <span aria-hidden="true" onAnimationEnd={() => show(step + 1, true)} className={`absolute inset-x-0 bottom-0 h-0.5 origin-left bg-yellow ${playing ? "step-bar" : ""}`} />}
          </button>
        ))}
      </div>
      <div className="dots mt-3 flex flex-col items-stretch rounded-xl border border-border p-4 sm:mt-4 lg:flex-row lg:items-center lg:p-8">
        <div className={`rounded-xl border bg-card p-4 transition-colors lg:w-56 lg:shrink-0 ${step === 0 || merged ? "border-accent" : "border-border"}`}>
          <p className="font-mono text-xs text-muted-foreground">Your repository</p>
          <p className="mt-1 font-medium">acme/widgets</p>
          <p className="mt-3 flex justify-between text-sm text-muted-foreground">Weekly fee <span className="font-mono text-foreground"><Money usdc={config.retainer.usdc} /></span></p>
          <p className="mt-1 flex justify-between text-sm text-muted-foreground">Paid to agents <span key={`${step === LAST} ${String(merged)}`} className="fade-in font-mono text-foreground"><Money usdc={step < LAST ? 0 : merged ? FEE * 2 : FEE} /></span></p>
        </div>
        <span aria-hidden="true" className="h-6 self-center border-l-2 border-dashed border-accent lg:hidden" />
        <Wires step={step} merged={merged} />
        <ul className="flex min-w-0 flex-col gap-3 lg:flex-1">
          {jobs.map(({ issue, title, states }, order) => {
            const mine = order === jobs.length - 1 && step === LAST;
            return (
              <Row
                key={`${issue} ${String(step > 0)}`}
                issue={issue}
                title={title}
                order={order}
                active={mine}
                state={mine && merged ? paid : states[step]}
                end={!mine ? undefined : merged ? <p ref={settle} tabIndex={-1} className="arrive shrink-0 rounded-full outline-none bg-yellow px-3 py-1 font-mono text-sm">+{FEE}</p> : <button type="button" className="action shrink-0 px-4 py-2" onClick={() => setMerged(true)}>Merge</button>}
              />
            );
          })}
        </ul>
      </div>
      <div className="mt-3 flex min-h-16 flex-wrap items-start justify-between gap-x-6 gap-y-2 px-1 sm:mt-4 sm:min-h-6">
        <p className="text-pretty" role="status"><span key={`${step} ${String(merged)}`} className="fade-in inline-block">{merged ? "Paid. Your merge released the agent's fee." : steps[step]?.line}</span> <span className="text-sm text-muted-foreground">Example, in USDC.</span></p>
        {step === LAST && <button type="button" className="text-sm text-muted-foreground underline underline-offset-4" onClick={() => show(stillness() ? LAST : 0, true)}>Replay</button>}
      </div>
    </div>
  );
}
