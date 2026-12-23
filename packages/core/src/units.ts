import { Dec } from './decimal.ts';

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

/** The unit used when an email gives a plain count, such as "tape 300". */
export const ASSUMED_COUNT_UNIT = 'EA';

export function normaliseUnit(written: string): string | null {
  return UNIT_BY_SPELLING.get(written.trim().toLowerCase().replace(/\.$/, '')) ?? null;
}

/** Words that may be a unit or a pack, but that code cannot turn into a unit. */
const OTHER_UNIT_WORDS = `
  box boxes carton cartons ctn ctns bag bags sack sacks bundle bundles bale bales pallet pallets crate crates
  drum drums barrel barrels tin tins cans jar jars bottle bottles pouch pouches tube tubes tray trays strip strips
  reel reels spool spools coil coils sheet sheets ream reams set sets pair pairs dozen dozens gross lot lots pkt pkts
  bori boriya boriyan bora bore katta katte thaila thaile peti petiya petiyan dabba dabbe gaddi
  ton tons tonne tonnes mt quintal quintals qtl g gm gms gram grams mg l ltr ltrs litre litres liter liters ml
  m mtr mtrs metre metres meter meters cm mm inch inches yard yards yd lb lbs
`;
const UNIT_WORDS = new Set([...UNIT_BY_SPELLING.keys(), ...OTHER_UNIT_WORDS.trim().split(/\s+/)]);
// "tape 300 no change" does not state a unit.
UNIT_WORDS.delete('no');

/** Where the words that belong to a number stop. */
const PHRASE_END =
  /[,;:\n\d&@/+]|\.(?=\s|$)|\b(?:and|aur|or|at|by|on|in|to|for|from|with|will|per|is|are|tak)\b/;
const MAX_WORDS = 5;

/** A word in the text that may be a unit, or null. A word in another script may be one too. */
export function findUnitWord(text: string): string | null {
  return unitWordIn(text.toLowerCase().match(/\p{L}+/gu) ?? []);
}

/** Looks on both sides of the number, as in "200 label rolls" and "label rolls 200". */
export function findUnitWordBeside(text: string, value: string): string | null {
  const lower = text.normalize('NFKC').toLowerCase();
  const wanted = new Dec(value);
  for (const match of lower.matchAll(/\d+(?:,\d+)*(?:\.\d+)?/g)) {
    if (!new Dec(match[0].replaceAll(',', '')).eq(wanted)) continue;
    const after = lower.slice(match.index + match[0].length).split(PHRASE_END)[0] ?? '';
    const before = lower.slice(0, match.index).split(PHRASE_END).at(-1) ?? '';
    const words = [
      ...(after.match(/\p{L}+/gu) ?? []).slice(0, MAX_WORDS),
      ...(before.match(/\p{L}+/gu) ?? []).slice(-MAX_WORDS),
    ];
    const found = unitWordIn(words);
    if (found !== null) return found;
  }
  return null;
}

/** True when the text goes straight on with a unit or a currency, so the number before it is a quantity or price. */
export function startsWithMeasure(text: string): boolean {
  const next = text.toLowerCase().match(/^[ \t]*(?:\([ \t]*|-)?(\p{L}+|[₹$€£%@/])/u)?.[1];
  if (next === undefined) return false;
  return unitWordIn([next]) !== null || /^(?:[₹$€£%@/]|rs|inr|usd|eur|gbp|rupees?|dollars?|euros?|pounds?|per)$/.test(next);
}

function unitWordIn(words: readonly string[]): string | null {
  return words.find((word) => UNIT_WORDS.has(word) || /[^\p{Script=Latin}]/u.test(word)) ?? null;
}
