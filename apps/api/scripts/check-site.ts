import { pathToFileURL } from 'node:url';
import type { MessageDetail, MessageList, SamplePurchaseOrders, SiteStatus } from '../src/contract.ts';

/** Checks a deployed site from outside, as a visitor would use it. See docs/LAUNCH.md. */
export interface Options {
  /** The address visitors open. */
  readonly site: string;
  /** Sends one made-up email to Groq. */
  readonly live?: boolean;
  /** The API's own address, to check that it answers nobody directly. */
  readonly api?: string | undefined;
  readonly print?: (line: string) => void;
  readonly retryMs?: number;
}

class Failed extends Error {}
const WAKE_TRIES = 12;

/** Returns true when every check passed. */
export async function checkSite({ site, live = false, api, print = console.log, retryMs = 10_000 }: Options): Promise<boolean> {
  const base = site.replace(/\/+$/, '');
  let cookie = '';
  let passed = true;

  const check = async (name: string, run: () => Promise<string>) => {
    try {
      print(`PASS  ${name}: ${await run()}`);
    } catch (error) {
      passed = false;
      print(`FAIL  ${name}: ${error instanceof Failed ? error.message : `no usable answer (${error instanceof Error ? error.name : 'unknown'})`}`);
    }
  };
  const need: (condition: boolean, problem: string) => asserts condition = (condition, problem) => {
    if (!condition) throw new Failed(problem);
  };
  const open = (path: string, init: RequestInit = {}) =>
    fetch(base + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(130_000) });
  const call = async <T>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> => {
    const response = await open(`/api${path}`, {
      headers: { cookie, 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let answer: unknown;
    try {
      answer = JSON.parse(text);
    } catch {
      throw new Failed(`status ${response.status}, and not from the API. Check API_ORIGIN in Vercel`);
    }
    if (response.status === 403) throw new Failed('the API refused the website (403). PROXY_SECRET is not the same in Vercel and Render');
    const { message } = answer as { message?: unknown };
    need(response.ok, `status ${response.status}${typeof message === 'string' ? `, ${message}` : ''}`);
    return answer as T;
  };

  await check('Web app', async () => {
    for (const path of ['/', '/try']) {
      const response = await open(path);
      need(response.status === 200, `${path} answered ${response.status}`);
      need((await response.text()).includes('<title>POGuard</title>'), `${path} is not the POGuard app. Check Root Directory in Vercel`);
      need(response.headers.has('content-security-policy'), 'the security headers are missing. Check that Root Directory in Vercel is apps/web');
    }
    return 'opens, also from a direct link';
  });

  let status: SiteStatus | null = null;
  await check('API', async () => {
    const startedAt = Date.now();
    for (let tries = 1; status === null; tries += 1) {
      const response = await open('/api/status').catch(() => null);
      if (tries < WAKE_TRIES && (response === null || [502, 503, 504].includes(response.status))) {
        if (tries === 1) print('...   Waiting for the API to wake up. This can take a minute or two.');
        await new Promise((resolve) => setTimeout(resolve, retryMs));
        continue;
      }
      status = await call<SiteStatus>('/status');
    }
    return `awake after ${Math.round((Date.now() - startedAt) / 1_000)} seconds, live LLM ${status.liveLlm ? 'on' : 'off'}`;
  });
  // Every other check needs the API, and would only repeat the same problem.
  if (status === null) return false;
  const { cleanup, liveLlm, yourAddress } = status as SiteStatus;

  await check('Visitor address', async () => {
    need(yourAddress !== null, 'the API does not see one, so all visitors would share one limit');
    const { yourAddress: second } = await call<SiteStatus>('/status', undefined, { 'x-forwarded-for': '198.51.100.7', 'x-real-ip': '198.51.100.7' });
    need(second !== '198.51.100.7', 'a visitor can make one up, so the limits do not work');
    return `the API sees ${yourAddress}, and a made-up one is ignored. Check that it is yours, for example at https://ifconfig.co`;
  });

  await check('Cleanup', async () => {
    need(cleanup === 'ok', 'visitor data is older than 26 hours, so the hourly cleanup is not running');
    return 'no visitor data is too old';
  });

  await check('Sample inbox', async () => {
    const response = await open('/api/messages');
    const { total } = (await response.json()) as MessageList;
    const sent = response.headers.get('set-cookie') ?? '';
    need(total >= 20, `${total} emails instead of 20. The sample data is missing`);
    need(/HttpOnly/i.test(sent), 'the visitor cookie is missing');
    need(!base.startsWith('https:') || /Secure/i.test(sent), 'the visitor cookie is not marked Secure. Check NODE_ENV in Render');
    cookie = sent.split(';')[0] ?? '';
    return `${total} emails`;
  });

  let samples: SamplePurchaseOrders | null = null;
  await check('Example', async () => {
    samples = await call<SamplePurchaseOrders>('/purchase-orders');
    const [po] = samples.purchaseOrders;
    need(po?.examples[0] !== undefined, 'there are no examples');
    const own = await call<MessageDetail>('/messages', { poNumber: po.number, text: po.examples[0].text });
    need(own.finished && own.log?.llmProvider === 'fake' && own.liveProblem === null, 'it was not read from its stored answer');
    const stranger = await open(`/api/messages/${own.id}`);
    need(stranger.status === 404, 'another visitor can open it');
    return 'read from its stored answer, and hidden from other visitors';
  });

  if (api !== undefined) {
    await check('Direct access', async () => {
      const response = await fetch(`${api.replace(/\/+$/, '')}/messages`, { signal: AbortSignal.timeout(130_000) });
      need(response.status === 403, `the API answered ${response.status} to a request that did not come through the website`);
      return 'the API refuses it';
    });
  }

  if (live) {
    await check('Live Groq', async () => {
      need(liveLlm, 'it is off. Set LLM_PROVIDER to groq in Render first');
      const po = samples?.purchaseOrders[0];
      const line = po?.lines[0];
      need(po !== undefined && line !== undefined, 'there is no sample PO to use');
      const text = `Hello,\n\nFor ${po.number} we confirm ${line.quantity} ${line.unit} of ${line.item} at INR ${line.unitPrice} per ${line.unit}. Delivery on ${line.needDate}.\n\nThis is a test email with made-up details.`;
      const startedAt = Date.now();
      const { log, liveProblem, status: decision } = await call<MessageDetail>('/messages', { poNumber: po.number, text });
      const seconds = ((Date.now() - startedAt) / 1_000).toFixed(1);
      need(liveProblem === null, `Groq did not read the email (${liveProblem}, after ${seconds} seconds). The Render log says why`);
      need(log?.llmProvider === 'groq' && log.extraction.status === 'ok', `Groq's answer could not be used (${log?.extraction.status}, after ${seconds} seconds)`);
      return `Groq read the email in ${seconds} seconds, and the decision was ${decision}`;
    });
  }
  return passed;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const api = args.find((arg) => arg.startsWith('--api='))?.slice('--api='.length);
  const [site] = args.filter((arg) => !arg.startsWith('--'));
  const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--live' && !arg.startsWith('--api='));
  if (site === undefined || !/^https?:\/\//.test(site) || unknown.length > 0) {
    console.error('Use: pnpm check:site https://your-site.vercel.app [--api=https://your-api.onrender.com] [--live]');
    process.exit(2);
  }
  const passed = await checkSite({ site, api, live: args.includes('--live') });
  console.log(passed ? '\nEverything passed.' : '\nSomething failed. docs/LAUNCH.md says what to do.');
  process.exitCode = passed ? 0 : 1;
}
