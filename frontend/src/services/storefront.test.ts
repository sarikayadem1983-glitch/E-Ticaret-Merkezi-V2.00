import { describe, expect, it } from "vitest";
import {
  answerQuestion,
  fetchBuybox,
  fetchQuestions,
  pendingCount,
  toggleBuyboxGuard,
} from "./storefront";

describe("storefront mock", () => {
  it("toggles buybox guard", async () => {
    const before = (await fetchBuybox()).find((r) => r.sku === "SKU-2290")!;
    await toggleBuyboxGuard("SKU-2290");
    const after = (await fetchBuybox()).find((r) => r.sku === "SKU-2290")!;
    expect(after.guard).toBe(!before.guard);
  });
  it("answering lowers pending count", async () => {
    const n = pendingCount(await fetchQuestions());
    await answerQuestion(1);
    expect(pendingCount(await fetchQuestions())).toBe(n - 1);
  });
});
