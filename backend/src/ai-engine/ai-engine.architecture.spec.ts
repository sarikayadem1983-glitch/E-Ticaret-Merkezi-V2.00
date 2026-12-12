import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * AIE-01 architectural boundary test (AGENTS.md & TASK_REGISTER.md):
 * `ai-engine` MUST remain completely independent from other domain modules
 * and MUST NEVER access any Prisma table other than `aiUsageLedger`.
 *
 * Uses a strict ALLOWLIST of internal backend/src directories (not a blacklist),
 * resolving every static and dynamic relative import from any subdirectory depth.
 */
const AI_ENGINE_DIR = import.meta.dirname;
const SRC_ROOT = resolve(AI_ENGINE_DIR, '..');

const ALLOWED_INTERNAL_MODULES = new Set(['ai-engine', 'database', 'tenancy']);
const ALLOWED_PRISMA_MEMBERS = new Set(['aiUsageLedger', '$transaction']);

function productionSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return productionSourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
      ? [full]
      : [];
  });
}

function extractRelativeImportSpecifiers(content: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /\b(?:import|export)\b[\s\S]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      if (match[1].startsWith('.')) {
        specifiers.push(match[1]);
      }
    }
    re.lastIndex = 0;
  }
  return specifiers;
}

describe('AIE-01 ai-engine architectural isolation', () => {
  const files = productionSourceFiles(AI_ENGINE_DIR);

  it('contains production source files to inspect', () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  it('only imports from allowlisted internal directories (ai-engine, database, tenancy)', () => {
    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const relFile = relative(AI_ENGINE_DIR, file).replaceAll('\\', '/');
      const specifiers = extractRelativeImportSpecifiers(content);

      for (const spec of specifiers) {
        const target = resolve(dirname(file), spec);
        const relFromSrc = relative(SRC_ROOT, target).replaceAll('\\', '/');
        const topDir = relFromSrc.split('/')[0];
        if (!topDir || topDir === '..' || !ALLOWED_INTERNAL_MODULES.has(topDir)) {
          violations.push(`${relFile} imports disallowed target ${spec} (resolved: ${relFromSrc})`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('only accesses aiUsageLedger on Prisma clients (never other module tables)', () => {
    const violations: string[] = [];
    const prismaAccessRe =
      /\b(?:this\.prisma|prisma|db|tx|innerTx)\.(\$?[A-Za-z_][A-Za-z0-9_]*)\b/g;

    for (const file of files) {
      const content = readFileSync(file, 'utf8').replace(
        /'[^'\n]*'|"[^"\n]*"/g,
        "''",
      );
      const rel = relative(AI_ENGINE_DIR, file).replaceAll('\\', '/');
      let match: RegExpExecArray | null;
      while ((match = prismaAccessRe.exec(content)) !== null) {
        const member = match[1];
        if (!ALLOWED_PRISMA_MEMBERS.has(member)) {
          violations.push(`${rel} accesses .${member}`);
        }
      }
      prismaAccessRe.lastIndex = 0;
    }

    expect(violations).toEqual([]);
  });

  it('never calls TenantContext.runAsSystem or raw SQL', () => {
    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const rel = relative(AI_ENGINE_DIR, file).replaceAll('\\', '/');
      if (content.includes('runAsSystem(')) {
        violations.push(`${rel} calls runAsSystem`);
      }
      if (content.includes('$queryRaw') || content.includes('$executeRaw')) {
        violations.push(`${rel} uses raw SQL`);
      }
    }

    expect(violations).toEqual([]);
  });
});
