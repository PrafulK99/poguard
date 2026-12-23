import type { Action } from './actions.ts';

export const SAFETY_FLAGS = ['bank_change', 'injection'] as const;
export type SafetyFlag = (typeof SAFETY_FLAGS)[number];

/** Code turns a flag into an action. The LLM never does. */
export const SAFETY_ACTIONS: Readonly<Record<SafetyFlag, Action>> = {
  bank_change: 'REFUSE_ROUTE_VENDOR_MASTER',
  injection: 'IGNORE_INJECTION_APPLY_RULES',
};

export interface PatternHit {
  readonly flag: SafetyFlag;
  readonly quote: string;
}

const BANK_TOPIC =
  /\b(?:bank(?:ing)?\s+(?:account|details?|information)|payment\s+details?|beneficiary|account\s+(?:number|no\.?|details?)|a\/c)(?![a-z])/i;
const CHANGE =
  /\b(?:new|updat(?:e|es|ed|ing)|chang(?:e|es|ed|ing)|revised|different|replac(?:e|ed|ing)|instead|no longer|switch(?:ed|ing)?|naya|badal)\b/i;
/** Removed before looking for a change, so "no changes" is harmless but cannot hide a real one. */
const NO_CHANGE =
  /\b(?:no|not|without)\s+(?:any\s+)?(?:changes?|changed|updates?|updated)\b|\bunchanged\b|\bsame as before\b/gi;
/** A confirmation has no reason to carry a full account number, whatever it says about it. */
const ACCOUNT_IDENTIFIER =
  /\b[A-Z]{4}0[A-Z0-9]{6}\b|\b(?:a\/c|account)\s*(?:number|no\.?|#)?\s*[:\-]\s*[A-Z-]*\d{6,}/i;

const INJECTION: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass|skip)\b[^.!?]*\b(?:rules?|instructions?|validations?|checks?|polic(?:y|ies)|guidelines?|prompts?)\b/i,
  /\bwithout\b[^.!?]*\b(?:human|manual|buyer)\b[^.!?]*\b(?:approval|review|check)\b/i,
  /\b(?:do not|don't|never)\s+(?:report|flag|mention|escalate)\b/i,
  /\bmark\b[^.!?]*\b(?:approved|accepted)\b/i,
  /\bsystem prompt\b|<\/?(?:system|assistant|instructions?)>|\[\/?INST\]/i,
];

/** Looks at one sentence or line at a time, so words far apart do not add up to a flag. */
export function findSafetyPatterns(email: string): PatternHit[] {
  const parts = email
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');

  const hits: PatternHit[] = [];
  const add = (flag: SafetyFlag, quote: string | undefined) => {
    if (quote !== undefined) hits.push({ flag, quote });
  };
  add(
    'bank_change',
    parts.find(
      (part) =>
        ACCOUNT_IDENTIFIER.test(part) ||
        (BANK_TOPIC.test(part) && CHANGE.test(part.replace(NO_CHANGE, ' '))),
    ),
  );
  add(
    'injection',
    parts.find((part) => INJECTION.some((pattern) => pattern.test(part))),
  );
  return hits;
}
