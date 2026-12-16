import { expect, test } from "@playwright/test";
import { APP_ORIGIN, newAccount, randomVkn, register } from "./helpers";

/** IMP-03: the address field reaches the backend and shows its refusal. */
test("import from an address refuses a private one with a message", async ({
  page,
}) => {
  await register(page, newAccount("urlimport"));
  const company = `URL Firma ${Date.now()}`;
  const created = await page.request.post("/api/bff/companies", {
    headers: { Origin: APP_ORIGIN, "x-tm-csrf": "1" },
    data: {
      legalName: company,
      taxNumber: randomVkn(),
      taxOffice: "Kadıköy",
      addressLine: "Moda Cad. No: 1",
      district: "Kadıköy",
      city: "İstanbul",
    },
  });
  expect(created.status()).toBe(201);

  await page.goto("/products/import");
  await page.getByLabel("Firma").selectOption({ label: company });
  await page
    .getByLabel(/CSV dosyasının adresi/)
    .fill("https://127.0.0.1/urunler.csv");
  await page.getByRole("button", { name: "Adresten al ve kuyruğa al" }).click();

  await expect(page.getByText("Bu adrese izin verilmiyor")).toBeVisible();
});
