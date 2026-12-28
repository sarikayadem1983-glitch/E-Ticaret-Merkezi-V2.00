import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="saas-card w-full max-w-md p-8 text-center">
        <p className="font-mono text-sm font-semibold text-brand-orange">404</p>
        <h1 className="mt-2 text-2xl font-bold text-brand-navy">Sayfa bulunamadı</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Aradığınız sayfa taşınmış, silinmiş veya adresi yanlış yazılmış olabilir.
        </p>
        <div className="mt-6 flex justify-center">
          <Button asChild variant="brand">
            <Link href="/dashboard">Panele dön</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
