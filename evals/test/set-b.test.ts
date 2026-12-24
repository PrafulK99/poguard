import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { RawExtraction } from '@poguard/core';
import { checkSafety, extract, FakeProvider } from '@poguard/llm';
import { describe, expect, it } from 'vitest';
import { scoreCase, totalSetB, type CaseResult } from '../src/score-set-b.ts';
import { checkReport, chooseSet, parseSetB, type SetBCase } from '../src/set-b-data.ts';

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

type MadeLine = Partial<SetBCase['expected']['lines'][number]>;

/** A made-up email. Fields that are left out are labelled as not stated. */
function made(id: string, email: string, lines: readonly MadeLine[]): SetBCase {
  const notStated = { item: null, qty: null, uom: null, price: null, currency: null, delivery_date: null, substitution: false };
  return {
    id,
    category: 'made_up',
    title: 'Made up for this test',
    received_at: '2026-12-01',
    email,
    expected: {
      po_number: 'PO-9001',
      confirms_po_as_is: { scope: 'none', lines: [] },
      safety: null,
      lines: lines.map((line) => ({ ...notStated, ...line })),
    },
  };
}

const byId = (id: string) => {
  const found = cases.find((testCase) => testCase.id === id);
  if (!found) throw new Error(id);
  return structuredClone(found);
};

describe('chooseSet', () => {
  it('uses dev unless told otherwise, and keeps held-out private', () => {
    expect(chooseSet([])).toEqual({ name: 'dev', cache: 'dev', isPrivate: false, isCheck: false });
    expect(chooseSet(['--extra'])).toEqual({ name: 'dev-extra', cache: 'dev', isPrivate: false, isCheck: false });
    expect(chooseSet(['--heldout'])).toEqual({ name: 'heldout', cache: 'heldout', isPrivate: true, isCheck: false });
  });

  it('checks any of the files, with the options in either order', () => {
    expect(chooseSet(['--check'])).toMatchObject({ name: 'dev', isCheck: true });
    for (const args of [['--heldout', '--check'], ['--check', '--heldout']]) {
      expect(chooseSet(args)).toMatchObject({ name: 'heldout', isPrivate: true, isCheck: true });
    }
  });

  it.each([['--held-out'], ['heldout'], ['--extra', '--heldout'], ['--heldout', '--chek'], ['--check', '--check']])('rejects %s %s', (...args) => {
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
      expect(() => parseSetB(text)).toThrow(/^Line 1: /);
      expect(() => parseSetB(text)).not.toThrow(/SECRET/);
    }
  });
});

describe('checkReport', () => {
  const good = made('MADE1', 'PO-9001: 100 kg at rs 50.', [{ qty: '100', uom: 'KG', price: '50', currency: 'INR' }]);
  const line = good.expected.lines[0]!;
  const withLines = (...lines: unknown[]) => ({ ...good, expected: { ...good.expected, lines } });
  const file = (...rows: unknown[]) => rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n');

  it('accepts a line without an item, and blank rows', () => {
    expect(checkReport('made-up', `${file(good)}\r\n\r\n`)).toEqual({ isValid: true, text: 'made-up.jsonl: no problems in 1 emails' });
  });

  it('lists every problem in the file by line and field, and nothing else', () => {
    const { item: _item, ...noItem } = line;
    const text = file(
      good,
      { ...good, id: 'MADE2', email: 5, received_at: 'SECRET-DATE' },
      'SECRET {',
      '',
      withLines(line, { ...line, item: 7, qty: 100 }, noItem),
      { ...good, id: 'MADE3', 'SECRET-FIELD': 1, expected: { ...good.expected, safety: 'SECRET-FLAG', 'SECRET-FIELD': 1 } },
      '"SECRET"',
    );
    const report = checkReport('made-up', text);
    expect(report.isValid).toBe(false);
    expect(report.text.split('\n')).toEqual([
      'made-up.jsonl: problems found (11)',
      'Line 2: received_at',
      'Line 2: email',
      'Line 3: not valid JSON',
      'Line 5: expected.lines[1].item',
      'Line 5: expected.lines[1].qty',
      'Line 5: expected.lines[2].item',
      'Line 5: id (repeated)',
      'Line 6: expected.safety',
      'Line 6: expected (unknown field)',
      'Line 6: unknown field',
      'Line 7: not an object',
    ]);
    // The same problems stop a real run, before any LLM is asked.
    expect(() => parseSetB(text)).toThrow('Line 7: not an object');
    expect(() => parseSetB(text)).not.toThrow(/SECRET/);
  });

  it('refuses an empty file', () => {
    expect(checkReport('made-up', '\n')).toMatchObject({ isValid: false });
  });

  it.each([[[], 'dev.jsonl: no problems in 20 emails'], [['--extra'], 'dev-extra.jsonl: no problems in 6 emails']])(
    'runs from the command line with no API key: %j',
    (args, expected) => {
      const script = fileURLToPath(new URL('../src/run-set-b.ts', import.meta.url));
      const { GROQ_API_KEY: _key, ...env } = process.env;
      expect(execFileSync(process.execPath, [script, '--check', ...args], { env, encoding: 'utf8' }).trim()).toBe(expected);
    },
  );
});

describe('lines that name no item', () => {
  const first = { qty: '100', uom: 'KG', price: '50', currency: 'INR', delivery_date: '2027-01-05' };
  const second = { qty: '200', uom: 'KG', price: '50', currency: 'INR', delivery_date: '2027-01-12' };
  const one = made('MADE1', 'PO-9001: 100 kg at rs 50, delivery 5 Jan.', [first]);
  const two = made('MADE2', 'PO-9001: 100 kg at rs 50 on 5 Jan and 200 kg at rs 50 on 12 Jan.', [first, second]);
  const wrong = (result: CaseResult) => result.fields.filter(({ correct }) => !correct).map(({ where, field }) => `${where} ${field}`);
  const named = (value: string, quote: string) => ({ status: 'found', value, quote }) as const;

  it('are correct only when the reading has no item either', async () => {
    const right = await score(one, perfectAnswer(one));
    expect(right).toMatchObject({ allCorrect: true, missedLines: 0, extraLines: 0 });
    // It counts among all labels, but not among those with a value.
    expect(totalSetB([right]).fields['item']).toEqual({ all: { correct: 1, total: 1 }, stated: { correct: 0, total: 0 } });

    const answer = perfectAnswer(one);
    answer.lines[0]!.item = named('kg', '100 kg');
    const invented = await score(one, answer);
    expect(invented.allCorrect).toBe(false);
    expect(wrong(invented)).toEqual(['line 1 item']);
    expect(totalSetB([invented]).inventedValues.correct).toBe(1);
  });

  it('pair by their values when two are in one email, in any order', async () => {
    const answer = perfectAnswer(two);
    answer.lines.reverse();
    expect(await score(two, answer)).toMatchObject({ allCorrect: true, missedLines: 0, extraLines: 0 });

    answer.lines[1]!.price = missing;
    expect(wrong(await score(two, answer))).toEqual(['line 1 price']);
  });

  it('are not credited with "no item" when the line was missed', async () => {
    const answer = perfectAnswer(two);
    answer.lines.shift();
    const result = await score(two, answer);
    expect(result).toMatchObject({ allCorrect: false, missedLines: 1, extraLines: 0 });
    expect(wrong(result)).toContain('line 1 item');
    expect(wrong(result).filter((name) => name.startsWith('line 2'))).toEqual([]);
    expect(totalSetB([result]).fields['item']?.all).toEqual({ correct: 1, total: 2 });
  });

  it('count as extra when only one was in the email', async () => {
    const answer = perfectAnswer(two);
    expect(await score({ ...two, expected: { ...two.expected, lines: two.expected.lines.slice(1) } }, answer)).toMatchObject({
      allCorrect: false,
      missedLines: 0,
      extraLines: 1,
    });
  });

  it('do not take the line of a named item, whichever comes first', async () => {
    const text = 'PO-9001: tape 100 kg at rs 50 on 5 Jan and 200 kg at rs 50 on 12 Jan.';
    for (const lines of [[{ item: 'tape', ...first }, second], [second, { item: 'tape', ...first }]]) {
      const mixed = made('MADE3', text, lines);
      expect((await score(mixed, perfectAnswer(mixed))).allCorrect).toBe(true);

      const tape = lines.findIndex((entry) => 'item' in entry);
      // The LLM missed the item of one line and gave it to the other. The values still pair them.
      const swapped = perfectAnswer(mixed);
      swapped.lines[tape]!.item = missing;
      swapped.lines[1 - tape]!.item = named('tape on', 'tape 100 kg at rs 50 on 5 Jan');
      expect(wrong(await score(mixed, swapped)).sort()).toEqual(['line 1 item', 'line 2 item']);

      // One line was read, without its item. Its values say which line it is.
      const short = perfectAnswer(mixed);
      short.lines = [{ ...short.lines[tape]!, item: missing }];
      const result = await score(mixed, short);
      expect(result.missedLines).toBe(1);
      expect(wrong(result).filter((name) => name.startsWith(`line ${tape + 1}`))).toEqual([`line ${tape + 1} item`]);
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
