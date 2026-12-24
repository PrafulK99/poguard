import type {
  CheckedExtraction,
  CheckedLine,
  EmailReasonCode,
  LineDecision,
  OrderAction,
  OrderNote,
  PurchaseOrder,
  ReviewReason,
  Status,
} from '@poguard/core';

/** Every response the web app reads. Types only, so both sides fail to build when they disagree. */

export const FILTERS = ['needs_you', 'accepted', 'accepted_by_po_reference', 'done'] as const;
export type Filter = (typeof FILTERS)[number];
export type SafetyAction = 'REFUSE_ROUTE_VENDOR_MASTER' | 'IGNORE_INJECTION_APPLY_RULES';

export interface MessageSummary {
  readonly id: string;
  readonly poNumber: string;
  readonly supplier: string;
  readonly receivedAt: string;
  readonly isOwnTry: boolean;
  readonly status: Status;
  /** False when processing broke off. The message then has no lines or reasons. */
  readonly finished: boolean;
  readonly reviewed: boolean;
  /** This visitor decided to keep at least one line open. */
  readonly keptOpen: boolean;
  readonly safetyActions: readonly SafetyAction[];
  readonly reasons: readonly ReviewReason<EmailReasonCode>[];
  readonly lines: readonly LineDecision[];
  /** The PO as it was when the decision was made. */
  readonly po: PurchaseOrder;
}

export interface MessageList {
  readonly demoDate: string;
  readonly counts: Readonly<Record<Filter, number>>;
  readonly total: number;
  readonly messages: readonly MessageSummary[];
}

export interface Review {
  readonly kind: 'APPROVE' | 'OVERRIDE';
  readonly reason: string | null;
  readonly reply: string | null;
  readonly outcome: readonly { readonly lineNo: number; readonly actions: readonly OrderAction[] }[];
  readonly createdAt: string;
}

/** Why the live LLM did not read an email. */
export type LiveProblem = 'not_connected' | 'daily_limit' | 'busy' | 'timeout' | 'unavailable';

export interface SiteStatus {
  /** "late" when visitor data is still there hours after it should have been deleted. */
  readonly cleanup: 'ok' | 'late';
  readonly liveLlm: boolean;
  /** The caller's own address as the API sees it. Limits are counted by it. */
  readonly yourAddress: string | null;
}

export interface MessageDetail extends MessageSummary {
  readonly text: string;
  readonly hasLaterReply: boolean;
  /** The words behind the safety actions, exactly as they are in the email. */
  readonly safetyQuotes: readonly string[];
  readonly notes: readonly OrderNote[];
  readonly unmatched: readonly CheckedLine[];
  readonly review: Review | null;
  readonly liveProblem: LiveProblem | null;
  readonly log: {
    readonly decidedAt: string;
    readonly latencyMs: number;
    readonly rulesVersion: string;
    readonly llmProvider: string;
    readonly extraction: {
      readonly status: string;
      readonly problem: string | null;
      readonly model: string;
      readonly promptVersion: string;
      readonly result: CheckedExtraction | null;
    };
    readonly safety: { readonly model: string; readonly promptVersion: string; readonly result: unknown };
    readonly llmCalls: unknown;
  } | null;
}

export type ReviewRequest =
  | { readonly kind: 'APPROVE'; readonly reply?: string }
  | {
      readonly kind: 'OVERRIDE';
      readonly reason: string;
      readonly lines: readonly { readonly lineNo: number; readonly actions: readonly OrderAction[] }[];
      readonly reply?: string;
    };

export interface SamplePurchaseOrders {
  readonly demoDate: string;
  /** False when only the examples can be read, because no live LLM is connected. */
  readonly liveLlm: boolean;
  /** In 24 hours. The examples do not count. */
  readonly liveTriesPerVisitor: number;
  readonly purchaseOrders: readonly {
    readonly number: string;
    readonly supplier: string;
    readonly currency: string;
    readonly lines: readonly {
      readonly lineNo: number;
      readonly item: string;
      readonly quantity: string;
      readonly unit: string;
      readonly unitPrice: string;
      readonly needDate: string;
    }[];
    readonly examples: readonly { readonly id: string; readonly title: string; readonly text: string }[];
  }[];
}

export interface Score {
  readonly correct: number;
  readonly total: number;
}

export interface SetBTotals {
  readonly emails: Score;
  readonly fields: Readonly<Record<string, { readonly all: Score; readonly stated: Score }>>;
  readonly inventedValues: Score;
  readonly missedLines: number;
  readonly extraLines: number;
  readonly assumedUnits: number;
  readonly confirms: { readonly correct: Score; readonly tooWide: number };
  readonly safety: {
    readonly caught: Score;
    readonly caughtByPatterns: Score;
    readonly caughtByLlm: Score;
    readonly harmlessWronglyFlagged: Score;
    readonly lookalikesWronglyFlagged: Score;
  };
  readonly llmFailures: number;
}

export interface SetBRun {
  readonly label: string;
  /** Empty for a normal, complete run. */
  readonly caveat: string;
  readonly isPartial: boolean;
  readonly runAt: string;
  readonly models: { readonly extraction: string; readonly safety: string };
  readonly promptVersions: { readonly extraction: string; readonly safety: string };
  readonly totals: SetBTotals;
  readonly failures: readonly {
    readonly id: string;
    readonly title: string;
    readonly differences: readonly { readonly what: string; readonly expected: string; readonly actual: string }[];
    readonly explanation: string;
  }[];
}

/** The only run on emails kept out of the building work. The results file holds totals, not cases. */
export interface HeldOut {
  readonly runAt: string;
  readonly models: SetBRun['models'];
  readonly promptVersions: SetBRun['promptVersions'];
  readonly totals: SetBTotals;
  readonly failures: readonly { readonly id: string; readonly explanation: string }[];
  readonly limits: readonly string[];
}

export interface ActionScore {
  readonly action: string;
  readonly precision: Score;
  readonly recall: Score;
  readonly exactMatch: Score;
}

/** Each set stays on its own. There is no combined score, on purpose. */
export interface Evals {
  readonly setA: {
    readonly source: string;
    /** Two ways to do the same task, side by side. Not a before and after. */
    readonly comparisonNote: string;
    readonly rules: { readonly score: Score; readonly byAction: readonly ActionScore[]; readonly runAt: string; readonly rulesVersion: string };
    readonly llmOnly: {
      readonly score: Score;
      readonly byAction: readonly ActionScore[];
      readonly runAt: string;
      readonly model: string;
      readonly promptVersion: string;
      readonly misses: readonly {
        readonly id: string;
        readonly expected: readonly string[];
        readonly actual: readonly string[];
        readonly explanation: string;
      }[];
    };
    readonly safety: { readonly runAt: string; readonly model: string; readonly rules: Score; readonly llmOnly: Score };
  };
  readonly setB: readonly { readonly name: string; readonly about: string; readonly runs: readonly SetBRun[] }[];
  readonly heldOut: HeldOut;
  readonly knownLimits: readonly string[];
}
