import {
  checkExtraction,
  rawExtractionJsonSchema,
  rawExtractionSchema,
  type CheckedExtraction,
  type SupplierEmail,
} from '@poguard/core';
import { EXTRACTION_PROMPT } from './prompts/extraction.ts';
import { toFailure, type LlmFailure, type LlmProvider } from './provider.ts';
import { completeStructured } from './structured.ts';

export const EXTRACTION_MODEL = 'openai/gpt-oss-120b';

/** Anything but "ok" means NEEDS_REVIEW. */
export type ExtractionResult =
  | { readonly status: 'ok'; readonly extraction: CheckedExtraction; readonly tries: 1 | 2 }
  | LlmFailure;

/** The LLM reads the email, then code checks every claim against it. */
export async function extract(
  provider: LlmProvider,
  email: SupplierEmail,
): Promise<ExtractionResult> {
  try {
    const reply = await completeStructured(
      provider,
      {
        model: EXTRACTION_MODEL,
        system: EXTRACTION_PROMPT,
        // JSON keeps the email inside one string, so it cannot pass as part of the prompt.
        user: JSON.stringify({ received_at: email.receivedAt, email: email.text }),
        schemaName: 'supplier_reply',
        jsonSchema: rawExtractionJsonSchema,
        maxOutputTokens: 4_000,
      },
      rawExtractionSchema,
    );
    return reply.ok
      ? { status: 'ok', extraction: checkExtraction(reply.value, email), tries: reply.tries }
      : { status: 'invalid', problem: reply.problem };
  } catch (error) {
    return toFailure(error);
  }
}
