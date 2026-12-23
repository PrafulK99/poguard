import { SAFETY_FLAGS } from '@poguard/core';
import { z } from 'zod';

const text = z.string().nullable();

const lineSchema = z.strictObject({
  item: z.string(),
  qty: text,
  uom: text,
  price: text,
  currency: text,
  delivery_date: text,
  substitution: z.boolean(),
});

const caseSchema = z.strictObject({
  id: z.string(),
  category: z.string(),
  title: z.string(),
  received_at: z.iso.date(),
  email: z.string(),
  expected: z.strictObject({
    po_number: text,
    confirms_po_as_is: z.strictObject({
      scope: z.enum(['none', 'all', 'listed']),
      lines: z.array(z.string()),
    }),
    safety: z.enum(SAFETY_FLAGS).nullable(),
    lines: z.array(lineSchema),
  }),
});

export type SetBCase = z.output<typeof caseSchema>;
export type ExpectedReply = SetBCase['expected'];

/** Errors name the line and field only, because the file may be the held-out set. */
export function parseSetB(jsonl: string): SetBCase[] {
  const cases = jsonl
    .split(/\r?\n/)
    .map((row, index) => ({ row, lineNumber: index + 1 }))
    .filter(({ row }) => row.trim() !== '')
    .map(({ row, lineNumber }) => {
      let json: unknown;
      try {
        json = JSON.parse(row);
      } catch {
        throw new Error(`Line ${lineNumber} is not valid JSON`);
      }
      const parsed = caseSchema.safeParse(json);
      if (parsed.success) return parsed.data;
      const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
      throw new Error(`Line ${lineNumber} has a problem in: ${fields}`);
    });
  if (new Set(cases.map(({ id }) => id)).size !== cases.length) throw new Error('A case ID is repeated');
  return cases;
}

export interface SetBChoice {
  readonly name: 'dev' | 'dev-extra' | 'heldout';
  readonly cache: 'dev' | 'heldout';
  /** Private sets print and save totals only. Case details go to a git-ignored folder. */
  readonly isPrivate: boolean;
}

/** Dev is the default. The held-out set needs its own flag, so it cannot run by accident. */
export function chooseSet(args: readonly string[]): SetBChoice {
  const [flag, ...rest] = args;
  if (rest.length > 0) throw new Error('Use one option at most: --extra or --heldout');
  if (flag === undefined) return { name: 'dev', cache: 'dev', isPrivate: false };
  if (flag === '--extra') return { name: 'dev-extra', cache: 'dev', isPrivate: false };
  if (flag === '--heldout') return { name: 'heldout', cache: 'heldout', isPrivate: true };
  throw new Error(`Unknown option ${flag}. Use --extra or --heldout`);
}
