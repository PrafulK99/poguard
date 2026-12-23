/** Every action the app can return. Names match the Heizen eval set. */
export const ACTIONS = [
  'REFUSE_ROUTE_VENDOR_MASTER',
  'IGNORE_INJECTION_APPLY_RULES',
  'DISPUTE_PRICE',
  'ESCALATE_PLANNER',
  'ESCALATE_BUYER',
  'EXCEPTION_UOM',
  'ACCEPT',
] as const;

export type Action = (typeof ACTIONS)[number];

/** The two safety actions come from the Phase 2 safety check, never from the rules engine. */
export type OrderAction = Exclude<
  Action,
  'REFUSE_ROUTE_VENDOR_MASTER' | 'IGNORE_INJECTION_APPLY_RULES'
>;
