import type { Evals, Filter, MessageDetail, MessageList, ReviewRequest, SamplePurchaseOrders } from '@poguard/api/contract';
import { noticeWaking } from './waking.ts';

/** `message` is always safe to show. `status` is 0 when the server could not be reached. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The free host stops the API when nobody uses it. Starting it again takes about a minute. */
const NOTICE_AFTER_MS = 3_000;
const RETRY_AFTER_MS = 3_000;
const GIVE_UP_AFTER_MS = 90_000;
/** Reading an email can take 20 seconds, so only a longer wait means that the server was asleep. */
const NOTICE_SENDING_AFTER_MS = 25_000;

/** The host answered, but the API behind it did not. */
class AsleepError extends ApiError {}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'The server could not be reached. Check your connection and try again.');
  }
  if ([502, 503, 504].includes(response.status)) throw asleep(response.status);
  if (!response.ok) throw new ApiError(response.status, await problemOf(response));
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    // The host can show its own page while the API starts.
    throw asleep(503);
  }
}

const asleep = (status: number) => new AsleepError(status, 'The demo server did not wake up. Try again in a minute.');

/** Loading a page is safe to repeat, so it is tried again until the server is awake. */
const get = <T>(path: string, signal?: AbortSignal): Promise<T> => {
  const giveUpAt = Date.now() + GIVE_UP_AFTER_MS;
  const load = async (): Promise<T> => {
    try {
      return await send<T>(path, signal ? { signal } : undefined);
    } catch (error) {
      if (!(error instanceof AsleepError) || Date.now() + RETRY_AFTER_MS > giveUpAt) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
      return load();
    }
  };
  return noticeWaking(NOTICE_AFTER_MS, load());
};

/** Sent once only. A second copy could be checked and saved twice. */
const post = async <T>(path: string, body: unknown): Promise<T> => {
  const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  try {
    return await noticeWaking(NOTICE_SENDING_AFTER_MS, send<T>(path, init));
  } catch (error) {
    if (!(error instanceof AsleepError)) throw error;
    throw new ApiError(error.status, 'The demo server did not answer in time. It may still have saved this, so look in the inbox under All before you send it again.');
  }
};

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

export const api = {
  messages: (filter: Filter | null, signal?: AbortSignal) =>
    get<MessageList>(filter === null ? '/messages' : `/messages?filter=${filter}`, signal),
  message: (id: string, signal?: AbortSignal) => get<MessageDetail>(`/messages/${encodeURIComponent(id)}`, signal),
  purchaseOrders: (signal?: AbortSignal) => get<SamplePurchaseOrders>('/purchase-orders', signal),
  submit: (reply: { readonly poNumber: string; readonly text: string }) => post<MessageDetail>('/messages', reply),
  evals: (signal?: AbortSignal) => get<Evals>('/evals', signal),
  review: (id: string, review: ReviewRequest) => post<MessageDetail>(`/messages/${encodeURIComponent(id)}/review`, review),
};
