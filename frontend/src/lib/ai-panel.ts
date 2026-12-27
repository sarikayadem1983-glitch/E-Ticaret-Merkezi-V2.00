/**
 * AI Mağaza Yönetim Paneli ayrı bir uygulamadır ve ayrı oturumla çalışır;
 * adres tanımlı değilse bağlantı görünmez.
 */
export const AI_PANEL_LABEL = 'AI Mağaza Yönetim Paneli';

export function aiPanelUrl(
  raw: string | undefined = process.env.NEXT_PUBLIC_AI_PANEL_URL,
): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.href
      : null;
  } catch {
    return null;
  }
}
