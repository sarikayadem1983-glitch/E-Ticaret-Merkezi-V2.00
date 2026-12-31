'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAnswerTrendyolQuestion } from '@/hooks/queries';
import { ApiError, errorMessage } from '@/lib/api';
import {
  ANSWER_MAX,
  ANSWER_MIN,
  type ChannelQuestion,
} from '@/services/channel-questions';

/**
 * Bekleyen bir Trendyol müşteri sorusunu önizleme ve açık onay ile yanıtlar.
 * İstek yalnızca onay penceresindeki "Trendyol'a gönder" düğmesiyle gider.
 */
export function AnswerForm({ question }: { question: ChannelQuestion }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resultUnknown, setResultUnknown] = useState(false);

  const answer = useAnswerTrendyolQuestion();
  // `isPending` lags a render behind: a fast double click would send twice.
  const sending = useRef(false);
  const trimmed = text.trim();
  const tooShort = trimmed.length < ANSWER_MIN;
  const tooLong = trimmed.length > ANSWER_MAX;
  const canPreview = !tooShort && !tooLong;

  const inputId = `answer-text-${question.id}`;
  const hintId = `answer-hint-${question.id}`;

  const openPreview = () => {
    if (!canPreview) return;
    setSubmitError(null);
    setResultUnknown(false);
    setPreviewOpen(true);
  };

  const submit = () => {
    if (sending.current || answer.isPending || resultUnknown || !canPreview) return;
    sending.current = true;
    setSubmitError(null);
    answer.mutate(
      {
        companyId: question.companyId,
        accountId: question.channelAccountId,
        questionId: question.id,
        text: trimmed,
      },
      {
        onSuccess: () => {
          toast.success("Yanıt Trendyol'a gönderildi.");
          setPreviewOpen(false);
          setOpen(false);
          setText('');
          setSubmitError(null);
          setResultUnknown(false);
        },
        onError: (err) => {
          setSubmitError(errorMessage(err));
          if (err instanceof ApiError && err.code === 'CHANNEL_RESULT_UNKNOWN') {
            setResultUnknown(true);
          }
        },
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };

  if (!open) {
    return (
      <div className="pt-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setOpen(true)}
        >
          Yanıtla
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-[var(--border-default)] bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={inputId}>Yanıtınız</Label>
        <span className="text-xs text-muted-foreground tabular-nums">
          {text.length}/{ANSWER_MAX}
        </span>
      </div>

      <Textarea
        id={inputId}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={ANSWER_MAX}
        rows={3}
        placeholder="Müşteriye gönderilecek yanıtı yazın…"
        disabled={answer.isPending}
        aria-describedby={tooShort ? hintId : undefined}
      />

      {tooShort && (
        <p id={hintId} className="text-xs text-muted-foreground">
          Yanıt en az {ANSWER_MIN} karakter olmalıdır.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={answer.isPending}
          onClick={() => setOpen(false)}
        >
          Kapat
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!canPreview || answer.isPending}
          onClick={openPreview}
        >
          Önizle
        </Button>
      </div>

      <Dialog
        open={previewOpen}
        onOpenChange={(next) => {
          if (!next && !answer.isPending) setPreviewOpen(false);
        }}
      >
        <DialogContent
          className="sm:max-w-lg"
          showCloseButton={!answer.isPending}
          onEscapeKeyDown={(e) => {
            if (answer.isPending) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (answer.isPending) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (answer.isPending) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>Yanıtı önizle</DialogTitle>
            <DialogDescription>
              Bu yanıt Trendyol&apos;a gönderilir ve müşteri görür. Gönderdikten
              sonra buradan değiştiremezsiniz.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">
                Müşteri sorusu
              </p>
              <p className="text-sm whitespace-pre-wrap text-slate-900">
                {question.question}
              </p>
            </div>

            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
              <p className="mb-1 text-xs font-semibold text-[var(--finance-green-text)]">
                Gönderilecek yanıt
              </p>
              <p className="text-sm whitespace-pre-wrap text-slate-900">
                {trimmed}
              </p>
            </div>

            {submitError && (
              <Alert variant="destructive">
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={answer.isPending}
              onClick={() => setPreviewOpen(false)}
            >
              Vazgeç
            </Button>
            <Button
              type="button"
              disabled={answer.isPending || resultUnknown}
              aria-busy={answer.isPending}
              onClick={submit}
            >
              Trendyol&apos;a gönder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
