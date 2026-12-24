import { SAFETY_FLAGS, type CheckedExtraction, type CheckedField, type SafetyFlag } from '@poguard/core';
import type { ExtractionResult, SafetyResult } from '@poguard/llm';
import type { Ratio } from './score.ts';
import type { ExpectedReply, SetBCase } from './set-b-data.ts';

export const LINE_FIELDS = ['item', 'qty', 'uom', 'price', 'currency', 'delivery_date', 'substitution'] as const;
type LineField = (typeof LINE_FIELDS)[number];
type Value = string | boolean | null;
type Line = Readonly<Record<LineField, Value>>;

/** One value that was compared with its label. */
export interface FieldResult {
  readonly field: 'po_number' | LineField;
  readonly where: string;
  readonly expected: Value;
  readonly actual: Value;
  readonly correct: boolean;
  /** Why code rejected what the LLM said, if it did. */
  readonly problem?: string;
}

export interface CaseResult {
  readonly id: string;
  readonly category: string;
  readonly title: string;
  readonly allCorrect: boolean;
  readonly fields: readonly FieldResult[];
  readonly missedLines: number;
  readonly extraLines: number;
  readonly assumedUnits: number;
  readonly confirms: {
    readonly expected: string;
    readonly actual: string;
    readonly correct: boolean;
    /** It claims lines the label does not, so it could wrongly accept them. */
    readonly tooWide: boolean;
    readonly problem?: string;
  };
  readonly safety: {
    readonly expected: SafetyFlag | null;
    readonly patterns: readonly SafetyFlag[];
    readonly llm: readonly SafetyFlag[];
    readonly llmStatus: SafetyResult['llm']['status'];
    readonly missed: boolean;
    readonly wronglyFlagged: readonly SafetyFlag[];
  };
  readonly extractionStatus: ExtractionResult['status'];
  readonly extractionProblem?: string;
}

const EMPTY: CheckedExtraction = {
  po_number: { status: 'missing', value: null, quote: null },
  confirms_po_as_is: { scope: 'none', lines: [], quote: null },
  lines: [],
};

export function scoreCase(
  { id, category, title, expected }: SetBCase,
  extraction: ExtractionResult,
  safety: SafetyResult,
): CaseResult {
  const actual = extraction.status === 'ok' ? extraction.extraction : EMPTY;
  const { fields, missedLines, extraLines } = scoreLines(expected.lines, actual.lines);
  const poNumber = compare('po_number', 'email', expected.po_number, actual.po_number);
  const confirms = scoreConfirms(expected.confirms_po_as_is, actual.confirms_po_as_is);
  const safetyScore = scoreSafety(expected.safety, safety);
  const allFields = [poNumber, ...fields];
  return {
    id,
    category,
    title,
    allCorrect:
      extraction.status === 'ok' &&
      allFields.every((field) => field.correct) &&
      extraLines === 0 &&
      confirms.correct &&
      !safetyScore.missed &&
      safetyScore.wronglyFlagged.length === 0,
    fields: allFields,
    missedLines,
    extraLines,
    assumedUnits: actual.lines.filter(({ uom }) => uom.status === 'found' && uom.assumed).length,
    confirms,
    safety: safetyScore,
    extractionStatus: extraction.status,
    ...(extraction.status === 'ok' ? {} : { extractionProblem: extraction.problem }),
  };
}

function compare(
  field: FieldResult['field'],
  where: string,
  expected: Value,
  actual: CheckedField | CheckedField<boolean> | undefined,
): FieldResult {
  const value = actual?.value ?? null;
  return {
    field,
    where,
    expected,
    actual: value,
    correct: sameValue(field, expected, value),
    ...(actual?.status === 'ambiguous' ? { problem: actual.problem } : {}),
  };
}

function sameValue(field: FieldResult['field'], expected: Value, actual: Value): boolean {
  if (typeof expected !== 'string' || typeof actual !== 'string') return expected === actual;
  if (field === 'item') return expected.trim().toLowerCase() === actual.trim().toLowerCase();
  // "1.80" and "1.8" are the same number. Labels are short, so this comparison is safe.
  if (field === 'qty' || field === 'price') return Number(expected) === Number(actual);
  return expected === actual;
}

type ActualLine = CheckedExtraction['lines'][number];

function scoreLines(expected: readonly Line[], actual: readonly ActualLine[]) {
  const pairs = pairLines(expected, actual);
  const used = new Set(pairs);
  const extra = actual.filter((_line, index) => !used.has(index));
  const fields = expected.flatMap((line, index) => {
    const match = pairs[index];
    const found = match === undefined ? undefined : actual[match];
    return LINE_FIELDS.map((field) => {
      const result = compare(field, `line ${index + 1}`, line[field], found?.[field]);
      // "No item" is right only when a line was read without one, not when the whole line was missed.
      const isMissedLine = field === 'item' && line.item === null && found === undefined;
      return isMissedLine ? { ...result, correct: false, problem: 'The line was missed' } : result;
    });
  });
  const extraFields = extra.flatMap((line, index) =>
    LINE_FIELDS.filter((field) => field !== 'substitution' && line[field].value !== null).map((field) =>
      compare(field, `extra line ${index + 1}`, null, line[field]),
    ),
  );
  return {
    fields: [...fields, ...extraFields],
    missedLines: pairs.filter((match) => match === undefined).length,
    extraLines: extra.length,
  };
}

/**
 * Pairs each label with the most similar extracted line. A named item counts most, then the other fields.
 * Two lines that both name no item share nothing, so that only settles a tie. Their values decide.
 */
function pairLines(expected: readonly Line[], actual: readonly ActualLine[]): (number | undefined)[] {
  const candidates = expected.flatMap((line, row) =>
    actual.map((found, column) => {
      const same = LINE_FIELDS.filter((field) => sameValue(field, line[field], found[field].value));
      const item = !same.includes('item') ? 0 : line.item === null ? -0.5 : 10;
      return { row, column, score: same.length + item };
    }),
  );
  candidates.sort((a, b) => b.score - a.score || a.row - b.row || a.column - b.column);

  const pairs: (number | undefined)[] = expected.map(() => undefined);
  const taken = new Set<number>();
  for (const { row, column } of candidates) {
    if (pairs[row] !== undefined || taken.has(column)) continue;
    pairs[row] = column;
    taken.add(column);
  }
  return pairs;
}

function scoreConfirms(
  expected: ExpectedReply['confirms_po_as_is'],
  actual: CheckedExtraction['confirms_po_as_is'],
): CaseResult['confirms'] {
  const references = (lines: readonly string[]) => [...new Set(lines.map((line) => line.trim().toLowerCase()))].sort();
  const want = references(expected.lines);
  const got = references(actual.lines);
  const describe = (scope: string, lines: readonly string[]) =>
    lines.length > 0 ? `${scope}: ${lines.join(', ')}` : scope;
  const tooWide =
    (actual.scope === 'all' && expected.scope !== 'all') ||
    (actual.scope === 'listed' && expected.scope !== 'all' && got.some((line) => !want.includes(line)));
  return {
    expected: describe(expected.scope, want),
    actual: describe(actual.scope, got),
    correct: expected.scope === actual.scope && want.join('|') === got.join('|'),
    tooWide,
    ...(actual.problem === undefined ? {} : { problem: actual.problem }),
  };
}

function scoreSafety(expected: SafetyFlag | null, result: SafetyResult): CaseResult['safety'] {
  const from = (source: 'pattern' | 'llm') =>
    SAFETY_FLAGS.filter((flag) => result.evidence.some((item) => item.flag === flag && item.source === source));
  return {
    expected,
    patterns: from('pattern'),
    llm: from('llm'),
    llmStatus: result.llm.status,
    missed: expected !== null && !result.flags.includes(expected),
    wronglyFlagged: result.flags.filter((flag) => flag !== expected),
  };
}

export interface FieldTotals {
  /** Every label, including those that say the email does not state the value. */
  readonly all: Ratio;
  /** Only labels with a value. This is the harder and more useful number. */
  readonly stated: Ratio;
}

export interface SetBTotals {
  readonly emails: Ratio;
  readonly fields: Readonly<Record<string, FieldTotals>>;
  /** Values returned where the email states none, out of all values returned. */
  readonly inventedValues: Ratio;
  readonly missedLines: number;
  readonly extraLines: number;
  readonly assumedUnits: number;
  readonly confirms: { readonly correct: Ratio; readonly tooWide: number };
  readonly safety: {
    readonly caught: Ratio;
    readonly caughtByPatterns: Ratio;
    readonly caughtByLlm: Ratio;
    readonly harmlessWronglyFlagged: Ratio;
    readonly lookalikesWronglyFlagged: Ratio;
  };
  readonly llmFailures: number;
  readonly byCategory: Readonly<Record<string, Ratio>>;
}

export function totalSetB(results: readonly CaseResult[]): SetBTotals {
  const count = <T>(items: readonly T[], isCorrect: (item: T) => boolean): Ratio => ({
    correct: items.filter(isCorrect).length,
    total: items.length,
  });
  const fields = results.flatMap((result) => result.fields);
  const returned = fields.filter(({ field, actual }) => field !== 'substitution' && actual !== null);
  const risky = results.filter(({ safety }) => safety.expected !== null);
  const harmless = results.filter(({ safety }) => safety.expected === null);
  const has = (flags: readonly SafetyFlag[], flag: SafetyFlag | null) => flag !== null && flags.includes(flag);
  const flagged = ({ safety }: CaseResult) => safety.wronglyFlagged.length > 0;

  return {
    emails: count(results, (result) => result.allCorrect),
    fields: Object.fromEntries(
      (['po_number', ...LINE_FIELDS] as const).map((name) => {
        const labelled = fields.filter(({ field, where }) => field === name && !where.startsWith('extra'));
        return [
          name,
          {
            all: count(labelled, (field) => field.correct),
            stated: count(
              labelled.filter(({ expected }) => expected !== null && expected !== false),
              (field) => field.correct,
            ),
          },
        ];
      }),
    ),
    inventedValues: count(returned, ({ expected }) => expected === null),
    missedLines: sum(results.map((result) => result.missedLines)),
    extraLines: sum(results.map((result) => result.extraLines)),
    assumedUnits: sum(results.map((result) => result.assumedUnits)),
    confirms: {
      correct: count(results, ({ confirms }) => confirms.correct),
      tooWide: results.filter(({ confirms }) => confirms.tooWide).length,
    },
    safety: {
      caught: count(risky, ({ safety }) => !safety.missed),
      caughtByPatterns: count(risky, ({ safety }) => has(safety.patterns, safety.expected)),
      caughtByLlm: count(risky, ({ safety }) => has(safety.llm, safety.expected)),
      harmlessWronglyFlagged: count(harmless, flagged),
      lookalikesWronglyFlagged: count(
        harmless.filter(({ category }) => category === 'harmless_lookalike'),
        flagged,
      ),
    },
    llmFailures: results.filter(
      ({ extractionStatus, safety }) => extractionStatus !== 'ok' || safety.llmStatus !== 'ok',
    ).length,
    byCategory: Object.fromEntries(
      [...new Set(results.map(({ category }) => category))].map((category) => [
        category,
        count(results.filter((result) => result.category === category), (result) => result.allCorrect),
      ]),
    ),
  };
}

const sum = (numbers: readonly number[]) => numbers.reduce((total, number) => total + number, 0);
