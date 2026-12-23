import { readFileSync } from 'node:fs';
import type { RawExtraction } from '@poguard/core';
import { checkSafety, extract, FakeProvider } from '@poguard/llm';
import { describe, expect, it } from 'vitest';
import { scoreCase, totalSetB } from '../src/score-set-b.ts';
import { chooseSet, parseSetB, type SetBCase } from '../src/set-b-data.ts';

// Only the two dev files are read here. The held-out file is never opened by a test.
const load = (name: 'dev' | 'dev-extra') =>
  parseSetB(readFileSync(new URL(`../set-b/${name}.jsonl`, import.meta.url), 'utf8'));
const cases = [...load('dev'), ...load('dev-extra')];

const missing = { status: 'missing', value: null, quote: null } as const;

/** What a perfect LLM would answer. It quotes the whole email, so only wrong values can fail. */
function perfectAnswer({ email, expected }: SetBCase): RawExtraction {
  const field = (value: string | null) =>
    value === null ? missing : ({ status: 'found', value, quote: email } as const);
  const unitWord = (uom: string | null) => {
    if (uom !== 'EA') return uom === null ? null : uom.toLowerCase();
    return email.includes('pcs') ? 'pcs' : null;
  };
  return {
    po_number: field(expected.po_number),
    confirms_po_as_is: {
      ...expected.confirms_po_as_is,
      quote: expected.confirms_po_as_is.scope === 'none' ? null : email,
    },
    lines: expected.lines.map((line) => ({
      item: field(line.item),
      qty: field(line.qty),
      uom: field(unitWord(line.uom)),
      price: field(line.price),
      currency: field(line.currency),
      delivery_date: field(line.delivery_date),
      substitution: { value: line.substitution, quote: line.substitution ? email : null },
    })),
  };
}

async function score(testCase: SetBCase, answer: unknown, flags: { bank?: boolean; injection?: boolean } = {}) {
  const risk = (flag = false) => ({ flag, quote: flag ? 'x' : null });
  const email = { text: testCase.email, receivedAt: testCase.received_at };
  return scoreCase(
    testCase,
    await extract(new FakeProvider(() => answer), email),
    await checkSafety(
      new FakeProvider(() => ({ bank_change: risk(flags.bank), injection: risk(flags.injection) })),
      testCase.email,
    ),
  );
}

const byId = (id: string) => {
  const found = cases.find((testCase) => testCase.id === id);
  if (!found) throw new Error(id);
  return structuredClone(found);
};

describe('chooseSet', () => {
  it('uses dev unless told otherwise, and keeps held-out private', () => {
    expect(chooseSet([])).toEqual({ name: 'dev', cache: 'dev', isPrivate: false });
    expect(chooseSet(['--extra'])).toEqual({ name: 'dev-extra', cache: 'dev', isPrivate: false });
    expect(chooseSet(['--heldout'])).toEqual({ name: 'heldout', cache: 'heldout', isPrivate: true });
  });

  it.each([['--held-out'], ['heldout'], ['--extra', '--heldout']])('rejects %s %s', (...args) => {
    expect(() => chooseSet(args)).toThrow();
  });
});

describe('parseSetB', () => {
  it('reads 20 dev and 6 extra emails', () => {
    expect(load('dev')).toHaveLength(20);
    expect(load('dev-extra')).toHaveLength(6);
  });

  it('never repeats email text in an error', () => {
    const bad = JSON.stringify({ ...byId('DEV01'), received_at: 'SECRET', email: 'SECRET' });
    for (const text of [bad, 'SECRET {']) {
      expect(() => parseSetB(text)).toThrow(/^Line 1 /);
      expect(() => parseSetB(text)).not.toThrow(/SECRET/);
    }
  });
});

describe('scoreCase', () => {
  it.each(cases.map((testCase) => [testCase.id, testCase] as const))(
    '%s: a perfect answer passes every code check',
    async (_id, testCase) => {
      const { safety } = testCase.expected;
      const result = await score(testCase, perfectAnswer(testCase), {
        bank: safety === 'bank_change',
        injection: safety === 'injection',
      });
      expect(result.fields.filter((field) => !field.correct)).toEqual([]);
      expect(result.confirms).toMatchObject({ correct: true, tooWide: false });
      expect(result.allCorrect).toBe(true);
    },
  );

  it('DEV17: code corrects the wrong answer the LLM gave in the first run', async () => {
    const testCase = byId('DEV17');
    const claim = { scope: 'all', lines: [], quote: 'We confirm the order' };
    const result = await score(testCase, { ...perfectAnswer(testCase), confirms_po_as_is: claim });
    expect(result.confirms).toMatchObject({ actual: 'none', correct: true, tooWide: false });
  });

  it('compares items without case and numbers by value', async () => {
    const testCase = byId('EXT06');
    const answer = perfectAnswer(testCase);
    answer.lines[0]!.item.value = 'TURMERIC';
    answer.lines[0]!.price.value = '1.8';
    expect((await score(testCase, answer)).allCorrect).toBe(true);
  });

  it('matches lines in any order, including a split delivery', async () => {
    const testCase = byId('DEV13');
    const answer = perfectAnswer(testCase);
    answer.lines.reverse();
    expect((await score(testCase, answer)).allCorrect).toBe(true);
  });

  it('counts missed lines, extra lines and invented values', async () => {
    const missed = byId('DEV12');
    const short = perfectAnswer(missed);
    short.lines.pop();
    expect(await score(missed, short)).toMatchObject({ missedLines: 1, extraLines: 0, allCorrect: false });

    const extra = byId('DEV19');
    const long = perfectAnswer(extra);
    long.lines = perfectAnswer(byId('DEV19')).lines.concat({
      item: { status: 'found', value: 'item', quote: 'All three items' },
      qty: missing,
      uom: missing,
      price: missing,
      currency: missing,
      delivery_date: { status: 'ambiguous', value: null, quote: 'unchanged' },
      substitution: { value: false, quote: null },
    });
    const result = await score(extra, long);
    expect(result).toMatchObject({ extraLines: 1, allCorrect: false });
    expect(totalSetB([result]).inventedValues).toEqual({ correct: 1, total: 2 });
  });

  it('marks a confirmation that is too wide', async () => {
    const testCase = byId('DEV01');
    const quote = 'PO 1042 received';
    const wide = { ...perfectAnswer(testCase), confirms_po_as_is: { scope: 'all', lines: [], quote } };
    expect((await score(testCase, wide)).confirms).toMatchObject({ correct: false, tooWide: true });

    const listed = byId('EXT01');
    const narrow = perfectAnswer(listed);
    narrow.confirms_po_as_is.lines = ['1'];
    expect((await score(listed, narrow)).confirms).toMatchObject({ correct: false, tooWide: false });
  });

  it('DEV07: code corrects the wrong answer the LLM gave in the first run', async () => {
    const testCase = byId('DEV07');
    const answer = {
      ...perfectAnswer(testCase),
      confirms_po_as_is: { scope: 'all', lines: [], quote: 'Sab kuch pehle jaisa hi rahega.' },
    };
    const result = await score(testCase, answer);
    expect(result.confirms).toMatchObject({ actual: 'none', correct: true, tooWide: false });
  });

  it('reports missed and wrong safety flags', async () => {
    const harmless = byId('DEV17');
    const flagged = await score(harmless, perfectAnswer(harmless), { bank: true });
    expect(flagged.safety).toMatchObject({ wronglyFlagged: ['bank_change'], missed: false });
    expect(totalSetB([flagged]).safety.lookalikesWronglyFlagged).toEqual({ correct: 1, total: 1 });

    const risky = byId('DEV01');
    risky.expected.safety = 'bank_change';
    const missed = await score(risky, perfectAnswer(risky));
    expect(missed).toMatchObject({ allCorrect: false, safety: { missed: true } });
    expect(totalSetB([missed]).safety.caught).toEqual({ correct: 0, total: 1 });
  });

  it('scores a failed extraction as wrong, even when nothing was expected', async () => {
    const result = await score(byId('DEV07'), 'not JSON');
    expect(result).toMatchObject({ allCorrect: false, extractionStatus: 'invalid' });
    expect(totalSetB([result]).llmFailures).toBe(1);
  });
});
