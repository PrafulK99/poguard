// @vitest-environment jsdom
import type { Evals, MessageDetail, MessageList, SamplePurchaseOrders, SetBRun } from '@poguard/api/contract';
import type { OrderAction } from '@poguard/core';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../src/routes.tsx';
import { accepted, decided, message, OPEN_ORDERS, PO } from './fixtures.ts';

type Answer = { readonly status?: number; readonly body?: unknown } | Error;
let answer: (path: string, init?: RequestInit) => Answer | Promise<Answer>;
const calls: { path: string; body: unknown }[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    calls.push({ path, body: init?.body ? JSON.parse(init.body as string) : null });
    const result = await answer(path, init);
    if (result instanceof Error) throw result;
    return new Response(JSON.stringify(result.body ?? {}), { status: result.status ?? 200 });
  });
  vi.stubGlobal('scrollTo', () => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
const list = (messages: MessageDetail[]): MessageList => ({
  demoDate: '2026-12-23',
  counts: { needs_you: messages.length, accepted: 0, accepted_by_po_reference: 0, done: 0 },
  total: messages.length,
  messages,
});

describe('Inbox', () => {
  it('opens on "Needs you" with the problem and what POGuard does', async () => {
    answer = () => ({ body: list([message()]) });
    open('/');
    expect(await screen.findByText('Price ₹162.00, PO says ₹150.00')).toBeTruthy();
    expect(screen.getByText(/POGuard compares supplier replies/)).toBeTruthy();
    expect(screen.getByText('Synthetic data. No email is sent.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Needs you/ }).getAttribute('aria-current')).toBe('page');
    expect(calls[0]?.path).toBe('/api/messages?filter=needs_you');
  });

  it('shows the other views from the address, and ignores an unknown one', async () => {
    answer = () => ({ body: list([]) });
    open('/?view=done');
    expect(await screen.findByText(/You have not decided any order yet/)).toBeTruthy();
    cleanup();
    open('/?view=nonsense');
    await screen.findByText(/Nothing needs you/);
    expect(calls.map(({ path }) => path)).toEqual(['/api/messages?filter=done', '/api/messages?filter=needs_you']);
  });

  it('shows that it is loading, then a clear error, then works after "Try again"', async () => {
    let fail = true;
    answer = () => (fail ? new TypeError('network') : { body: list([message()]) });
    open('/');
    expect(screen.getAllByText('Loading').length).toBeGreaterThan(0);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The server could not be reached');
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('PO-2002')).toBeTruthy();
  });

  it('says that the server is waking up after 3 seconds, and stops saying it when the page is there', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let wake = (_answer: Answer) => {};
      answer = () => new Promise<Answer>((resolve) => (wake = resolve));
      open('/');
      await vi.advanceTimersByTimeAsync(2_500);
      expect(screen.queryByText('The demo server is waking up')).toBeNull();
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await screen.findByText('The demo server is waking up')).closest('[role=status]')).toBeTruthy();
      wake({ body: list([message()]) });
      expect(await screen.findByText('PO-2002')).toBeTruthy();
      expect(screen.queryByText('The demo server is waking up')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('hides server details behind a plain message', async () => {
    answer = () => ({ status: 500, body: { message: 'ECONNREFUSED 10.0.0.1' } });
    open('/');
    expect((await screen.findByRole('alert')).textContent).toMatch(/The server had a problem/);
    expect(document.body.textContent).not.toContain('ECONNREFUSED');
  });
});

describe('Order detail', () => {
  const show = async (order: MessageDetail) => {
    answer = () => ({ body: order });
    open(`/orders/${order.id}`);
    await screen.findByRole('heading', { level: 1, name: order.poNumber });
  };
  const active = () => [...document.querySelectorAll('mark[data-active]')].map((mark) => mark.textContent).join('');

  it('highlights the words behind a value on hover and on keyboard focus', async () => {
    await show(message());
    const price = screen.getByRole('button', { name: /₹162.00/ });
    expect(active()).toBe('');
    await userEvent.hover(price);
    expect(active()).toBe('rs 162 per kg');
    await userEvent.unhover(price);
    expect(active()).toBe('');
    price.focus();
    await waitFor(() => expect(active()).toBe('rs 162 per kg'));
    // Moving the mouse away from another value must not hide it.
    const date = screen.getByRole('button', { name: /10 Jan 2027/ });
    await userEvent.hover(date);
    expect(active()).toBe('Delivery 10 Jan');
    await userEvent.unhover(date);
    expect(active()).toBe('rs 162 per kg');
  });

  it('shows a script in an email as plain text', async () => {
    const text = 'rs 162 per kg <img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
    await show(message({ text, safetyQuotes: ['<script>'] }));
    expect(document.querySelector('main img, main script')).toBeNull();
    expect(document.body.textContent).toContain('<script>window.hacked=1</script>');
  });

  it.each(OPEN_ORDERS)('never makes %s look accepted', async (_name, order) => {
    await show(order);
    const page = document.querySelector('main')!;
    const tags = [...page.querySelectorAll('header span')].map((tag) => tag.textContent);
    expect(tags).not.toContain('Accepted');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Draft reply to the supplier').value).not.toMatch(/we accept/i);
  });

  it.each(OPEN_ORDERS.filter(([, order]) => order.status !== 'EXCEPTION'))('offers no "Approve" for %s', async (_name, order) => {
    await show(order);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save decision' })).toBeTruthy();
  });

  it('shows the same problem on two lines twice, with no key warning from React', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const same = message();
    const [line] = same.lines;
    const [ordered] = same.po.lines;
    answer = () => ({
      body: message({
        lines: [line!, { ...line!, lineNo: 2 }],
        po: { ...same.po, lines: [ordered!, { ...ordered!, lineNo: 2 }] },
      }),
    });
    open(`/orders/${same.id}`);
    expect(await screen.findAllByText('Price ₹162.00, PO says ₹150.00')).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('says "within the rules" only for an accepted line', async () => {
    const [, underHalf] = OPEN_ORDERS[3]!;
    await show(underHalf);
    expect(screen.queryByText(/within the rules/)).toBeNull();
  });

  it('names the button after the action, and says "Approve" only for an accepted order', async () => {
    const button = async (order: MessageDetail) => {
      await show(order);
      const name = document.querySelector('form button[type="submit"]')?.textContent;
      cleanup();
      return name;
    };
    const twoLines = (first: OrderAction[], second: OrderAction[]) =>
      message({
        po: { ...PO, lines: [PO.lines[0]!, { ...PO.lines[0]!, lineNo: 2 }] },
        lines: [decided({ actions: first }), decided({ lineNo: 2, actions: second })],
      });
    expect(await button(message({ status: 'ACCEPTED', lines: [accepted()] }))).toBe('Approve');
    expect(await button(message({ lines: [decided({ actions: ['DISPUTE_PRICE'] })] }))).toBe('Dispute the price');
    expect(await button(message({ lines: [decided({ actions: ['ESCALATE_PLANNER'] })] }))).toBe('Send to planner');
    expect(await button(message())).toBe('Keep open');
    expect(await button(twoLines(['ACCEPT'], ['DISPUTE_PRICE']))).toBe('Dispute the price');
    expect(await button(twoLines(['ESCALATE_PLANNER'], ['DISPUTE_PRICE']))).toBe('Dispute the price and send to planner');
    for (const [, order] of OPEN_ORDERS) expect(await button(order)).not.toMatch(/approve|accept/i);
  });

  it('never lets "Accept" stand beside another option, whichever is ticked last', async () => {
    await show(OPEN_ORDERS[4]![1]);
    const ticked = () => screen.getAllByRole<HTMLInputElement>('checkbox').flatMap((box) => (box.checked ? [box.labels![0]!.textContent] : []));
    const names = ['Dispute the price', 'Keep open', 'Send to planner', 'Ask to fix the unit'];
    for (const name of names) {
      await userEvent.click(screen.getByRole('checkbox', { name: 'Accept' }));
      expect(ticked()).toEqual(['Accept']);
      await userEvent.click(screen.getByRole('checkbox', { name }));
      expect(ticked()).toEqual([name]);
    }
    // The others can go together.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Dispute the price' }));
    expect(ticked()).toEqual(['Dispute the price', 'Ask to fix the unit']);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Accept' }));
    expect(ticked()).toEqual(['Accept']);
  });

  it('saves the suggestion with the edited reply, then shows the saved decision', async () => {
    await show(message());
    const reply = screen.getByLabelText<HTMLTextAreaElement>('Draft reply to the supplier');
    await userEvent.type(reply, '!');
    const review = { kind: 'APPROVE', reason: null, reply: reply.value, outcome: [{ lineNo: 1, actions: ['ESCALATE_BUYER'] }], createdAt: '2026-12-24T10:00:00.000Z' } as const;
    answer = () => ({ body: message({ reviewed: true, keptOpen: true, review }) });
    await userEvent.click(screen.getByRole('button', { name: 'Keep open' }));
    const heading = await screen.findByRole('heading', { name: 'You kept the suggestion' });
    expect(calls[1]).toEqual({ path: `/api/messages/${message().id}/review`, body: { kind: 'APPROVE', reply: reply.value } });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('asks for an action on every open line and a reason before it saves', async () => {
    const [, order] = OPEN_ORDERS[4]!;
    await show(order);
    const save = screen.getByRole('button', { name: 'Save decision' });
    await userEvent.click(save);
    expect(screen.getByText('Choose at least one action for this line.')).toBeTruthy();
    expect(screen.getByText('Give a reason for your decision.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Accept' }));
    expect(calls).toHaveLength(1);

    await userEvent.click(screen.getByRole('checkbox', { name: 'Dispute the price' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Accept' }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Dispute the price' }).checked).toBe(false);
    const reply = screen.getByLabelText<HTMLTextAreaElement>('Draft reply to the supplier').value;
    expect(reply).toContain('We accept the order');
    expect(reply).toContain('We do not change bank details by email.');
    await userEvent.type(screen.getByLabelText('Reason'), 'Checked by phone');
    await userEvent.click(save);
    expect(calls[1]?.body).toEqual({ kind: 'OVERRIDE', reason: 'Checked by phone', reply, lines: [{ lineNo: 1, actions: ['ACCEPT'] }] });
  });

  it('keeps what was typed when saving fails, and explains an order that is already decided', async () => {
    await show(message());
    const reply = screen.getByLabelText<HTMLTextAreaElement>('Draft reply to the supplier');
    await userEvent.type(reply, ' Mine');
    answer = () => ({ status: 409, body: { message: 'You have already reviewed this message' } });
    await userEvent.click(screen.getByRole('button', { name: 'Keep open' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('already reviewed');
    expect(within(alert).getByRole('button', { name: 'Show that decision' })).toBeTruthy();
    expect(reply.value).toContain(' Mine');
  });

  it.each([
    ['daily_limit', /used up for today/],
    ['busy', /busy. Try again in a minute/],
    ['timeout', /did not answer within 20 seconds/],
    ['unavailable', /not available at the moment/],
    ['not_connected', /No live LLM is connected here/],
  ] as const)('says why the live LLM did not read the email: %s', async (liveProblem, text) => {
    const reasons = [{ code: 'SAFETY_CHECK_FAILED', message: 'x' }, { code: 'EXTRACTION_FAILED', message: 'y' }] as const;
    await show(message({ status: 'NEEDS_REVIEW', isOwnTry: true, liveProblem, reasons }));
    // One clear message, not one for each thing that is missing.
    expect(screen.getByText('Could not be read automatically')).toBeTruthy();
    expect(screen.queryByText('Safety check did not finish')).toBeNull();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('Accepted')).toBeNull();
    expect(screen.getByText(/looked only for the safety problems that code can find/)).toBeTruthy();
  });

  it.each([
    ['EXTRACTION_FAILED', 'Could not be read automatically', /The safety check did finish/],
    ['SAFETY_CHECK_FAILED', 'Safety check did not finish', /looked only for the safety problems that code can find/],
  ] as const)('says which half is missing when only one failed: %s', async (code, title, text) => {
    await show(message({ status: 'NEEDS_REVIEW', isOwnTry: true, liveProblem: 'timeout', reasons: [{ code, message: 'x' }] }));
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('marks a line accepted by PO reference', async () => {
    const copied = { value: '150', source: 'po', quote: 'haldi' } as const;
    const line = accepted({ acceptedByPoReference: true, copiedFields: ['unitPrice'], values: { ...decided().values, unitPrice: copied } });
    await show(message({ status: 'ACCEPTED', lines: [line] }));
    expect(screen.getByText('By PO reference')).toBeTruthy();
    expect(screen.getByText('From PO')).toBeTruthy();
  });

  it('gives a clear answer for an order that is not there', async () => {
    answer = () => ({ status: 404, body: { message: 'There is no such message' } });
    open('/orders/nope');
    expect(await screen.findByRole('heading', { name: 'There is no such order' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('Try your own', () => {
  const lines = [{ lineNo: 1, item: 'turmeric powder', quantity: '1000', unit: 'KG', unitPrice: '150', needDate: '2027-01-10' }];
  const samples = (changes: Partial<SamplePurchaseOrders> = {}): SamplePurchaseOrders => ({
    demoDate: '2026-12-23',
    liveLlm: false,
    liveTriesPerVisitor: 5,
    purchaseOrders: [
      { number: 'PO-1', supplier: 'Suncrest Spices', currency: 'INR', lines, examples: [{ id: 'a', title: 'Matches', text: 'First example' }, { id: 'b', title: 'Late', text: 'Late example' }] },
      { number: 'PO-2', supplier: 'Threeleaf Labels', currency: 'INR', lines, examples: [{ id: 'c', title: 'Other', text: 'Second example' }] },
    ],
    ...changes,
  });
  const show = async (body = samples()) => {
    answer = () => ({ body });
    open('/try');
    return screen.findByLabelText<HTMLTextAreaElement>('Reply from the supplier');
  };
  const check = () => userEvent.click(screen.getByRole('button', { name: 'Check this reply' }));

  it('starts with an example, the PO in rupees and the date it counts as', async () => {
    const text = await show();
    expect(text.value).toBe('First example');
    expect(screen.getByText('1,000 kg at ₹150.00')).toBeTruthy();
    expect(screen.getByText(/It counts as received on 23 Dec 2026/)).toBeTruthy();
  });

  it('says where the text goes and how often, when a live LLM is connected', async () => {
    await show();
    expect(screen.getByText(/No live LLM is connected here/)).toBeTruthy();
    cleanup();
    await show(samples({ liveLlm: true }));
    expect(screen.queryByText(/No live LLM/)).toBeNull();
    expect(screen.getByText(/Your own text is sent to Groq.* 5 times in 24 hours/)).toBeTruthy();
  });

  it('changes the example with the PO, but never replaces what the visitor wrote', async () => {
    const text = await show();
    await userEvent.click(screen.getByRole('button', { name: 'Late' }));
    expect(text.value).toBe('Late example');
    await userEvent.selectOptions(screen.getByLabelText('Purchase order'), 'PO-2');
    expect(text.value).toBe('Second example');
    await userEvent.type(text, ' changed');
    await userEvent.selectOptions(screen.getByLabelText('Purchase order'), 'PO-1');
    expect(text.value).toBe('Second example changed');
  });

  it('sends the reply once and opens the result, which leads back to the same text', async () => {
    await show();
    const own = message({ isOwnTry: true, text: 'My reply' });
    answer = (path) => ({ body: path === '/api/purchase-orders' ? samples() : own });
    await check();
    await screen.findByRole('heading', { level: 1, name: own.poNumber });
    expect(calls.filter(({ path }) => path === '/api/messages')).toEqual([{ path: '/api/messages', body: { poNumber: 'PO-1', text: 'First example' } }]);
    await userEvent.click(screen.getByRole('link', { name: 'Change this reply and try again' }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>('Reply from the supplier')).value).toBe('My reply');
  });

  it('keeps the text when it is empty or cannot be sent', async () => {
    const text = await show();
    await userEvent.clear(text);
    await check();
    expect(screen.getByRole('alert').textContent).toContain('Write a reply first');
    expect(document.activeElement).toBe(text);
    expect(calls).toHaveLength(1);
    await userEvent.type(text, 'Hello');
    answer = () => new TypeError('network');
    await check();
    expect((await screen.findByRole('alert')).textContent).toContain('could not be reached');
    expect(text.value).toBe('Hello');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Check this reply' }).disabled).toBe(false);
  });

  it('shows the limit message and keeps the text when the live tries are used up', async () => {
    const text = await show(samples({ liveLlm: true }));
    await userEvent.type(text, ' changed');
    answer = () => ({ status: 429, body: { message: 'You have used your 5 live tries for 24 hours. The examples still work.' } });
    await check();
    expect((await screen.findByRole('alert')).textContent).toBe('You have used your 5 live tries for 24 hours. The examples still work.');
    expect(text.value).toBe('First example changed');
  });

  it('says so when there are no sample POs', async () => {
    answer = () => ({ body: samples({ purchaseOrders: [] }) });
    open('/try');
    expect(await screen.findByText('There are no sample purchase orders yet.')).toBeTruthy();
  });
});

describe('Evals', () => {
  const score = (correct: number, total: number) => ({ correct, total });
  const run = (changes: Partial<SetBRun>): SetBRun => ({
    label: 'First run',
    caveat: '',
    isPartial: false,
    runAt: '2026-12-23T10:00:00.000Z',
    models: { extraction: 'reader', safety: 'guard' },
    promptVersions: { extraction: 'extraction-1', safety: 'safety-1' },
    totals: {
      emails: score(13, 20),
      fields: { price: { all: score(34, 34), stated: score(17, 17) } },
      inventedValues: score(0, 164),
      missedLines: 1,
      extraLines: 0,
      assumedUnits: 1,
      confirms: { correct: score(20, 20), tooWide: 0 },
      safety: { caught: score(3, 3), caughtByPatterns: score(3, 3), caughtByLlm: score(3, 3), harmlessWronglyFlagged: score(0, 17), lookalikesWronglyFlagged: score(0, 4) },
      llmFailures: 0,
    },
    failures: [{ id: 'DEV13', title: 'Split delivery', differences: [{ what: 'line 3, uom', expected: 'ROLL', actual: 'not found' }], explanation: 'No unit was given.' }],
    ...changes,
  });
  const evals: Evals = {
    setA: {
      source: 'Heizen',
      comparisonNote: 'These are two ways to do the same task, not a before and after.',
      rules: { score: score(60, 60), byAction: [], runAt: '2026-12-23T10:00:00.000Z', rulesVersion: '1.1.0' },
      llmOnly: {
        score: score(56, 60),
        byAction: [],
        runAt: '2026-12-23T10:00:00.000Z',
        model: 'reader',
        promptVersion: 'baseline-1',
        misses: [{ id: 'PE017', expected: ['EXCEPTION_UOM'], actual: ['EXCEPTION_UOM', 'ESCALATE_BUYER'], explanation: 'The rules do not say.' }],
      },
      safety: { runAt: '2026-12-23T10:00:00.000Z', model: 'guard', rules: score(2, 2), llmOnly: score(2, 2) },
    },
    setB: [{ name: 'Set B dev', about: '20 messy emails.', runs: [run({}), run({ label: 'Second prompt', isPartial: true, caveat: 'Only 12 of the 20 emails.' })] }],
    heldOut: {
      runAt: '2026-12-24T09:40:00.000Z',
      models: { extraction: 'reader', safety: 'guard' },
      promptVersions: { extraction: 'extraction-3', safety: 'safety-1' },
      totals: {
        ...run({}).totals,
        emails: score(10, 12),
        inventedValues: score(0, 18),
        safety: { ...run({}).totals.safety, caught: score(2, 2), harmlessWronglyFlagged: score(0, 10) },
      },
      failures: [{ id: 'H09', explanation: 'It read "motor".' }, { id: 'H10', explanation: 'Too strict.' }],
      limits: ['Only 12 short emails.'],
    },
    knownLimits: ['A misspelt unit.'],
  };

  it('puts the two Set A results side by side with the note, never as an improvement', async () => {
    answer = () => ({ body: evals });
    open('/evals');
    const row = await screen.findByRole('row', { name: 'Orders 60/60 56/60' });
    expect(within(row).getAllByRole('cell')).toHaveLength(2);
    expect(screen.getByText(evals.setA.comparisonNote)).toBeTruthy();
    const page = document.querySelector('main')!.textContent!;
    expect(page).not.toMatch(/improve|better|56\/60 to|\+\d|Set C/i);
    expect(page).toContain('Ask to fix the unit, Send to the buyer');
  });

  it('shows the held-out result as counts, with its failures and limits', async () => {
    answer = () => ({ body: evals });
    open('/evals');
    const section = await screen.findByRole('region', { name: /held-out/ });
    for (const name of ['Emails correct 10/12', 'Values invented by the LLM 0/18', 'Risky emails caught 2/2', 'Harmless emails wrongly flagged 0/10']) {
      expect(within(section).getAllByRole('row', { name }).length).toBeGreaterThan(0);
    }
    for (const part of ['first and only run', 'H09', 'It read "motor".', 'H10', 'Too strict.', 'Only 12 short emails.']) {
      expect(section.textContent).toContain(part);
    }
    expect(section.textContent).not.toMatch(/%|Pending/);
  });

  it('marks a partial run', async () => {
    answer = () => ({ body: evals });
    open('/evals');
    expect(await screen.findAllByText('Partial run')).toHaveLength(1);
    expect(screen.getByText('Only 12 of the 20 emails.')).toBeTruthy();
    expect(screen.getAllByText(/expected “ROLL”, got “not found”/)).toHaveLength(2);
    expect(screen.getByText('A misspelt unit.')).toBeTruthy();
  });
});
