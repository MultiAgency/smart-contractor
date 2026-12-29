import { describe, expect, it } from "vitest";
import type { PostedIssue } from "../src/github/issues.ts";
import { claimCommand, openWork, workOf } from "../web/work-items.ts";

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
    expect(workOf(issue, { id: "acme.docs-2026-52", jobs })).toMatchObject({ number: 1, job, reward: 2, claimable: false });
    const previous = workOf(issue, { id: "acme.docs-2026-53", jobs });
    expect(previous.job).toBeUndefined();
    expect(previous.number).toBeUndefined();
  });
});
