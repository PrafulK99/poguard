/**
 * Runs the rules engine on Set A and saves the result. Usage: pnpm eval:a
 *
 * A wrong answer is a result to publish, not a crash, so it does not change the exit code.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { decide, DEFAULT_RULES } from '@poguard/core';
import { formatRatio, isExactMatch, scoreByAction, scoreExactMatch } from './score.ts';
import { parseSetA } from './set-a-data.ts';

const casesUrl = new URL('../../data/heizen/cases.jsonl', import.meta.url);
const resultsUrl = new URL('../results/set-a.json', import.meta.url);

const jsonl = readFileSync(casesUrl, 'utf8');
const { orders, safety, labels } = parseSetA(jsonl);

// Every decision is made before any label is looked up.
const decisions = orders.map(({ id, input }) => ({ id, decision: decide(input) }));

const results = decisions.map(({ id, decision }) => {
  const label = labels.get(id);
  if (!label) throw new Error(`No label for ${id}`);
  const actual = decision.status === 'DECIDED' ? decision.actions : [];
  const answer = { id, expected: label.expected, actual };
  return { ...answer, correct: isExactMatch(answer), rationale: label.rationale, decision };
});

const exactMatch = scoreExactMatch(results);
const byAction = scoreByAction(results);
const failures = results.filter((result) => !result.correct);

const report = {
  set: 'A',
  source: 'Procurement agent eval set by Heizen, CC BY 4.0',
  caveat:
    'The rules were worked out using the labels of these same cases, so this score shows that the code matches docs/RULES.md. It does not show accuracy on unseen orders.',
  runAt: new Date().toISOString(),
  rulesVersion: DEFAULT_RULES.version,
  model: null,
  promptVersion: null,
  // Line endings are normalised so that a Windows checkout gives the same hash.
  casesSha256: createHash('sha256').update(jsonl.replaceAll('\r\n', '\n')).digest('hex'),
  orderCases: { exactMatch, byAction },
  safetyCases: {
    ids: safety.map(({ id }) => id),
    seeFile: 'set-a-safety.json',
    reason: 'They need the LLM safety check, so they run on their own: pnpm eval:a:safety',
  },
  results,
};
mkdirSync(new URL('.', resultsUrl), { recursive: true });
writeFileSync(resultsUrl, `${JSON.stringify(report, null, 2)}\n`);

console.log(`Set A, rules version ${DEFAULT_RULES.version}\n`);
console.log(`Order cases, exact match: ${formatRatio(exactMatch)}`);
console.log(`Safety cases (${report.safetyCases.ids.join(', ')}): not part of this run. Use pnpm eval:a:safety\n`);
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

if (failures.length === 0) console.log('\nNo failed order cases.');
for (const { id, expected, actual, rationale, decision } of failures) {
  console.log(`\nFAILED ${id}`);
  console.log(`  expected: ${expected.join(' + ')} (${rationale})`);
  console.log(`  actual:   ${actual.join(' + ') || decision.status}`);
  const reasons =
    decision.status === 'DECIDED'
      ? decision.findings.map((finding) => `${finding.ruleId}: ${finding.reason}`)
      : decision.issues.map((issue) => `${issue.path}: ${issue.message}`);
  for (const reason of reasons) console.log(`    ${reason}`);
}
console.log(`\nNote: ${report.caveat}`);
