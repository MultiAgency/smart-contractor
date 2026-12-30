import { expect, test } from "vitest";
import { retainerUsdc } from "../src/retainer.ts";

// spec/index.md, "Story: Pay the retainer"
test("reads the retainer in USDC to the cent, the pilot's cent when it is not set, and refuses anything else", () => {
  expect([undefined, "", "1", "0.1", "0.01", "9999.99"].map(retainerUsdc)).toEqual([0.01, 0.01, 1, 0.1, 0.01, 9999.99]);
  for (const wrong of ["0", "0.00", "-1", "0.001", ".1", "01", "10000", "one", " 1"]) expect(() => retainerUsdc(wrong)).toThrow("RETAINER_USDC is not an amount");
});
