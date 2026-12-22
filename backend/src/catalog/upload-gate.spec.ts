import { describe, expect, it } from 'vitest';
import { UploadGate } from './upload-gate.js';

describe('UploadGate (IMG-01)', () => {
  const never = () => new Promise<void>(() => {});
  const one = () => Promise.resolve(1);

  it('limits each tenant and the whole process', async () => {
    const gate = new UploadGate(3, 2);
    void gate.run('a', never);
    void gate.run('a', never);
    await expect(gate.run('a', one)).rejects.toThrow();
    void gate.run('b', never);
    await expect(gate.run('c', one)).rejects.toThrow();
  });

  it('R-28: waits for a slot when asked, and gives up after the limit', async () => {
    const gate = new UploadGate(1, 1);
    let release = () => {};
    const first = gate.run('a', () => new Promise<void>((r) => (release = r)));
    const waiting = gate.run('b', one, 5_000);
    setTimeout(() => release(), 60);
    await expect(waiting).resolves.toBe(1);
    await first;

    void gate.run('a', never);
    await expect(gate.run('b', one, 120)).rejects.toThrow();
  });

  it('R-28: waiting callers never exceed the limit together', async () => {
    const gate = new UploadGate(2, 2);
    let running = 0;
    let peak = 0;
    const job = async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 20));
      running--;
    };
    await Promise.all(
      Array.from({ length: 6 }, () => gate.run('a', job, 5_000)),
    );
    expect(peak).toBe(2);
  });

  it('frees the slot after success and failure', async () => {
    const gate = new UploadGate(1, 1);
    await expect(gate.run('a', one)).resolves.toBe(1);
    const failing = () => Promise.reject(new Error('x'));
    await expect(gate.run('a', failing)).rejects.toThrow('x');
    await expect(gate.run('b', one)).resolves.toBe(1);
  });
});
