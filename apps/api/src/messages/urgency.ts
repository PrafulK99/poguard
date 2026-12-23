import type { MessageSummary } from '../contract.ts';

type Ranked = Pick<MessageSummary, 'reviewed' | 'safetyActions' | 'lines' | 'status'>;

function rank({ reviewed, safetyActions, lines, status }: Ranked): number {
  if (reviewed) return 4;
  if (safetyActions.length > 0) return 0;
  if (lines.some(({ actions }) => actions.includes('DISPUTE_PRICE'))) return 1;
  return status === 'ACCEPTED' ? 3 : 2;
}

/** Safety problems, then price disputes, then the rest that needs a person. Equal ones keep their order. */
export const byUrgency = (a: Ranked, b: Ranked): number => rank(a) - rank(b);
