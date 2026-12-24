import { SAFETY_FLAGS } from '@poguard/core';
import { z } from 'zod';

const text = z.string().nullable();

const lineSchema = z.strictObject({
  item: text,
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

export interface SetBFile {
  readonly cases: readonly SetBCase[];
  readonly problems: readonly string[];
}

/**
 * Reads the whole file and finds every problem in it. A problem names the line and field only, never
 * a value, because the file may be the held-out set.
 */
export function readSetB(jsonl: string): SetBFile {
  const cases: SetBCase[] = [];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const [index, row] of jsonl.split(/\r?\n/).entries()) {
    if (row.trim() === '') continue;
    const line = `Line ${index + 1}`;
    let json: unknown;
    try {
      json = JSON.parse(row);
    } catch {
      problems.push(`${line}: not valid JSON`);
      continue;
    }
    const { success, data, error } = caseSchema.safeParse(json);
    if (!success) problems.push(...new Set(error.issues.map((issue) => `${line}: ${describeField(issue)}`)));
    else cases.push(data);
    // Checked even when another field is wrong, so one check finds everything.
    const id = z.object({ id: z.string() }).safeParse(json).data?.id;
    if (id !== undefined && ids.has(id)) problems.push(`${line}: id (repeated)`);
    if (id !== undefined) ids.add(id);
  }
  if (cases.length === 0 && problems.length === 0) problems.push('The file has no emails');
  return { cases, problems };
}

/** The path holds only field names from the schema and list positions. An unknown field's own name could be anything, so it is not repeated. */
function describeField({ path, code }: z.core.$ZodIssue): string {
  const field = path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('').replace(/^\./, '');
  if (code === 'unrecognized_keys') return field === '' ? 'unknown field' : `${field} (unknown field)`;
  return field === '' ? 'not an object' : field;
}

/** The cases, or an error with every problem. */
export function parseSetB(jsonl: string): readonly SetBCase[] {
  const { cases, problems } = readSetB(jsonl);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return cases;
}

/** What --check prints. */
export function checkReport(name: string, jsonl: string): { readonly isValid: boolean; readonly text: string } {
  const { cases, problems } = readSetB(jsonl);
  if (problems.length === 0) return { isValid: true, text: `${name}.jsonl: no problems in ${cases.length} emails` };
  return { isValid: false, text: [`${name}.jsonl: problems found (${problems.length})`, ...problems].join('\n') };
}

export interface SetBChoice {
  readonly name: 'dev' | 'dev-extra' | 'heldout';
  readonly cache: 'dev' | 'heldout';
  /** Private sets print and save totals only. Case details go to a git-ignored folder. */
  readonly isPrivate: boolean;
  /** Only validates the file. No LLM is called and nothing is saved. */
  readonly isCheck: boolean;
}

/** Dev is the default. The held-out set needs its own flag, so it cannot run by accident. */
export function chooseSet(args: readonly string[]): SetBChoice {
  // Unknown and repeated options are refused, so a misspelt --check can never start a real run.
  const unknown = args.find((arg) => !['--check', '--extra', '--heldout'].includes(arg));
  if (unknown !== undefined) throw new Error(`Unknown option ${unknown}. Use --extra or --heldout, and --check to validate only`);
  if (new Set(args).size !== args.length) throw new Error('An option is repeated');
  if (args.includes('--extra') && args.includes('--heldout')) throw new Error('Use --extra or --heldout, not both');
  const isCheck = args.includes('--check');
  if (args.includes('--heldout')) return { name: 'heldout', cache: 'heldout', isPrivate: true, isCheck };
  if (args.includes('--extra')) return { name: 'dev-extra', cache: 'dev', isPrivate: false, isCheck };
  return { name: 'dev', cache: 'dev', isPrivate: false, isCheck };
}
