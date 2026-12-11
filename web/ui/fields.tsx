import type { ComponentProps } from "react";
import { Check } from "../alive.tsx";

export function Input({ className = "", ...props }: ComponentProps<"input">) {
  return <input className={`field ${className}`} {...props} />;
}

export function Textarea({ className = "", ...props }: ComponentProps<"textarea">) {
  return <textarea className={`field ${className}`} {...props} />;
}

export function Checkbox({ checked, onChange }: { readonly checked: boolean; readonly onChange: () => void }) {
  return (
    <>
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={onChange} />
      <span aria-hidden="true" className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors peer-focus-visible:outline-2 ${checked ? "border-foreground bg-lime" : "border-border"}`}>{checked && <Check className="size-3" />}</span>
    </>
  );
}
