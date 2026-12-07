import { Prisma } from '../../generated/prisma/client.js';
import { text } from './invoice-calc.js';
import type { InvoiceLine, InvoiceProfile, InvoiceTotals, Party } from './invoice-calc.js';

/**
 * e-Fatura motoru: UBL-TR 1.2 XML üretimi (docs/E_INVOICE_ENGINE.md §3).
 * FaturaKes `lib/ubl.js` (SHA-256 d4a31c9a06f5) TypeScript uyarlaması; çıktı aynı yapıdadır.
 * Tutarlar Decimal ile biçimlenir (float toplama yok).
 */
const ROUND = Prisma.Decimal.ROUND_HALF_UP;
const D = (v: unknown): Prisma.Decimal => {
  try {
    const d = new Prisma.Decimal(v === undefined || v === null || v === '' ? 0 : (v as string | number | Prisma.Decimal));
    return d.isFinite() ? d : new Prisma.Decimal(0);
  } catch {
    return new Prisma.Decimal(0);
  }
};

export function xmlEscape(value: unknown): string {
  return text(value)
    // oxlint-disable-next-line no-control-regex -- XML 1.0'da geçersiz kontrol karakterleri atılır
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function num(value: unknown, digits = 2): string {
  const fixed = D(value).toFixed(digits, ROUND);
  return /^-0(\.0+)?$/.test(fixed) ? D(0).toFixed(digits) : fixed;
}

/** Sondaki sıfırları atar: "20.00" → "20", "2.50" → "2.5". */
const trim = (s: string): string => (s.includes('.') ? s.replace(/\.?0+$/, '') : s) || '0';

const taxIdScheme = (taxId: string): 'VKN' | 'TCKN' => (taxId.length === 10 ? 'VKN' : 'TCKN');

function partyXml(party: Party, cityFallback: string): string {
  const taxId = String(party.taxId ?? '').replace(/\D/g, '');
  const name = String(party.name ?? '').trim() || '-';
  const city = String(party.city ?? '').trim() || cityFallback;
  const district = String(party.district ?? '').trim() || city;
  const street = String(party.address ?? '').trim() || '-';
  const office = String(party.taxOffice ?? '').trim() || city;

  const contactParts: string[] = [];
  if (party.phone) contactParts.push(`      <cbc:Telephone>${xmlEscape(party.phone)}</cbc:Telephone>`);
  if (party.email) contactParts.push(`      <cbc:ElectronicMail>${xmlEscape(party.email)}</cbc:ElectronicMail>`);
  const contact = contactParts.length ? `\n    <cac:Contact>\n${contactParts.join('\n')}\n    </cac:Contact>` : '';

  return `  <cac:Party>
    <cac:PartyIdentification>
      <cbc:ID schemeID="${taxIdScheme(taxId)}">${xmlEscape(taxId)}</cbc:ID>
    </cac:PartyIdentification>
    <cac:PartyName>
      <cbc:Name>${xmlEscape(name)}</cbc:Name>
    </cac:PartyName>
    <cac:PostalAddress>
      <cbc:StreetName>${xmlEscape(street)}</cbc:StreetName>
      <cbc:CitySubdivisionName>${xmlEscape(district)}</cbc:CitySubdivisionName>
      <cbc:CityName>${xmlEscape(city)}</cbc:CityName>
      <cac:Country>
        <cbc:Name>TÜRKİYE</cbc:Name>
      </cac:Country>
    </cac:PostalAddress>
    <cac:PartyTaxScheme>
      <cac:TaxScheme>
        <cbc:Name>${xmlEscape(office)}</cbc:Name>
      </cac:TaxScheme>
    </cac:PartyTaxScheme>${contact}
  </cac:Party>`;
}

export interface TaxGroup {
  rate: string;
  taxable: string;
  tax: string;
}

type TaxLine = Pick<InvoiceLine, 'vatRate' | 'lineNet' | 'lineVat'>;

/** Satırları KDV oranına göre toplar; artan orana göre sıralı. */
export function taxGroups(lines: TaxLine[]): TaxGroup[] {
  const groups = new Map<string, { rate: Prisma.Decimal; taxable: Prisma.Decimal; tax: Prisma.Decimal }>();
  for (const line of lines ?? []) {
    const rate = D(line.vatRate);
    const key = rate.toString();
    const g = groups.get(key) ?? { rate, taxable: D(0), tax: D(0) };
    g.taxable = g.taxable.plus(D(line.lineNet));
    g.tax = g.tax.plus(D(line.lineVat));
    groups.set(key, g);
  }
  return [...groups.values()]
    .sort((a, b) => a.rate.comparedTo(b.rate))
    .map((g) => ({ rate: g.rate.toString(), taxable: num(g.taxable), tax: num(g.tax) }));
}

const taxCategory = (indent: string) => `${indent}<cac:TaxCategory>
${indent}  <cac:TaxScheme>
${indent}    <cbc:Name>KDV</cbc:Name>
${indent}    <cbc:TaxTypeCode>0015</cbc:TaxTypeCode>
${indent}  </cac:TaxScheme>
${indent}</cac:TaxCategory>`;

function taxSubtotalXml(g: TaxGroup, cur: string): string {
  return `    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${cur}">${g.taxable}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${cur}">${g.tax}</cbc:TaxAmount>
      <cbc:Percent>${trim(num(g.rate))}</cbc:Percent>
${taxCategory('      ')}
    </cac:TaxSubtotal>`;
}

function lineXml(line: InvoiceLine, index: number, cur: string): string {
  const sku = line.sku
    ? `<cac:SellersItemIdentification>\n        <cbc:ID>${xmlEscape(line.sku)}</cbc:ID>\n      </cac:SellersItemIdentification>`
    : '';
  return `  <cac:InvoiceLine>
    <cbc:ID>${index + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">${trim(num(line.quantity, 4))}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${cur}">${num(line.lineNet)}</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${cur}">${num(line.lineVat)}</cbc:TaxAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="${cur}">${num(line.lineNet)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="${cur}">${num(line.lineVat)}</cbc:TaxAmount>
        <cbc:Percent>${trim(num(line.vatRate))}</cbc:Percent>
${taxCategory('        ')}
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Name>${xmlEscape(line.name)}</cbc:Name>
      ${sku}
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${cur}">${num(line.unitPriceNet, 4)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`;
}

export interface UblInvoice {
  number: string;
  uuid: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm:ss */
  time?: string;
  profile: InvoiceProfile;
  orderNumber?: string;
  note?: string;
  customer: Party;
  lines: InvoiceLine[];
  totals: InvoiceTotals;
}

/** Satıcı (firma) ve fatura verisinden UBL-TR 1.2 SATIS faturası üretir. */
export function buildUbl(invoice: UblInvoice, company: Party, currency = 'TRY'): string {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`Geçersiz para birimi: ${currency.slice(0, 10)}`);
  const cur = currency;
  const groups = taxGroups(invoice.lines);
  const profile: InvoiceProfile = invoice.profile === 'TICARIFATURA' ? 'TICARIFATURA' : 'EARSIVFATURA';
  const totalTax = groups.reduce((s, g) => s.plus(g.tax), D(0));
  const cityFallback = String(company.city ?? '').trim() || 'MERKEZ';
  const lines = (invoice.lines ?? []).map((l, i) => lineXml(l, i, cur)).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>${profile}</cbc:ProfileID>
  <cbc:ID>${xmlEscape(invoice.number)}</cbc:ID>
  <cbc:CopyIndicator>false</cbc:CopyIndicator>
  <cbc:UUID>${xmlEscape(invoice.uuid)}</cbc:UUID>
  <cbc:IssueDate>${xmlEscape(invoice.date)}</cbc:IssueDate>
  <cbc:IssueTime>${xmlEscape(invoice.time || '00:00:00')}</cbc:IssueTime>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:Note>${xmlEscape(invoice.note ?? '')}</cbc:Note>
  <cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>
  <cbc:LineCountNumeric>${(invoice.lines ?? []).length}</cbc:LineCountNumeric>
  <cac:OrderReference>
    <cbc:ID>${xmlEscape(invoice.orderNumber || invoice.number)}</cbc:ID>
  </cac:OrderReference>
  <cac:AccountingSupplierParty>
${partyXml(company, cityFallback)}
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
${partyXml(invoice.customer, cityFallback)}
  </cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${cur}">${num(totalTax)}</cbc:TaxAmount>
${groups.map((g) => taxSubtotalXml(g, cur)).join('\n')}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${cur}">${num(invoice.totals.net)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${cur}">${num(invoice.totals.net)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${cur}">${num(invoice.totals.gross)}</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="${cur}">${num(invoice.totals.discount)}</cbc:AllowanceTotalAmount>
    <cbc:PayableAmount currencyID="${cur}">${num(invoice.totals.gross)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${lines}
</Invoice>
`;
}
