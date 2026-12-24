import type { SamplePurchaseOrders } from '@poguard/api/contract';
import { useRef, useState, type FormEvent } from 'react';
import { useLoaderData, useNavigate, type LoaderFunctionArgs } from 'react-router';
import { api, ApiError } from '../api.ts';
import { showDate, showNumber, showPrice, showQuantity } from '../format.ts';

const MAX_TEXT = 4_000;
type SampleOrder = SamplePurchaseOrders['purchaseOrders'][number];

/** "?from=" brings an earlier try back, so it can be changed and sent again. */
export async function tryLoader({ request }: LoaderFunctionArgs) {
  const from = new URL(request.url).searchParams.get('from');
  const [samples, earlier] = await Promise.all([
    api.purchaseOrders(request.signal),
    from === null ? null : api.message(from, request.signal),
  ]);
  return { samples, from, start: earlier && { poNumber: earlier.poNumber, text: earlier.text } };
}

export function TryPage() {
  const { samples, from, start } = useLoaderData<typeof tryLoader>();
  const [first] = samples.purchaseOrders;
  return (
    <>
      <title>Try your own | POGuard</title>
      <h1 className="text-2xl font-semibold">Try your own</h1>
      <p className="mt-1 max-w-[70ch] text-pretty text-muted">
        Choose a purchase order, write what the supplier might reply, and see what POGuard decides.
      </p>
      {first === undefined ? (
        <p className="py-10">There are no sample purchase orders yet.</p>
      ) : (
        <TryForm key={from} samples={samples} start={start ?? { poNumber: first.number, text: first.examples[0]?.text ?? '' }} />
      )}
    </>
  );
}

function TryForm({
  samples: { purchaseOrders, liveLlm, liveTriesPerVisitor, demoDate },
  start,
}: {
  readonly samples: SamplePurchaseOrders;
  readonly start: { readonly poNumber: string; readonly text: string };
}) {
  const navigate = useNavigate();
  const [poNumber, setPoNumber] = useState(start.poNumber);
  const [text, setText] = useState(start.text);
  const [problem, setProblem] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const order = purchaseOrders.find(({ number }) => number === poNumber);
  const isExample = purchaseOrders.some(({ examples }) => examples.some((example) => example.text === text));

  function choose(number: string) {
    setPoNumber(number);
    // What the visitor wrote is never replaced.
    if (isExample || text.trim() === '') setText(purchaseOrders.find((other) => other.number === number)?.examples[0]?.text ?? '');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (isSending) return;
    if (text.trim() === '') {
      setProblem('Write a reply first, or choose an example.');
      field.current?.focus();
      return;
    }
    setProblem(null);
    setIsSending(true);
    try {
      const { id } = await api.submit({ poNumber, text });
      await navigate(`/orders/${id}`);
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : 'The reply could not be checked. Try again.');
      setIsSending(false);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="mt-5 grid gap-5 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start">
      <div className="border border-line bg-surface px-3 py-3 sm:px-4">
        <label htmlFor="po" className="font-semibold">
          Purchase order
        </label>
        <select id="po" value={poNumber} onChange={(event) => choose(event.target.value)} className="input mt-1 block min-h-11 cursor-pointer">
          {purchaseOrders.map(({ number, supplier }) => (
            <option key={number} value={number}>
              {number}, {supplier}
            </option>
          ))}
        </select>
        {order && <OrderLines order={order} />}
      </div>

      <div>
        <label htmlFor="text" className="font-semibold">
          Reply from the supplier
        </label>
        <p id="text-limit" className="mt-1 max-w-[65ch] text-pretty">
          {liveLlm
            ? `Your own text is sent to Groq, an outside AI service, to be read. You can do that ${liveTriesPerVisitor} times in 24 hours. The examples use stored answers and always work.`
            : 'No live LLM is connected here, so POGuard can read only the examples, exactly as written. Any other text goes to review.'}
        </p>
        {order && order.examples.length > 0 && (
          <div role="group" aria-label={`Examples for ${poNumber}`} className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted">{order.examples.length === 1 ? 'Example:' : 'Examples:'}</span>
            {order.examples.map((example) => (
              <button
                key={example.id}
                type="button"
                aria-pressed={example.text === text}
                onClick={() => setText(example.text)}
                className="button px-3 text-sm aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-strong"
              >
                {example.title}
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={field}
          id="text"
          rows={9}
          maxLength={MAX_TEXT}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-invalid={problem !== null && text.trim() === ''}
          aria-describedby="text-limit text-help"
          className="input mt-2 block field-sizing-content min-h-56 leading-relaxed"
        />
        <p id="text-help" className="mt-1 text-sm text-muted">
          {showNumber(String(text.length))} of {showNumber(String(MAX_TEXT))} characters. It counts as received on {showDate(demoDate)}.
        </p>

        {problem && (
          <p role="alert" className="mt-3 rounded bg-red-soft px-3 py-2 text-red">
            {problem}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="submit" className="button button-primary" disabled={isSending}>
            {isSending ? 'Checking' : 'Check this reply'}
          </button>
          <p role="status" className="text-sm text-muted">
            {isSending ? `Reading the reply. This can take ${liveLlm && !isExample ? 'up to 20' : 'a few'} seconds.` : ''}
          </p>
        </div>
        <p className="mt-4 max-w-[65ch] text-sm text-pretty text-muted">
          Use made-up details only. Other visitors cannot see your tries, and they are deleted after 24 hours.
        </p>
      </div>
    </form>
  );
}

const OrderLines = ({ order: { lines, currency } }: { readonly order: SampleOrder }) => (
  <ul className="mt-3 divide-y divide-line border-t border-line">
    {lines.map(({ lineNo, item, quantity, unit, unitPrice, needDate }) => (
      <li key={lineNo} className="py-2">
        <p className="font-medium">
          Line {lineNo}: {item}
        </p>
        <p className="tabular-nums">
          {showQuantity(quantity, unit)} at {showPrice(unitPrice, currency)}
        </p>
        <p className="text-sm text-muted">Needed by {showDate(needDate)}</p>
      </li>
    ))}
  </ul>
);
