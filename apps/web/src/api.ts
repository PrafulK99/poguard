import type { Evals, Filter, MessageDetail, MessageList, ReviewRequest, SamplePurchaseOrders } from '@poguard/api/contract';

/** `message` is always safe to show. `status` is 0 when the server could not be reached. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'The server could not be reached. Check your connection and try again.');
  }
  if (response.ok) return (await response.json()) as T;
  throw new ApiError(response.status, await problemOf(response));
}

async function problemOf(response: Response): Promise<string> {
  if (response.status >= 500) return 'The server had a problem. Try again in a moment.';
  try {
    const { message, issues } = (await response.json()) as { message?: unknown; issues?: { message?: unknown }[] };
    const details = (issues ?? []).flatMap((issue) => (typeof issue.message === 'string' ? [issue.message] : []));
    if (typeof message === 'string') return details.length > 0 ? `${message}: ${details.join(', ')}` : message;
  } catch {
    // Not JSON, so it did not come from our API.
  }
  return 'The request was not accepted.';
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  messages: (filter: Filter | null, signal?: AbortSignal) =>
    request<MessageList>(filter === null ? '/messages' : `/messages?filter=${filter}`, signal ? { signal } : undefined),
  message: (id: string, signal?: AbortSignal) =>
    request<MessageDetail>(`/messages/${encodeURIComponent(id)}`, signal ? { signal } : undefined),
  purchaseOrders: (signal?: AbortSignal) => request<SamplePurchaseOrders>('/purchase-orders', signal ? { signal } : undefined),
  submit: (reply: { readonly poNumber: string; readonly text: string }) => request<MessageDetail>('/messages', post(reply)),
  evals: (signal?: AbortSignal) => request<Evals>('/evals', signal ? { signal } : undefined),
  review: (id: string, review: ReviewRequest) =>
    request<MessageDetail>(`/messages/${encodeURIComponent(id)}/review`, post(review)),
};
