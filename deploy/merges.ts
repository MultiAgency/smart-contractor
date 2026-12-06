import { DurableObject } from "cloudflare:workers";

/** A job whose merge a budget took, waiting for the check of the merged pull request's head commit to pass. */
export interface Awaiting {
  readonly budget: string;
  readonly job: number;
  readonly base: string;
}

/**
 * The merges budgets took from GitHub whose check has not passed yet, by the repository's id and the merged pull
 * request's head commit: the only commit a job's check is read on, so a later commit never rides on an earlier pass.
 */
export class MergesDO extends DurableObject<Record<string, never>> {
  constructor(ctx: DurableObjectState, env: Record<string, never>) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS awaiting (budget TEXT NOT NULL, job INTEGER NOT NULL, repository INTEGER NOT NULL, sha TEXT NOT NULL, base TEXT NOT NULL, PRIMARY KEY (budget, job))",
    );
  }

  /** The job's check is read on `sha` from now on: the head commit of the pull request whose merge its budget took, which is never another. */
  async merged(budget: string, job: number, repository: number, sha: string, base: string): Promise<void> {
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO awaiting (budget, job, repository, sha, base) VALUES (?, ?, ?, ?, ?)", budget, job, repository, sha, base);
  }

  /** The jobs whose check is read on commit `sha` of the repository. */
  async awaiting(repository: number, sha: string): Promise<Awaiting[]> {
    return this.ctx.storage.sql
      .exec<{ budget: string; job: number; base: string }>("SELECT budget, job, base FROM awaiting WHERE repository = ? AND sha = ? ORDER BY budget, job", repository, sha)
      .toArray()
      .map(({ budget, job, base }) => ({ budget, job, base }));
  }

  /** The job's check is no longer read: its budget took the pass, or will never take one. */
  async settled(budget: string, job: number): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM awaiting WHERE budget = ? AND job = ?", budget, job);
  }
}
