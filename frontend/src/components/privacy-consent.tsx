'use client';

import Link from 'next/link';
import { useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';

/**
 * OPS-05: required KVKK privacy notice acknowledgement for invitation
 * acceptance. The caller sends PRIVACY_NOTICE_VERSION only when `checked`.
 */
export function PrivacyConsent({
  checked,
  onChange,
  error,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div>
      <div className="flex items-start gap-3">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={checked}
          onCheckedChange={(v) => onChange(v === true)}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
        />
        <label htmlFor={id} className="text-sm leading-5">
          <Link
            href="/aydinlatma-metni"
            target="_blank"
            rel="noopener"
            className="font-medium text-brand-navy underline underline-offset-4"
          >
            KVKK Aydınlatma Metni
          </Link>
          &apos;ni okudum ve kişisel verilerimin bu metinde açıklandığı şekilde
          işlenmesini anladım.
        </label>
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
