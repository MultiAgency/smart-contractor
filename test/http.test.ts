import { describe, expect, it } from "vitest";
import { html, json, RequestAdapter } from "../src/http.ts";

describe("json and html", () => {
  it("let the caller's headers replace the defaults whatever their case", () => {
    const response = json({ error: "Payment required" }, 402, { "Content-Type": "application/json; charset=utf-8", "PAYMENT-REQUIRED": "x" });
    expect(response.status).toBe(402);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("payment-required")).toBe("x");
    expect(html("<p>pay</p>", 402, { "Content-Type": "text/html" }).headers.get("content-type")).toBe("text/html");
  });
});

describe("RequestAdapter", () => {
  it("reads what x402 needs from a standard Request", () => {
    const request = new Request("https://secretary.example/price?token=HBAR&tag=a&tag=b", {
      headers: { accept: "application/json", "user-agent": "agent/1", "payment-signature": "signed" },
    });
    const adapter = new RequestAdapter(request);
    expect(adapter.getMethod()).toBe("GET");
    expect(adapter.getPath()).toBe("/price");
    expect(adapter.getUrl()).toBe(request.url);
    expect(adapter.getHeader("Payment-Signature")).toBe("signed");
    expect(adapter.getHeader("x-payment")).toBeUndefined();
    expect(adapter.getAcceptHeader()).toBe("application/json");
    expect(adapter.getUserAgent()).toBe("agent/1");
    expect(adapter.getQueryParams()).toEqual({ token: "HBAR", tag: ["a", "b"] });
    expect(adapter.getQueryParam("missing")).toBeUndefined();
  });
});
