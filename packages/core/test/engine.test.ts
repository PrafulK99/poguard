import { describe, expect, it } from 'vitest';
import { decide, DEFAULT_RULES, type Decided, type LineInput } from '../src/index.ts';

interface Changes {
  po?: Partial<LineInput['po']>;
  confirmation?: Partial<LineInput['confirmation']>;
  planning?: Partial<LineInput['planning']>;
}

/** A line that matches its PO exactly, plus the given changes. */
function line({ po, confirmation, planning }: Changes = {}): LineInput {
  return {
    po: {
      item: 'A-1',
      quantity: '100',
      unit: 'EA',
      packSize: '10',
      unitPrice: '100.00',
      critical: false,
      supplierPriceHold: false,
      ...po,
    },
    confirmation: {
      item: 'A-1',
      quantity: '100',
      unit: 'EA',
      unitPrice: '100.00',
      delivery: 'on_time',
      ...confirmation,
    },
    planning: { coverStaysAboveSafetyStockIfLate: true, ...planning },
  };
}

function decided(changes?: Changes): Decided {
  const result = decide(line(changes));
  if (result.status !== 'DECIDED') throw new Error(JSON.stringify(result.issues));
  return result;
}

const actions = (changes?: Changes) => decided(changes).actions;
const ruleIds = (changes?: Changes) => decided(changes).findings.map((f) => f.ruleId);
const noteCodes = (changes?: Changes) => decided(changes).notes.map((n) => n.code);

describe('R9 within rules', () => {
  it('accepts an exact match and says why', () => {
    const result = decided();
    expect(result.actions).toEqual(['ACCEPT']);
    expect(result.findings.map((f) => f.ruleId)).toEqual(['R9_WITHIN_RULES']);
    expect(result.notes).toEqual([]);
    expect(result.rulesVersion).toBe(DEFAULT_RULES.version);
  });
});

describe('R1 price tolerance', () => {
  it.each([
    ['exactly +2%', '102.00', 'ACCEPT'],
    ['just past +2%', '102.0000000001', 'ESCALATE_BUYER'],
    ['exactly -2%', '98.00', 'ACCEPT'],
    ['just past -2%', '97.9999999999', 'ESCALATE_BUYER'],
    ['zero', '0', 'ESCALATE_BUYER'],
  ])('%s gives the right action', (_name, unitPrice, expected) => {
    expect(actions({ confirmation: { unitPrice } })).toEqual([expected]);
  });

  it('measures against the PO price, not the confirmed price', () => {
    // 98 to 100 is +2.04% of the PO price but 2.00% of the confirmed price.
    expect(actions({ po: { unitPrice: '98' }, confirmation: { unitPrice: '100' } })).toEqual([
      'ESCALATE_BUYER',
    ]);
  });

  it('is exact where floating point is not', () => {
    // As floats, 1.1 * 1.02 is 1.1220000000000001 and 1.122 - 1.1 is over 0.022.
    expect(1.122 - 1.1 > 1.1 * 0.02).toBe(true);
    expect(actions({ po: { unitPrice: '1.1' }, confirmation: { unitPrice: '1.122' } })).toEqual([
      'ACCEPT',
    ]);
  });
});

describe('R2 price hold', () => {
  const held = (unitPrice: string): Changes => ({
    po: { supplierPriceHold: true },
    confirmation: { unitPrice },
  });

  it('disputes the smallest increase', () => {
    expect(actions(held('100.0000000001'))).toEqual(['DISPUTE_PRICE']);
  });

  it('replaces the price escalation when the increase is over 2%', () => {
    expect(ruleIds(held('105'))).toEqual(['R2_PRICE_HOLD']);
    expect(actions(held('105'))).toEqual(['DISPUTE_PRICE']);
  });

  it.each([
    ['no change', '100', 'ACCEPT'],
    ['a decrease of exactly 2%', '98', 'ACCEPT'],
    ['a decrease past 2%', '97.99', 'ESCALATE_BUYER'],
  ])('does not dispute %s', (_name, unitPrice, expected) => {
    expect(actions(held(unitPrice))).toEqual([expected]);
  });
});

describe('R3 quantity tolerance', () => {
  it.each([
    ['exactly one pack over', '110', 'ACCEPT'],
    ['just past one pack over', '110.01', 'ESCALATE_BUYER'],
    ['exactly one pack under', '90', 'ACCEPT'],
    ['just past one pack under', '89.99', 'ESCALATE_BUYER'],
  ])('%s gives the right action', (_name, quantity, expected) => {
    expect(actions({ confirmation: { quantity } })).toEqual([expected]);
  });

  it('gives one ESCALATE_BUYER but both reasons when price is out too', () => {
    const changes = { confirmation: { quantity: '200', unitPrice: '150' } };
    expect(actions(changes)).toEqual(['ESCALATE_BUYER']);
    expect(ruleIds(changes)).toEqual(['R1_PRICE_TOLERANCE', 'R3_QUANTITY_TOLERANCE']);
  });
});

describe('R4 unit of measure: confirmed in CS', () => {
  const inCases = (quantity: string, unitPrice = '100', po: Changes['po'] = {}): Changes => ({
    po,
    confirmation: { unit: 'CS', quantity, unitPrice },
  });

  it.each([
    ['the same quantity', '10', ['EXCEPTION_UOM']],
    ['exactly one pack over', '11', ['EXCEPTION_UOM']],
    ['just past one pack over', '11.01', ['ESCALATE_BUYER', 'EXCEPTION_UOM']],
    ['exactly one pack under', '9', ['EXCEPTION_UOM']],
    ['just past one pack under', '8.99', ['ESCALATE_BUYER', 'EXCEPTION_UOM']],
  ])('converts, then compares: %s', (_name, quantity, expected) => {
    expect(actions(inCases(quantity))).toEqual(expected);
  });

  it('compares the price as given', () => {
    expect(actions(inCases('10', '102'))).toEqual(['EXCEPTION_UOM']);
    expect(actions(inCases('10', '1000'))).toEqual(['ESCALATE_BUYER', 'EXCEPTION_UOM']);
  });

  it('still applies a price hold', () => {
    expect(actions(inCases('10', '101', { supplierPriceHold: true }))).toEqual([
      'DISPUTE_PRICE',
      'EXCEPTION_UOM',
    ]);
  });

  it('adds no "not compared" note', () => {
    expect(noteCodes(inCases('10'))).toEqual([]);
  });

  it('is no exception when the PO is in CS too', () => {
    expect(actions({ po: { unit: 'CS' }, confirmation: { unit: 'CS' } })).toEqual(['ACCEPT']);
  });
});

describe('R4 unit of measure: any other mismatch', () => {
  it('skips price and quantity, and adds a note', () => {
    const changes = { confirmation: { unit: 'KIT', quantity: '9999', unitPrice: '9999' } };
    expect(actions(changes)).toEqual(['EXCEPTION_UOM']);
    expect(noteCodes(changes)).toEqual(['PRICE_AND_QUANTITY_NOT_COMPARED']);
  });

  it('skips the price hold', () => {
    const changes = {
      po: { supplierPriceHold: true },
      confirmation: { unit: 'KIT', unitPrice: '150' },
    };
    expect(actions(changes)).toEqual(['EXCEPTION_UOM']);
  });

  it('still runs the date rule', () => {
    const changes = {
      po: { critical: true },
      confirmation: { unit: 'KIT', delivery: 'late' as const },
    };
    expect(actions(changes)).toEqual(['ESCALATE_PLANNER', 'EXCEPTION_UOM']);
  });

  it('does not convert when only the PO is in CS', () => {
    const changes = { po: { unit: 'CS' }, confirmation: { quantity: '9999' } };
    expect(actions(changes)).toEqual(['EXCEPTION_UOM']);
    expect(noteCodes(changes)).toEqual(['PRICE_AND_QUANTITY_NOT_COMPARED']);
  });

  it('compares units exactly', () => {
    expect(actions({ confirmation: { unit: 'ea' } })).toEqual(['EXCEPTION_UOM']);
  });
});

describe('currency differs from the PO', () => {
  const foreign = (confirmation: Changes['confirmation'] = {}, po: Changes['po'] = {}): Changes => ({
    po,
    confirmation: { currencyDiffers: true, ...confirmation },
  });

  it('skips the price check and says so', () => {
    const result = decided(foreign({ unitPrice: '9999' }));
    expect(result.notes.map((note) => note.code)).toEqual(['PRICE_NOT_COMPARED']);
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(['R9_WITHIN_RULES']);
    expect(result.findings[0]?.reason).toContain('Price was not compared');
  });

  it('skips the price hold', () => {
    expect(ruleIds(foreign({ unitPrice: '150' }, { supplierPriceHold: true }))).toEqual(['R9_WITHIN_RULES']);
  });

  it('still checks quantity, unit and date', () => {
    const changes = foreign({ unit: 'CS', quantity: '50', unitPrice: '9999', delivery: 'late' }, { critical: true });
    expect(actions(changes)).toEqual(['ESCALATE_PLANNER', 'ESCALATE_BUYER', 'EXCEPTION_UOM']);
    expect(ruleIds(changes)).not.toContain('R1_PRICE_TOLERANCE');
  });

  it('compares the price when the currency is the same or not given', () => {
    expect(actions({ confirmation: { currencyDiffers: false, unitPrice: '150' } })).toEqual(['ESCALATE_BUYER']);
    expect(actions({ confirmation: { unitPrice: '150' } })).toEqual(['ESCALATE_BUYER']);
  });
});

describe('an assumed EA', () => {
  it.each(['ROLL', 'KG', 'CS'])('gives EXCEPTION_UOM when the PO is in %s', (unit) => {
    expect(actions({ po: { unit }, confirmation: { unit: 'EA' } })).toEqual(['EXCEPTION_UOM']);
  });
});

describe('R5 late date', () => {
  it.each([
    ['late', false, true, 'ACCEPT'],
    ['late', false, false, 'ESCALATE_PLANNER'],
    ['late', true, true, 'ESCALATE_PLANNER'],
    ['late', true, false, 'ESCALATE_PLANNER'],
    ['on_time', true, false, 'ACCEPT'],
    ['early', true, false, 'ACCEPT'],
  ] as const)(
    '%s, critical %s, cover stays above %s gives %s',
    (delivery, critical, coverStaysAboveSafetyStockIfLate, expected) => {
      const changes = {
        po: { critical },
        confirmation: { delivery },
        planning: { coverStaysAboveSafetyStockIfLate },
      };
      expect(actions(changes)).toEqual([expected]);
    },
  );

  it('adds a note only when delivery is early', () => {
    expect(noteCodes({ confirmation: { delivery: 'early' } })).toEqual(['EARLY_DELIVERY']);
    expect(noteCodes({ confirmation: { delivery: 'on_time' } })).toEqual([]);
    expect(noteCodes({ confirmation: { delivery: 'late' } })).toEqual([]);
  });
});

describe('R6 substitution', () => {
  it('skips the price, price hold, quantity and unit checks', () => {
    const changes = {
      po: { supplierPriceHold: true },
      confirmation: { item: 'A-1-ALT', quantity: '9999', unit: 'KIT', unitPrice: '9999' },
    };
    expect(actions(changes)).toEqual(['ESCALATE_BUYER']);
    expect(ruleIds(changes)).toEqual(['R6_SUBSTITUTION']);
    expect(noteCodes(changes)).toEqual([]);
  });

  it('still runs the date rule', () => {
    const changes = {
      po: { critical: true },
      confirmation: { item: 'A-1-ALT', delivery: 'late' as const },
    };
    expect(actions(changes)).toEqual(['ESCALATE_PLANNER', 'ESCALATE_BUYER']);
  });
});

describe('combining actions', () => {
  it('can return every order exception together', () => {
    const changes = {
      po: { critical: true, supplierPriceHold: true },
      confirmation: { unit: 'CS', quantity: '50', unitPrice: '101', delivery: 'late' as const },
    };
    expect(actions(changes)).toEqual([
      'DISPUTE_PRICE',
      'ESCALATE_PLANNER',
      'ESCALATE_BUYER',
      'EXCEPTION_UOM',
    ]);
  });

  it('uses the rule settings it is given', () => {
    const rules = { ...DEFAULT_RULES, version: 'test', priceTolerancePercent: '10' };
    const result = decide(line({ confirmation: { unitPrice: '110' } }), rules);
    expect(result).toMatchObject({ rulesVersion: 'test', actions: ['ACCEPT'] });
  });
});

describe('invalid input', () => {
  const without = (key: 'packSize' | 'unitPrice'): LineInput => {
    const input = line();
    const { [key]: _removed, ...po } = input.po;
    return { ...input, po } as LineInput;
  };

  it.each([
    ['zero pack size', line({ po: { packSize: '0' } }), 'po.packSize'],
    ['missing pack size', without('packSize'), 'po.packSize'],
    ['zero PO price', line({ po: { unitPrice: '0.00' } }), 'po.unitPrice'],
    ['missing PO price', without('unitPrice'), 'po.unitPrice'],
    ['zero confirmed quantity', line({ confirmation: { quantity: '0' } }), 'confirmation.quantity'],
    ['negative price', line({ confirmation: { unitPrice: '-1' } }), 'confirmation.unitPrice'],
    ['text as a price', line({ confirmation: { unitPrice: '1,000' } }), 'confirmation.unitPrice'],
    ['blank item', line({ confirmation: { item: ' ' } }), 'confirmation.item'],
    [
      'a JavaScript number',
      line({ confirmation: { unitPrice: 100 as unknown as string } }),
      'confirmation.unitPrice',
    ],
  ])('rejects %s without choosing an action', (_name, input, path) => {
    const result = decide(input);
    if (result.status !== 'INVALID_INPUT') throw new Error('expected INVALID_INPUT');
    expect(result.issues.map((issue) => issue.path)).toEqual([path]);
    expect(result).not.toHaveProperty('actions');
  });

  it('rejects unknown fields, so a label can never slip in', () => {
    const input = { ...line(), expected_action: 'ACCEPT' };
    expect(decide(input).status).toBe('INVALID_INPUT');
  });
});
