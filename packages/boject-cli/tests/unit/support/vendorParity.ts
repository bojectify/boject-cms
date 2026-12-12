// Test support for vendorParity.test.ts: compares a hand-synced vendored file
// with its canonical original, ignoring only what legitimately differs
// between the two packages (import statements, the leading comment block,
// blank-line runs). Known body differences are declared per pair as named
// allowances; an allowance that no longer matches its file is itself a
// failure, so stale exceptions can't pile up.

export interface ParityAllowances {
  /** Whole-identifier renames applied to the canonical side. */
  replace?: ReadonlyArray<readonly [from: string, to: string]>;
  /** Exact text blocks only the vendored file carries. */
  vendoredOnly?: readonly string[];
  /** Exact text blocks only the canonical file carries. */
  canonicalOnly?: readonly string[];
}

export type ParityResult = { ok: true } | { ok: false; reason: string };

// `import` at the start of a line, through its quoted module specifier and the
// rest of that line (an optional `;` and any trailing comment) — covers
// multi-line `{ … }` lists, `import type`, side-effect imports and
// semicolon-less imports. Ending at the specifier, not at the next `;`, means a
// trailing comment can't make the match run on and swallow code. A dynamic
// `import(` call and `import.meta` are code, not statements to drop.
const IMPORT_STATEMENT =
  /^import(?!\s*[(.])\b[^'"]*?['"][^'"\n]+['"][^\n]*(?:\r?\n|$)/gm;

const CONTEXT_LINES = 3;

export function normaliseSource(text: string): string {
  let rest = text.replace(/\r\n/g, '\n').replace(IMPORT_STATEMENT, '');

  // Drop every comment (and blank line) before the first code line.
  for (;;) {
    const trimmed = rest.replace(/^\s+/, '');
    if (trimmed.startsWith('//')) {
      const eol = trimmed.indexOf('\n');
      rest = eol === -1 ? '' : trimmed.slice(eol + 1);
    } else if (trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/');
      rest = end === -1 ? '' : trimmed.slice(end + 2);
    } else {
      rest = trimmed;
      break;
    }
  }

  const lines: string[] = [];
  for (const line of rest.split('\n')) {
    const blank = line.trim() === '';
    if (blank && (lines.length === 0 || lines[lines.length - 1] === '')) {
      continue;
    }
    lines.push(blank ? '' : line);
  }
  return lines.join('\n').trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function identifierPattern(name: string): RegExp {
  return new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g');
}

function firstLine(block: string): string {
  return block.split('\n')[0] ?? block;
}

function staleAllowances(
  canonical: string,
  vendored: string,
  allowances: ParityAllowances
): string[] {
  const stale: string[] = [];
  for (const [from] of allowances.replace ?? []) {
    if (!identifierPattern(from).test(canonical)) {
      stale.push(`replace "${from}" (no longer in the canonical file)`);
    }
  }
  for (const block of allowances.vendoredOnly ?? []) {
    if (!vendored.includes(block)) {
      stale.push(
        `vendoredOnly "${firstLine(block)}" (no longer in the vendored file)`
      );
    }
  }
  for (const block of allowances.canonicalOnly ?? []) {
    if (!canonical.includes(block)) {
      stale.push(
        `canonicalOnly "${firstLine(block)}" (no longer in the canonical file)`
      );
    }
  }
  return stale;
}

function describeFirstDifference(a: string, b: string): string {
  const left = a.split('\n');
  const right = b.split('\n');
  let i = 0;
  while (i < left.length && i < right.length && left[i] === right[i]) i += 1;
  const from = Math.max(0, i - CONTEXT_LINES);
  const show = (lines: string[]) =>
    lines
      .slice(from, i + CONTEXT_LINES + 1)
      .map((line, k) => `${from + k === i ? '>' : ' '} ${line}`)
      .join('\n');
  return [
    `First difference at normalised line ${i + 1}.`,
    'canonical:',
    show(left),
    'vendored:',
    show(right),
  ].join('\n');
}

export function compareVendored(input: {
  canonicalPath: string;
  canonical: string;
  vendoredPath: string;
  vendored: string;
  allowances?: ParityAllowances;
}): ParityResult {
  const allowances = input.allowances ?? {};
  const stale = staleAllowances(input.canonical, input.vendored, allowances);
  if (stale.length > 0) {
    return {
      ok: false,
      reason:
        `${input.vendoredPath} ↔ ${input.canonicalPath}: stale allowance — ` +
        `${stale.join('; ')}. Remove or update it in tests/unit/vendorParity.test.ts.`,
    };
  }

  let canonical = input.canonical;
  let vendored = input.vendored;
  for (const block of allowances.canonicalOnly ?? []) {
    canonical = canonical.split(block).join('');
  }
  for (const block of allowances.vendoredOnly ?? []) {
    vendored = vendored.split(block).join('');
  }
  for (const [from, to] of allowances.replace ?? []) {
    canonical = canonical.replace(identifierPattern(from), to);
  }

  const a = normaliseSource(canonical);
  const b = normaliseSource(vendored);
  if (a === b) return { ok: true };

  return {
    ok: false,
    reason: [
      `${input.vendoredPath} has drifted from ${input.canonicalPath} ` +
        '(imports and the leading comment are ignored).',
      describeFirstDifference(a, b),
      'To fix: mirror the change into the other file, or add a named allowance in ' +
        'tests/unit/vendorParity.test.ts if the difference is intentional.',
    ].join('\n'),
  };
}
