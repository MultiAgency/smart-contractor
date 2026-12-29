// spec/work/index.md, "Story: Post issues"
import { DEFAULT_NEAR_AI_CLOUD_BASE_URL, InferenceClient } from "@nearai/inference-sdk";
import { DurableObject } from "cloudflare:workers";
import { Cause, Effect, Exit, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { runTold, tryAgain } from "../gen/work.ts";
import { FIRST_RETRY_MS, LAST_RETRY_MS } from "../src/backoff.ts";
import { GitHubAccess, NpmRegistry, type Slug } from "../src/github/github.vibe";
import { writeOnItsOwn } from "../src/github/unattended.vibe";
import { Model, modelOf } from "../src/github/write.vibe";
import { type GitHubEnv, contractors, installationToken } from "./github.ts";
import { logError } from "./logged.ts";
import type { Retained } from "./payments.ts";

interface Alert {
  readonly title: string;
  readonly body: string;
}

export type WritersEnv = Pick<GitHubEnv, "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY" | "GITHUB_API" | "GITHUB_APP_SLUG" | "GITHUB_APP_USER_ID" | "CONTRACTOR_LOGIN" | "CONTRACTOR_ID"> & {
  readonly NEARAI_API_KEY?: string;
  readonly NEARAI_BASE_URL?: string;
  readonly CONTRACTOR_MODEL?: string;
  readonly DAY_LENGTH_MS: string;
  readonly BUDGETS: {
    getByName(name: string): { read(id: string): Promise<{ readonly budget: { readonly retainer: number; readonly status: string } }>; issuesWritten(told: boolean, done: boolean): Promise<void> };
  };
  readonly ALERTS: { getByName(name: string): { told(alert: Alert): Promise<boolean>; cleared(title: string): Promise<void> } };
};

interface Run {
  readonly budget: string;
  readonly slug: string;
  readonly installation: number;
  readonly tries: number;
  readonly due: number;
}

type Outcome = { readonly reached: true; readonly may: number; readonly made: number; readonly refused: readonly string[] } | { readonly reached: false; readonly reason: string };

const unreachedAlert = (budget: string, reason = ""): Alert => ({
  title: `Writing issues for budget ${budget} keeps failing`,
  body: `The Contractor could not read the repository or reach NEAR AI Cloud's model in any of its tries at writing budget \`${budget}\`'s issues on its own, so nothing was posted. The last try failed with: ${reason}\n\nIt runs again when the retainer is paid or the budget is funded.`,
});

const refusedAlert = (budget: string, refused: readonly string[] = []): Alert => ({
  title: `Every draft for budget ${budget} was refused`,
  body: `The Contractor wrote budget \`${budget}\`'s issues on its own and the checks refused every draft, so nothing was posted:\n\n${refused.map((reason) => `- ${reason}`).join("\n")}\n\nIt runs again when the retainer is paid or the budget is funded.`,
});

const modelLayer = (env: WritersEnv, name: string, key: string) => {
  const base = env.NEARAI_BASE_URL ?? DEFAULT_NEAR_AI_CLOUD_BASE_URL;
  return Layer.succeed(Model, modelOf(name, key, base, new InferenceClient({ apiKey: key, baseUrl: base }), () => Effect.succeed(globalThis.fetch.bind(globalThis))));
};

// spec/work/index.md, "On its own, the Contractor writes when the retainer is paid and when the budget is funded, and posts the highest-ranked checkable drafts: requested issues, then advisories, failing CI, outdated actions and dependencies"
export class WritersDO extends DurableObject<WritersEnv> {
  async due(budget: string, place: Retained): Promise<void> {
    if (!this.env.CONTRACTOR_MODEL || !this.env.NEARAI_API_KEY) return;
    const run: Run = { budget, slug: place.slug, installation: place.installation, tries: 0, due: Date.now() };
    await this.ctx.storage.put("run", run);
    await this.ctx.storage.setAlarm(run.due);
  }

  override async alarm(): Promise<void> {
    const run = await this.ctx.storage.get<Run>("run");
    if (run === undefined) return;
    const outcome = await this.write(run);
    const tries = run.tries + 1;
    const reached = outcome.reached;
    const may = reached ? outcome.may : 0;
    const made = reached ? outcome.made : 0;
    const latest = await this.ctx.storage.get<Run>("run");
    if (latest?.due !== run.due) return;
    // spec/work/index.md, "An unattended run writes at most twice the drafts it may post; one that cannot reach GitHub or the model is tried up to six times, then told, and one whose every draft was refused is told at once"
    if (tryAgain(reached, tries, made)) {
      await this.ctx.storage.put("run", { ...run, tries });
      await this.ctx.storage.setAlarm(Date.now() + Math.min(LAST_RETRY_MS, Number(this.env.DAY_LENGTH_MS), FIRST_RETRY_MS * 2 ** (tries - 1)));
      return;
    }
    await this.ctx.storage.delete("run");
    const alerts = this.env.ALERTS.getByName("alerts");
    const budget = this.env.BUDGETS.getByName(run.budget);
    if (runTold(reached, tries, may, made)) {
      await alerts.told(reached ? refusedAlert(run.budget, outcome.refused) : unreachedAlert(run.budget, outcome.reason));
      await budget.issuesWritten(true, false);
      return;
    }
    await Promise.all([alerts.cleared(unreachedAlert(run.budget).title), alerts.cleared(refusedAlert(run.budget).title), budget.issuesWritten(false, true)]);
  }

  private async write(run: Run): Promise<Outcome> {
    const name = this.env.CONTRACTOR_MODEL;
    const key = this.env.NEARAI_API_KEY;
    if (!name || !key) return { reached: true, may: 0, made: 0, refused: [] };
    const [minted, snapshot] = await Promise.all([installationToken(this.env, run.installation), this.env.BUDGETS.getByName(run.budget).read(run.budget)]);
    if (minted.kind !== "token") return { reached: false, reason: minted.kind === "refused" ? `GitHub answered ${minted.status} to the installation token` : "the GitHub App is not configured" };
    const access = Layer.succeed(GitHubAccess, { api: this.env.GITHUB_API ?? "https://api.github.com", token: minted.token });
    const standing = { retainer: snapshot.budget.retainer, status: snapshot.budget.status };
    const exit = await Effect.runPromiseExit(
      Effect.provide(writeOnItsOwn(run.slug as Slug, run.budget, standing, contractors(this.env)), Layer.provideMerge(Layer.mergeAll(access, NpmRegistry, modelLayer(this.env, name, key)), FetchHttpClient.layer)),
    );
    if (Exit.isSuccess(exit)) {
      const { may, posted, reported } = exit.value;
      return { reached: true, may, made: posted.length, refused: reported.map((report) => `${report.candidate.link}: ${report.reason}${report.problems.length > 0 ? ` (${report.problems.join(", ")})` : ""}`) };
    }
    logError("writers", { budget: run.budget, failure: exit.cause });
    return { reached: false, reason: Cause.pretty(exit.cause).split("\n")[0] ?? "" };
  }
}
