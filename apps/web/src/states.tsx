import { Link, useRevalidator, useRouteError } from 'react-router';
import { ApiError } from './api.ts';
import type { Tone } from './problems.ts';

const TONES: Readonly<Record<Tone, string>> = {
  red: 'bg-red-soft text-red',
  amber: 'bg-amber-soft text-amber',
  plain: 'bg-line/60 text-ink',
};

/** Always words, never colour alone. */
export const Tag = ({ tone, children }: { readonly tone: Tone; readonly children: string }) => (
  <span className={`inline-block rounded px-2 py-0.5 text-sm font-medium whitespace-nowrap ${TONES[tone]}`}>{children}</span>
);

/** The shape of a list or a page that is still on its way. */
export function Loading() {
  return (
    <div role="status">
      <span className="sr-only">Loading</span>
      <div aria-hidden className="animate-pulse space-y-3 motion-reduce:animate-none">
        <div className="h-7 w-40 rounded bg-line" />
        <div className="h-4 w-full max-w-lg rounded bg-line" />
        <div className="space-y-px pt-4">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="h-14 bg-line/60" />
          ))}
        </div>
      </div>
    </div>
  );
}

export function LoadError() {
  const error = useRouteError();
  const { revalidate, state } = useRevalidator();
  const isMissing = error instanceof ApiError && (error.status === 404 || error.status === 400);
  return (
    <div role="alert" className="max-w-xl space-y-3">
      <title>Problem | POGuard</title>
      <h1 className="text-2xl font-semibold">{isMissing ? 'There is no such order' : 'This page could not be loaded'}</h1>
      <p>
        {isMissing
          ? 'The link may be wrong. Emails you tried yourself are deleted after 24 hours, and only you can open them.'
          : error instanceof ApiError
            ? error.message
            : 'Something went wrong in the app. Try again, or reload the page.'}
      </p>
      <div className="flex flex-wrap items-center gap-4">
        {!isMissing && (
          <button type="button" className="button button-primary" disabled={state === 'loading'} onClick={() => void revalidate()}>
            {state === 'loading' ? 'Trying again' : 'Try again'}
          </button>
        )}
        <Link to="/" className="text-link">
          Go to the inbox
        </Link>
      </div>
    </div>
  );
}
