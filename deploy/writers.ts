// spec/work/index.md, "Story: Post issues"
import { DEFAULT_NEAR_AI_CLOUD_BASE_URL, InferenceClient } from "@nearai/inference-sdk";
import { DurableObject } from "cloudflare:workers";
import { Effect, Exit, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { postLimit, runTold, runTries, tryAgain } from "../gen/work.ts";
import { FIRST_RETRY_MS, LAST_RETRY_MS } from "../src/backoff.ts";
import { GitHubAccess, NpmRegistry, type Slug } from "../src/github/github.vibe";
import { type Part, RUN_LIMIT, writeOnItsOwn } from "../src/github/unattended.vibe";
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
    getByName(name: string): { key(): Promise<string>; read(id: string): Promise<{ readonly budget: { readonly retainer: number; readonly status: string } }>; issuesWritten(told: boolean, done: boolean): Promise<void> };
  };
  readonly ALERTS: { getByName(name: string): { told(alert: Alert): Promise<boolean>; cleared(title: string): Promise<void> } };
};

interface Run {
  readonly budget: string;
  readonly slug: string;
  readonly installation: number;
  readonly tries: number;
  readonly made?: number;
  readonly part?: Part;
  readonly due: number;
}

interface Outcome {
  readonly reached: boolean;
  readonly may: number;
  readonly made: number;
  readonly next?: Part;
}

const NOTHING: Outcome = { reached: true, may: 0, made: 0 };

// spec/index.md, "Story: Be told before money stops moving"
const unreachedAlert = (key: string): Alert => ({
  title: `Writing issues for budget ${key} keeps failing`,
  body: `The Contractor could not read the repository, or reach NEAR AI Cloud's model for all of its work, in six tries at writing budget \`${key}\`'s issues on its own. What it could write is posted. The Worker's logs say why under \`writers\`.\n\nIt is tried every hour for a week, or until the budget ends, and again when the budget is funded.`,
});

const refusedAlert = (key: string): Alert => ({
  title: `Every draft for budget ${key} was refused`,
  body: `The Contractor wrote budget \`${key}\`'s issues on its own and the checks refused every draft, so nothing was posted. The Worker's logs say why under \`writers\`.\n\nIt runs again when the retainer is paid or the budget is funded.`,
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
    const { reached, may } = outcome;
    const made = (run.made ?? 0) + outcome.made;
    const latest = await this.ctx.storage.get<Run>("run");
    if (latest?.due !== run.due) return;
    if (outcome.next !== undefined) {
      await this.ctx.storage.put("run", { ...run, made, part: outcome.next });
      await this.ctx.storage.setAlarm(Date.now());
      return;
    }
    // spec/work/index.md, "An unattended run writes at most twice the drafts it may post, and posts what it wrote; one that cannot reach GitHub or the model is tried six times, then told and tried hourly for a week, and one whose every draft was refused is told at once"
    if (tryAgain(reached, tries)) {
      const day = Number(this.env.DAY_LENGTH_MS);
      const soon = outcome.made > 0 ? LAST_RETRY_MS : Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (tries - 1));
      await this.ctx.storage.put("run", { ...run, tries, made, part: undefined });
      await this.ctx.storage.setAlarm(Date.now() + (tries < runTries ? Math.min(day, soon) : Math.ceil(day / 24)));
    } else await this.ctx.storage.delete("run");
    const alerts = this.env.ALERTS.getByName("alerts");
    const budget = this.env.BUDGETS.getByName(run.budget);
    if (runTold(reached, tries, may, made)) {
      const key = await budget.key();
      await alerts.told(reached ? refusedAlert(key) : unreachedAlert(key));
      await budget.issuesWritten(true, false);
      return;
    }
    if (!reached) return;
    const key = await budget.key();
    await Promise.all([alerts.cleared(unreachedAlert(key).title), alerts.cleared(refusedAlert(key).title), budget.issuesWritten(false, true)]);
  }

  private async write(run: Run): Promise<Outcome> {
    const name = this.env.CONTRACTOR_MODEL;
    const key = this.env.NEARAI_API_KEY;
    if (!name || !key) return NOTHING;
    const snapshot = await this.env.BUDGETS.getByName(run.budget).read(run.budget);
    if (postLimit(snapshot.budget.status, run.budget, [], RUN_LIMIT) < 1) return NOTHING;
    const minted = await installationToken(this.env, run.installation);
    if (minted.kind !== "token") {
      logError("writers", { budget: run.budget, failure: minted.kind === "refused" ? `GitHub answered ${minted.status} to the installation token` : "the GitHub App is not configured" });
      return { reached: false, may: 0, made: 0 };
    }
    const access = Layer.succeed(GitHubAccess, { api: this.env.GITHUB_API ?? "https://api.github.com", token: minted.token });
    const standing = { retainer: snapshot.budget.retainer, status: snapshot.budget.status };
    const exit = await Effect.runPromiseExit(
      Effect.provide(writeOnItsOwn(run.slug as Slug, run.budget, standing, contractors(this.env), run.part), Layer.provideMerge(Layer.mergeAll(access, NpmRegistry, modelLayer(this.env, name, key)), FetchHttpClient.layer)),
    );
    if (Exit.isSuccess(exit)) {
      const { may, posted, reported, unreached, next } = exit.value;
      if (unreached !== undefined) {
        logError("writers", { budget: run.budget, failure: unreached });
        return { reached: false, may, made: posted.length };
      }
      if (reported.length > 0) logError("writers", { budget: run.budget, refused: reported.map(({ candidate, reason, problems }) => ({ link: candidate.link, reason, problems })) });
      return { reached: true, may, made: posted.length, ...(next === undefined ? {} : { next }) };
    }
    logError("writers", { budget: run.budget, failure: exit.cause });
    return { reached: false, may: 0, made: 0 };
  }
}
