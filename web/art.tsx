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
