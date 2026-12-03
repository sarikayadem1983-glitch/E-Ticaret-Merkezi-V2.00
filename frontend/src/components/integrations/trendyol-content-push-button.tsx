'use client';

import { FileText } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useChannelAccounts, usePushTrendyolContent } from '@/hooks/queries';
import { errorMessage } from '@/lib/api';

/**
 * INT-TY-01b-1: writes this product's name and description to its approved
 * Trendyol content (manual, after confirmation). Hidden when the company has
 * no active Trendyol account. The backend checks permissions and skips
 * products without a linked, approved Trendyol content.
 */
export function TrendyolContentPushButton({
  companyId,
  productId,
}: {
  companyId: string;
  productId: string;
}) {
  const accounts = useChannelAccounts(companyId);
  const account = accounts.data?.find((a) => a.channel === 'trendyol' && a.isActive);
  const [open, setOpen] = useState(false);
  const push = usePushTrendyolContent(companyId, account?.id ?? '');

  if (!account) return null;

  return (
    <>
      <Button variant="outline" className="h-10" onClick={() => setOpen(true)}>
        <FileText className="size-4" aria-hidden />
        {"Ad/açıklamayı Trendyol'a gönder"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{"Ürün adı ve açıklaması Trendyol'a gönderilsin mi?"}</DialogTitle>
            <DialogDescription>
              {`Bu ürünün adı ve açıklaması "${account.name}" hesabındaki onaylı Trendyol içeriğine yazılır. Yalnız Trendyol'dakinden farklı alanlar gönderilir; boş açıklama gönderilmez, 100 karakteri aşan ad gönderilmez. Marka, kategori, özellikler ve görseller değişmez. Trendyol'la eşleşmemiş ürün atlanır. Sonuç Entegrasyonlar > Senkron logu'nda görünür.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button
              disabled={push.isPending}
              onClick={() =>
                push.mutate([productId], {
                  onSuccess: (r) => {
                    setOpen(false);
                    toast.success(
                      r.data.duplicate
                        ? 'Bu ürün için bu dakika içinde başlatılmış iş zaten var.'
                        : 'Gönderme işi kuyruğa alındı.',
                    );
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              Gönder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
