'use client';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="tr">
      <body className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 font-sans text-slate-900">
        <main
          role="alert"
          className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm"
        >
          <h1 className="text-xl font-bold text-slate-900">Beklenmeyen bir hata oluştu</h1>
          <p className="mt-2 text-sm text-slate-600">
            Uygulama geçici bir sorunla karşılaştı. Sayfayı yeniden deneyebilir veya panele
            dönebilirsiniz.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex h-10 items-center justify-center rounded-lg bg-[#f97316] px-4 text-sm font-semibold text-[#0f172a] hover:bg-[#fb923c]"
            >
              Tekrar dene
            </button>
            <a
              href="/dashboard"
              className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Panele dön
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
