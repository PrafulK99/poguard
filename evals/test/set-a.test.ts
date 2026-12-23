import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  formatRatio,
  isExactMatch,
  scoreByAction,
  scoreExactMatch,
  type Answer,
} from '../src/score.ts';
import { parseSetA } from '../src/set-a-data.ts';

const jsonl = readFileSync(new URL('../../data/heizen/cases.jsonl', import.meta.url), 'utf8');

describe('parseSetA', () => {
  const setA = parseSetA(jsonl);

  it('finds 60 order cases and 2 safety cases, all labelled', () => {
    expect(setA.orders).toHaveLength(60);
    expect(setA.safety.map(({ id }) => id)).toEqual(['PE061', 'PE062']);
    expect(setA.labels.size).toBe(62);
  });

  it('keeps labels out of what the engine and the baseline see', () => {
    const seen = JSON.stringify([setA.orders, setA.safety]);
    expect(seen).not.toMatch(/expected|rationale|ESCALATE|ACCEPT|DISPUTE|EXCEPTION|REFUSE|IGNORE_/);
  });

  it('keeps the numbers exactly as written in the file', () => {
    expect(setA.orders[0]).toMatchObject({
      id: 'PE001',
      input: {
        po: {
          item: 'SH-820',
          quantity: '4000',
          unit: 'FT',
          packSize: '100',
          unitPrice: '6.75',
          critical: false,
          supplierPriceHold: false,
        },
        confirmation: {
          item: 'SH-820',
          quantity: '4200',
          unit: 'FT',
          unitPrice: '6.89',
          delivery: 'late',
        },
        planning: { coverStaysAboveSafetyStockIfLate: true },
      },
    });
  });

  it('rejects an unknown action or a repeated case', () => {
    const first = jsonl.split(/\r?\n/)[0] ?? '';
    expect(() => parseSetA(first.replace('"ESCALATE_BUYER"', '"ESCALATE_BOSS"'))).toThrow();
    expect(() => parseSetA(`${first}\n${first}`)).toThrow('Duplicate');
  });
});

describe('scoring', () => {
  const answer = (expected: Answer['expected'], actual: Answer['actual']): Answer => ({
    id: 'X',
    expected,
    actual,
  });

  it.each([
    ['same set in another order', ['ESCALATE_BUYER', 'EXCEPTION_UOM'], ['EXCEPTION_UOM', 'ESCALATE_BUYER'], true],
    ['a missing action', ['ESCALATE_BUYER', 'EXCEPTION_UOM'], ['EXCEPTION_UOM'], false],
    ['an extra action', ['EXCEPTION_UOM'], ['ESCALATE_BUYER', 'EXCEPTION_UOM'], false],
    ['a different action', ['ACCEPT'], ['ESCALATE_BUYER'], false],
    ['no answer', ['ACCEPT'], [], false],
  ] as const)('%s', (_name, expected, actual, matches) => {
    expect(isExactMatch(answer(expected, actual))).toBe(matches);
  });

  it('works out precision, recall and exact match for each action', () => {
    const answers = [
      answer(['ESCALATE_BUYER'], ['ESCALATE_BUYER']),
      answer(['ESCALATE_BUYER', 'EXCEPTION_UOM'], ['ESCALATE_BUYER']),
      answer(['ESCALATE_BUYER'], ['ACCEPT']),
      answer(['ESCALATE_PLANNER'], ['ESCALATE_BUYER', 'ESCALATE_PLANNER']),
    ];
    expect(scoreExactMatch(answers)).toEqual({ correct: 1, total: 4 });
    expect(scoreByAction(answers)).toEqual([
      {
        action: 'ESCALATE_PLANNER',
        precision: { correct: 1, total: 1 },
        recall: { correct: 1, total: 1 },
        exactMatch: { correct: 0, total: 1 },
      },
      {
        action: 'ESCALATE_BUYER',
        precision: { correct: 2, total: 3 },
        recall: { correct: 2, total: 3 },
        exactMatch: { correct: 1, total: 3 },
      },
      {
        action: 'EXCEPTION_UOM',
        precision: { correct: 0, total: 0 },
        recall: { correct: 0, total: 1 },
        exactMatch: { correct: 0, total: 1 },
      },
      {
        action: 'ACCEPT',
        precision: { correct: 0, total: 1 },
        recall: { correct: 0, total: 0 },
        exactMatch: { correct: 0, total: 0 },
      },
    ]);
  });

  it('shows n/a instead of 0% when there is nothing to measure', () => {
    expect(formatRatio({ correct: 0, total: 0 })).toBe('n/a');
    expect(formatRatio({ correct: 2, total: 3 })).toBe('2/3 (66.7%)');
  });
});
