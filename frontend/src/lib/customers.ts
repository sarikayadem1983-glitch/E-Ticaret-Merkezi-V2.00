import type { Customer, CustomerAddress } from './types';

/** CRM-02: permission checks only hide controls; the backend decides again. */
export function hasPermission(perms: readonly string[], p: string): boolean {
  return perms.includes('*') || perms.includes(p);
}

/** Mirrors the backend rule: only the marketplace customer id is searchable. */
export function isValidCustomerSearch(v: string): boolean {
  return /^[A-Za-z0-9-]{1,100}$/.test(v);
}

/** Masked name for lists and headers; never personal data in clear. */
export function customerTitle(
  c: Pick<Customer, 'anonymized' | 'name' | 'externalCustomerId'>,
): string {
  if (c.anonymized) return 'Anonimleştirilmiş müşteri';
  return c.name ?? `Müşteri ${c.externalCustomerId}`;
}

/** One line per address; empty parts are left out. */
export function formatAddress(a: CustomerAddress | null | undefined): string {
  if (!a) return '';
  const place = [a.district, a.city].filter(Boolean).join(' / ');
  return [a.address, [a.postalCode, place].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}
