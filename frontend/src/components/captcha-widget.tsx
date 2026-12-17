'use client';

import { useEffect, useRef, useState } from 'react';
import { CAPTCHA_SCRIPT, type CaptchaConfig } from '@/lib/captcha';

interface Api {
  render: (
    el: HTMLElement,
    opts: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => string;
  reset: (id?: string) => void;
  remove?: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: Api;
    hcaptcha?: Api;
  }
}

const loading = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  const known = loading.get(src);
  if (known) return known;
  const p = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading.delete(src);
      reject(new Error('captcha script'));
    };
    document.head.appendChild(s);
  });
  loading.set(src, p);
  return p;
}

/** Renders the provider widget and reports a token, or null when it expires or fails. `resetKey` clears a used token. */
export function CaptchaWidget({
  config,
  onToken,
  resetKey = 0,
}: {
  config: CaptchaConfig;
  onToken: (token: string | null) => void;
  resetKey?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [failed, setFailed] = useState(false);
  const cb = useRef(onToken);
  useEffect(() => {
    cb.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let cancelled = false;
    void loadScript(CAPTCHA_SCRIPT[config.provider])
      .then(() => {
        const api = config.provider === 'turnstile' ? window.turnstile : window.hcaptcha;
        if (cancelled || !api || !box.current || widgetId.current) return;
        widgetId.current = api.render(box.current, {
          sitekey: config.siteKey,
          callback: (t) => cb.current(t),
          'expired-callback': () => cb.current(null),
          'error-callback': () => cb.current(null),
        });
      })
      .catch(() => {
        setFailed(true);
        cb.current(null);
      });
    return () => {
      cancelled = true;
      const api = config.provider === 'turnstile' ? window.turnstile : window.hcaptcha;
      if (widgetId.current && api?.remove) api.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [config]);

  useEffect(() => {
    if (resetKey === 0 || !widgetId.current) return;
    const api = config.provider === 'turnstile' ? window.turnstile : window.hcaptcha;
    api?.reset(widgetId.current);
    cb.current(null);
  }, [resetKey, config.provider]);

  return (
    <div>
      <div ref={box} data-testid="captcha-widget" className="min-h-[65px]" />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Doğrulama yüklenemedi. Sayfayı yenileyin veya reklam engelleyiciyi kapatın.
        </p>
      )}
    </div>
  );
}
