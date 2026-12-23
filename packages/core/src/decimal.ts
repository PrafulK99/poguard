import { Decimal } from 'decimal.js';

/**
 * Accepted numbers have at most 15 whole and 10 decimal digits (see schemas.ts),
 * so 60 significant digits keeps every sum and product here exact.
 */
export const Dec = Decimal.clone({ precision: 60 });

/** Plain notation, never an exponent. */
export const show = (value: Decimal): string => value.toFixed();
