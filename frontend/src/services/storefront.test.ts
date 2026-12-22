import { describe, expect, it } from "vitest";
import {
  fetchBuybox,
  fetchStoreHealth,
  toggleBuyboxGuard,
} from "./storefront";

describe("storefront mock", () => {
  it("toggles buybox guard", async () => {
    const before = (await fetchBuybox()).find((r) => r.sku === "SKU-2290")!;
    await toggleBuyboxGuard("SKU-2290");
    const after = (await fetchBuybox()).find((r) => r.sku === "SKU-2290")!;
    expect(after.guard).toBe(!before.guard);
  });
  it("returns store health summary", async () => {
    const health = await fetchStoreHealth();
    expect(health.score).toBeGreaterThan(0);
    expect(health.slaRate).toBeGreaterThan(0);
  });
});
