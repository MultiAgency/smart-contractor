import { describe, expect, it } from "vitest";
import { issueUrl, parseIssue } from "../src/github.ts";

describe("parseIssue", () => {
  it("reads an issue URL and the short form", () => {
    const issue = { owner: "MultiAgency", repo: "x402-gateway", number: 12 };
    expect(parseIssue("https://github.com/MultiAgency/x402-gateway/issues/12")).toEqual(issue);
    expect(parseIssue(" MultiAgency/x402-gateway#12 ")).toEqual(issue);
    expect(issueUrl(issue)).toBe("https://github.com/MultiAgency/x402-gateway/issues/12");
  });

  it("refuses pull requests, other hosts and odd names", () => {
    expect(parseIssue("https://github.com/MultiAgency/x402-gateway/pull/12")).toBeUndefined();
    expect(parseIssue("https://gitlab.com/MultiAgency/x402-gateway/issues/12")).toBeUndefined();
    expect(parseIssue("Multi Agency/x402#1")).toBeUndefined();
    expect(parseIssue("MultiAgency/x402-gateway")).toBeUndefined();
  });
});
