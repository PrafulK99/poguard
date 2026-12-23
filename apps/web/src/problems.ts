import type { MessageSummary } from '@poguard/api/contract';
import type { LineDecision } from '@poguard/core';
import { unitName } from '@poguard/core/unit-names';
import { showDate, showPrice, showQuantity } from './format.ts';
import { EMAIL_REASON_LABELS, LINE_REASON_LABELS, NEEDED_LABELS, SAFETY_LABELS } from './labels.ts';

export type Tone = 'red' | 'amber' | 'plain';
type PoLine = MessageSummary['po']['lines'][number];

/** The state in a word or two. "Accepted" needs a finished, accepted decision, so nothing else can show it. */
export function stateOf(message: MessageSummary): { readonly label: string; readonly tone: Tone } {
  if (message.reviewed) return { label: message.keptOpen ? 'Kept open' : 'Decided', tone: 'plain' };
  if (message.safetyActions.length > 0) return { label: 'Safety problem', tone: 'red' };
  if (message.lines.some(({ actions }) => actions.includes('DISPUTE_PRICE'))) return { label: 'Price dispute', tone: 'red' };
  if (message.finished && message.status === 'ACCEPTED') return { label: 'Accepted', tone: 'plain' };
  return message.status === 'EXCEPTION' ? { label: 'Action needed', tone: 'amber' } : { label: 'Needs review', tone: 'amber' };
}

/** Everything wrong with the reply, worst first, each in one short sentence with the real values. */
export function problemsOf(message: MessageSummary): string[] {
  if (!message.finished) return ['Processing stopped before a decision'];
  const safety = message.safetyActions.map((action) => SAFETY_LABELS[action].problem);
  const email = message.reasons
    .filter(({ code }) => code !== 'SAFETY_FLAG' || safety.length === 0)
    .map(({ code }) => EMAIL_REASON_LABELS[code]);
  const lines = message.lines.flatMap((line) => {
    const ordered = message.po.lines.find(({ lineNo }) => lineNo === line.lineNo);
    return ordered ? lineProblems(line, ordered, message.po.currency) : [];
  });
  // When the reply as a whole confirms nothing, "not confirmed" on every line adds nothing.
  const isWholeReply = message.reasons.length > 0;
  return [...safety, ...lines.filter(({ code }) => !(isWholeReply && code === 'NOT_CONFIRMED')).map(({ text }) => text), ...email];
}

function lineProblems(line: LineDecision, ordered: PoLine, currency: string) {
  const { unitPrice, quantity, unit, deliveryDate } = line.values;
  const found: { readonly code: string; readonly text: string }[] = [];
  for (const { ruleId } of line.findings) {
    const text =
      ruleId === 'R2_PRICE_HOLD' || ruleId === 'R1_PRICE_TOLERANCE'
        ? unitPrice && `Price ${showPrice(unitPrice.value, currency)}, ${ruleId === 'R2_PRICE_HOLD' ? 'held at' : 'PO says'} ${showPrice(ordered.unitPrice, currency)}`
        : ruleId === 'R3_QUANTITY_TOLERANCE'
          ? quantity && unit && `Quantity ${showQuantity(quantity.value, unit.value)}, PO says ${showQuantity(ordered.quantity, ordered.unit)}`
          : ruleId === 'R4_UNIT_OF_MEASURE'
            ? unit && `Confirmed in ${unitName(unit.value)}, PO is in ${unitName(ordered.unit)}`
            : ruleId === 'R5_LATE_DATE'
              ? deliveryDate && `Delivery ${showDate(deliveryDate.value)}, needed by ${showDate(ordered.needDate)}`
              : ruleId === 'R6_SUBSTITUTION'
                ? `Offers ${line.substitute ?? 'another item'} instead of ${ordered.item}`
                : undefined;
    if (text) found.push({ code: ruleId, text });
  }
  for (const { code } of line.reasons) {
    if (code === 'EMAIL_NEEDS_REVIEW') continue;
    const text =
      code === 'QUANTITY_UNDER_HALF' && quantity && unit
        ? `Only ${showQuantity(quantity.value, unit.value)} of ${showQuantity(ordered.quantity, ordered.unit)} confirmed`
        : `${LINE_REASON_LABELS[code]}: ${ordered.item}`;
    found.push({ code, text });
  }
  return found;
}

/** What to do next, in a few words. */
export function nextStep(message: MessageSummary): string {
  if (message.reviewed) return message.keptOpen ? 'Nothing now, you kept it open' : 'Nothing, you decided';
  const [safety] = message.safetyActions;
  if (safety) return SAFETY_LABELS[safety].step;
  if (message.finished && message.status === 'ACCEPTED') return 'Nothing';
  const actions = [...new Set(message.lines.flatMap((line) => line.actions))].filter((action) => action !== 'ACCEPT');
  if (message.status === 'NEEDS_REVIEW' && actions.length === 0) return 'Read and decide';
  return actions.map((action) => NEEDED_LABELS[action]).join(', ');
}
