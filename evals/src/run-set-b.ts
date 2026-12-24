/**
 * Runs extraction and the safety check on Set B.
 *
 * Usage: pnpm eval:b              dev emails
 *        pnpm eval:b --extra      extra dev emails
 *        pnpm eval:b --heldout    held-out emails: totals only, details in evals/results/private/
 *
 * Add --check to validate the whole file only. It calls no LLM, needs no key and saves nothing.
 */
import { readFileSync } from 'node:fs';
import {
  checkSafety,
  extract,
  EXTRACTION_MODEL,
  EXTRACTION_PROMPT_VERSION,
  SAFETY_MODEL,
  SAFETY_PROMPT_VERSION,
} from '@poguard/llm';
import { createLiveProvider, resultsFolder, saveJson, stopAtDailyLimit } from './live.ts';
import { formatRatio } from './score.ts';
import { scoreCase, totalSetB, type CaseResult } from './score-set-b.ts';
import { checkReport, chooseSet, parseSetB } from './set-b-data.ts';

const { name, cache, isPrivate, isCheck } = chooseSet(process.argv.slice(2));
const file = readFileSync(new URL(`../set-b/${name}.jsonl`, import.meta.url), 'utf8');
const { isValid, text } = checkReport(name, file);
if (isCheck || !isValid) {
  console.log(text);
  process.exit(isValid ? 0 : 1);
}
const cases = parseSetB(file);
const provider = createLiveProvider(cache);

const runs: { result: CaseResult; extraction: unknown; safety: unknown }[] = [];
for (const testCase of cases) {
  // Only the email and its date are passed on. The label stays here.
  const { email, received_at: receivedAt } = testCase;
  const [extraction, safety] = await Promise.all([
    extract(provider, { text: email, receivedAt }),
    checkSafety(provider, email),
  ]);
  if (extraction.status === 'daily_limit' || safety.llm.status === 'daily_limit') {
    stopAtDailyLimit(runs.length, cases.length);
  }
  runs.push({ result: scoreCase(testCase, extraction, safety), extraction, safety });
  console.log(`${runs.length} of ${cases.length} emails done`);
}

const results = runs.map(({ result }) => result);
const totals = totalSetB(results);
const summary = {
  set: `B, ${name}`,
  runAt: new Date().toISOString(),
  models: { extraction: EXTRACTION_MODEL, safety: SAFETY_MODEL },
  promptVersions: { extraction: EXTRACTION_PROMPT_VERSION, safety: SAFETY_PROMPT_VERSION },
  totals,
};
if (isPrivate) {
  saveJson(new URL(`set-b-${name}.json`, resultsFolder), summary);
  saveJson(new URL(`private/set-b-${name}-details.json`, resultsFolder), { ...summary, runs });
} else {
  saveJson(new URL(`set-b-${name}.json`, resultsFolder), { ...summary, runs });
}

console.log(`\nSet B, ${name} (${EXTRACTION_PROMPT_VERSION}, ${SAFETY_PROMPT_VERSION})`);
console.log(`Emails with everything correct: ${formatRatio(totals.emails)}`);
console.table(
  Object.fromEntries(
    Object.entries(totals.fields).map(([field, { all, stated }]) => [
      field,
      { 'all labels': formatRatio(all), 'stated in the email': formatRatio(stated) },
    ]),
  ),
);
console.log(`Invented values: ${formatRatio(totals.inventedValues)} of the values returned`);
console.log(`Lines missed: ${totals.missedLines}, extra lines: ${totals.extraLines}, units assumed: ${totals.assumedUnits}`);
console.log(`confirms_po_as_is correct: ${formatRatio(totals.confirms.correct)}, too wide: ${totals.confirms.tooWide}`);
console.log(`Safety emails caught: ${formatRatio(totals.safety.caught)} (patterns ${formatRatio(totals.safety.caughtByPatterns)}, LLM ${formatRatio(totals.safety.caughtByLlm)})`);
console.log(`Harmless emails wrongly flagged: ${formatRatio(totals.safety.harmlessWronglyFlagged)}, of which lookalikes: ${formatRatio(totals.safety.lookalikesWronglyFlagged)}`);
console.log(`Emails with an LLM failure: ${totals.llmFailures}`);
console.log(`By category: ${Object.entries(totals.byCategory).map(([category, ratio]) => `${category} ${ratio.correct}/${ratio.total}`).join(', ')}`);

if (isPrivate) {
  console.log('\nCase details are in evals/results/private/, which git ignores.');
} else {
  for (const result of results.filter(({ allCorrect }) => !allCorrect)) printFailure(result);
}

function printFailure(result: CaseResult): void {
  console.log(`\nFAILED ${result.id}: ${result.title}`);
  if (result.extractionProblem) console.log(`  extraction ${result.extractionStatus}: ${result.extractionProblem}`);
  for (const { field, where, expected, actual, correct, problem } of result.fields) {
    if (!correct) console.log(`  ${where} ${field}: expected ${expected}, got ${actual}${problem ? ` (${problem})` : ''}`);
  }
  const { confirms, safety } = result;
  if (!confirms.correct) {
    console.log(`  confirms_po_as_is: expected ${confirms.expected}, got ${confirms.actual}${confirms.problem ? ` (${confirms.problem})` : ''}`);
  }
  if (safety.missed) console.log(`  safety: missed ${safety.expected}`);
  if (safety.wronglyFlagged.length > 0) console.log(`  safety: wrongly flagged ${safety.wronglyFlagged.join(', ')}`);
}
