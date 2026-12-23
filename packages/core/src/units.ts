/** Spellings that mean the same unit. Anything else is unknown and goes to a human. */
const SPELLINGS: Readonly<Record<string, readonly string[]>> = {
  EA: ['ea', 'each', 'pc', 'pcs', 'piece', 'pieces', 'no', 'nos', 'unit', 'units'],
  KG: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
  ROLL: ['roll', 'rolls'],
  CS: ['cs', 'case', 'cases'],
  PK: ['pk', 'pack', 'packs', 'packet', 'packets'],
  KIT: ['kit', 'kits'],
  FT: ['ft', 'foot', 'feet'],
};

const UNIT_BY_SPELLING = new Map(
  Object.entries(SPELLINGS).flatMap(([unit, words]) => words.map((word) => [word, unit] as const)),
);

/** The unit used when an email gives a plain count, such as "5000 carton boxes". */
export const ASSUMED_COUNT_UNIT = 'EA';

export function normaliseUnit(written: string): string | null {
  return UNIT_BY_SPELLING.get(written.trim().toLowerCase().replace(/\.$/, '')) ?? null;
}
