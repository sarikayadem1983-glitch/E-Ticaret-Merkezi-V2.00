import { useSyncExternalStore } from 'react';

/**
 * Which orders already had their cargo label printed. Kept in this browser only
 * (localStorage, order ids, no personal data): the server stores no print state.
 */
const KEY = 'etm.labels-printed';
const MAX = 5000;
const listeners = new Set<() => void>();
let cache: { raw: string | null; ids: ReadonlySet<string> } = { raw: null, ids: new Set() };
const EMPTY: ReadonlySet<string> = new Set();

function read(): ReadonlySet<string> {
  if (typeof window === 'undefined') return EMPTY;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (raw === cache.raw) return cache.ids;
  let ids: string[] = [];
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    ids = [];
  }
  cache = { raw, ids: new Set(ids) };
  return cache.ids;
}

export function markLabelsPrinted(orderIds: string[]): void {
  if (orderIds.length === 0) return;
  const merged = [...new Set([...read(), ...orderIds])].slice(-MAX);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(merged));
  } catch {
    return;
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  window.addEventListener('storage', l);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', l);
  };
}

export function usePrintedLabels(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}
