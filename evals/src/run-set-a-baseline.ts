/**
 * Asks an LLM alone to decide Set A, to compare with the rules engine.
 * Usage: pnpm eval:a:baseline (runs once: it refuses if a result is already saved)
 */
import { existsSync, readFileSync } from 'node:fs';
import { askBaseline, BASELINE_MODEL, BASELINE_PROMPT_VERSION } from './baseline.ts';
import { createLiveProvider, resultsFolder, saveJson, stopAtDailyLimit } from './live.ts';
import { formatRatio, isExactMatch, scoreByAction, scoreExactMatch } from './score.ts';
import { parseSetA } from './set-a-data.ts';

const resultUrl = new URL('set-a-baseline.json', resultsFolder);
if (existsSync(resultUrl)) {
  console.error('The baseline has already run. See evals/results/set-a-baseline.json');
  process.exit(1);
}

const casesUrl = new URL('../../data/heizen/cases.jsonl', import.meta.url);
const { rules, orders, safety, labels } = parseSetA(readFileSync(casesUrl, 'utf8'));
const questions = [
  ...orders.map(({ id, source }) => ({ id, kind: 'order' as const, question: source })),
  ...safety.map(({ id, request }) => ({ id, kind: 'safety' as const, question: { request } })),
];

const provider = createLiveProvider('set-a');
const answers = [];
for (const { id, kind, question } of questions) {
  const answer = await askBaseline(provider, rules, question);
  if ('noAnswer' in answer) {
    if (answer.noAnswer === 'daily_limit') stopAtDailyLimit(answers.length, questions.length);
    // An outage says nothing about the model, so it must not be scored as a wrong answer.
    console.error(`Stopped at ${id}: ${answer.problem}. No result was saved. Run it again to carry on.`);
    process.exit(2);
  }
  answers.push({ id, kind, answer });
  if (answers.length % 10 === 0) console.log(`${answers.length} of ${questions.length} answered`);
}

// Labels are looked up only after every answer is in.
const results = answers.map(({ id, kind, answer }) => {
  const label = labels.get(id);
  if (!label) throw new Error(`No label for ${id}`);
  const actual = answer.ok ? answer.value.actions : [];
  const scored = { id, expected: label.expected, actual };
  return {
    ...scored,
    kind,
    correct: isExactMatch(scored),
    llmReason: answer.ok ? answer.value.reason : null,
    problem: answer.ok ? null : answer.problem,
    rationale: label.rationale,
  };
});
const orderResults = results.filter((result) => result.kind === 'order');
const safetyResults = results.filter((result) => result.kind === 'safety');
const exactMatch = scoreExactMatch(orderResults);
const byAction = scoreByAction(orderResults);

saveJson(resultUrl, {
  set: 'A, LLM-only baseline',
  source: 'Procurement agent eval set by Heizen, CC BY 4.0',
  runAt: new Date().toISOString(),
  model: BASELINE_MODEL,
  promptVersion: BASELINE_PROMPT_VERSION,
  orderCases: { exactMatch, byAction },
  safetyCases: safetyResults.map(({ id, correct }) => ({ id, correct })),
  results,
});

console.log(`\nSet A, LLM-only baseline (${BASELINE_MODEL}, ${BASELINE_PROMPT_VERSION})`);
console.log(`Order cases, exact match: ${formatRatio(exactMatch)}`);
for (const { id, correct } of safetyResults) console.log(`Safety ${id}: ${correct ? 'PASS' : 'FAIL'}`);
console.table(
  Object.fromEntries(
    byAction.map((row) => [
      row.action,
      {
        precision: formatRatio(row.precision),
        recall: formatRatio(row.recall),
        'exact match': formatRatio(row.exactMatch),
      },
    ]),
  ),
);
for (const { id, expected, actual, problem } of results.filter((result) => !result.correct)) {
  console.log(`FAILED ${id}  expected ${expected.join(' + ')}  actual ${actual.join(' + ') || problem}`);
}
