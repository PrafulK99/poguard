import type { LlmProvider, LlmReply, LlmRequest } from './provider.ts';

/** For tests. Answers from a function and remembers what it was asked. */
export class FakeProvider implements LlmProvider {
  readonly requests: LlmRequest[] = [];
  readonly #answer: (request: LlmRequest, callNumber: number) => unknown;

  constructor(answer: (request: LlmRequest, callNumber: number) => unknown) {
    this.#answer = answer;
  }

  /** A string is sent as it is. Anything else is sent as JSON. An Error is thrown. */
  async complete(request: LlmRequest): Promise<LlmReply> {
    this.requests.push(request);
    const answer = this.#answer(request, this.requests.length);
    if (answer instanceof Error) throw answer;
    return {
      model: request.model,
      text: typeof answer === 'string' ? answer : JSON.stringify(answer),
    };
  }
}
