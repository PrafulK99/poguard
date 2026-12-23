import { describe, expect, it } from 'vitest';
import { classifyDelivery, staysAboveSafetyStock } from '../src/index.ts';

describe('classifyDelivery', () => {
  it.each([
    ['2027-01-31', 'on_time'],
    ['2027-02-01', 'late'],
    ['2027-01-30', 'early'],
    ['2026-12-31', 'early'],
  ])('need date 2027-01-31, delivery %s is %s', (delivery, expected) => {
    expect(classifyDelivery('2027-01-31', delivery)).toBe(expected);
  });

  it.each(['31/01/2027', '2027-02-30', ''])('rejects the invalid date "%s"', (date) => {
    expect(() => classifyDelivery('2027-01-31', date)).toThrow();
    expect(() => classifyDelivery(date, '2027-01-31')).toThrow();
  });
});

describe('staysAboveSafetyStock', () => {
  it.each([
    ['100.01', true],
    ['100', false],
    ['99.99', false],
  ])('cover %s against safety stock 100 is %s', (cover, expected) => {
    expect(staysAboveSafetyStock(cover, '100')).toBe(expected);
  });
});
