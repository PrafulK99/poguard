import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';

/** Render's answer while the API starts, or the web host's when it gives up waiting. */
const ASLEEP = () => new Response('<html>Service waking up</html>', { status: 503 });
const HOST_PAGE = () => new Response('<html>Service waking up</html>', { status: 200 });
const AWAKE = () => Response.json({ purchaseOrders: [] });

const network = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.useFakeTimers();
  network.mockReset();
  vi.stubGlobal('fetch', network);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('while the server wakes up', () => {
  it.each([502, 503, 504])('loads the page again after a %i', async (status) => {
    network.mockResolvedValueOnce(new Response('', { status })).mockResolvedValueOnce(HOST_PAGE()).mockResolvedValueOnce(AWAKE());
    const page = api.purchaseOrders();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await page).toEqual({ purchaseOrders: [] });
    expect(network).toHaveBeenCalledTimes(3);
  });

  it('gives up after 90 seconds', async () => {
    network.mockImplementation(async () => ASLEEP());
    const page = expect(api.purchaseOrders()).rejects.toThrow('The demo server did not wake up. Try again in a minute.');
    await vi.advanceTimersByTimeAsync(89_000);
    const calls = network.mock.calls.length;
    expect(calls).toBeGreaterThan(20);
    await vi.advanceTimersByTimeAsync(60_000);
    await page;
    expect(network.mock.calls.length - calls).toBeLessThanOrEqual(1);
  });

  it('never sends a reply or a review twice', async () => {
    network.mockImplementation(async () => ASLEEP());
    const sent = [
      expect(api.submit({ poNumber: 'PO-1', text: 'x' })).rejects.toThrow(/may still have saved this/),
      expect(api.review('id', { kind: 'APPROVE' })).rejects.toThrow(/may still have saved this/),
    ];
    await vi.advanceTimersByTimeAsync(120_000);
    await Promise.all(sent);
    expect(network).toHaveBeenCalledTimes(2);
  });

  it('does not repeat a request that failed for another reason', async () => {
    network.mockResolvedValueOnce(Response.json({ message: 'x' }, { status: 500 }));
    await expect(api.purchaseOrders()).rejects.toThrow('The server had a problem');
    network.mockRejectedValueOnce(new TypeError('offline'));
    await expect(api.purchaseOrders()).rejects.toThrow('could not be reached');
    expect(network).toHaveBeenCalledTimes(2);
  });

  it('stops when the visitor leaves the page', async () => {
    const leave = new AbortController();
    network.mockImplementation(async (_url, init) => {
      init?.signal?.throwIfAborted();
      return ASLEEP();
    });
    const page = expect(api.purchaseOrders(leave.signal)).rejects.toMatchObject({ name: 'AbortError' });
    leave.abort();
    await vi.advanceTimersByTimeAsync(3_000);
    await page;
    expect(network).toHaveBeenCalledTimes(2);
  });
});
