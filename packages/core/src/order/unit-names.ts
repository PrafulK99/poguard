const UNIT_NAMES: Readonly<Record<string, string>> = {
  EA: 'pieces',
  KG: 'kg',
  ROLL: 'rolls',
  CS: 'cases',
  PK: 'packs',
  KIT: 'kits',
  FT: 'feet',
};

/** The unit as people write it. An unknown code stays as it is. */
export const unitName = (code: string): string => UNIT_NAMES[code] ?? code;

/** Replaces unit codes inside one of our own messages, such as "the PO is in EA". */
export const withUnitNames = (message: string): string =>
  message.replace(/\b[A-Z]{2,4}\b/g, (word) => unitName(word));
