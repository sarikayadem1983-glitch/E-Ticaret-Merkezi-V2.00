import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * AIE-01 boundary (AGENTS.md): `ai-engine` imports only itself, database and
 * tenancy and reads only `aiUsageLedger`; `ai-upload` reads only its own
 * `aiProductSuggestion`. Checked on the syntax tree, so line breaks, aliases,
 * destructuring and element access cannot hide a table.
 */
const SRC_ROOT = resolve(import.meta.dirname, '..');
const ENGINE_IMPORTS = new Set(['ai-engine', 'database', 'tenancy']);
const PRISMA_TYPES = /\b(TenantPrismaClient|PrismaTx|PrismaClient)\b/;

function parse(code: string) {
  return ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

/** Members used on anything that holds a Prisma client, minus the allowed ones. */
function tableViolations(code: string, allowed: string[]): string[] {
  const file = parse(code);
  const clients = new Set<string>(['this.prisma']);
  const isClient = (e: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) {
      return isClient(e.expression);
    }
    if (ts.isAsExpression(e)) return isClient(e.expression);
    if (ts.isBinaryExpression(e)) return isClient(e.left) || isClient(e.right);
    if (ts.isConditionalExpression(e)) {
      return isClient(e.whenTrue) || isClient(e.whenFalse);
    }
    return clients.has(e.getText(file));
  };

  // Seeds (typed names, $transaction callbacks) and aliases, until stable.
  let size = -1;
  while (size !== clients.size) {
    size = clients.size;
    walk(file, (n) => {
      if (
        (ts.isParameter(n) || ts.isVariableDeclaration(n)) &&
        ts.isIdentifier(n.name) &&
        ((n.type && PRISMA_TYPES.test(n.type.getText(file))) ||
          (n.initializer && isClient(n.initializer)))
      ) {
        clients.add(n.name.text);
      }
      if (
        ts.isCallExpression(n) &&
        n.expression.getText(file).endsWith('$transaction')
      ) {
        for (const arg of n.arguments) {
          if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) {
            const [tx] = arg.parameters;
            if (tx) clients.add(tx.name.getText(file));
          }
        }
      }
    });
  }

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
      check(ts.isStringLiteralLike(key) ? key.text : `[${key.getText(file)}]`);
    }
    if (
      ts.isVariableDeclaration(n) &&
      ts.isObjectBindingPattern(n.name) &&
      n.initializer &&
      isClient(n.initializer)
    ) {
      for (const el of n.name.elements) {
        check((el.propertyName ?? el.name).getText(file));
      }
    }
  });
  return found;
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

describe('AIE-01 architectural isolation', () => {
  it.each([
    'class A { f() { return this.prisma\n  .product.findMany(); } }',
    'class A { f() { const client = this.prisma; return client.product; } }',
    'class A { f() { const { product } = this.prisma; return product; } }',
    'class A { f() { return this.prisma["product"]; } }',
    'class A { f(k: string) { return this.prisma[k]; } }',
    'const f = (anyName: PrismaTx) => anyName.product.findMany();',
    'class A { f() { return this.prisma.$transaction((q) => q.product); } }',
    'class A { f() { return this.prisma.$queryRawUnsafe("x"); } }',
  ])('detects a foreign table in %j', (code) => {
    expect(tableViolations(code, ['aiUsageLedger', '$transaction'])).not.toEqual(
      [],
    );
  });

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
    const violations = read(module).flatMap(({ rel, code }) =>
      tableViolations(code, allowed).map((m) => `${rel}: ${m}`),
    );
    expect(violations).toEqual([]);
  });

  it('ai-engine never runs as system', () => {
    for (const { code } of read('ai-engine')) {
      expect(code).not.toContain('runAsSystem(');
    }
  });
});
