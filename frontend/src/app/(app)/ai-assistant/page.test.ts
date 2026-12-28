// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AssistantPage from "./page";

const mocks = vi.hoisted(() => ({
  session: {
    data: undefined as unknown,
    isPending: false,
    isFetching: false,
    isError: false,
  },
  bff: vi.fn(),
}));
vi.mock("@/hooks/queries", () => ({
  useSession: () => mocks.session,
  useCompanies: () => ({ data: { data: [] }, isPending: false, isError: false }),
  useSelectCompany: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...actual, bff: mocks.bff };
});
const a = "a7d5fbc4-df8d-44b0-a0de-563726572612",
  b = "a7d5fbc4-df8d-44b0-a0de-563726572613";
const session = (companyId: string | null = a) => ({
  user: { id: "u1", tenantId: "t1", permissions: ["*"] },
  selectedCompanyId: companyId,
});
let client: QueryClient;
function view() {
  return React.createElement(
    QueryClientProvider,
    { client },
    React.createElement(AssistantPage),
  );
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(mocks.session, {
    data: session(),
    isPending: false,
    isFetching: false,
    isError: false,
  });
  mocks.bff.mockReset().mockImplementation(async (path: string) => {
    const id = path.includes(b) ? b : a;
    if (path.startsWith("companies/"))
      return {
        data: {
          id,
          legalName: id === a ? "Firma A" : "Firma B",
          isActive: true,
        },
      };
    if (path.startsWith("reports/"))
      return {
        data: [
          {
            companyId: id,
            variantId: "v",
            name: "Ürün",
            sku: "A",
            available: 0,
            outOfStock: true,
          },
        ],
        meta: {
          days: 30,
          totals: { variants: 1, outOfStock: 1, missingCost: 0 },
        },
      };
    return { data: [] };
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe("AI assistant connected read-only UI", () => {
  it("requires a selected company without reading backend resources", () => {
    mocks.session.data = session(null);
    render(view());
    expect(screen.getByText("Önce bir firma seç")).toBeTruthy();
    expect(mocks.bff).not.toHaveBeenCalled();
  });
  it("shows explanations and source links but never sends writes", async () => {
    render(view());
    await screen.findByText("Firma A");
    fireEvent.click(screen.getByRole("button", { name: "Gerekçeyi incele" }));
    expect(screen.getByText("Neye dayanıyor?")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /Kaynak ekranını aç/ })
        .getAttribute("href"),
    ).toBe("/reports/stock");
    for (const call of mocks.bff.mock.calls) expect(call).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /uygula/i })).toBeNull();
  });
  it("hides loaded values and explanations during session revalidation", async () => {
    const r = render(view());
    await screen.findByText("Firma A");
    mocks.session.isFetching = true;
    r.rerender(view());
    expect(screen.queryByText("Firma A")).toBeNull();
    expect(screen.getByText("Oturum ve firma doğrulanıyor…")).toBeTruthy();
  });
  it("removes the previous company immediately and clears local questions", async () => {
    const r = render(view());
    await screen.findByText("Firma A");
    fireEvent.click(
      screen.getByRole("button", { name: "Stokta neye bakmalıyım?" }),
    );
    mocks.session.data = session(b);
    r.rerender(view());
    expect(screen.queryByText("Firma A")).toBeNull();
    await screen.findByText("Firma B");
    expect(screen.queryByText(/Sonraki adım:/)).toBeNull();
  });
  it("does not continue using stale cards when refreshing fails", async () => {
    render(view());
    await screen.findByText("Firma A");
    mocks.bff.mockRejectedValue(Error("private"));
    fireEvent.click(screen.getByRole("button", { name: "Yeniden oku" }));
    await screen.findByText("Firma verileri okunamadı");
    expect(
      screen.queryByText("1 varyantta kullanılabilir stok yok"),
    ).toBeNull();
  });
  it("sends other questions to the read-only server Q&A and shows the answer as plain text", async () => {
    render(view());
    await screen.findByText("Firma A");
    const base = mocks.bff.getMockImplementation()!;
    mocks.bff.mockImplementation(async (path: string, init?: unknown) =>
      path === "ai-assistant/ask"
        ? {
            data: {
              answer: "<img src=x onerror=alert(1)> Stok yok.",
              facts_used: 3,
              provider: "rule",
              model: "rule-qa-v1",
            },
          }
        : base(path, init),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Öneriler hakkında soru" }),
      { target: { value: "Hava nasıl olacak?" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Soruyu yanıtla" }));
    await screen.findByText(/Stok yok\./);
    expect(document.querySelector("img")).toBeNull();
    expect(mocks.bff).toHaveBeenCalledWith("ai-assistant/ask", {
      method: "POST",
      body: { question: "Hava nasıl olacak?", company_id: a },
    });
  });
  it("shows a safe error when the server Q&A fails", async () => {
    render(view());
    await screen.findByText("Firma A");
    const base = mocks.bff.getMockImplementation()!;
    mocks.bff.mockImplementation(async (path: string, init?: unknown) => {
      if (path === "ai-assistant/ask") throw Error("secret-internal");
      return base(path, init);
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Öneriler hakkında soru" }),
      { target: { value: "Hava nasıl olacak?" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Soruyu yanıtla" }));
    await screen.findByRole("alert");
  });
  it("displays a valid empty state rather than a fabricated recommendation", async () => {
    mocks.bff.mockImplementation(async (path: string) =>
      path.startsWith("companies/")
        ? { data: { id: a, legalName: "Firma A", isActive: true } }
        : path.startsWith("reports/")
          ? {
              data: [],
              meta: {
                days: 30,
                totals: { variants: 0, outOfStock: 0, missingCost: 0 },
              },
            }
          : { data: [] },
    );
    render(view());
    await waitFor(() =>
      expect(
        screen.getByText("Okunabilen kayıtlardan uyarı üretilmedi"),
      ).toBeTruthy(),
    );
  });
});
