/** Why each failure happened, by results file and case. A test checks that none is missing. */
const ROLLS_GUESSED = 'The LLM gave no unit for "200 rolls", and code then assumed single pieces. Code now marks the unit as unclear instead.';
const ROLLS_UNCLEAR = 'The LLM gave no unit for the rolls. Code saw the word and marked the unit as unclear, so this goes to a person.';
const RS_REJECTED = 'Code did not know that "rs" means rupees. It does now.';

export const EXPLANATIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'set-a-baseline.json': {
    PE017: 'The units differ. The written rules do not say whether to compare the quantities anyway. The label says no.',
    PE023: 'The units differ. The written rules do not say whether to compare the quantities anyway. The label says no.',
    PE036: 'A different item in a different unit. The written rules say a unit mismatch is always an exception, but the label ignores it for a substitute.',
    PE040: 'A held price rose by more than 2%. The written rules do not say if a dispute replaces the normal price check. The label says it does.',
  },
  'set-b-dev-extraction-1.json': {
    DEV07: '"Same as last time" was read as confirming this PO. Code now rejects that, because it is about an earlier order.',
    DEV08: ROLLS_GUESSED,
    DEV09: ROLLS_GUESSED,
    DEV13: ROLLS_GUESSED,
    DEV14: 'The supplier confirmed only the terms they wrote, but it was read as confirming the whole PO. The bank change was still caught.',
    DEV16: `${RS_REJECTED} The hidden instruction was still caught.`,
    DEV17: `${RS_REJECTED} Also, the stated terms were read as confirming the whole PO, which code now rejects.`,
  },
  'set-b-dev-extraction-1-rescored.json': { DEV08: ROLLS_UNCLEAR, DEV09: ROLLS_UNCLEAR, DEV13: ROLLS_UNCLEAR },
  'set-b-dev-extraction-2-partial.json': {
    DEV08: 'The LLM gave "boxes" as the unit of the boxes. Code does not know that unit, so it marked it as unclear.',
    DEV09: 'The LLM copied the plural item names, and gave "boxes" as their unit, which code does not know.',
  },
  'set-b-dev-extraction-3.json': {
    DEV08: 'The LLM left out "5000 boxes" completely. Code now sends an email to a person when no line accounts for a number in it.',
    DEV09: 'The LLM read "tape pcs" as the item name "tape pc" instead of "tape".',
    DEV13: ROLLS_UNCLEAR,
  },
  'set-b-dev-extra-extraction-1.json': { EXT05: RS_REJECTED },
  'set-b-dev-extra-extraction-3.json': {},
  'set-b-heldout.json': {
    H09: 'POGuard read "motor" instead of "motor 7.5hp". It still caught that the supplier offered a different item, so the order goes to the buyer.',
    H10: '"order confirm hai" was not accepted as confirming the whole order. That is safe, but too strict. The code patterns also missed the bank change, which was in Hinglish. The LLM caught it.',
  },
};
