import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Money } from "./ui.tsx";

type Part = { readonly d: string; readonly fill?: boolean; readonly move?: string; readonly dash?: boolean };

const icons = {
  overview: [
    { d: "M4 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z", fill: true },
    { d: "M14 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z" },
    { d: "M4 15a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" },
    { d: "M14 15a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z", move: "rotate(90deg) scale(.8)" },
  ],
  setup: [
    { d: "M11 6.5h9M11 12h9M11 17.5h6" },
    { d: "M3.5 6.5l1.6 1.6L8 5.2M3.5 12l1.6 1.6L8 10.7", move: "translateX(1px) scale(1.12)" },
    { d: "M4 16a1.5 1.5 0 0 1 1.5-1.5h1A1.5 1.5 0 0 1 8 16v1a1.5 1.5 0 0 1-1.5 1.5h-1A1.5 1.5 0 0 1 4 17z", fill: true },
  ],
  issues: [
    { d: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z", dash: true, move: "rotate(120deg)" },
    { d: "M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4z", fill: true },
  ],
  budget: [
    { d: "M5 11.5a1.5 1.5 0 0 1 1.5-1.5h11a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5z", fill: true },
    { d: "M8 10V7.5a4 4 0 0 1 8 0V10", move: "translateY(-2px)" },
    { d: "M12 14v2.5" },
  ],
  activity: [
    { d: "M3 12.5h3.5l2.5-6 4 11 2.5-5H21", move: "scaleY(1.25)" },
    { d: "M19.5 11a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z", fill: true },
  ],
  settings: [
    { d: "M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z", fill: true },
    { d: "M10.4 3.5h3.2l.5 2.4 1.6.9 2.3-.8 1.6 2.8-1.8 1.6v1.8l1.8 1.6-1.6 2.8-2.3-.8-1.6.9-.5 2.4h-3.2l-.5-2.4-1.6-.9-2.3.8-1.6-2.8 1.8-1.6v-1.8L4.4 8.8 6 6l2.3.8 1.6-.9z", move: "rotate(45deg)" },
  ],
  jobs: [
    { d: "M4 9.5A1.5 1.5 0 0 1 5.5 8h13A1.5 1.5 0 0 1 20 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z", fill: true },
    { d: "M9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8", move: "translateY(-1.5px)" },
    { d: "M4 13h16M11 12.5h2v1.5h-2z" },
  ],
  globe: [
    { d: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z", fill: true },
    { d: "M3.5 12h17" },
    { d: "M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5z", move: "scaleX(-1) rotate(12deg)" },
  ],
  home: [
    { d: "M6 10.5V19a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-8.5", fill: true },
    { d: "M3.5 11.5L12 4l8.5 7.5", move: "translateY(-1.5px)" },
    { d: "M10 20v-5h4v5" },
  ],
  docs: [
    { d: "M5 5.5A1.5 1.5 0 0 1 6.5 4H17v16H6.5A1.5 1.5 0 0 1 5 18.5z", fill: true },
    { d: "M5 18.5A1.5 1.5 0 0 1 6.5 17H17" },
    { d: "M9 8h5M9 11h4", move: "translateX(1px)" },
  ],
  inbox: [
    { d: "M4 13.5l2.2-7.7A1 1 0 0 1 7.2 5h9.6a1 1 0 0 1 1 .8l2.2 7.7v4.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z", fill: true },
    { d: "M4 13.5h4.5l1.2 2h4.6l1.2-2H20", move: "translateY(1.5px)" },
  ],
  coin: [
    { d: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z", fill: true },
    { d: "M12 7.5v9M14.6 9.6c0-1-1.2-1.6-2.6-1.6s-2.6.6-2.6 1.7 1.2 1.4 2.6 1.8 2.6.8 2.6 1.8-1.2 1.7-2.6 1.7-2.6-.7-2.6-1.7", move: "rotate(-14deg) scale(1.08)" },
  ],
  arrow: [{ d: "M5 12h13M13 7l5 5-5 5", move: "translateX(2px)" }],
  menu: [{ d: "M4 7h16M4 12h16M4 17h10", move: "scaleX(1.1)" }],
  close: [{ d: "M6 6l12 12M18 6L6 18", move: "rotate(90deg)" }],
  wallet: [
    { d: "M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3", },
    { d: "M4 7.5v10A1.5 1.5 0 0 0 5.5 19h13a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 18.5 8H6.5A2.5 2.5 0 0 1 4 7.5z", fill: true },
    { d: "M16.5 13.5h.01", move: "scale(2)" },
  ],
  external: [{ d: "M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4", move: "translate(1px,-1px)" }],
  copy: [
    { d: "M9 9.5A1.5 1.5 0 0 1 10.5 8h7A1.5 1.5 0 0 1 19 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 9 17.5z", fill: true, move: "translate(-1px,-1px)" },
    { d: "M15 8V6.5A1.5 1.5 0 0 0 13.5 5h-7A1.5 1.5 0 0 0 5 6.5v8A1.5 1.5 0 0 0 6.5 16H9" },
  ],
} as const satisfies Record<string, readonly Part[]>;

export type IconName = keyof typeof icons;

export function Icon({ name, className = "size-4" }: { readonly name: IconName; readonly className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`ico shrink-0 overflow-visible ${className}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {(icons[name] as readonly Part[]).map((part, index) => (
        <path
          key={index}
          d={part.d}
          className={part.move === undefined ? undefined : "ico-move"}
          style={part.move === undefined ? undefined : ({ "--to": part.move } as CSSProperties)}
          fill={part.fill ? "currentColor" : "none"}
          fillOpacity={part.fill ? 0.12 : undefined}
          strokeDasharray={part.dash ? "40 6" : undefined}
        />
      ))}
    </svg>
  );
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useCountUp(target: number, ms = 700): number {
  const [shown, setShown] = useState(() => (reduced() ? target : 0));
  useEffect(() => {
    if (reduced()) {
      setShown(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const from = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setShown(from + (target - from) * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return shown;
}

export function CountMoney({ usdc, className }: { readonly usdc: number; readonly className?: string }) {
  return <Money usdc={useCountUp(usdc)} className={className} />;
}

export function CountNumber({ value }: { readonly value: number }) {
  return <>{Math.round(useCountUp(value))}</>;
}

export function Coin({ className = "size-12", spin = false }: { readonly className?: string; readonly spin?: boolean }) {
  return (
    <span aria-hidden="true" className={`relative inline-flex shrink-0 items-center justify-center rounded-full border-[3px] border-card bg-usdc font-semibold text-primary-foreground shadow-lg ${spin ? "coin-spin" : ""} ${className}`}>
      <svg viewBox="0 0 24 24" className="size-[55%]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M12 5v14M15.5 8.5c0-1.4-1.6-2.3-3.5-2.3s-3.5.9-3.5 2.4 1.6 2 3.5 2.6 3.5 1.1 3.5 2.6-1.6 2.5-3.5 2.5-3.5-1-3.5-2.4" />
      </svg>
      <span className="coin-shine pointer-events-none absolute inset-0 rounded-full" />
    </span>
  );
}

export function LiveDot({ tone = "bg-ok" }: { readonly tone?: string }) {
  return (
    <span aria-hidden="true" className="relative inline-flex size-2 shrink-0">
      <span className={`live-ring absolute inset-0 rounded-full ${tone}`} />
      <span className={`relative size-2 rounded-full ${tone}`} />
    </span>
  );
}

export function Check({ className = "size-3.5" }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className={`check-draw ${className}`} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" pathLength="1" />
    </svg>
  );
}

const Lines = ({ widths }: { readonly widths: readonly string[] }) => (
  <div className="flex flex-col gap-1.5">
    {widths.map((width, index) => <span key={index} className="h-1.5 rounded-full bg-muted" style={{ width }} />)}
  </div>
);

const Frame = ({ children }: { readonly children: ReactNode }) => <div aria-hidden="true" className="relative h-28 w-44 shrink-0">{children}</div>;

const scenes = {
  issues: (
    <Frame>
      <div className="float-a absolute inset-0">
        <div className="absolute top-3 left-5 w-32 -rotate-6 rounded-lg border border-border bg-card p-3 shadow-md">
          <span className="mb-2 inline-block rounded-full bg-pink px-1.5 py-px font-mono text-micro">proposed</span>
          <Lines widths={["90%", "70%", "40%"]} />
          <span className="type-caret mt-1.5 block h-1.5 rounded-full bg-foreground/70" />
        </div>
      </div>
      <svg viewBox="0 0 24 24" className="scribble absolute top-12 right-5 size-9 -rotate-12 text-foreground" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M16.5 3.5l4 4L9 19l-5 1 1-5z" fill="var(--color-yellow)" />
        <path d="M14 6l4 4" />
      </svg>
    </Frame>
  ),
  jobs: (
    <Frame>
      <div className="float-b absolute top-0 left-[4.5rem] z-0"><Coin className="size-10" /></div>
      <svg viewBox="0 0 80 56" className="absolute inset-x-6 bottom-0 z-10 h-20 w-32 drop-shadow-lg">
        <rect x="26" y="2" width="28" height="12" rx="4" fill="none" stroke="var(--color-orange-deep)" strokeWidth="4" />
        <rect x="2" y="12" width="76" height="42" rx="8" fill="var(--color-orange)" />
        <rect x="2" y="12" width="76" height="14" rx="8" fill="var(--color-orange-deep)" />
        <rect x="34" y="22" width="12" height="9" rx="2" fill="var(--color-yellow)" />
      </svg>
    </Frame>
  ),
  budget: (
    <Frame>
      <div className="float-a absolute top-0 left-[4.25rem] z-0 flex flex-col items-center gap-1">
        <Coin className="size-11" />
      </div>
      <span className="coin-shadow absolute bottom-[3.9rem] left-[4.6rem] h-1.5 w-8 rounded-full bg-foreground/10" />
      <div className="absolute inset-x-8 bottom-0 z-10 h-14 rounded-b-xl rounded-t-sm bg-orange shadow-xl">
        <div className="h-2.5 rounded-t-sm bg-orange-deep" />
        <div className="mx-auto mt-3 h-2 w-10 rounded-full bg-orange-deep" />
      </div>
      <div className="absolute bottom-14 left-6 h-2.5 w-14 origin-right -rotate-12 rounded-sm bg-orange-deep" />
    </Frame>
  ),
  activity: (
    <Frame>
      <div className="float-b absolute inset-x-4 top-3 rounded-lg border border-border bg-card p-3 shadow-md">
        <div className="mb-2 flex items-center gap-1.5"><LiveDot tone="bg-lime" /><span className="font-mono text-micro text-muted-foreground">HCS</span></div>
        <svg viewBox="0 0 120 30" className="h-8 w-full text-foreground" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path className="pulse-draw" pathLength="1" d="M2 18h22l6-12 9 20 6-10h20l5-8 7 14 5-6h36" />
        </svg>
        <Lines widths={["60%"]} />
      </div>
    </Frame>
  ),
  setup: (
    <Frame>
      <div className="float-a absolute top-4 left-2 w-28 -rotate-3 rounded-lg border border-border bg-card p-3 shadow-md">
        <p className="font-mono text-micro text-muted-foreground">owner/repo</p>
        <Lines widths={["80%", "55%"]} />
      </div>
      <svg viewBox="0 0 60 40" className="absolute right-1 bottom-2 h-14 w-20" fill="none" strokeLinecap="round">
        <path className="wire" d="M2 8c14 0 10 22 28 22" stroke="var(--color-foreground)" strokeWidth="1.6" strokeDasharray="3 3" />
        <rect x="30" y="22" width="14" height="16" rx="3" fill="var(--color-foreground)" />
        <path d="M44 26h6M44 34h6" stroke="var(--color-foreground)" strokeWidth="2" />
        <circle className="plug-glow" cx="37" cy="30" r="2.5" fill="var(--color-lime)" />
      </svg>
    </Frame>
  ),
  inbox: (
    <Frame>
      <div className="float-a absolute top-1 left-12 w-20 rotate-6 rounded-md border border-border bg-card p-2 shadow-md"><Lines widths={["80%", "50%"]} /></div>
      <svg viewBox="0 0 80 40" className="absolute inset-x-6 bottom-0 h-16 w-32 drop-shadow-md">
        <path d="M4 18l8-14h56l8 14v18H4z" fill="var(--color-card)" stroke="var(--color-border)" strokeWidth="1.5" />
        <path d="M4 18h20l4 6h24l4-6h20" fill="none" stroke="var(--color-foreground)" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </Frame>
  ),
} as const;

export type SceneName = keyof typeof scenes;

export const Scene = ({ name }: { readonly name: SceneName }) => scenes[name];

export function LostCrate() {
  return (
    <div aria-hidden="true" className="relative mx-auto h-56 w-72">
      <div className="absolute inset-x-0 top-0 flex items-center justify-center gap-1 text-[7rem] leading-none font-light tracking-display">
        <span>4</span>
        <span className="float-a inline-flex"><Coin className="size-24 text-5xl" /></span>
        <span>4</span>
      </div>
      <div className="absolute bottom-0 left-10 h-16 w-40 rotate-[8deg] rounded-xl rounded-tl-sm bg-orange shadow-xl">
        <div className="h-3 rounded-tl-sm rounded-tr-xl bg-orange-deep" />
      </div>
      <div className="slide-out absolute bottom-6 left-40 w-32 -rotate-12 rounded-lg border border-border bg-card p-2.5 shadow-md">
        <p className="font-mono text-micro text-muted-foreground">acme/widgets #404</p>
        <Lines widths={["85%", "50%"]} />
      </div>
    </div>
  );
}

export function Timeline() {
  const steps = ["Claim", "PR", "Check", "Merge", "Paid"];
  return (
    <ol className="flex items-center gap-1" aria-label="How a job is paid">
      {steps.map((step, index) => (
        <li key={step} className="flex flex-1 flex-col items-center gap-1.5 text-micro text-muted-foreground">
          <span className="flex w-full items-center">
            <span className={`h-px flex-1 ${index === 0 ? "bg-transparent" : "bg-border"}`} />
            <span className="seq-dot size-2.5 rounded-full border border-border bg-card" style={{ animationDelay: `${index * 0.6}s` }} />
            <span className={`h-px flex-1 ${index === steps.length - 1 ? "bg-transparent" : "bg-border"}`} />
          </span>
          {step}
        </li>
      ))}
    </ol>
  );
}
