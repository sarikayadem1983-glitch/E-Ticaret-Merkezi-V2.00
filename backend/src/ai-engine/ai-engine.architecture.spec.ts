import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * AIE-01 boundary (AGENTS.md): `ai-engine` imports only itself, database and
 * tenancy and reads only `aiUsageLedger`; `ai-upload` reads only its own
 * `aiProductSuggestion`. Clients are found by their type, so names, aliases,
 * destructuring and element access cannot hide a table.
 */
const SRC_ROOT = resolve(import.meta.dirname, '..');
const ENGINE_IMPORTS = new Set(['ai-engine', 'database', 'tenancy']);

function parse(code: string) {
  return ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

/**
 * Uses of a Prisma client outside `allowed`, found by type: any expression whose
 * type has the ledger and product delegates is a client, however it is named.
 */
function tableViolations(
  program: ts.Program,
  path: string,
  allowed: string[],
): string[] {
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(path.replaceAll('\\', '/'))!;
  const isClient = (node: ts.Node) => {
    const type = checker.getTypeAtLocation(node);
    return (
      !!type.getProperty('aiUsageLedger') && !!type.getProperty('product')
    );
  };
  /** `x: true` in a select: a relation also accepts nested arguments, a column only a boolean. */
  const isRelation = (value: ts.Expression) => {
    const type = checker.getContextualType(value);
    const parts = type?.isUnion() ? type.types : type ? [type] : [];
    return parts.some((t) => (t.flags & ts.TypeFlags.Object) !== 0);
  };
  const isUntyped = (type: ts.Type | undefined) =>
    !!type && (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
  const found: string[] = [];
  const check = (member: string) => {
    if (!allowed.includes(member)) found.push(member);
  };
  walk(file, (n) => {
    if (ts.isPropertyAccessExpression(n) && isClient(n.expression)) {
      check(n.name.text);
    }
    if (ts.isElementAccessExpression(n) && isClient(n.expression)) {
      const key = n.argumentExpression;
      check(ts.isStringLiteralLike(key) ? key.text : `[${key.getText()}]`);
    }
    if (ts.isObjectBindingPattern(n) && isClient(n)) {
      for (const el of n.elements) {
        check((el.propertyName ?? el.name).getText());
      }
    }
    // A client that loses its type can no longer be followed.
    if (
      (ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) &&
      isClient(n.expression) &&
      !isClient(n)
    ) {
      found.push('client cast');
    } else if (
      (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) &&
      isClient(n) &&
      isUntyped(checker.getContextualType(n))
    ) {
      found.push('client as any');
    }
    // A relation include or nested select reads another table through ours.
    if (
      (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) &&
      n.name.getText() === 'include'
    ) {
      found.push('include');
    }
    if (
      ts.isPropertyAssignment(n) &&
      n.name.getText() === 'select' &&
      ts.isObjectLiteralExpression(n.initializer) &&
      n.initializer.properties.some(
        (p) =>
          ts.isPropertyAssignment(p) &&
          (ts.isObjectLiteralExpression(p.initializer) ||
            isRelation(p.initializer)),
      )
    ) {
      found.push('nested select');
    }
  });
  return found;
}

/** One program over the real sources plus in-memory fixtures. */
function program(files: string[], virtual: Map<string, string>): ts.Program {
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2023,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    experimentalDecorators: true,
  };
  const host = ts.createCompilerHost(options, true);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (f) => virtual.has(f) || fileExists(f);
  host.readFile = (f) => virtual.get(f) ?? readFile(f);
  host.getSourceFile = (f, version, ...rest) =>
    virtual.has(f)
      ? ts.createSourceFile(f, virtual.get(f)!, version, true)
      : getSourceFile(f, version, ...rest);
  return ts.createProgram(
    [...files.map((f) => f.replaceAll('\\', '/')), ...virtual.keys()],
    options,
    host,
  );
}

/** Every relative module a file pulls in, whatever the syntax. */
function relativeImports(code: string): string[] {
  const found: string[] = [];
  walk(parse(code), (n) => {
    let spec: ts.Node | undefined;
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      spec = n.moduleSpecifier;
    } else if (
      ts.isCallExpression(n) &&
      (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
        n.expression.getText() === 'require')
    ) {
      spec = n.arguments[0];
    } else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
      spec = n.argument.literal;
    }
    if (spec && ts.isStringLiteralLike(spec) && spec.text.startsWith('.')) {
      found.push(spec.text);
    }
  });
  return found;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
      ? [full]
      : [];
  });
}

const read = (module: string) =>
  sources(join(SRC_ROOT, module)).map((path) => ({
    path,
    rel: relative(SRC_ROOT, path).replaceAll('\\', '/'),
    code: readFileSync(path, 'utf8'),
  }));

const FIXTURE_HEAD = `
import type { TenantPrismaClient } from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
declare const client: TenantPrismaClient;
`;
const FOREIGN = [
  'class A { constructor(readonly prisma: TenantPrismaClient) {} f() { return this.prisma\n  .product.findMany(); } }',
  'class A { constructor(private readonly db: TenantPrismaClient) {} f() { return this.db.product; } }',
  'class A { private c = client; f() { return this.c.product; } }',
  'export const f = () => { let c; c = client; return c.product; };',
  'class A { prisma = client; f() { return this["prisma"].product; } }',
  'export const f = () => { const { product } = client; return product; };',
  'export const f = ({ product }: TenantPrismaClient) => product;',
  'export const f = () => client.$transaction(async ({ product }) => product);',
  'export const f = () => client["product"];',
  'export const f = (k: "product") => client[k];',
  'export const f = (q: PrismaTx) => q.product.findMany();',
  'export const f = () => client.$queryRawUnsafe("x");',
  'export const f = () => client.aiUsageLedger.findMany({ include: { tenant: true } });',
  'export const f = () => client.aiUsageLedger.findMany({ select: { tenant: { select: { name: true } } } });',
  'export const f = () => client.aiUsageLedger.findMany({ select: { tenant: true } });',
  'export const f = () => (client as any).product.findMany();',
  'export const f = () => (client as unknown as { product: { x(): void } }).product.x();',
  'export const f = () => { const c: any = client; return c.product; };',
  'const g = (c: any) => c.product; export const f = () => g(client);',
];
/** Own-table code the checks must not flag. */
const OWN = [
  'export const f = () => client.aiUsageLedger.findMany({ select: { id: true, tenantId: true } });',
  'export const f = () => client.$transaction((tx) => tx.aiUsageLedger.count());',
];
const fixturePath = (i: number, kind = 'fixture') =>
  join(SRC_ROOT, 'ai-engine', `__${kind}${i}__.ts`).replaceAll('\\', '/');

describe('AIE-01 architectural isolation', () => {
  let checked: ts.Program;
  beforeAll(() => {
    checked = program(
      [...read('ai-engine'), ...read('ai-upload')].map((f) => f.path),
      new Map([
        ...FOREIGN.map(
          (code, i) => [fixturePath(i), FIXTURE_HEAD + code] as const,
        ),
        ...OWN.map(
          (code, i) => [fixturePath(i, 'own'), FIXTURE_HEAD + code] as const,
        ),
      ]),
    );
  }, 180_000);

  it.each(FOREIGN.map((code, i) => [i, code]))(
    'detects foreign access in fixture %i: %s',
    (i) => {
      expect(
        tableViolations(checked, fixturePath(i), [
          'aiUsageLedger',
          '$transaction',
        ]),
      ).not.toEqual([]);
    },
    60_000,
  );

  it.each(OWN.map((code, i) => [i, code]))(
    'accepts own-table access in fixture %i: %s',
    (i) => {
      expect(
        tableViolations(checked, fixturePath(i, 'own'), [
          'aiUsageLedger',
          '$transaction',
        ]),
      ).toEqual([]);
    },
    60_000,
  );

  it('sees side-effect, dynamic and type imports', () => {
    expect(
      relativeImports(
        "import '../a.js'; await import('../b.js'); let c: import('../c.js').C;",
      ),
    ).toEqual(['../a.js', '../b.js', '../c.js']);
  });

  it('ai-engine imports only ai-engine, database and tenancy', () => {
    const files = read('ai-engine');
    expect(files.length).toBeGreaterThanOrEqual(5);
    const violations = files.flatMap(({ path, rel, code }) =>
      relativeImports(code)
        .filter((spec) => {
          const target = relative(SRC_ROOT, resolve(dirname(path), spec));
          return !ENGINE_IMPORTS.has(target.split(/[\\/]/)[0]);
        })
        .map((spec) => `${rel} imports ${spec}`),
    );
    expect(violations).toEqual([]);
  });

  it.each([
    ['ai-engine', ['aiUsageLedger', '$transaction']],
    // `company` is an existence check left over from AIU-03.
    ['ai-upload', ['aiProductSuggestion', '$transaction', 'company']],
  ])('%s touches only its own tables', (module, allowed) => {
    const violations = read(module).flatMap(({ path, rel }) =>
      tableViolations(checked, path, allowed).map((m) => `${rel}: ${m}`),
    );
    expect(violations).toEqual([]);
  }, 60_000);

  it('ai-engine never runs as system', () => {
    for (const { code } of read('ai-engine')) {
      expect(code).not.toContain('runAsSystem(');
    }
  });
});
