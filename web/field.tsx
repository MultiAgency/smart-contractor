import { type PointerEvent, type ReactNode, useId, useState } from "react";

const CELL = 16;
const WIDE = 75;
const NARROW = 24;
const SQUARE = 9;
const tones = ["fill-yellow", "fill-yellow", "fill-yellow", "fill-yellow", "fill-sky", "fill-accent"] as const;

const seedOf = (column: number, row: number) => {
  const mixed = Math.sin(column * 127.1 + row * 311.7) * 43758.5453;
  return mixed - Math.floor(mixed);
};

const squares = Array.from({ length: WIDE * WIDE }, (_, index) => {
  const [column, row] = [index % WIDE, Math.floor(index / WIDE)];
  const seed = seedOf(column, row);
  return { column, row, seed, tone: tones[Math.floor(seed * 997) % tones.length] };
});

export function Squares({ from, across: size, className }: { readonly from: number; readonly across: "wide" | "narrow"; readonly className: string }) {
  const id = useId();
  const across = size === "wide" ? WIDE : NARROW;
  return (
    <svg aria-hidden="true" className={`pointer-events-none absolute inset-0 size-full ${className}`}>
      <defs>
        <pattern id={id} width={CELL * across} height={CELL * across} patternUnits="userSpaceOnUse">
          {squares.filter(({ column, row, seed }) => seed > from && column < across && row < across).map(({ column, row, seed, tone }) => <rect key={`${column} ${row}`} x={column * CELL} y={row * CELL} width={SQUARE} height={SQUARE} rx="2" className={tone} opacity={0.35 + seed * 0.65} />)}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

const placed = ({ currentTarget, clientX, clientY }: PointerEvent<HTMLElement>) => {
  const box = currentTarget.getBoundingClientRect();
  return [`${clientX - box.left}px`, `${clientY - box.top}px`] as const;
};

export function Field({ children }: { readonly children: ReactNode }) {
  const [ripples, setRipples] = useState(0);
  const follow = (event: PointerEvent<HTMLElement>) => {
    const [x, y] = placed(event);
    event.currentTarget.style.setProperty("--x", x);
    event.currentTarget.style.setProperty("--y", y);
  };
  const ripple = (event: PointerEvent<HTMLElement>) => {
    const [x, y] = placed(event);
    event.currentTarget.style.setProperty("--from-x", x);
    event.currentTarget.style.setProperty("--from-y", y);
    setRipples((count) => count + 1);
  };
  return (
    <section className="squares relative overflow-clip" data-proto-id="hero" onPointerMove={follow} onPointerUp={ripple}>
      <div aria-hidden="true" className="squares-glow pointer-events-none absolute inset-0" />
      <div aria-hidden="true" className="squares-quiet pointer-events-none absolute inset-0">
        <Squares from={0.93} across="wide" className="squares-rest" />
        <Squares from={0.72} across="wide" className="squares-wave" />
        <Squares from={0.45} across="narrow" className="squares-near" />
        {ripples > 0 && <Squares key={ripples} from={0.55} across="narrow" className="squares-ripple" />}
      </div>
      {children}
    </section>
  );
}
