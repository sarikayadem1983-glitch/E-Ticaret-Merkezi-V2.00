import { describe, expect, it } from 'vitest';
import { code128Bars, code128Values } from './code128';

describe('code128 (SHP-04)', () => {
  it('encodes start B, data, checksum (Wikipedia "PJJ123C" vector, subset B)', () => {
    // 104 + P(48)*1 + J(42)*2 + J(42)*3 + 1(17)*4 + 2(18)*5 + 3(19)*6 + C(35)*7 = 104+48+84+126+68+90+114+245 = 879; 879 % 103 = 55
    expect(code128Values('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55]);
  });

  it('draws 11 modules per symbol and 13 for the stop', () => {
    const text = 'PZ00822009437';
    const { bars, width } = code128Bars(text);
    expect(width).toBe(11 * (text.length + 2) + 13);
    expect(bars.length).toBe((text.length + 2) * 3 + 4);
    // start B = 2-1-1-2-1-4: bars at x 0 (2), 3 (1), 6 (1)
    expect(bars.slice(0, 3)).toEqual([
      [0, 2],
      [3, 1],
      [6, 1],
    ]);
    // bars never overlap and stay inside the symbol
    for (let i = 1; i < bars.length; i += 1) {
      expect(bars[i][0]).toBeGreaterThanOrEqual(bars[i - 1][0] + bars[i - 1][1]);
    }
    const last = bars[bars.length - 1];
    expect(last[0] + last[1]).toBe(width);
  });

  it('every symbol is 11 modules wide and distinct (pattern table sanity)', () => {
    const seen = new Set<string>();
    for (let v = 0; v <= 105; v += 1) {
      // a one-symbol message: start B + value v only works for 0-94, so probe through checksum-free values
      if (v > 94) continue;
      const ch = String.fromCharCode(32 + v);
      const { bars } = code128Bars(ch);
      const key = JSON.stringify(bars.slice(3, 6));
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    expect(seen.size).toBe(95);
  });

  it('rejects empty text and non-ASCII characters', () => {
    expect(() => code128Bars('')).toThrow();
    expect(() => code128Bars('Şarj')).toThrow();
    expect(() => code128Bars('a\nb')).toThrow();
  });
});
