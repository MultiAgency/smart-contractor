import { afterEach, describe, expect, it, vi } from "vitest";
import { signals } from "../src/github.ts";

const open = { state: "open", state_reason: null, closed_at: null, closed_by: null, labels: [] };
const labeled = (login: string, name = "ready", at = "2026-12-01T00:00:00Z") => ({ event: "labeled", actor: { login }, label: { name }, created_at: at });

/** Answers GitHub requests by path, after the repository and issue. */
function github(routes: Record<string, object>) {
  const fetch = vi.fn(async (url: string) => {
    const path = new URL(url).pathname.replace(/^\/repos\/[^/]+\/[^/]+\/issues\/\d+/, "") + new URL(url).search;
    return path in routes ? Response.json(routes[path]) : new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("signals", () => {
  it("are empty for an open issue without the label, read in one request", async () => {
    const fetch = github({ "": open });
    expect(await signals("o/r", 1)).toEqual({});
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("name whoever last added the label, whatever its case, across pages of events", async () => {
    const filler = Array.from({ length: 100 }, () => ({ event: "commented", actor: { login: "x" }, created_at: "" }));
    github({
      "": { ...open, labels: [{ name: "Ready" }] },
      "/events?per_page=100&page=1": [labeled("first"), ...filler.slice(1)],
      "/events?per_page=100&page=2": [labeled("other", "bug"), labeled("maintainer", "READY", "2026-12-02T00:00:00Z")],
    });
    expect(await signals("o/r", 1)).toEqual({ approved: { by: "maintainer", at: "2026-12-02T00:00:00Z" } });
  });

  it("leave who approved unknown when GitHub has no event for the label", async () => {
    github({ "": { ...open, labels: [{ name: "ready" }] }, "/events?per_page=100&page=1": [] });
    expect(await signals("o/r", 1)).toEqual({ approved: { by: undefined, at: undefined } });
  });

  it("use the label the caller names", async () => {
    github({ "": { ...open, labels: [{ name: "ready" }] } });
    expect(await signals("o/r", 1, { label: "funded" })).toEqual({});
  });

  it("read a close as completed, including one with no reason recorded", async () => {
    for (const state_reason of ["completed", null]) {
      github({ "": { ...open, state: "closed", state_reason, closed_at: "2026-12-03T00:00:00Z", closed_by: { login: "m" } } });
      expect(await signals("o/r", 1)).toEqual({ closed: { as: "completed", by: "m", at: "2026-12-03T00:00:00Z" } });
    }
  });

  it("read a close as a duplicate as not planned", async () => {
    github({ "": { ...open, state: "closed", state_reason: "duplicate", closed_at: "2026-12-03T00:00:00Z", closed_by: { login: "m" } } });
    expect((await signals("o/r", 1)).closed?.as).toBe("not_planned");
  });

  it("refuse a pull request", async () => {
    github({ "": { ...open, pull_request: {} } });
    await expect(signals("o/r", 1)).rejects.toThrow("pull request");
  });

  it("send the token when given one", async () => {
    const fetch = github({ "": open });
    await signals("o/r", 1, { token: "t" });
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ authorization: "Bearer t" });
  });
});
