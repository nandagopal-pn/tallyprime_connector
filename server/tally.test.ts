import { describe, expect, it } from "vitest";
import { normalizeFields, requestXml, TallyInputError, validateRange, validateTallyConfig } from "./tally";

describe("Tally input validation", () => {
  it("accepts a valid voucher range and converts it to Tally dates", () => {
    expect(validateRange("2026-04-01", "2026-04-30")).toEqual({ from: "20260401", to: "20260430" });
  });

  it("rejects reversed and malformed dates", () => {
    expect(() => validateRange("2026-04-30", "2026-04-01")).toThrow(TallyInputError);
    expect(() => validateRange("2026/04/01", "2026-04-01")).toThrow("YYYY-MM-DD");
  });

  it("rejects unsafe field expressions", () => {
    expect(() => normalizeFields("ledgers", ["Name", "Name</FETCH>"])).toThrow("unsupported characters");
  });

  it("rejects public network targets", async () => {
    await expect(validateTallyConfig({ host: "8.8.8.8", port: 9000, timeoutMs: 12000 })).rejects.toThrow("private-network");
  });

  it("escapes safe custom fields inside the XML request", () => {
    expect(requestXml("ledgers", ["Name", "ClosingBalance"])).toContain("<FETCH>Name,ClosingBalance</FETCH>");
  });
});
