import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { assistantKey, explain, loadAssistant } from "./ai-assistant";

const companyId = "a7d5fbc4-df8d-44b0-a0de-563726572612";
const stock = {
  data: [
    {
      companyId,
      variantId: "v1",
      name: "<img onerror=alert(1)>",
      sku: "A",
      available: 0,
      outOfStock: true,
    },
  ],
  meta: { days: 30, totals: { variants: 1, outOfStock: 1, missingCost: 1 } },
};
function reader() {
  return vi.fn(async (path: string): Promise<unknown> =>
    path.startsWith("companies/")
      ? { data: { id: companyId, legalName: "A", isActive: true } }
      : path.startsWith("reports/")
        ? stock
        : {
            data: [{ id: "job1", companyId, status: "failed", errorCount: 2 }],
          },
  );
}

describe("read-only daily assistant", () => {
  it("reads only the selected company and existing GET resources", async () => {
    const read = reader();
    const result = await loadAssistant(companyId, read);
    expect(read.mock.calls.map((c) => c[0])).toEqual([
      `companies/${companyId}`,
      `reports/stock?company_id=${companyId}&days=30`,
      `imports/products/jobs?company_id=${companyId}`,
    ]);
    expect(result.cards.map((c) => c.id)).toEqual(["stock", "cost", "imports"]);
    expect(result.cards[0].evidence[0]).toContain("1");
    expect(explain(result, "stock")).toContain("stok");
  });
  it("fails before making any request for invalid company selectors", async () => {
    const read = reader();
    await expect(loadAssistant("../users", read)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
  it("does not confuse denied data with missing costs or an empty report", async () => {
    const read = reader().mockImplementation(async (path) => {
      if (path.startsWith("reports/"))
        throw new ApiError(403, "FORBIDDEN", "private");
      return path.startsWith("companies/")
        ? { data: { id: companyId, legalName: "A", isActive: true } }
        : { data: [] };
    });
    const result = await loadAssistant(companyId, read);
    expect(result.sources.stock.state).toBe("forbidden");
    expect(result.cards).toEqual([]);
    expect(explain(result, "cost")).toContain("erişilemiyor");
  });
  it("rejects a source containing another company instead of summarising it", async () => {
    const read = reader().mockImplementation(async (path) =>
      path.startsWith("companies/")
        ? { data: { id: companyId, legalName: "A", isActive: true } }
        : path.startsWith("reports/")
          ? { ...stock, data: [{ ...stock.data[0], companyId: "other" }] }
          : { data: [] },
    );
    const result = await loadAssistant(companyId, read);
    expect(result.sources.stock.state).toBe("error");
    expect(result.cards).toEqual([]);
  });
  it("retains independent source results when the other service fails", async () => {
    const read = reader().mockImplementation(async (path) => {
      if (path.startsWith("imports/")) throw Error("secret connection string");
      return path.startsWith("companies/")
        ? { data: { id: companyId, legalName: "A", isActive: true } }
        : stock;
    });
    const result = await loadAssistant(companyId, read);
    expect(result.cards).toHaveLength(2);
    expect(result.sources.imports.state).toBe("error");
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("does not read anything after a mismatched or inactive company response", async () => {
    for (const value of [
      { id: "other", isActive: true },
      { id: companyId, isActive: false },
    ]) {
      const read = vi
        .fn()
        .mockResolvedValue({ data: { ...value, legalName: "A" } });
      await expect(loadAssistant(companyId, read)).rejects.toThrow();
      expect(read).toHaveBeenCalledTimes(1);
    }
  });
  it("rejects inconsistent counts and a malformed source without fabricating advice", async () => {
    const read = reader().mockImplementation(async (path) =>
      path.startsWith("companies/")
        ? { data: { id: companyId, legalName: "A", isActive: true } }
        : path.startsWith("reports/")
          ? {
              ...stock,
              meta: {
                days: 30,
                totals: { variants: 1, outOfStock: 4, missingCost: 1 },
              },
            }
          : { data: [] },
    );
    const result = await loadAssistant(companyId, read);
    expect(result.sources.stock.state).toBe("error");
    expect(result.cards).toEqual([]);
  });
  it("partitions caches by tenant, user, company and permission set", () => {
    const identity = {
      tenantId: "t1",
      userId: "u1",
      companyId,
      permissions: ["inventory:read"],
    };
    const key = assistantKey(identity);
    expect(assistantKey({ ...identity, tenantId: "t2" })).not.toEqual(key);
    expect(assistantKey({ ...identity, userId: "u2" })).not.toEqual(key);
    expect(assistantKey({ ...identity, companyId: "c2" })).not.toEqual(key);
    expect(assistantKey({ ...identity, permissions: [] })).not.toEqual(key);
  });
  it("rejects contradictory stock flags and duplicate source identifiers", async () => {
    for (const rows of [
      [{ ...stock.data[0], available: 5 }],
      [{ ...stock.data[0], available: -1 }],
      [stock.data[0], stock.data[0]],
    ]) {
      const read = reader().mockImplementation(async (path) =>
        path.startsWith("companies/")
          ? { data: { id: companyId, legalName: "A", isActive: true } }
          : path.startsWith("reports/")
            ? {
                ...stock,
                data: rows,
                meta: {
                  days: 30,
                  totals: {
                    variants: rows.length,
                    outOfStock: rows.length,
                    missingCost: 0,
                  },
                },
              }
            : { data: [] },
      );
      const result = await loadAssistant(companyId, read);
      expect(result.sources.stock.state).toBe("error");
      expect(result.cards).toEqual([]);
    }
    const job = { id: "duplicate", companyId, status: "failed", errorCount: 1 };
    const read = reader().mockImplementation(async (path) =>
      path.startsWith("companies/")
        ? { data: { id: companyId, legalName: "A", isActive: true } }
        : path.startsWith("reports/")
          ? stock
          : { data: [job, job] },
    );
    expect((await loadAssistant(companyId, read)).sources.imports.state).toBe(
      "error",
    );
  });
  it("rejects the whole snapshot when either source reports a lost session", async () => {
    for (const denied of ["reports/", "imports/"]) {
      const read = reader().mockImplementation(async (path) => {
        if (path.startsWith(denied))
          throw new ApiError(401, "SESSION_REVOKED", "private");
        return path.startsWith("companies/")
          ? { data: { id: companyId, legalName: "A", isActive: true } }
          : path.startsWith("reports/")
            ? stock
            : { data: [] };
      });
      await expect(loadAssistant(companyId, read)).rejects.toMatchObject({
        status: 401,
      });
    }
  });
});
