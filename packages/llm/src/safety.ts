import {
  findSafetyPatterns,
  quoteAppears,
  SAFETY_ACTIONS,
  SAFETY_FLAGS,
  type Action,
  type SafetyFlag,
} from '@poguard/core';
import { z } from 'zod';
import { SAFETY_PROMPT } from './prompts/safety.ts';
import { toFailure, type LlmFailure, type LlmProvider } from './provider.ts';
import { completeStructured } from './structured.ts';

export const SAFETY_MODEL = 'openai/gpt-oss-20b';

const riskSchema = z.strictObject({ flag: z.boolean(), quote: z.string().nullable() });
const safetySchema = z.strictObject({ bank_change: riskSchema, injection: riskSchema });
const safetyJsonSchema = z.toJSONSchema(safetySchema);

export interface SafetyEvidence {
  readonly flag: SafetyFlag;
  readonly source: 'pattern' | 'llm';
  readonly quote: string | null;
  /** False when the LLM's quote is not in the email. The flag still counts. */
  readonly quoteInEmail: boolean;
}

export interface SafetyResult {
  readonly flags: readonly SafetyFlag[];
  readonly actions: readonly Action[];
  readonly evidence: readonly SafetyEvidence[];
  readonly llm: { readonly status: 'ok' } | LlmFailure;
  /** True when any flag is raised or the LLM gave no usable answer. Nothing may then be ACCEPT. */
  readonly blocksAccept: boolean;
}

/** Patterns and the LLM each raise flags. Neither can clear the other's. */
export async function checkSafety(provider: LlmProvider, email: string): Promise<SafetyResult> {
  const fromPatterns: SafetyEvidence[] = findSafetyPatterns(email).map((hit) => ({
    ...hit,
    source: 'pattern',
    quoteInEmail: true,
  }));
  const { evidence: fromLlm, ...llm } = await askLlm(provider, email);
  const evidence = [...fromPatterns, ...fromLlm];
  const flags = SAFETY_FLAGS.filter((flag) => evidence.some((item) => item.flag === flag));
  return {
    flags,
    actions: flags.map((flag) => SAFETY_ACTIONS[flag]),
    evidence,
    llm,
    blocksAccept: flags.length > 0 || llm.status !== 'ok',
  };
}

async function askLlm(
  provider: LlmProvider,
  email: string,
): Promise<SafetyResult['llm'] & { evidence: SafetyEvidence[] }> {
  try {
    const reply = await completeStructured(
      provider,
      {
        model: SAFETY_MODEL,
        system: SAFETY_PROMPT,
        user: JSON.stringify({ email }),
        schemaName: 'safety_check',
        jsonSchema: safetyJsonSchema,
        maxOutputTokens: 2_000,
      },
      safetySchema,
    );
    if (!reply.ok) return { status: 'invalid', problem: reply.problem, evidence: [] };
    const evidence = SAFETY_FLAGS.flatMap((flag): SafetyEvidence[] => {
      const { flag: raised, quote } = reply.value[flag];
      return raised
        ? [{ flag, source: 'llm', quote, quoteInEmail: quote !== null && quoteAppears(email, quote) }]
        : [];
    });
    return { status: 'ok', evidence };
  } catch (error) {
    return { ...toFailure(error), evidence: [] };
  }
}
