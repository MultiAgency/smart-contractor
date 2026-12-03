import { DurableObject } from "cloudflare:workers";
import type { Issue } from "./github.ts";

/** How long a pull request has to be merged once it opens, and the longest a buyer may ask for. */
export const DEADLINE_HOURS = 72;

/** A job's states, in order: paid, then assigned to a coding agent, then its pull request, then the outcome. */
export type State = "paid" | "assigned" | "pr_opened" | "merged" | "expired";

export interface Job {
  /** The payment's transaction id in the mirror node's form, which HashScan also uses. */
  id: string;
  issue: Issue & { url: string };
  /** Hours from the pull request opening until the payment is refunded if it is not merged. */
  deadlineHours: number;
  state: State;
  payment: { transaction: string; payer?: string; asset: string; amount: string };
  /** When each state was reached, as ISO times. */
  history: { state: State; at: string }[];
}

/** One job, from payment to merge or refund. */
export class Jobs extends DurableObject<Env> {
  /** Opens the job, once: a job that already exists is returned as it is. */
  async open(job: Omit<Job, "state" | "history">): Promise<Job> {
    const existing = await this.ctx.storage.get<Job>("job");
    if (existing) return existing;
    const opened: Job = { ...job, state: "paid", history: [{ state: "paid", at: new Date().toISOString() }] };
    await this.ctx.storage.put("job", opened);
    return opened;
  }

  async get(): Promise<Job | undefined> {
    return this.ctx.storage.get<Job>("job");
  }
}

/** The job paid for by this transaction: one Durable Object per job, named by its id. */
export function job(env: Env, id: string): DurableObjectStub<Jobs> {
  return env.JOBS.get(env.JOBS.idFromName(id));
}
