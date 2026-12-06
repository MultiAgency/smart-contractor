import { useEffect, useState } from "react";
import { legacyBudgetId } from "../src/github/repository.ts";
import { type Repository, budgetId, currentBudgetId, parseRepository } from "./contractor.ts";

export interface Job {
  readonly kind: string;
  readonly status: string;
  readonly agent: string;
  readonly fee: number;
  readonly deadline: number;
  readonly passed: boolean;
  readonly merged: boolean;
  readonly tx: string;
}

export interface Budget {
  readonly status: string;
  readonly customer: string;
  readonly retainer: number;
  readonly funded: number;
  readonly uncommitted: number;
  readonly refunded: number;
  readonly periodEnd: number;
  readonly jobs: Record<string, Job>;
  readonly buildCommitted: number;
  readonly buildPaid: number;
}

export interface Sent {
  readonly event: { readonly type: string; readonly amount?: number; readonly fee?: number; readonly job?: number; readonly tx?: string; readonly who?: string };
  readonly by: string;
}

export type Books =
  | { readonly kind: "none" }
  | { readonly kind: "loading" }
  | { readonly kind: "found"; readonly id: string; readonly budget: Budget; readonly log: readonly Sent[] }
  | { readonly kind: "failed"; readonly error: string };

export const cents = (value: number) => value / 100;

export const untouched = (budget: Budget) => budget.retainer === 0 && budget.funded === 0;

export function describe({ event, by }: Sent): string {
  const usdc = (value: number | undefined) => (value === undefined ? "" : ` ${cents(value).toFixed(2)} USDC`);
  switch (event.type) {
    case "retain":
      return `${by} paid the retainer,${usdc(event.amount)}`;
    case "fund":
      return `${by} funded the budget with${usdc(event.amount)}`;
    case "commit":
      return `${by} hired an agent for job ${event.job} at${usdc(event.fee)}`;
    case "passCheck":
      return `Job ${event.job}'s check passed`;
    case "merge":
      return `Job ${event.job}'s pull request merged`;
    case "release":
      return `Job ${event.job}'s fee left the escrow`;
    case "expire":
      return `Job ${event.job} expired and its fee came back to the budget`;
    case "stop":
      return `${by} stopped the budget; what was uncommitted came back`;
    case "close":
      return `${by} closed the budget`;
    case "endPeriod":
      return "The week ended; what was left came back";
    default:
      return event.type;
  }
}

async function readBooks(id: string): Promise<Books> {
  const answer = await fetch(`/api/budgets/${encodeURIComponent(id)}`, { credentials: "same-origin" });
  if (!answer.ok) throw new Error(answer.status === 400 ? "That isn't a budget id" : `The Contractor answered ${answer.status}`);
  const body = (await answer.json()) as { readonly budget: Budget; readonly log: readonly Sent[] };
  return { kind: "found", id, budget: body.budget, log: body.log.filter((sent) => sent.event.type !== "tick") };
}

export function useBooks(source: { readonly repository?: Repository; readonly id?: string }, refresh: unknown = undefined): Books {
  const [books, setBooks] = useState<Books>({ kind: "none" });
  const key = source.id ?? (source.repository === undefined ? undefined : `${source.repository.owner}/${source.repository.name}`);
  useEffect(() => {
    if (key === undefined) {
      setBooks({ kind: "none" });
      return;
    }
    let live = true;
    setBooks({ kind: "loading" });
    const id = source.id !== undefined ? Promise.resolve(source.id) : currentBudgetId(source.repository!, new Date());
    id.then(readBooks)
      .then((found) => live && setBooks(found))
      .catch((error: unknown) => live && setBooks({ kind: "failed", error: error instanceof Error ? error.message : String(error) }));
    return () => {
      live = false;
    };
  }, [key, refresh]);
  return books;
}

export function repositoryOfBudget(id: string): Repository | undefined {
  const named = /^([a-z0-9][a-z0-9-]*)\.(.+)-\d{4}-\d{2}$/.exec(id);
  return named === null ? undefined : parseRepository(`${named[1]}/${named[2]}`);
}

export function budgetPage(id: string | null, now: Date): string {
  if (id === null) return "/r";
  const repository = repositoryOfBudget(id);
  return repository !== undefined && id === budgetId(repository, now) && legacyBudgetId(repository, now) === undefined ? `/r/${repository.owner}/${repository.name}` : `/r?id=${encodeURIComponent(id)}`;
}
