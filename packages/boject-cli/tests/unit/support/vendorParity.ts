// Test support for vendorParity.test.ts: compares a hand-synced vendored file
// with its canonical original, ignoring only what legitimately differs
// between the two packages: import statements, the header comment, `//`
// comments between the imports and the first code line, and blank-line runs.
// Known body differences are declared per pair as named allowances; an
// allowance that no longer matches its file is itself a failure, so stale
// exceptions can't pile up.

export interface ParityAllowances {
  /**
   * Whole-identifier renames applied to the canonical side. They apply
   * everywhere, string literals and comments included.
   */
  replace?: ReadonlyArray<readonly [from: string, to: string]>;
  /** Exact text blocks only the vendored file carries; every occurrence is removed. */
  vendoredOnly?: readonly string[];
  /** Exact text blocks only the canonical file carries; every occurrence is removed. */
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

// Drop comments (and blank lines) at the start of `text`. With
// `keepDocComments`, stop at a `/* … */` block instead of dropping it.
function dropLeadingComments(text: string, keepDocComments: boolean): string {
  let rest = text;
  for (;;) {
    const trimmed = rest.replace(/^\s+/, '');
    if (trimmed.startsWith('//')) {
      const eol = trimmed.indexOf('\n');
      rest = eol === -1 ? '' : trimmed.slice(eol + 1);
    } else if (trimmed.startsWith('/*') && !keepDocComments) {
      const end = trimmed.indexOf('*/');
      rest = end === -1 ? '' : trimmed.slice(end + 2);
    } else {
      return trimmed;
    }
  }
}

// The part of a file that is compared: line endings normalised, the header
// comment at the top dropped, every import removed, then any `//` comment
// between the imports and the first code line dropped. A `/** … */` doc
// comment there is kept, because it documents the first declaration.
function body(text: string): string {
  const header = dropLeadingComments(text.replace(/\r\n/g, '\n'), false);
  return dropLeadingComments(header.replace(IMPORT_STATEMENT, ''), true);
}

export function normaliseSource(text: string): string {
  const lines: string[] = [];
  for (const line of body(text).split('\n')) {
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
  const canonicalText = input.canonical.replace(/\r\n/g, '\n');
  const vendoredText = input.vendored.replace(/\r\n/g, '\n');
  // Judged against the compared body, so an allowance that only matches an
  // import line or the header comment counts as stale.
  const stale = staleAllowances(
    body(canonicalText),
    body(vendoredText),
    allowances
  );
  if (stale.length > 0) {
    return {
      ok: false,
      reason:
        `${input.vendoredPath} ↔ ${input.canonicalPath}: stale allowance — ` +
        `${stale.join('; ')}. Remove or update it in tests/unit/vendorParity.test.ts.`,
    };
  }

  let canonical = canonicalText;
  let vendored = vendoredText;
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
        '(imports and the header comment are ignored).',
      describeFirstDifference(a, b),
      'To fix: mirror the change into the other file, or add a named allowance in ' +
        'tests/unit/vendorParity.test.ts if the difference is intentional.',
    ].join('\n'),
  };
}
