"use client";

import { useState } from "react";
import Link from "next/link";
import { Building2, ArrowRight, Database, Info, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useCompanies, useSelectCompany, useSession } from "@/hooks/queries";
import { useAskAssistant, useAssistant } from "@/hooks/ai-assistant";
import { errorMessage } from "@/lib/api";
import {
  assistantKey,
  explain,
  type AssistantIdentity,
  type AdviceCard,
} from "@/lib/ai-assistant";

const sourceLabel = {
  ready: "Okundu",
  forbidden: "Erişim yok",
  error: "Okunamadı",
};

export default function AssistantPage() {
  const session = useSession();
  if (session.isPending || session.isFetching)
    return <p role="status">Oturum ve firma doğrulanıyor…</p>;
  if (session.isError || !session.data)
    return (
      <p role="alert">
        Oturum doğrulanamadı. Sayfayı yenileyerek tekrar giriş yapın.
      </p>
    );
  const { user, selectedCompanyId } = session.data;
  if (!selectedCompanyId) return <AssistantCompanyPicker />;
  const identity = {
    tenantId: user.tenantId,
    userId: user.id,
    companyId: selectedCompanyId,
    permissions: user.permissions,
  };
  return (
    <AssistantWorkspace
      key={JSON.stringify(assistantKey(identity))}
      identity={identity}
    />
  );
}

function AssistantCompanyPicker() {
  const companies = useCompanies({
    page: 1,
    search: "",
    status: "active",
    perPage: 100,
  });
  const select = useSelectCompany();
  const list = companies.data?.data ?? [];

  return (
    <>
      <PageHeader
        title="Bugün ne yapmalıyım?"
        description="AI Mağaza Asistanı · Salt-okunur ilk sürüm"
      />
      <div className="saas-card p-8">
        <h2 className="font-semibold">Önce bir firma seç</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Aşağıdan veya üst menüdeki firma seçiciden bir firma seçin. Tüm
          firmaların verileri bu panelde birleştirilmez.
        </p>
        {companies.isPending ? (
          <p role="status" className="mt-4 text-sm text-muted-foreground">
            Firmalar yükleniyor…
          </p>
        ) : companies.isError ? (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {errorMessage(companies.error)}
          </p>
        ) : list.length === 0 ? (
          <div className="mt-4">
            <p className="text-sm text-muted-foreground">
              Henüz aktif firma bulunmuyor.
            </p>
            <Button asChild variant="brand" className="mt-3">
              <Link href="/companies/new">Yeni firma ekle</Link>
            </Button>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            {list.map((c) => (
              <Button
                key={c.id}
                type="button"
                variant="outline"
                disabled={select.isPending}
                onClick={() => select.mutate(c.id)}
              >
                <Building2 className="size-4 text-brand-orange" aria-hidden />
                {c.legalName}
              </Button>
            ))}
          </div>
        )}
        {select.isError && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {errorMessage(select.error)}
          </p>
        )}
      </div>
    </>
  );
}

function AssistantWorkspace({ identity }: { identity: AssistantIdentity }) {
  const query = useAssistant(identity);
  const [filter, setFilter] = useState<"all" | "high" | "data">("all");
  const [question, setQuestion] = useState<
    "stock" | "cost" | "imports" | "safety" | null
  >(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [unsupported, setUnsupported] = useState(false);
  const ask = useAskAssistant(identity.companyId);
  // Never display old query data while a fresh permission-sensitive read is pending.
  const snapshot = !query.isFetching && !query.isError ? query.data : undefined;
  const cards = (snapshot?.cards ?? []).filter(
    (c) =>
      filter === "all" ||
      (filter === "high" ? c.priority === "high" : c.id === "cost"),
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim().toLocaleLowerCase("tr");
    if (!text) return;
    const topic = text.includes("stok")
      ? "stock"
      : text.includes("maliyet") || text.includes("kâr") || text.includes("kar")
        ? "cost"
        : text.includes("aktarma")
          ? "imports"
          : text.includes("onay") ||
              text.includes("güven") ||
              text.includes("otomatik")
            ? "safety"
            : null;
    setQuestion(topic);
    setUnsupported(false);
    ask.reset();
    // Known topics are explained locally; anything else goes to the read-only server Q&A.
    if (topic === null) ask.mutate(input.trim());
    setInput("");
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Bugün ne yapmalıyım?"
        description="AI Mağaza Asistanı · Verilerini oku, gerekçeyi incele, sonraki adımı seç."
        actions={
          <Button
            variant="outline"
            onClick={() => {
              setQuestion(null);
              setUnsupported(false);
              ask.reset();
              setExpanded(null);
              void query.refetch();
            }}
            disabled={query.isFetching}
          >
            <RefreshCw className="size-4" aria-hidden />
            Yeniden oku
          </Button>
        }
      />
      <section
        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-5"
        aria-label="Çalışma kapsamı"
      >
        <div>
          <div className="flex items-center gap-2 font-semibold text-brand-navy">
            <ShieldCheck className="size-5" aria-hidden />
            Kontrol sende. Bu sürüm yalnız okur.
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Fiyat, stok ve ürün değiştirmez. Öneriler mevcut kayıtlar üzerinde
            kurallarla hazırlanır; dış AI çağrısı yapılmaz.
          </p>
        </div>
        <span className="rounded-full border bg-white px-3 py-1 text-xs">
          Salt-okunur
        </span>
      </section>
      {query.isFetching && (
        <p role="status" className="rounded-xl border p-7">
          Seçili firmanın güncel kayıtları okunuyor…
        </p>
      )}
      {query.isError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-5"
        >
          <h2 className="font-semibold">Firma verileri okunamadı</h2>
          <p className="mt-2 text-sm">
            Firma erişimi, etkinlik durumu veya bağlantı doğrulanamadı. Firma
            seçimini kontrol edip yeniden deneyin. Önceki veriler gösterilmiyor.
          </p>
        </div>
      )}
      {snapshot && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-brand-navy">
              {snapshot.company.name}
            </h2>
            <p className="text-xs text-muted-foreground">
              Okuma: {new Date(snapshot.readAt).toLocaleString("tr-TR")}
            </p>
          </div>
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
            <section aria-label="Önerilen işler" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold">
                  Öncelikli kontroller{" "}
                  <span className="ml-2 rounded-full bg-muted px-2 py-1 text-xs">
                    {snapshot.cards.length}
                  </span>
                </h2>
                <div
                  role="group"
                  aria-label="Öneri filtresi"
                  className="flex flex-wrap gap-1"
                >
                  {(
                    [
                      ["all", "Tümü"],
                      ["high", "Öncelikli"],
                      ["data", "Bilgi eksik"],
                    ] as const
                  ).map(([value, label]) => (
                    <Button
                      key={value}
                      size="sm"
                      variant={filter === value ? "secondary" : "ghost"}
                      aria-pressed={filter === value}
                      onClick={() => setFilter(value)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
              {cards.map((card) => (
                <Advice
                  key={card.id}
                  card={card}
                  open={expanded === card.id}
                  toggle={() =>
                    setExpanded(expanded === card.id ? null : card.id)
                  }
                />
              ))}
              {!cards.length && (
                <div className="rounded-xl border border-dashed bg-card p-8 text-sm">
                  <h3 className="font-semibold">
                    {snapshot.cards.length
                      ? "Bu filtrede öneri yok"
                      : "Okunabilen kayıtlardan uyarı üretilmedi"}
                  </h3>
                  <p className="mt-2 text-muted-foreground">
                    Bu sonuç mağazanın tamamının sorunsuz olduğunu göstermez.
                    Sağdaki kaynak durumlarını ve inceleme kapsamını kontrol et.
                  </p>
                </div>
              )}
              <p className="flex gap-2 text-xs leading-6 text-muted-foreground">
                <Info className="mt-1 size-4 shrink-0" aria-hidden />
                İlk sürüm stok, izin verilen maliyet eksikliği ve son 20 içe
                aktarma kaydını inceler. Kârlılık, hakediş, kampanya
                optimizasyonu ve otonom işlem bu sürümde yoktur.
              </p>
            </section>
            <aside className="space-y-4">
              <section className="saas-card p-5">
                <h2 className="flex items-center gap-2 font-semibold text-brand-navy">
                  <Sparkles className="size-4" aria-hidden />
                  Önerileri birlikte inceleyelim
                </h2>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  Açıklamalar bu okumadaki kayıtlara dayanır. Bu sürüm serbest
                  sohbet veya LLM kullanmaz.
                </p>
                <div className="mt-4 grid gap-2">
                  {(
                    [
                      ["stock", "Stokta neye bakmalıyım?"],
                      ["cost", "Maliyet kaydı neden önemli?"],
                      ["imports", "İçe aktarmada sorun var mı?"],
                      ["safety", "Benim yerime işlem yapılır mı?"],
                    ] as const
                  ).map(([topic, label]) => (
                    <button
                      key={topic}
                      onClick={() => {
                        setQuestion(topic);
                        setUnsupported(false);
                      }}
                      className="min-h-10 rounded-md border bg-muted/40 px-3 py-2 text-left text-xs hover:bg-muted"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <form onSubmit={submit} className="mt-4 flex gap-2">
                  <input
                    aria-label="Öneriler hakkında soru"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    maxLength={240}
                    placeholder="Stok veya maliyet hakkında sor"
                    className="h-10 min-w-0 flex-1 rounded-md border px-2 text-xs"
                  />
                  <Button size="icon" type="submit" aria-label="Soruyu yanıtla">
                    <ArrowRight className="size-4" aria-hidden />
                  </Button>
                </form>
                {question && (
                  <p
                    role="status"
                    className="mt-4 rounded-md bg-emerald-50 p-3 text-sm leading-6"
                  >
                    {explain(snapshot, question)}
                  </p>
                )}
                {ask.isPending && (
                  <p role="status" className="mt-4 text-sm text-muted-foreground">
                    Cevap hazırlanıyor…
                  </p>
                )}
                {ask.isSuccess && (
                  <p
                    role="status"
                    className="mt-4 rounded-md bg-emerald-50 p-3 text-sm leading-6"
                  >
                    {ask.data.answer}
                  </p>
                )}
                {ask.isError && (
                  <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm">
                    {errorMessage(ask.error)}
                  </p>
                )}
              </section>
              <section className="saas-card p-5">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Database className="size-4" aria-hidden />
                  Kaynakların durumu
                </h2>
                <dl className="mt-3 divide-y text-xs">
                  {(
                    [
                      ["stock", "Stok ve maliyet raporu"],
                      ["imports", "Son içe aktarmalar"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} className="flex justify-between gap-3 py-3">
                      <dt>{label}</dt>
                      <dd
                        className={
                          snapshot.sources[key].state === "ready"
                            ? "text-emerald-700"
                            : "text-amber-800"
                        }
                      >
                        {sourceLabel[snapshot.sources[key].state]}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs leading-5 text-muted-foreground">
                  Okundu, yalnız yanıt alındığını gösterir. Kayıtlar
                  yetkilerinle sınırlıdır; boş rapor firmanın verisiz veya
                  sorunsuz olduğunu kanıtlamaz. Tutarlara yeniden hesap
                  uygulanmaz.
                </p>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

function Advice({
  card,
  open,
  toggle,
}: {
  card: AdviceCard;
  open: boolean;
  toggle: () => void;
}) {
  return (
    <article className="saas-card p-5 shadow-xs">
      <div className="mb-3 flex items-center gap-2 text-xs">
        <span
          className={
            card.priority === "high"
              ? "rounded bg-red-50 px-2 py-1 text-red-800"
              : "rounded bg-amber-50 px-2 py-1 text-amber-800"
          }
        >
          {card.priority === "high" ? "Öncelikli" : "İncele"}
        </span>
        <span className="text-muted-foreground">{card.category}</span>
      </div>
      <h3 className="font-semibold text-brand-navy">{card.title}</h3>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {card.description}
      </p>
      <div className="mt-4 flex justify-end">
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open}
          onClick={toggle}
        >
          {open ? "Gerekçeyi kapat" : "Gerekçeyi incele"}
        </Button>
      </div>
      {open && (
        <div className="mt-4 border-t pt-4">
          <h4 className="text-sm font-semibold">Neye dayanıyor?</h4>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
            {card.evidence.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          <p className="mt-4 text-sm">{card.nextStep}</p>
          <p className="mt-2 text-xs text-muted-foreground">
            İlgili ekranda firma filtresini yeniden kontrol et. Bu bağlantı bir
            işlem uygulamaz.
          </p>
          <Button variant="outline" asChild className="mt-3">
            <Link href={card.href}>
              Kaynak ekranını aç
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </div>
      )}
    </article>
  );
}
