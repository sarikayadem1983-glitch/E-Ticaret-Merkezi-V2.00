/**
 * CRM-01: customer personal data. Stored only encrypted (one JSON per customer);
 * every value here is personal data and must never reach logs, errors, sync
 * stats or audit before/after.
 */
export interface CustomerAddress {
  fullName: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  postalCode: string | null;
  phone: string | null;
}

export interface InvoiceAddress extends CustomerAddress {
  company: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
}

export interface CustomerPii {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  shipping: CustomerAddress | null;
  invoice: InvoiceAddress | null;
}

const ADDRESS_KEYS = [
  'fullName',
  'address',
  'city',
  'district',
  'postalCode',
  'phone',
] as const;

/** Flattens to string values for the envelope cipher; null fields are left out. */
export function flattenPii(p: CustomerPii): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v: string | null) => {
    if (v !== null) out[k] = v;
  };
  put('firstName', p.firstName);
  put('lastName', p.lastName);
  put('email', p.email);
  put('phone', p.phone);
  if (p.shipping) for (const k of ADDRESS_KEYS) put(`s.${k}`, p.shipping[k]);
  if (p.invoice) {
    for (const k of ADDRESS_KEYS) put(`i.${k}`, p.invoice[k]);
    put('i.company', p.invoice.company);
    put('i.taxNumber', p.invoice.taxNumber);
    put('i.taxOffice', p.invoice.taxOffice);
  }
  return out;
}

export function unflattenPii(r: Readonly<Record<string, string>>): CustomerPii {
  const g = (k: string) => (Object.hasOwn(r, k) ? r[k] : null);
  const has = (prefix: string) =>
    Object.keys(r).some((k) => k.startsWith(prefix));
  const address = (prefix: string): CustomerAddress => ({
    fullName: g(`${prefix}fullName`),
    address: g(`${prefix}address`),
    city: g(`${prefix}city`),
    district: g(`${prefix}district`),
    postalCode: g(`${prefix}postalCode`),
    phone: g(`${prefix}phone`),
  });
  return {
    firstName: g('firstName'),
    lastName: g('lastName'),
    email: g('email'),
    phone: g('phone'),
    shipping: has('s.') ? address('s.') : null,
    invoice: has('i.')
      ? {
          ...address('i.'),
          company: g('i.company'),
          taxNumber: g('i.taxNumber'),
          taxOffice: g('i.taxOffice'),
        }
      : null,
  };
}

// ---- masking (server side: decrypted in memory, only the mask leaves) ----

const STARS = '***';
const first = (s: string) => Array.from(s)[0] ?? '';

/** "Ayşe Nur Yılmaz" → "A*** N*** Y***". */
export function maskName(name: string | null): string | null {
  if (!name) return null;
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.length
    ? words.map((w) => `${first(w)}${STARS}`).join(' ')
    : null;
}

/** Stricter than common/mask-email (domain hidden too): "ayse@gmail.com" → "a***@g***.com". */
export function maskCustomerEmail(email: string | null): string | null {
  if (!email) return null;
  const m = /^([^@\s]+)@([^@\s.]+)(?:\.[^@\s.]+)*(\.[^@\s.]+)$/.exec(
    email.trim(),
  );
  if (!m) return STARS;
  return `${first(m[1])}${STARS}@${first(m[2])}${STARS}${m[3]}`;
}

/** Only the last two digits stay: "+90 532 123 45 67" → "*** ** 67". */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  return digits.length < 4 ? STARS : `${STARS} ** ${digits.slice(-2)}`;
}
