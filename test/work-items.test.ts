import { describe, expect, it } from "vitest";
import type { PostedIssue } from "../src/github/issues.ts";
import { type ShownJob, jobsByBudget } from "../web/books.ts";
import { claimCommand, issueWork, jobPath, isDraft, openWork, workOf } from "../web/work-items.ts";

const due = "2026-12-31T00:00:00.000Z";
const issue: PostedIssue = {
  owner: "acme",
  repo: "docs",
  number: 5,
  author: "alice",
  title: "Update the guide",
  url: "https://github.com/acme/docs/issues/5",
  body: "",
  labels: ["agent-ready"],
  state: "open",
  updated: "2026-12-24T00:00:00.000Z",
  comments: 2,
  jobs: [
    { budget: "acme.docs-2026-52", job: 1, kind: "Build", claimable: true, offer: { kind: "Starter", fee: 100, due } },
    { budget: "acme.docs-2026-52", job: 2, kind: "Write", claimable: true, offer: { kind: "Write", fee: 100, due } },
    { budget: "acme.docs-2026-52", job: 3, kind: "Build", claimable: false },
  ],
};

describe('Open job details (spec/index.md, "Story: Claim a job")', () => {
  it("returns to the original job after linking and keeps the destination inside the board", () => {
    expect([jobPath(issue.url), jobPath("acme/docs/5")]).toEqual(["/jobs/acme/docs/5", "/jobs/acme/docs/5"]);
    for (const suffix of ["#issuecomment-123", "?source=notification#issuecomment-42", "#issue-120", "/"]) {
      expect(jobPath(issue.url + suffix)).toBe("/jobs/acme/docs/5");
    }
    for (const invalid of ["https://github.com/acme/docs/issues/5#other", "https://example.org/acme/docs/issues/5", "//example.org/5", "acme/docs/0", "acme/docs/2?next=/app", "acme/../5", "acme/docs/pull/5"]) {
      expect(jobPath(invalid)).toBeUndefined();
    }
  });

  it("keeps small rewards in cents until the board displays USDC", () => {
    const roles = [{ kind: "Build", fee: 1 }, { kind: "Write", fee: 1 }] as const;
    const jobs = roles.map(({ kind, fee }, index) => ({ kind, budget: "acme.docs-2027-01", job: index + 1, claimable: true, offer: { kind, fee, due } }));
    expect(openWork({ ...issue, jobs }).map(({ reward }) => reward?.toFixed(2))).toEqual(["0.01", "0.01"]);
  });

  it("shows each available offer once and uses the posted kind for the claim", () => {
    const rows = openWork(issue);
    expect(new Set(rows.map((work) => work.key)).size).toBe(2);
    expect(rows.map(({ kind, offer, reward }) => [reward, offer?.kind, offer?.due, kind && claimCommand(issue, kind)])).toEqual([
      [1, "Starter", due, 'gh issue comment 5 --repo acme/docs --body "/claim build"'],
      [1, "Write", due, 'gh issue comment 5 --repo acme/docs --body "/claim write"'],
    ]);
  });
});

describe('Budget activity (spec/index.md, "Story: See where each job stands")', () => {
  it("only looks up events by job number within the matching budget", () => {
    const job = { kind: "Build", status: "Committed", agent: "alice", fee: 200, deadline: 5, passed: false, merged: false, tx: "" };
    const jobs = { "1": job };
    expect(workOf(issue, { "acme.docs-2026-52": jobs })).toMatchObject({ number: 1, job, reward: 2, claimable: false });
    const previous = workOf(issue, { "acme.docs-2026-53": jobs });
    expect(previous.job).toBeUndefined();
    expect(previous.number).toBeUndefined();
  });

  it("shows a job paid in an earlier period as paid, not only as a closed issue", () => {
    const paid: ShownJob = { budget: "acme.docs-2026-51", job: 1, kind: "Build", column: "Paid", status: "Paid", fee: 200, agent: "alice", issue: issue.url, pullRequest: null, paid: "0xpaid" };
    const closed: PostedIssue = { ...issue, state: "closed", jobs: [{ budget: paid.budget, job: 1, kind: "Build", claimable: false }] };
    expect(workOf(closed, jobsByBudget([paid]))).toMatchObject({ status: "Paid", reward: 2, budget: paid.budget, job: { agent: "alice", merged: true, passed: true, tx: "0xpaid" } });
    const again: PostedIssue = { ...closed, jobs: [...closed.jobs, { budget: "acme.docs-2026-52", job: 4, kind: "Build", claimable: false }] };
    expect(workOf(again, jobsByBudget([paid]))).toMatchObject({ status: "Closed", budget: "acme.docs-2026-52" });
  });

  it("keeps receipts and merge links with the matching issue when a job number is reused", () => {
    const paid: ShownJob = {
      budget: "acme.docs-2026-51", job: 1, kind: "Build", column: "Paid", status: "Paid", fee: 1, agent: "alice",
      issue: issue.url.toUpperCase(), pullRequest: "https://github.com/acme/docs/pull/6", paid: "receipt",
    };
    const current = { ...paid, budget: "acme.docs-2026-52", column: "Hired", status: "Committed", agent: "bob", pullRequest: null, paid: null };
    const other = { ...paid, issue: "https://github.com/acme/other/issues/5", budget: "acme.docs-2026-50" };
    const history = [current, paid, other];
    const rows = issueWork([issue], jobsByBudget(history), history);
    expect(rows.find((row) => row.budget === paid.budget)).toMatchObject({ status: "Paid", reward: 0.01, claimable: false, standing: paid });
    expect(rows.find((row) => row.budget === current.budget && row.number === 1)).toMatchObject({ status: "In review", claimable: false, standing: current });
    expect(rows.some((row) => row.budget === other.budget)).toBe(false);
    expect(rows.filter((row) => row.claimable)).toHaveLength(1);
    const hidden = { ...paid, agent: null, paid: null };
    expect(issueWork([{ ...issue, state: "closed", labels: [], jobs: [] }], jobsByBudget([hidden]), [hidden])).toMatchObject([{ status: "Paid", standing: hidden }]);
  });

  it("counts only an open issue still waiting for approval as a draft", () => {
    const labelled = (state: string, ...labels: string[]) => isDraft({ ...issue, state, labels });
    expect([labelled("open", "proposed"), labelled("open", "proposed", "agent-ready"), labelled("closed", "proposed"), labelled("open")]).toEqual([true, false, false, false]);
  });
});
