import { useSyncExternalStore } from "react";

const changed = new Set<() => void>();

const subscribe = (listener: () => void) => {
  changed.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    changed.delete(listener);
    window.removeEventListener("popstate", listener);
  };
};

export function navigate(to: string, replace = false) {
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  window.scrollTo(0, 0);
  for (const listener of changed) listener();
}

export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname + location.search);

export function match(pattern: string, pathname: string): Record<string, string> | undefined {
  const want = pattern.split("/").filter(Boolean);
  const have = pathname.split("/").filter(Boolean);
  if (want.length !== have.length) return undefined;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    if (part.startsWith(":")) {
      const value = decoded(have[i]);
      if (value === undefined) return undefined;
      params[part.slice(1)] = value;
    } else if (part !== have[i]) return undefined;
  }
  return params;
}

const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return undefined;
  }
};

export function openDialog(dialog: HTMLDialogElement | null) {
  if (dialog === null) return;
  const desktop = matchMedia(dialog.id === "app-menu" ? "(min-width: 48rem)" : "(min-width: 64rem)");
  const resize = () => { if (desktop.matches) dialog.close(); };
  const wrap = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex]"))
      .filter((control) => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length > 0);
    const edge = event.shiftKey ? controls[0] : controls.at(-1);
    if (edge === document.activeElement) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  };
  dialog.addEventListener("keydown", wrap);
  desktop.addEventListener("change", resize);
  dialog.showModal();
  dialog.querySelector("button")?.focus();
  return () => {
    dialog.removeEventListener("keydown", wrap);
    desktop.removeEventListener("change", resize);
    dialog.close();
  };
}
