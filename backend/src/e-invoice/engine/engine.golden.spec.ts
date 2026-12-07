/**
 * Altın testler: FaturaKes `test/invoice.test.js`, `test/ubl.test.js`, `test/issuance.test.js`
 * (taban: docs/E_INVOICE_ENGINE.md §2) örneklerinin V2 karşılıkları. Beklenen değerler FaturaKes
 * çıktısıyla aynıdır; tek fark tutarların 2 haneli dize olmasıdır. Veriler sahtedir.
 */
import {
  computeInvoiceLines,
  invoiceKind,
  invoiceNote,
  normalizeProfile,
  normalizeVatRate,
  validateInvoice,
} from './invoice-calc.js';
import {
  assertMutable,
  beginIssue,
  displayStatus,
  failIssue,
  IssuanceRuleError,
  recoverInterrupted,
  resolveIssue,
  succeedIssue,
  type IssuableInvoice,
} from './issuance-state.js';
import { buildUbl, taxGroups, xmlEscape, type UblInvoice } from './ubl-builder.js';

const company = {
  name: 'Örnek Satıcı',
  taxId: '33889284308',
  taxOffice: 'Kadıköy',
  address: 'Test Mah. No: 1',
  district: 'Kadıköy',
  city: 'İstanbul',
  phone: '05000000000',
  email: 'test@example.com',
};

describe('e-invoice engine — invoice-calc (FaturaKes invoice.test.js)', () => {
  it('KDV dahil tek satır doğru ayrıştırılır', () => {
    const r = computeInvoiceLines({ lines: [{ name: 'Kulaklık', quantity: 1, unitPriceGross: 1299, vatRate: 20 }] });
    expect(r.error).toBeNull();
    expect(r.lines).toHaveLength(1);
    expect(r.totals).toEqual({ net: '1082.50', vat: '216.50', gross: '1299.00', discount: '0.00' });
  });

  it('kargo satırı KDV dahil tutardan eklenir', () => {
    const r = computeInvoiceLines({
      lines: [{ name: 'Ürün', quantity: 1, unitPriceGross: 1000, vatRate: 20 }],
      shippingGross: 120,
    });
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1]).toMatchObject({ name: 'Kargo', lineNet: '100.00', lineVat: '20.00', unitPriceNet: '100.0000' });
    expect(r.totals).toMatchObject({ net: '933.33', vat: '186.67', gross: '1120.00' });
  });

  it('indirim satırlara oransal dağıtılır', () => {
    const r = computeInvoiceLines({
      lines: [
        { name: 'A', quantity: 1, unitPriceGross: 600, vatRate: 20 },
        { name: 'B', quantity: 1, unitPriceGross: 400, vatRate: 20 },
      ],
      discountGross: 100,
    });
    expect(r.totals).toEqual({ net: '750.00', vat: '150.00', gross: '900.00', discount: '100.00' });
    expect(r.lines.map((l) => l.discountGross)).toEqual(['60.00', '40.00']);
  });

  it('indirim kuruş artığı son satıra yazılır, toplam bozulmaz', () => {
    const r = computeInvoiceLines({
      lines: [
        { name: 'A', quantity: 1, unitPriceGross: 10, vatRate: 20 },
        { name: 'B', quantity: 1, unitPriceGross: 10, vatRate: 20 },
        { name: 'C', quantity: 1, unitPriceGross: 10, vatRate: 20 },
      ],
      discountGross: 10,
    });
    expect(r.lines.map((l) => l.discountGross)).toEqual(['3.33', '3.33', '3.34']);
    expect(r.totals.gross).toBe('20.00');
    for (const l of r.lines) {
      expect(Math.round(Number(l.lineNet) * 100) + Math.round(Number(l.lineVat) * 100)).toBe(
        Math.round(Number(l.lineGross) * 100),
      );
    }
  });

  it('indirim ürün toplamından büyükse toplam kadar uygulanır', () => {
    const r = computeInvoiceLines({ lines: [{ name: 'A', quantity: 1, unitPriceGross: 100, vatRate: 20 }], discountGross: 500 });
    expect(r.totals.discount).toBe('100.00');
    expect(r.totals.gross).toBe('0.00');
  });

  it('float toplamada kayan kuruş oluşmaz (0.1 + 0.2)', () => {
    const r = computeInvoiceLines({
      lines: [
        { name: 'A', quantity: 3, unitPriceGross: '0.10', vatRate: 0 },
        { name: 'B', quantity: 1, unitPriceGross: '0.20', vatRate: 0 },
      ],
    });
    expect(r.totals.gross).toBe('0.50');
  });

  it('çok adetli satırda birim net 4 hane', () => {
    const r = computeInvoiceLines({ lines: [{ name: 'A', quantity: 3, unitPriceGross: '99.99', vatRate: 10 }] });
    expect(r.lines[0]).toMatchObject({ quantity: '3', lineGross: '299.97', lineNet: '272.70', lineVat: '27.27', unitPriceNet: '90.9000' });
  });

  it('KDV oranı 0-1 aralığında yüzdeye çevrilir', () => {
    expect(normalizeVatRate(0.2).toString()).toBe('20');
    expect(normalizeVatRate(20).toString()).toBe('20');
    expect(normalizeVatRate(0).toString()).toBe('0');
    expect(normalizeVatRate('abc').toString()).toBe('20');
    expect(normalizeVatRate(150).toString()).toBe('100');
  });

  it('satırsız fatura hata döndürür; allowEmpty ile döndürmez', () => {
    const r = computeInvoiceLines({ lines: [] });
    expect(r.error).toBeTruthy();
    expect(r.totals.gross).toBe('0.00');
    expect(computeInvoiceLines({ lines: [], allowEmpty: true }).error).toBeNull();
  });

  it('eksik alıcı bilgisi XML kontrolünü kapatır', () => {
    const r = validateInvoice(
      { customer: { name: 'Ayşe Yılmaz', taxId: '', address: '', city: '' }, lines: [{}], totals: { gross: '120.00' } },
      company,
    );
    expect(r.canXml).toBe(false);
    expect(r.errors.some((m) => m.includes('Alıcı VKN/TCKN'))).toBe(true);
    expect(r.errors.some((m) => m.includes('Alıcı ili'))).toBe(true);
  });

  it('tam bilgili fatura XML için hazırdır', () => {
    const r = validateInvoice(
      {
        customer: { name: 'Ayşe Yılmaz', taxId: '12345678901', address: 'Örnek Mah. No: 2', city: 'Ankara' },
        lines: [{}],
        totals: { gross: '120.00' },
      },
      company,
    );
    expect(r).toEqual({ errors: [], warnings: [], canXml: true });
  });

  it('fatura türü, profil ve not', () => {
    expect(invoiceKind({ customer: { taxId: '1234567890' } })).toBe('efatura');
    expect(invoiceKind({ customer: { taxId: '12345678901' } })).toBe('earsiv');
    expect(invoiceKind({ eFatura: false, customer: { taxId: '1234567890' } })).toBe('earsiv');
    expect(normalizeProfile('ticarifatura')).toBe('TICARIFATURA');
    expect(normalizeProfile('x')).toBe('EARSIVFATURA');
    expect(invoiceNote(undefined, 'Trendyol', 'TY-1')).toBe('Trendyol Sipariş No: TY-1');
  });
});

function sampleInvoice(): UblInvoice {
  return {
    number: 'FTR2026000001',
    uuid: '00000000-0000-4000-8000-000000000001',
    date: '2026-03-15',
    time: '10:30:00',
    profile: 'EARSIVFATURA',
    orderNumber: 'TY-88421369',
    note: 'Trendyol & Test',
    customer: { name: 'Ayşe & Co', taxId: '12345678901', address: 'A & B Mah. No: 2', district: 'Çankaya', city: 'Ankara' },
    lines: [
      { name: 'Kulaklık', sku: 'KUL-1', quantity: '1', unitPriceGross: '1299.00', vatRate: '20', discountGross: '0.00', unitPriceNet: '1082.5000', lineNet: '1082.50', lineVat: '216.50', lineGross: '1299.00' },
      { name: 'Kargo', sku: '', quantity: '1', unitPriceGross: '120.00', vatRate: '20', discountGross: '0.00', unitPriceNet: '100.0000', lineNet: '100.00', lineVat: '20.00', lineGross: '120.00' },
    ],
    totals: { net: '1182.50', vat: '236.50', gross: '1419.00', discount: '0.00' },
  };
}

describe('e-invoice engine — ubl-builder (FaturaKes ubl.test.js)', () => {
  it('UBL-TR temel alanları üretilir', () => {
    const xml = buildUbl(sampleInvoice(), company);
    expect(xml).toMatch(/<cbc:CustomizationID>TR1\.2<\/cbc:CustomizationID>/);
    expect(xml).toMatch(/<cbc:ProfileID>EARSIVFATURA<\/cbc:ProfileID>/);
    expect(xml).toMatch(/<cbc:InvoiceTypeCode>SATIS<\/cbc:InvoiceTypeCode>/);
    expect(xml).toMatch(/<cbc:DocumentCurrencyCode>TRY<\/cbc:DocumentCurrencyCode>/);
    expect(xml).toMatch(/<cbc:ID>FTR2026000001<\/cbc:ID>/);
    expect(xml).toMatch(/<cbc:UUID>00000000-0000-4000-8000-000000000001<\/cbc:UUID>/);
    expect(xml).toMatch(/<cbc:LineCountNumeric>2<\/cbc:LineCountNumeric>/);
    expect(xml).toMatch(/<cbc:PayableAmount currencyID="TRY">1419\.00<\/cbc:PayableAmount>/);
    expect(xml).toMatch(/<cbc:TaxAmount currencyID="TRY">236\.50<\/cbc:TaxAmount>/);
    expect(xml).toMatch(/<cbc:Percent>20<\/cbc:Percent>/);
    expect(xml).toMatch(/<cbc:InvoicedQuantity unitCode="C62">1<\/cbc:InvoicedQuantity>/);
  });

  it('VKN ve TCKN şemaları doğru yazılır', () => {
    const xml = buildUbl(sampleInvoice(), company);
    expect(xml).toContain('schemeID="TCKN">33889284308<');
    expect(xml).toContain('schemeID="TCKN">12345678901<');
    expect(buildUbl(sampleInvoice(), { ...company, taxId: '1234567890' })).toContain('schemeID="VKN">1234567890<');
  });

  it('XML özel karakterleri kaçırılır', () => {
    const xml = buildUbl(sampleInvoice(), company);
    expect(xml).toMatch(/Ayşe &amp; Co/);
    expect(xml).toMatch(/A &amp; B Mah\./);
    expect(xml).toMatch(/Trendyol &amp; Test/);
    expect(xml).not.toContain('Ayşe & Co');
    expect(xmlEscape('a\u0001<b>"\'')).toBe('a&lt;b&gt;&quot;&apos;');
  });

  it('KDV grupları orana göre birleşir', () => {
    const groups = taxGroups([
      { vatRate: '20', lineNet: '100.00', lineVat: '20.00' },
      { vatRate: '20', lineNet: '50.00', lineVat: '10.00' },
      { vatRate: '10', lineNet: '200.00', lineVat: '20.00' },
    ]);
    expect(groups).toEqual([
      { rate: '10', taxable: '200.00', tax: '20.00' },
      { rate: '20', taxable: '150.00', tax: '30.00' },
    ]);
  });

  it('e-Fatura profili TICARIFATURA olarak yazılır', () => {
    expect(buildUbl({ ...sampleInvoice(), profile: 'TICARIFATURA' }, company)).toMatch(
      /<cbc:ProfileID>TICARIFATURA<\/cbc:ProfileID>/,
    );
  });

  it('hesap + UBL uçtan uca: XML toplamı hesapla aynı', () => {
    const calc = computeInvoiceLines({
      lines: [{ name: 'Kulaklık', sku: 'KUL-1', quantity: 1, unitPriceGross: 1299, vatRate: 20 }],
      shippingGross: 120,
    });
    const xml = buildUbl({ ...sampleInvoice(), lines: calc.lines, totals: calc.totals }, company);
    expect(xml).toContain(`<cbc:PayableAmount currencyID="TRY">${calc.totals.gross}</cbc:PayableAmount>`);
    expect(calc.totals.gross).toBe('1419.00');
  });
});

describe('e-invoice engine — issuance-state (FaturaKes issuance.test.js)', () => {
  const draft = (): IssuableInvoice => ({ status: 'draft' });
  const t = new Date('2026-12-07T10:00:00.000Z');

  it('gönderimdeki fatura ikinci kez gönderilemez', () => {
    const inv = draft();
    inv.issue = beginIssue(inv, t);
    expect(inv.issue).toEqual({ state: 'sending', startedAt: t.toISOString(), attempts: 1 });
    expect(() => beginIssue(inv)).toThrow(/şu anda gönderiliyor/);
  });

  it('kesilmiş fatura yeniden gönderilemez', () => {
    expect(() => beginIssue({ status: 'sent' })).toThrow(/zaten kesilmiş/);
  });

  it('ağ hatası / 5xx: sonuç belirsiz, yeniden gönderim engellenir', () => {
    const inv = draft();
    inv.issue = failIssue(beginIssue(inv), { message: 'timeout', httpStatus: 502 });
    expect(inv.issue.state).toBe('unknown');
    expect(displayStatus(inv)).toBe('unknown');
    expect(() => beginIssue(inv)).toThrow(/sonucu belirsiz/);
  });

  it('sağlayıcı reddi (4xx): başarısız, yeniden denenebilir', () => {
    const inv = draft();
    inv.issue = failIssue(beginIssue(inv), { message: 'prefix', httpStatus: 400 });
    expect(displayStatus(inv)).toBe('failed');
    expect(beginIssue(inv).attempts).toBe(2);
  });

  it('hazırlık aşaması hatası kesin başarısızdır', () => {
    expect(failIssue(beginIssue(draft()), { message: 'bağlantı yok', httpStatus: 502, phase: 'prepare' }).state).toBe('failed');
  });

  it('başarı: canlı sent, test modu test', () => {
    const s = beginIssue(draft());
    expect(succeedIssue(s).state).toBe('sent');
    expect(succeedIssue(s, 'test').state).toBe('test');
  });

  it('belirsiz sonuç kullanıcı tarafından kapatılır', () => {
    const unknown = (): IssuableInvoice => ({ status: 'draft', issue: { state: 'unknown', attempts: 1 } });
    const a = resolveIssue(unknown(), { result: 'sent', providerInvoiceNo: ' TYA1 ' });
    expect(a).toMatchObject({ markSent: true, providerInvoiceNo: 'TYA1', issue: { state: 'sent', resolvedBy: 'user' } });
    const b = resolveIssue(unknown(), { result: 'not_sent' });
    expect(b.markSent).toBe(false);
    expect(b.issue.state).toBe('failed');
    expect(() => resolveIssue(draft(), { result: 'sent' })).toThrow(/belirsiz bir gönderim yok/);
    let err: unknown;
    try {
      resolveIssue(unknown(), { result: 'x' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(IssuanceRuleError);
    expect((err as IssuanceRuleError).status).toBe(400);
  });

  it('yarıda kalan gönderim belirsiz olur; diğerleri değişmez', () => {
    expect(recoverInterrupted({ state: 'sending', attempts: 1 })?.state).toBe('unknown'); // startedAt yok → eski sayılır
    expect(recoverInterrupted({ state: 'failed', attempts: 1 })).toBeNull();
    expect(recoverInterrupted(undefined)).toBeNull();
  });

  it('görüntüleme durumları', () => {
    expect(displayStatus({ status: 'draft' })).toBe('draft');
    expect(displayStatus({ status: 'draft', gibUuid: 'u' })).toBe('awaiting');
    expect(displayStatus({ status: 'sent' })).toBe('sent');
    expect(displayStatus({ status: 'sent', cancelledAt: '2026-01-01' })).toBe('cancelled');
    expect(displayStatus({ status: 'draft', issue: { state: 'test', attempts: 1 } })).toBe('draft');
  });

  it('entegratörde belgesi olan fatura değiştirilemez', () => {
    expect(() => assertMutable(draft())).not.toThrow();
    expect(() => assertMutable({ status: 'draft', issue: { state: 'failed', attempts: 1 } })).not.toThrow();
    expect(() => assertMutable({ status: 'sent' })).toThrow(/koruma altında/);
    expect(() => assertMutable({ status: 'draft', gibUuid: 'u' })).toThrow(/koruma altında/);
    expect(() => assertMutable({ status: 'draft', issue: { state: 'unknown', attempts: 1 } })).toThrow(/koruma altında/);
  });

  it('girdi nesnesi değiştirilmez', () => {
    const inv: IssuableInvoice = { status: 'draft', issue: { state: 'unknown', attempts: 1 } };
    const before = JSON.stringify(inv);
    resolveIssue(inv, { result: 'not_sent' });
    expect(JSON.stringify(inv)).toBe(before);
  });
});

describe('e-invoice engine — bağımsız inceleme bulguları (2026-12-07)', () => {
  it('%1 KDV yüzde 1 kalır; 0.18 → 18', () => {
    expect(normalizeVatRate(1).toString()).toBe('1');
    expect(normalizeVatRate(0.18).toString()).toBe('18');
    const r = computeInvoiceLines({ lines: [{ name: 'A', quantity: 1, unitPriceGross: '101.00', vatRate: 1 }] });
    expect(r.totals).toMatchObject({ net: '100.00', vat: '1.00' });
  });

  it('boş/null oran firma varsayılanına düşer (bilinçli fark, §5)', () => {
    expect(normalizeVatRate(null, 10).toString()).toBe('10');
    expect(normalizeVatRate('', 10).toString()).toBe('10');
  });

  it('NaN/Infinity/aşırı büyük girdi 0 sayılır; UBL\'e NaN yazılmaz', () => {
    for (const bad of ['NaN', 'Infinity', '1e30']) {
      const r = computeInvoiceLines({ lines: [{ name: 'A', quantity: 1, unitPriceGross: bad }], allowEmpty: true });
      expect(r.totals.gross).toBe('0.00');
    }
    const xml = buildUbl({ ...sampleInvoice(), totals: { net: 'NaN', vat: 'Infinity', gross: 'NaN', discount: '0' } }, company);
    expect(xml).not.toMatch(/NaN|Infinity/);
  });

  it('indirim payı negatif olmaz; paylar toplamı indirime eşit', () => {
    const r = computeInvoiceLines({
      lines: Array.from({ length: 10 }, (_, i) => ({ name: `L${i}`, quantity: 1, unitPriceGross: '0.05', vatRate: 0 })),
      discountGross: '0.15',
    });
    const shares = r.lines.map((l) => Number(l.discountGross));
    expect(shares.every((s) => s >= 0 && s <= 0.05)).toBe(true);
    expect(Math.round(shares.reduce((a, b) => a + b, 0) * 100)).toBe(15);
    expect(r.totals.gross).toBe('0.35');
  });

  it('.xx5 sınırında Decimal half-up (FaturaKes float 39.17 verir; kabul edilen fark §5)', () => {
    const r = computeInvoiceLines({ lines: [{ name: 'A', quantity: 1, unitPriceGross: '47.01', vatRate: 20 }] });
    expect(r.lines[0]).toMatchObject({ lineNet: '39.18', lineVat: '7.83', lineGross: '47.01' });
  });

  it('kesirli miktar ve küçük tutar', () => {
    const r = computeInvoiceLines({ lines: [{ name: 'A', quantity: '0.333', unitPriceGross: '0.10', vatRate: 20 }] });
    expect(r.lines[0]).toMatchObject({ quantity: '0.333', lineGross: '0.03', lineNet: '0.03', lineVat: '0.00' });
  });

  it('UBL: %0 oran "0", geçersiz para birimi reddedilir, taxGroups sıralı', () => {
    const inv = sampleInvoice();
    inv.lines = [{ ...inv.lines[0], vatRate: '0', lineVat: '0.00' }];
    expect(buildUbl(inv, company)).toMatch(/<cbc:Percent>0<\/cbc:Percent>/);
    expect(() => buildUbl(sampleInvoice(), company, 'TR"Y')).toThrow(/para birimi/);
    expect(taxGroups([{ vatRate: '20', lineNet: '1', lineVat: '0' }, { vatRate: '1', lineNet: '1', lineVat: '0' }]).map((g) => g.rate)).toEqual(['1', '20']);
    expect(xmlEscape('a\uFFFEb\uD800c')).toBe('abc');
  });

  it('durum makinesi: sıra dışı sonuç yazılamaz, 408 belirsiz, iptal edilen gönderilemez', () => {
    expect(() => succeedIssue({ state: 'failed', attempts: 1 })).toThrow(IssuanceRuleError);
    expect(() => failIssue({ state: 'sent', attempts: 1 }, { httpStatus: 400 })).toThrow(IssuanceRuleError);
    expect(failIssue(beginIssue({ status: 'draft' }), { httpStatus: 408 }).state).toBe('unknown');
    expect(() => beginIssue({ status: 'draft', cancelledAt: '2026-12-01' })).toThrow(/İptal/);
  });

  it('kurtarma yalnız eski "sending" kayıtlarını işaretler', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    expect(recoverInterrupted({ state: 'sending', attempts: 1, startedAt: '2026-12-07T11:59:00Z' }, now)).toBeNull();
    expect(recoverInterrupted({ state: 'sending', attempts: 1, startedAt: '2026-12-07T11:00:00Z' }, now)?.state).toBe('unknown');
  });
});
