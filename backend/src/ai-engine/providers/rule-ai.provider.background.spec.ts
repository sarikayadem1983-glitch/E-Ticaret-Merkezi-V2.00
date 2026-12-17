import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { RuleAiProvider } from './rule-ai.provider.js';

const provider = new RuleAiProvider();

async function flat(bg: number, size = 120) {
  // Flat backdrop with a red square in the middle.
  const square = await sharp({
    create: { width: 40, height: 40, channels: 3, background: { r: 220, g: 20, b: 20 } },
  })
    .png()
    .toBuffer();
  return sharp({
    create: { width: size, height: size, channels: 3, background: { r: bg, g: bg, b: bg } },
  })
    .composite([{ input: square, left: 40, top: 40 }])
    .png()
    .toBuffer();
}

async function pixel(buf: Buffer, x: number, y: number) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

describe('RuleAiProvider.cleanBackground (IMG-03)', () => {
  it('paints a flat grey backdrop white and keeps the product', async () => {
    const out = await provider.cleanBackground({
      imageBytes: await flat(150),
      contentType: 'image/png',
    });
    expect(out.status).toBe('ready');
    if (out.status !== 'ready') return;
    expect(out.contentType).toBe('image/jpeg');
    expect(out.width).toBe(120);
    expect(out.usage.estimatedCostKurus).toBe(0);
    const [r, g, b] = await pixel(out.image, 5, 5);
    expect(Math.min(r, g, b)).toBeGreaterThan(245);
    const [pr, pg, pb] = await pixel(out.image, 60, 60);
    expect(pr).toBeGreaterThan(180);
    expect(pg).toBeLessThan(80);
    expect(pb).toBeLessThan(80);
  });

  it('needs a provider for a busy backdrop', async () => {
    const w = 120;
    const noise = Buffer.alloc(w * w * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 73 + (i >> 3) * 31) % 256;
    const img = await sharp(noise, { raw: { width: w, height: w, channels: 3 } })
      .png()
      .toBuffer();
    const out = await provider.cleanBackground({ imageBytes: img, contentType: 'image/png' });
    expect(out.status).toBe('needs-provider');
  });

  it('keeps enclosed same-colour regions of the product', async () => {
    // Ring: red frame whose hollow centre has the backdrop colour; centre must stay.
    const base = await flat(150);
    const hole = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 150, g: 150, b: 150 } },
    })
      .png()
      .toBuffer();
    const img = await sharp(base).composite([{ input: hole, left: 54, top: 54 }]).png().toBuffer();
    const out = await provider.cleanBackground({ imageBytes: img, contentType: 'image/png' });
    expect(out.status).toBe('ready');
    if (out.status !== 'ready') return;
    const [r, g, b] = await pixel(out.image, 60, 60);
    // Enclosed grey stays grey, not white.
    expect(Math.abs(r - 150)).toBeLessThan(25);
    expect(Math.abs(g - 150)).toBeLessThan(25);
    expect(Math.abs(b - 150)).toBeLessThan(25);
  });

  it('rejects an unreadable image without throwing', async () => {
    const out = await provider.cleanBackground({
      imageBytes: Buffer.from('not an image'),
      contentType: 'image/png',
    });
    expect(out.status).toBe('needs-provider');
  });
});
