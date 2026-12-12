import { describe, expect, it } from 'vitest';
import { compareVendored, normaliseSource } from './support/vendorParity.js';

describe('normaliseSource', () => {
  it('strips a single-line import', () => {
    expect(normaliseSource("import { a } from './a.js';\nconst x = a;")).toBe(
      'const x = a;'
    );
  });

  it('strips a multi-line import with no leftover lines', () => {
    const src =
      "import {\n  a,\n  b,\n} from '../../utils/x';\nconst y = a + b;";
    expect(normaliseSource(src)).toBe('const y = a + b;');
  });

  it('strips type-only and side-effect imports', () => {
    const src =
      "import type { T } from '#prisma';\nimport './side-effect.js';\nlet t: T;";
    expect(normaliseSource(src)).toBe('let t: T;');
  });

  it('ends an import with a trailing comment at its own line', () => {
    const src =
      "import { a } from './a'; // eslint-disable-line\nconst x = 1;\nconst y = 2;";
    expect(normaliseSource(src)).toBe('const x = 1;\nconst y = 2;');
  });

  it('ends a semicolon-less import at its module specifier', () => {
    const src = "import { a } from './a'\nconst x = 1;\nconst y = 2;";
    expect(normaliseSource(src)).toBe('const x = 1;\nconst y = 2;');
  });

  it('keeps import.meta code at the start of a line', () => {
    const src = 'const a = 1;\nimport.meta.env.X = 1;\nconst b = 2;';
    expect(normaliseSource(src)).toBe(src);
  });

  it('strips a leading // block and a leading /** */ block', () => {
    expect(normaliseSource('// header\n// more\nconst a = 1;')).toBe(
      'const a = 1;'
    );
    expect(normaliseSource('/**\n * header\n */\nconst a = 1;')).toBe(
      'const a = 1;'
    );
  });

  it('keeps a /** */ doc comment between the imports and the first code line', () => {
    const src =
      "import type { T } from '#prisma';\n\n/** Snapshot doc. */\nexport type S = T;";
    expect(normaliseSource(src)).toBe(
      '/** Snapshot doc. */\nexport type S = T;'
    );
  });

  it('strips a comment block that sits between an import and the first code line', () => {
    const src =
      "import type { T } from '#prisma';\n\n// Coupling rule: …\n// more\nexport const V = 2;";
    expect(normaliseSource(src)).toBe('export const V = 2;');
  });

  it('keeps a comment that comes after the first code line', () => {
    const src = 'const a = 1;\n// keep me\nconst b = 2;';
    expect(normaliseSource(src)).toBe(src);
  });

  it('collapses blank-line runs and trims the ends', () => {
    expect(normaliseSource('\n\nconst a = 1;\n\n\n\nconst b = 2;\n\n')).toBe(
      'const a = 1;\n\nconst b = 2;'
    );
  });
});

const paths = {
  canonicalPath: 'apps/cms/x.ts',
  vendoredPath: 'packages/boject-cli/src/vendor/x.ts',
};

describe('compareVendored', () => {
  it('passes identical bodies with different imports and headers', () => {
    const result = compareVendored({
      ...paths,
      canonical:
        "// canonical header\nimport { a } from '../../utils/a';\nexport const x = a;\n",
      vendored:
        "// VENDORED from apps/cms/x.ts.\nimport { a } from './a.js';\nexport const x = a;\n",
    });
    expect(result).toEqual({ ok: true });
  });

  it('fails a changed body line on the vendored side, naming both files', () => {
    const result = compareVendored({
      ...paths,
      canonical: "export const msg = 'one';\nexport const n = 1;",
      vendored: "export const msg = 'two';\nexport const n = 1;",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain(paths.canonicalPath);
    expect(result.reason).toContain(paths.vendoredPath);
    expect(result.reason).toContain("export const msg = 'two';");
    expect(result.reason).toContain('mirror the change');
  });

  it('fails body drift after an import that carries a trailing comment', () => {
    const imp = "import { a } from './a'; // eslint-disable-line\n";
    const result = compareVendored({
      ...paths,
      canonical: `${imp}export const x = 1;\nexport const y = a;`,
      vendored: `${imp}export const x = 999;\nexport const y = a;`,
    });
    expect(result.ok).toBe(false);
  });

  it('fails a changed body line on the canonical side', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'export const n = 2;',
      vendored: 'export const n = 1;',
    });
    expect(result.ok).toBe(false);
  });

  it('fails a changed inline comment mid-file', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'const a = 1;\n// the rule is X\nconst b = 2;',
      vendored: 'const a = 1;\n// the rule is Y\nconst b = 2;',
    });
    expect(result.ok).toBe(false);
  });

  it('applies a whole-identifier FieldType rename without corrupting longer names', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'type F = { type: FieldType };\nisFieldTypeName(x);',
      vendored: 'type F = { type: FieldTypeName };\nisFieldTypeName(x);',
      allowances: { replace: [['FieldType', 'FieldTypeName']] },
    });
    expect(result).toEqual({ ok: true });
  });

  it('applies a whole-identifier ContentStatus rename alongside ContentStatusName', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'let s: ContentStatus;\nlet n: ContentStatusName;',
      vendored: 'let s: ContentStatusName;\nlet n: ContentStatusName;',
      allowances: { replace: [['ContentStatus', 'ContentStatusName']] },
    });
    expect(result).toEqual({ ok: true });
  });

  const helper =
    'function isObject(v: unknown): boolean {\n  return v !== null;\n}';

  it('ignores a vendoredOnly block present in the vendored file', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'const a = 1;',
      vendored: `${helper}\n\nconst a = 1;`,
      allowances: { vendoredOnly: [helper] },
    });
    expect(result).toEqual({ ok: true });
  });

  it('fails a stale vendoredOnly block, naming it', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'const a = 1;',
      vendored: 'const a = 1;',
      allowances: { vendoredOnly: [helper] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('stale allowance');
    expect(result.reason).toContain('function isObject(v: unknown): boolean {');
  });

  const extra = 'export type OnlyInCms = string;';

  it('ignores a canonicalOnly block present in the canonical file', () => {
    const result = compareVendored({
      ...paths,
      canonical: `const a = 1;\n\n${extra}`,
      vendored: 'const a = 1;',
      allowances: { canonicalOnly: [extra] },
    });
    expect(result).toEqual({ ok: true });
  });

  it('fails a stale canonicalOnly block, naming it', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'const a = 1;',
      vendored: 'const a = 1;',
      allowances: { canonicalOnly: [extra] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('stale allowance');
    expect(result.reason).toContain(extra);
  });

  it('fails a stale replace whose identifier is gone from the canonical file', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'let s: string;',
      vendored: 'let s: string;',
      allowances: { replace: [['FieldType', 'FieldTypeName']] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('stale allowance');
    expect(result.reason).toContain('FieldType');
  });
});

describe('compareVendored: line endings and stale allowances', () => {
  const block = 'function helper(): number {\n  return 1;\n}';

  it('matches allowance blocks against a CRLF checkout', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'const a = 1;\r\n',
      vendored: `${block}\n\nconst a = 1;\n`.replace(/\n/g, '\r\n'),
      allowances: { vendoredOnly: [block] },
    });
    expect(result).toEqual({ ok: true });
  });

  it('flags a replace whose identifier survives only in an import line', () => {
    const result = compareVendored({
      ...paths,
      canonical: "import type { FieldType } from '#prisma';\nlet s: string;",
      vendored: 'let s: string;',
      allowances: { replace: [['FieldType', 'FieldTypeName']] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('stale allowance');
  });

  it('flags a vendoredOnly block that matches only inside the header comment', () => {
    const result = compareVendored({
      ...paths,
      canonical: 'const a = 1;',
      vendored: '// const legacy = 0;\nconst a = 1;',
      allowances: { vendoredOnly: ['const legacy = 0;'] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('stale allowance');
  });
});
