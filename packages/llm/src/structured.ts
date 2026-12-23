import type { z } from 'zod';
import type { LlmProvider, LlmRequest } from './provider.ts';

export type Structured<T> =
  | { readonly ok: true; readonly value: T; readonly tries: 1 | 2 }
  | { readonly ok: false; readonly problem: string };

/** Asks for JSON and checks it with Zod. Invalid output gets one retry, then it is given up. */
export async function completeStructured<T>(
  provider: LlmProvider,
  request: LlmRequest,
  schema: z.ZodType<T>,
): Promise<Structured<T>> {
  const first = parse((await provider.complete(request)).text, schema);
  if (first.ok) return { ...first, tries: 1 };

  const retry = {
    ...request,
    system: `${request.system}\n\nYour previous reply was rejected: ${first.problem}. Reply again with valid JSON.`,
  };
  const second = parse((await provider.complete(retry)).text, schema);
  return second.ok ? { ...second, tries: 2 } : second;
}

function parse<T>(
  text: string,
  schema: z.ZodType<T>,
): { ok: true; value: T } | { ok: false; problem: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, problem: 'the reply was not JSON' };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data };
  // Paths and messages only. Received values could repeat the email into the system prompt.
  const problems = parsed.error.issues.map(({ path, code }) => `${path.join('.') || 'reply'} (${code})`);
  return { ok: false, problem: problems.slice(0, 5).join('; ') };
}
