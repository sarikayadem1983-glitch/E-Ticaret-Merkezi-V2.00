'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function AppError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div role="alert" className="saas-card w-full max-w-md p-8 text-center">
        <h1 className="text-xl font-bold text-brand-navy">Bir hata oluştu</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Sayfa yüklenirken beklenmeyen bir sorun yaşandı. Tekrar deneyebilir veya panele
          dönebilirsiniz.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button type="button" variant="brand" onClick={() => reset()}>
            Tekrar dene
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard">Panele dön</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
