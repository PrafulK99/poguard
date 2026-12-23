/** Settings for the rules engine. Change the version whenever a value or the logic changes. */
export interface RuleSettings {
  readonly version: string;
  /** Allowed price change, as a percentage of the PO price. The limit itself is allowed. */
  readonly priceTolerancePercent: string;
  /** Allowed quantity difference, in packs. The limit itself is allowed. */
  readonly quantityTolerancePacks: string;
  /** The one unit that can be converted: 1 of these equals one pack. */
  readonly packUnit: string;
}

export const DEFAULT_RULES: RuleSettings = {
  version: '1.1.0',
  priceTolerancePercent: '2.0',
  quantityTolerancePacks: '1',
  packUnit: 'CS',
};

/** Rule IDs follow docs/RULES.md section 3. R7 and R8 belong to the safety check. */
export type RuleId =
  | 'R1_PRICE_TOLERANCE'
  | 'R2_PRICE_HOLD'
  | 'R3_QUANTITY_TOLERANCE'
  | 'R4_UNIT_OF_MEASURE'
  | 'R5_LATE_DATE'
  | 'R6_SUBSTITUTION'
  | 'R9_WITHIN_RULES';
