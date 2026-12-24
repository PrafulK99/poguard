import { FILTERS, type Filter, type MessageSummary } from '@poguard/api/contract';
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { api } from '../api.ts';
import { showDate } from '../format.ts';
import { VIEW_LABELS } from '../labels.ts';
import { nextStep, problemsOf, stateOf } from '../problems.ts';
import { Tag } from '../states.tsx';

type View = Filter | 'all';
const VIEWS: readonly View[] = [...FILTERS, 'all'];

const viewIn = (search: URLSearchParams): View => VIEWS.find((view) => view === search.get('view')) ?? 'needs_you';
const linkTo = (view: View) => (view === 'needs_you' ? '/' : `/?view=${view}`);

export async function inboxLoader({ request }: LoaderFunctionArgs) {
  const view = viewIn(new URL(request.url).searchParams);
  return { view, list: await api.messages(view === 'all' ? null : view, request.signal) };
}

export function Inbox() {
  const { view, list } = useLoaderData<typeof inboxLoader>();
  return (
    <>
      <title>Inbox | POGuard</title>
      <h1 className="text-2xl font-semibold">Inbox</h1>
      <p className="mt-1 max-w-[70ch] text-pretty text-muted">
        POGuard compares supplier replies with your purchase orders, accepts the safe ones, and shows you the rest with the reason.
      </p>

      <nav aria-label="Show" className="mt-4 flex gap-x-1 overflow-x-auto border-b border-line">
        {VIEWS.map((name) => (
          <Link
            key={name}
            to={linkTo(name)}
            preventScrollReset
            aria-current={name === view ? 'page' : undefined}
            className="flex min-h-11 items-center gap-x-1.5 border-b-2 border-transparent px-2.5 whitespace-nowrap text-muted -outline-offset-2 hover:text-ink aria-[current=page]:border-accent aria-[current=page]:text-accent-strong"
          >
            {VIEW_LABELS[name]}
            <span className="text-sm tabular-nums">{name === 'all' ? list.total : list.counts[name]}</span>
          </Link>
        ))}
      </nav>

      {list.messages.length === 0 ? (
        <Empty view={view} />
      ) : (
        <>
          <div aria-hidden className={`${COLUMNS} hidden border-b border-line py-2 text-sm text-muted md:grid`}>
            <span>Order</span>
            <span>Problem</span>
            <span>Next step</span>
            <span>Status</span>
          </div>
          <ul>
            {list.messages.map((message) => (
              <Row key={message.id} message={message} />
            ))}
          </ul>
        </>
      )}
      <p className="mt-4 text-sm text-muted">Today is {showDate(list.demoDate)} in this demo.</p>
    </>
  );
}

const COLUMNS = 'md:grid-cols-[12rem_minmax(0,1fr)_13rem_8rem] md:gap-x-4 md:px-3';

function Row({ message }: { readonly message: MessageSummary }) {
  const state = stateOf(message);
  const problems = problemsOf(message);
  const isByReference = message.lines.some(({ acceptedByPoReference }) => acceptedByPoReference);
  const [first = isByReference ? 'None, confirmed as per PO' : 'None, everything is within the rules', ...others] = problems;
  return (
    <li
      className={`${COLUMNS} relative grid gap-y-1 border-b border-line py-2.5 hover:bg-surface has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-accent md:items-center md:py-1.5`}
    >
      <div className="flex items-start justify-between gap-x-3 md:block">
        <div>
          <Link to={`/orders/${message.id}`} className="font-semibold outline-none after:absolute after:inset-0">
            {message.poNumber}
          </Link>
          <p className="text-sm text-muted">
            {message.supplier}
            {message.isOwnTry && ' (your try)'}
          </p>
        </div>
        <span className="md:hidden">
          <Tag tone={state.tone}>{state.label}</Tag>
        </span>
      </div>
      <p>
        <span className={problems.length > 0 ? 'font-medium' : 'text-muted'}>{first}</span>
        {others.length > 0 && (
          <span className="block text-sm text-muted">
            {others.length === 1 ? others[0] : `${others.length} more problems`}
          </span>
        )}
      </p>
      <p className="max-md:text-sm max-md:text-muted">
        <span className="md:sr-only">Next: </span>
        {nextStep(message)}
      </p>
      <span className="hidden md:block">
        <Tag tone={state.tone}>{state.label}</Tag>
      </span>
    </li>
  );
}

const EMPTY: Readonly<Record<View, string>> = {
  needs_you: 'Nothing needs you. Every reply is accepted or decided.',
  accepted: 'No accepted replies are waiting here.',
  accepted_by_po_reference: 'No line was accepted because the supplier wrote “as per PO”.',
  done: 'You have not decided any order yet. Open one from “Needs you” to start.',
  all: 'There are no supplier replies yet.',
};

const Empty = ({ view }: { readonly view: View }) => (
  <div className="space-y-2 py-10">
    <p>{EMPTY[view]}</p>
    {view !== 'all' && (
      <Link to={linkTo(view === 'needs_you' ? 'all' : 'needs_you')} className="text-link">
        {view === 'needs_you' ? 'Show all replies' : 'Show what needs you'}
      </Link>
    )}
  </div>
);
