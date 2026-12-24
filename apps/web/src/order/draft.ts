import type { MessageDetail } from '@poguard/api/contract';
import type { OrderAction } from '@poguard/core';
import { draftReply } from '@poguard/core/draft-reply';

export type Choices = ReadonlyMap<number, readonly OrderAction[]>;

/**
 * The actions decided so far. A line that needs a person starts empty, so nobody accepts it by
 * accident. So does every line when the order is open but no line says why.
 */
export function decidedActions(message: MessageDetail): Choices {
  const isUnexplained = message.status === 'NEEDS_REVIEW' && message.lines.every(({ status }) => status !== 'NEEDS_REVIEW');
  return new Map(
    message.po.lines.map(({ lineNo }) => {
      const line = message.lines.find((candidate) => candidate.lineNo === lineNo);
      const isDecided = message.finished && !isUnexplained && line !== undefined && line.status !== 'NEEDS_REVIEW';
      return [lineNo, isDecided ? line.actions : []];
    }),
  );
}

export const draftFor = (message: MessageDetail, choices: Choices): string =>
  draftReply({
    poNumber: message.poNumber,
    currency: message.po.currency,
    safetyActions: message.safetyActions,
    reasonCodes: message.reasons.map(({ code }) => code),
    lines: message.po.lines.map((ordered) => {
      const line = message.lines.find(({ lineNo }) => lineNo === ordered.lineNo);
      const chosen = choices.get(ordered.lineNo) ?? [];
      return {
        ordered,
        // Until the buyer chooses, the reply still asks about the problems that were found. It never accepts.
        actions: chosen.length > 0 ? chosen : (line?.actions.filter((action) => action !== 'ACCEPT') ?? []),
        ruleIds: line?.findings.map(({ ruleId }) => ruleId) ?? [],
        reasonCodes: line?.reasons.map(({ code }) => code) ?? [],
        values: line?.values ?? {},
      };
    }),
  });
