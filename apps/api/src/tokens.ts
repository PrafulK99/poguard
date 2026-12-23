/** Injection tokens. Each class names what it needs, so no decorator metadata is required. */
export const DATABASE = Symbol('DATABASE');
export const LLM_PROVIDER = Symbol('LLM_PROVIDER');
export const TODAY = Symbol('TODAY');

/** The day an email arrives, as YYYY-MM-DD. It only settles the year of a date such as "10 Jan". */
export type Today = () => string;
