import { type MouseEvent, type ReactNode } from "react";
import { navigate } from "./navigation.ts";

export function Link({ to, className, children, onClick, onIntent, current }: { readonly to: string; readonly className?: string; readonly children: ReactNode; readonly onClick?: () => void; readonly onIntent?: () => void; readonly current?: boolean }) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onClick?.();
    navigate(to);
  };
  return (
    <a href={to} className={className} onClick={follow} onPointerEnter={onIntent} onFocus={onIntent} aria-current={current ? "page" : undefined}>
      {children}
    </a>
  );
}
