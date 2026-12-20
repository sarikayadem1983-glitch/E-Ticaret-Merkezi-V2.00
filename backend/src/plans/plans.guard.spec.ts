import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/** SUB-01: the plan is written only by PlansService (audited); no endpoint may self-upgrade. */
describe('plan writes', () => {
  it('only plans.service.ts calls TenantsService.setPlan', () => {
    const root = join(import.meta.dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) {
          if (n !== 'generated') walk(p);
        } else if (n.endsWith('.ts') && !n.endsWith('.spec.ts')) {
          files.push(p);
        }
      }
    };
    walk(root);
    const callers = files
      .filter((f) => /\.setPlan\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f).split(sep).join('/'))
      .sort();
    expect(callers).toEqual([
      'plans/plans.service.ts',
      'tenants/tenants.service.ts',
    ]);
  });
});
