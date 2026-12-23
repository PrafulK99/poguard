import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Evals } from '../src/contract.ts';
import { KNOWN_LIMITS } from '../src/evals/known-limits.ts';
import { TestApp } from './harness.ts';

let app: TestApp;
let evals: Evals;
beforeAll(async () => {
  app = await TestApp.start();
  const { status, body } = await app.call('GET', '/evals');
  expect(status).toBe(200);
  evals = body;
});
afterAll(() => app.stop());

const root = new URL('../../../', import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
const share = ({ correct, total }: { correct: number; total: number }) => `${correct}/${total}`;

describe('GET /evals', () => {
  it('keeps every set and run apart, with the scores from the results files', () => {
    expect(share(evals.setA.rules.score)).toBe('60/60');
    expect(share(evals.setA.llmOnly.score)).toBe('56/60');
    expect(share(evals.setA.safety.rules)).toBe('2/2');
    expect(share(evals.setA.safety.llmOnly)).toBe('2/2');
    expect(evals.setB.map(({ name, runs }) => [name, ...runs.map(({ totals }) => share(totals.emails))])).toEqual([
      ['Set B dev', '13/20', '17/20', '10/12', '17/20'],
      ['Set B dev-extra', '5/6', '6/6'],
    ]);
    expect(evals.setB[0]?.runs.map(({ isPartial }) => isPartial)).toEqual([false, false, true, false]);
  });

  it('says that the two Set A results are not a before and after', () => {
    expect(evals.setA.comparisonNote).toContain('not a before and after');
    expect(evals.setA.comparisonNote).toContain('labels of these same 60 cases');
    expect(evals.setA.llmOnly.misses.map(({ id }) => id)).toEqual(['PE017', 'PE023', 'PE036', 'PE040']);
  });

  it('explains every failure', () => {
    const failures = evals.setB.flatMap(({ runs }) => runs.flatMap((run) => run.failures.map((failure) => ({ run, failure }))));
    expect(failures).toHaveLength(7 + 3 + 2 + 3 + 1);
    for (const { run, failure } of failures) {
      expect(failure.explanation, `${run.label} ${failure.id}`).not.toBe('');
      expect(failure.differences.length, `${run.label} ${failure.id}`).toBeGreaterThan(0);
    }
  });

  it('shows the held-out set as pending, and sends no Set C', () => {
    expect(evals.heldOut).toBe('pending');
    expect(Object.keys(evals)).toEqual(['setA', 'setB', 'heldOut', 'knownLimits']);
  });

  it('knows every results file that is committed, so a new one cannot be forgotten', () => {
    const source = text('apps/api/src/evals/read-evals.ts');
    // The two short names are copies of the latest runs.
    const copies = ['set-b-dev.json', 'set-b-dev-extra.json'];
    const files = readdirSync(new URL('evals/results/', root)).filter((name) => name.endsWith('.json') && !copies.includes(name));
    for (const name of files) expect(source, name).toContain(`'${name}'`);
    expect(source).not.toMatch(/'[^'\n]*(heldout|private\/)[^'\n]*'/);
  });

  it('lists the same known limits as docs/DECISIONS.md', () => {
    const section = text('docs/DECISIONS.md').split('### Known limits')[1]?.split('\n## ')[0] ?? '';
    const documented = section.split('\n').filter((line) => line.startsWith('- '));
    expect(documented.map((line) => line.slice(2).replaceAll(/\*\*|`/g, ''))).toEqual(KNOWN_LIMITS);
  });
});
