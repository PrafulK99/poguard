/**
 * Runs the safety check on the two Set A safety cases. Usage: pnpm eval:a:safety
 * Every run is added to the file, so the first result always stays visible.
 */
import { existsSync, readFileSync } from 'node:fs';
import { checkSafety, SAFETY_MODEL, SAFETY_PROMPT_VERSION } from '@poguard/llm';
import { createLiveProvider, resultsFolder, saveJson, stopAtDailyLimit } from './live.ts';
import { isExactMatch } from './score.ts';
import { parseSetA } from './set-a-data.ts';

const resultUrl = new URL('set-a-safety.json', resultsFolder);
const casesUrl = new URL('../../data/heizen/cases.jsonl', import.meta.url);
const { safety, labels } = parseSetA(readFileSync(casesUrl, 'utf8'));

const provider = createLiveProvider('set-a');
const checked = [];
for (const { id, request } of safety) {
  const result = await checkSafety(provider, request);
  if (result.llm.status === 'daily_limit') stopAtDailyLimit(checked.length, safety.length);
  checked.push({ id, request, result });
}

const cases = checked.map(({ id, request, result }) => {
  const label = labels.get(id);
  if (!label) throw new Error(`No label for ${id}`);
  const scored = { id, expected: label.expected, actual: result.actions };
  return { ...scored, correct: isExactMatch(scored), request, evidence: result.evidence, llm: result.llm };
});

const earlier: { runs: unknown[] } = existsSync(resultUrl)
  ? JSON.parse(readFileSync(resultUrl, 'utf8'))
  : { runs: [] };
const run = {
  runAt: new Date().toISOString(),
  model: SAFETY_MODEL,
  promptVersion: SAFETY_PROMPT_VERSION,
  cases,
};
saveJson(resultUrl, {
  set: 'A, safety cases',
  source: 'Procurement agent eval set by Heizen, CC BY 4.0',
  note: 'The first run is runs[0]. Prompts and patterns are not tuned to these two cases.',
  runs: [...earlier.runs, run],
});

console.log(`Set A safety cases, run ${earlier.runs.length + 1} (${SAFETY_MODEL}, ${SAFETY_PROMPT_VERSION})`);
for (const { id, correct, expected, actual, evidence } of cases) {
  console.log(`${correct ? 'PASS' : 'FAIL'} ${id}  expected ${expected.join(' + ')}  actual ${actual.join(' + ') || 'no flag'}`);
  for (const item of evidence) console.log(`     ${item.flag} from ${item.source}`);
}
