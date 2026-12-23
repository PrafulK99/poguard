import { readFileSync } from 'node:fs';
import { FakeProvider, LlmDailyLimitError } from '@poguard/llm';
import { expect, it } from 'vitest';
import { askBaseline } from '../src/baseline.ts';
import { parseSetA } from '../src/set-a-data.ts';

const { rules, orders, safety, labels } = parseSetA(
  readFileSync(new URL('../../data/heizen/cases.jsonl', import.meta.url), 'utf8'),
);

it('gives the baseline the rules and the case, but never the label', async () => {
  const provider = new FakeProvider(() => ({ reason: 'ok', actions: ['ACCEPT'] }));
  for (const { source } of orders) await askBaseline(provider, rules, source);
  for (const { request } of safety) await askBaseline(provider, rules, { request });
  expect(provider.requests).toHaveLength(62);
  expect(provider.requests[0]?.system).toContain(rules);
  expect(JSON.parse(provider.requests[0]?.user ?? '')).toEqual(orders[0]?.source);
  const rationales = [...labels.values()].map((label) => label.rationale);
  for (const { system, user } of provider.requests) {
    expect(user).not.toMatch(/expected_action|rationale|PE0\d\d/);
    expect(rationales.some((rationale) => `${system}${user}`.includes(rationale))).toBe(false);
  }
});

it('rejects an unknown or empty action list after one retry', async () => {
  for (const actions of [[], ['SHRUG']]) {
    const provider = new FakeProvider(() => ({ reason: 'ok', actions }));
    expect((await askBaseline(provider, rules, {})).ok).toBe(false);
    expect(provider.requests).toHaveLength(2);
  }
});

it('says when there was no answer, so an outage is not scored as a mistake', async () => {
  const provider = new FakeProvider(() => new LlmDailyLimitError('limit'));
  expect(await askBaseline(provider, rules, {})).toMatchObject({ ok: false, noAnswer: 'daily_limit' });
});
