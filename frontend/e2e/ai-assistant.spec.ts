/** Browser integration of the real page with mocked, read-only BFF contracts. Not an auth/DB test. */
import { expect, test } from "@playwright/test";

const companyId = "a7d5fbc4-df8d-44b0-a0de-563726572612";
test("daily assistant reads sources, explains advice and sends no writes", async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? "http://localhost:3000");
  await context.addCookies([
    {
      name: origin.protocol === "https:" ? "__Host-tm_sid" : "tm_sid",
      value: "assistant-ui-fixture",
      url: origin.origin,
      httpOnly: true,
      secure: origin.protocol === "https:",
      sameSite: "Lax",
    },
  ]);
  const writes: string[] = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    if (req.method() !== "GET") {
      writes.push(req.method() + " " + req.url());
      await route.fulfill({
        status: 405,
        json: { error: { code: "READ_ONLY", message: "No writes" } },
      });
      return;
    }
    const url = new URL(req.url()),
      p = url.pathname;
    let result: unknown;
    if (p === "/api/session")
      result = {
        data: {
          user: {
            id: "u1",
            tenantId: "t1",
            name: "Test Kullanıcısı",
            email: "fixture@test.local",
            permissions: ["*"],
            tenant: { id: "t1", name: "Test mağaza", slug: "fixture" },
            canManageUsers: false,
          },
          selectedCompanyId: companyId,
        },
      };
    else if (p.endsWith("/companies/" + companyId))
      result = {
        data: {
          id: companyId,
          legalName: "Asistan Test Firması",
          isActive: true,
        },
      };
    else if (p.endsWith("/companies"))
      result = {
        data: [
          { id: companyId, legalName: "Asistan Test Firması", isActive: true },
        ],
        meta: { page: 1, per_page: 50, total: 1 },
      };
    else if (p.endsWith("/reports/stock")) {
      expect(url.searchParams.get("company_id")).toBe(companyId);
      result = {
        data: [
          {
            companyId,
            variantId: "v1",
            name: "Ürün",
            sku: "A",
            available: 0,
            outOfStock: true,
          },
        ],
        meta: {
          days: 30,
          totals: { variants: 1, outOfStock: 1, missingCost: 1 },
        },
      };
    } else if (p.endsWith("/imports/products/jobs")) {
      expect(url.searchParams.get("company_id")).toBe(companyId);
      result = { data: [] };
    } else if (p.endsWith("/plan"))
      result = { data: { products: { pazarvision: true, faturakes: false } } };
    else if (p.endsWith("/notifications"))
      result = { data: [], meta: { unreadCount: 0, nextCursor: null } };
    else result = { data: [] };
    await route.fulfill({ status: 200, json: result });
  });
  await page.goto("/ai-assistant");
  await expect(
    page.getByRole("heading", { name: "Bugün ne yapmalıyım?" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "1 varyantta kullanılabilir stok yok" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Gerekçeyi incele" }).first().click();
  await expect(
    page.getByRole("heading", { name: "Neye dayanıyor?" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Benim yerime işlem yapılır mı?" })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Bu panel yalnız mevcut verileri okur",
  );
  await page.getByRole("button", { name: "Bilgi eksik", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "1 varyantın alış maliyeti eksik" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "1 varyantta kullanılabilir stok yok" }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(writes).toEqual([]);
});
