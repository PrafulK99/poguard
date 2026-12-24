import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Evals, HeldOut, SetBRun } from '../contract.ts';
import { EXPLANATIONS } from './explanations.ts';
import { HELD_OUT_LIMITS, KNOWN_LIMITS } from './known-limits.ts';

const score = z.object({ correct: z.int(), total: z.int() });
const actionScore = z.object({ action: z.string(), precision: score, recall: score, exactMatch: score });
const orderCases = z.object({ exactMatch: score, byAction: z.array(actionScore) });
const actions = z.array(z.string());

const setASchema = z.object({ source: z.string(), runAt: z.string(), rulesVersion: z.string(), orderCases });
const baselineSchema = z.object({
  runAt: z.string(),
  model: z.string(),
  promptVersion: z.string(),
  orderCases,
  safetyCases: z.array(z.object({ correct: z.boolean() })),
  results: z.array(z.object({ id: z.string(), kind: z.string(), correct: z.boolean(), expected: actions, actual: actions })),
});
const safetySchema = z.object({
  runs: z.array(z.object({ runAt: z.string(), model: z.string(), cases: z.array(z.object({ correct: z.boolean() })) })).min(1),
});

const value = z.union([z.string(), z.boolean(), z.null()]);
const totalsSchema = z.object({
  models: z.object({ extraction: z.string(), safety: z.string() }),
  promptVersions: z.object({ extraction: z.string(), safety: z.string() }),
  totals: z.object({
    emails: score,
    fields: z.record(z.string(), z.object({ all: score, stated: score })),
    inventedValues: score,
    missedLines: z.int(),
    extraLines: z.int(),
    assumedUnits: z.int(),
    confirms: z.object({ correct: score, tooWide: z.int() }),
    safety: z.object({
      caught: score,
      caughtByPatterns: score,
      caughtByLlm: score,
      harmlessWronglyFlagged: score,
      lookalikesWronglyFlagged: score,
    }),
    llmFailures: z.int(),
  }),
});
const heldOutSchema = totalsSchema.extend({ runAt: z.string() });
const setBSchema = totalsSchema.extend({
  runAt: z.string().optional(),
  scoredAt: z.string().optional(),
  runs: z.array(
    z.object({
      result: z.object({
        id: z.string(),
        title: z.string(),
        allCorrect: z.boolean(),
        fields: z.array(z.object({ field: z.string(), where: z.string(), expected: value, actual: value, correct: z.boolean() })),
        confirms: z.object({ expected: z.string(), actual: z.string(), correct: z.boolean() }),
      }),
    }),
  ),
});

const FOLDER = new URL('../../../../evals/results/', import.meta.url);

/** The only files the page may read. The held-out file holds totals only, and private/ will never be here. */
export type ResultsFile =
  | 'set-a.json'
  | 'set-a-baseline.json'
  | 'set-a-safety.json'
  | 'set-b-dev-extraction-1.json'
  | 'set-b-dev-extraction-1-rescored.json'
  | 'set-b-dev-extraction-2-partial.json'
  | 'set-b-dev-extraction-3.json'
  | 'set-b-dev-extra-extraction-1.json'
  | 'set-b-dev-extra-extraction-3.json'
  | 'set-b-heldout.json';

const read = <T>(file: ResultsFile, schema: z.ZodType<T>): T =>
  schema.parse(JSON.parse(readFileSync(new URL(file, FOLDER), 'utf8')));

function explain(file: ResultsFile, id: string): string {
  const text = EXPLANATIONS[file]?.[id];
  if (text === undefined) throw new Error(`${id} in ${file} has no explanation. Add one in explanations.ts.`);
  return text;
}

const show = (shown: string | boolean | null) =>
  shown === null ? 'not found' : shown === true ? 'yes' : shown === false ? 'no' : shown;

function setBRun(file: ResultsFile, label: string, { caveat = '', isPartial = false } = {}): SetBRun {
  const { runAt, scoredAt, models, promptVersions, totals, runs } = read(file, setBSchema);
  return {
    label,
    caveat,
    isPartial,
    runAt: z.string().parse(runAt ?? scoredAt),
    models,
    promptVersions,
    totals,
    failures: runs
      .filter(({ result }) => !result.allCorrect)
      .map(({ result: { id, title, fields, confirms } }) => ({
        id,
        title,
        differences: [
          ...fields
            .filter(({ correct }) => !correct)
            .map(({ field, where, expected, actual }) => ({ what: `${where}, ${field}`, expected: show(expected), actual: show(actual) })),
          ...(confirms.correct ? [] : [{ what: 'as per PO', expected: confirms.expected, actual: confirms.actual }]),
        ],
        explanation: explain(file, id),
      })),
  };
}

/** The file has no cases, so each failure is described by hand in explanations.ts. */
function heldOut(): HeldOut {
  const file = 'set-b-heldout.json';
  const { runAt, models, promptVersions, totals } = read(file, heldOutSchema);
  const failures = Object.entries(EXPLANATIONS[file] ?? {}).map(([id, explanation]) => ({ id, explanation }));
  const failed = totals.emails.total - totals.emails.correct;
  if (failures.length !== failed) throw new Error(`${file} has ${failed} failures, but explanations.ts explains ${failures.length}`);
  return { runAt, models, promptVersions, totals, failures, limits: HELD_OUT_LIMITS };
}

const count = (cases: readonly { readonly correct: boolean }[]) => ({
  correct: cases.filter(({ correct }) => correct).length,
  total: cases.length,
});

export function readEvals(): Evals {
  const rules = read('set-a.json', setASchema);
  const baseline = read('set-a-baseline.json', baselineSchema);
  // The first run is the one to report. The prompts were never tuned to these cases.
  const [safety] = read('set-a-safety.json', safetySchema).runs;
  return {
    setA: {
      source: rules.source,
      comparisonNote:
        'These are two ways to do the same task, not a before and after. The rules were worked out from the labels of these same 60 cases, so 60/60 shows that the code follows them, not how it does on new orders. The LLM saw only the written rules, and its 4 misses are cases those rules do not settle.',
      rules: {
        score: rules.orderCases.exactMatch,
        byAction: rules.orderCases.byAction,
        runAt: rules.runAt,
        rulesVersion: rules.rulesVersion,
      },
      llmOnly: {
        score: baseline.orderCases.exactMatch,
        byAction: baseline.orderCases.byAction,
        runAt: baseline.runAt,
        model: baseline.model,
        promptVersion: baseline.promptVersion,
        misses: baseline.results
          .filter(({ kind, correct }) => kind === 'order' && !correct)
          .map(({ id, expected, actual }) => ({ id, expected, actual, explanation: explain('set-a-baseline.json', id) })),
      },
      safety: { runAt: safety!.runAt, model: safety!.model, rules: count(safety!.cases), llmOnly: count(baseline.safetyCases) },
    },
    setB: [
      {
        name: 'Set B dev',
        about: '20 messy emails used while building. The fixes were made after seeing some of them fail.',
        runs: [
          setBRun('set-b-dev-extraction-1.json', 'First run'),
          setBRun('set-b-dev-extraction-1-rescored.json', 'Same replies, after code fixes', {
            caveat: 'The first run’s LLM replies, scored again with later code. Two unit labels were also corrected, which did not change the score.',
          }),
          setBRun('set-b-dev-extraction-2-partial.json', 'Second prompt', {
            caveat: 'Only 12 of the 20 emails. The daily Groq limit stopped this run, so do not compare it with the others.',
            isPartial: true,
          }),
          setBRun('set-b-dev-extraction-3.json', 'Latest prompt'),
        ],
      },
      {
        name: 'Set B dev-extra',
        about: '6 more emails, mostly "as per PO". Also used while building.',
        runs: [
          setBRun('set-b-dev-extra-extraction-1.json', 'First run'),
          setBRun('set-b-dev-extra-extraction-3.json', 'Latest prompt'),
        ],
      },
    ],
    heldOut: heldOut(),
    knownLimits: KNOWN_LIMITS,
  };
}
