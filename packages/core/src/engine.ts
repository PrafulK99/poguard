import { ACTIONS, type OrderAction } from './actions.ts';
import { Dec, show } from './decimal.ts';
import { DEFAULT_RULES, type RuleId, type RuleSettings } from './rules.ts';
import { lineInputSchema, type LineInput, type ParsedLine } from './schemas.ts';

/** One rule that fired, the action it asks for, and why. */
export interface Finding {
  readonly ruleId: RuleId;
  readonly action: OrderAction;
  readonly reason: string;
}

/** Something the buyer should know that does not change the action. */
export interface Note {
  readonly code: 'EARLY_DELIVERY' | 'PRICE_AND_QUANTITY_NOT_COMPARED' | 'PRICE_NOT_COMPARED';
  readonly message: string;
}

export interface Decided {
  readonly status: 'DECIDED';
  readonly rulesVersion: string;
  /** A set: no duplicates, always in the same order. */
  readonly actions: readonly OrderAction[];
  readonly findings: readonly Finding[];
  readonly notes: readonly Note[];
}

/** The app shows this as NEEDS_REVIEW. */
export interface InvalidInput {
  readonly status: 'INVALID_INPUT';
  readonly rulesVersion: string;
  readonly issues: readonly { readonly path: string; readonly message: string }[];
}

export type Decision = Decided | InvalidInput;

/** Decides one PO line. Pure: the same input and rules always give the same result. */
export function decide(input: LineInput, rules: RuleSettings = DEFAULT_RULES): Decision {
  const parsed = lineInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      status: 'INVALID_INPUT',
      rulesVersion: rules.version,
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    };
  }

  const line = parsed.data;
  const { po, confirmation } = line;
  const findings: Finding[] = [];
  const notes: Note[] = [];

  if (confirmation.item !== po.item) {
    // A substitution skips the price, quantity and unit checks. The date rule still runs.
    findings.push({
      ruleId: 'R6_SUBSTITUTION',
      action: 'ESCALATE_BUYER',
      reason: `Supplier confirmed item ${confirmation.item} instead of ${po.item}. Price, quantity and unit were not checked.`,
    });
  } else {
    const sameUnit = confirmation.unit === po.unit;
    if (!sameUnit) {
      findings.push({
        ruleId: 'R4_UNIT_OF_MEASURE',
        action: 'EXCEPTION_UOM',
        reason: `Supplier confirmed in ${confirmation.unit}, but the PO is in ${po.unit}.`,
      });
    }
    if (sameUnit || confirmation.unit === rules.packUnit) {
      if (confirmation.currencyDiffers) {
        // The app must also set NEEDS_REVIEW, because an unchecked price is not an accepted one.
        notes.push({
          code: 'PRICE_NOT_COMPARED',
          message: 'Price was not compared, because the confirmed currency differs from the PO.',
        });
      } else {
        findings.push(...checkPrice(line, rules));
      }
      findings.push(...checkQuantity(line, rules));
    } else {
      notes.push({
        code: 'PRICE_AND_QUANTITY_NOT_COMPARED',
        message: `Price and quantity were not compared, because ${confirmation.unit} cannot be converted to ${po.unit}.`,
      });
    }
  }

  findings.push(...checkDate(line));
  if (confirmation.delivery === 'early') {
    notes.push({
      code: 'EARLY_DELIVERY',
      message: 'Delivery is earlier than the need date. This counts as on time.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      ruleId: 'R9_WITHIN_RULES',
      action: 'ACCEPT',
      reason: confirmation.currencyDiffers
        ? 'Everything that was compared is within the rules. Price was not compared.'
        : 'Everything is within the rules.',
    });
  }

  const fired = new Set<string>(findings.map((finding) => finding.action));
  return {
    status: 'DECIDED',
    rulesVersion: rules.version,
    actions: ACTIONS.filter((action): action is OrderAction => fired.has(action)),
    findings,
    notes,
  };
}

/** R2 replaces R1 when a supplier with a price hold raises the price. */
function checkPrice({ po, confirmation }: ParsedLine, rules: RuleSettings): Finding[] {
  const ordered = po.unitPrice;
  const confirmed = confirmation.unitPrice;

  if (po.supplierPriceHold && confirmed.gt(ordered)) {
    return [
      {
        ruleId: 'R2_PRICE_HOLD',
        action: 'DISPUTE_PRICE',
        reason: `Supplier has a price hold, but the price rose from ${show(ordered)} to ${show(confirmed)}.`,
      },
    ];
  }

  const allowance = ordered.times(rules.priceTolerancePercent).div(100);
  if (confirmed.minus(ordered).abs().lte(allowance)) return [];
  return [
    {
      ruleId: 'R1_PRICE_TOLERANCE',
      action: 'ESCALATE_BUYER',
      reason: `Confirmed price ${show(confirmed)} is outside the allowed ${show(ordered.minus(allowance))} to ${show(ordered.plus(allowance))} (PO price ${show(ordered)} +/-${rules.priceTolerancePercent}%).`,
    },
  ];
}

/** Only called when the units match or the confirmed unit is one pack. */
function checkQuantity({ po, confirmation }: ParsedLine, rules: RuleSettings): Finding[] {
  const converted = confirmation.unit !== po.unit;
  const confirmed = converted ? confirmation.quantity.times(po.packSize) : confirmation.quantity;
  const allowance = new Dec(rules.quantityTolerancePacks).times(po.packSize);
  if (confirmed.minus(po.quantity).abs().lte(allowance)) return [];

  const conversion = converted
    ? ` (${show(confirmation.quantity)} ${confirmation.unit} x ${show(po.packSize)})`
    : '';
  return [
    {
      ruleId: 'R3_QUANTITY_TOLERANCE',
      action: 'ESCALATE_BUYER',
      reason: `Confirmed quantity ${show(confirmed)} ${po.unit}${conversion} differs from the ordered ${show(po.quantity)} by more than the allowed ${show(allowance)}.`,
    },
  ];
}

/** Low cover matters only when the delivery is late. */
function checkDate({ po, confirmation, planning }: ParsedLine): Finding[] {
  if (confirmation.delivery !== 'late') return [];
  const causes: string[] = [];
  if (po.critical) causes.push('the item is critical');
  if (!planning.coverStaysAboveSafetyStockIfLate) {
    causes.push('stock cover would not stay above safety stock');
  }
  if (causes.length === 0) return [];
  return [
    {
      ruleId: 'R5_LATE_DATE',
      action: 'ESCALATE_PLANNER',
      reason: `Delivery is later than the need date and ${causes.join(' and ')}.`,
    },
  ];
}
