import { describe, expect, it } from "vitest";
import { addLedgerEntry, fetchLedger, validateEntry } from "./ledger";

describe("ledger mock", () => {
  it("validates", () => {
    expect(validateEntry("  ", 10).ok).toBe(false);
    expect(validateEntry("x", 0).ok).toBe(false);
    expect(validateEntry("x", NaN).ok).toBe(false);
    expect(validateEntry(" Koli ", 12.345)).toMatchObject({
      ok: true,
      desc: "Koli",
      amount: 12.35,
    });
  });
  it("adds newest first and rejects invalid", async () => {
    await addLedgerEntry({ desc: "A", type: "Gider", amount: 5 });
    await addLedgerEntry({ desc: "B", type: "Gelir", amount: 7 });
    expect((await fetchLedger())[0].desc).toBe("B");
    await expect(
      addLedgerEntry({ desc: "", type: "Gider", amount: 5 }),
    ).rejects.toThrow();
  });
});
