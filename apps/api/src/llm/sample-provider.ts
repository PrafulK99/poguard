import { FakeProvider } from '@poguard/llm';
import type { SeedEmail } from '../seed/seed-data.ts';
import { liveError } from './live-provider.ts';

/**
 * The seed emails get their stored replies. Any other text is treated as an LLM outage, so it goes to
 * review with only the code patterns' safety flags.
 */
export function sampleProvider(emails: readonly SeedEmail[]): FakeProvider {
  const replies = new Map(emails.map((email) => [email.text, email.replies]));
  return new FakeProvider(({ schemaName, user }) => {
    const { email } = JSON.parse(user) as { email: string };
    const reply = replies.get(email);
    if (reply === undefined) return liveError('not_connected');
    return schemaName === 'safety_check' ? reply.safety : reply.extraction;
  });
}
