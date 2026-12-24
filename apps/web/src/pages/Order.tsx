import type { MessageDetail } from '@poguard/api/contract';
import type { EmailReasonCode } from '@poguard/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { api } from '../api.ts';
import { showDate, showMoment } from '../format.ts';
import { EMAIL_REASON_LABELS, LIVE_PROBLEM_LABELS, SAFETY_LABELS } from '../labels.ts';
import { Decision, SavedDecision } from '../order/Decision.tsx';
import { EmailText } from '../order/EmailText.tsx';
import { LineCard, type Look } from '../order/LineCard.tsx';
import { valueRows } from '../order/line-values.ts';
import { problemsOf, stateOf } from '../problems.ts';
import { Tag } from '../states.tsx';

export const orderLoader = ({ params, request }: LoaderFunctionArgs) => api.message(params['id'] ?? '', request.signal);

export function OrderPage() {
  const message = useLoaderData<typeof orderLoader>();
  return (
    <>
      <title>{`${message.poNumber} | POGuard`}</title>
      <p className="flex flex-wrap gap-x-4 text-sm">
        <Link to="/" className="text-link inline-flex min-h-8 items-center">
          Back to the inbox
        </Link>
        {message.isOwnTry && (
          <Link to={`/try?from=${message.id}`} className="text-link inline-flex min-h-8 items-center">
            Change this reply and try again
          </Link>
        )}
      </p>
      {/* The key drops what was typed for another order. */}
      <Order key={message.id} message={message} />
    </>
  );
}

const NO_QUOTES: readonly string[] = [];

/** Everything about one reply. "Try your own" opens its result here too. */
function Order({ message }: { readonly message: MessageDetail }) {
  // Kept apart, so moving the mouse away does not hide what was tapped or reached by keyboard.
  const [hovered, setHovered] = useState<Look | null>(null);
  const [focused, setFocused] = useState<Look | null>(null);
  const look = hovered ?? focused;
  const [isJustSaved, setIsJustSaved] = useState(false);
  const quotes = useMemo(() => allQuotes(message), [message]);
  const state = stateOf(message);

  // An email taller than the window scrolls inside its own box, so the words may be out of sight there.
  const email = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = email.current;
    const mark = box?.querySelector<HTMLElement>('mark[data-active]');
    if (!box || !mark || box.scrollHeight <= box.clientHeight) return;
    const [outer, inner] = [box.getBoundingClientRect(), mark.getBoundingClientRect()];
    if (inner.top < outer.top || inner.bottom > outer.bottom) box.scrollTop += inner.top - outer.top - box.clientHeight / 3;
  }, [look]);

  return (
    <>
      <header className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-2xl font-semibold">{message.poNumber}</h1>
        <Tag tone={state.tone}>{state.label}</Tag>
        <p className="w-full text-muted">
          {message.supplier}, {message.isOwnTry ? 'your own try, counted as received' : 'reply received'} on {showDate(message.receivedAt)}
        </p>
      </header>

      <Problems message={message} />

      <div className="mt-5 grid gap-5 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start">
        <section
          ref={email}
          aria-labelledby="email"
          // Reachable by keyboard, because a long email scrolls.
          tabIndex={0}
          className="border border-line bg-surface px-3 py-2.5 sm:px-4 md:sticky md:top-4 md:max-h-[calc(100dvh-2rem)] md:overflow-y-auto"
        >
          <h2 id="email" className="mb-2 text-sm text-muted">
            Email from the supplier
          </h2>
          <EmailText text={message.text} quotes={quotes} safetyQuotes={message.safetyQuotes} active={look?.quotes ?? NO_QUOTES} />
          {quotes.length > 0 && <p className="mt-3 text-sm text-muted">Point at or tap an underlined value to see where it is in the email.</p>}
        </section>
        <div className="space-y-5">
          {message.lines.map((line) => (
            <LineCard
              key={line.lineNo}
              line={line}
              message={message}
              active={look?.key ?? null}
              onHover={setHovered}
              onFocus={setFocused}
            />
          ))}
          <div className="border-t border-line pt-5">
            {message.review ? (
              <SavedDecision message={message} review={message.review} isNew={isJustSaved} />
            ) : (
              <Decision message={message} onSaved={() => setIsJustSaved(true)} />
            )}
          </div>
          <HowDecided message={message} />
        </div>
      </div>
    </>
  );
}

const allQuotes = (message: MessageDetail) => [
  ...new Set(
    message.lines.flatMap((line) => {
      const ordered = message.po.lines.find(({ lineNo }) => lineNo === line.lineNo);
      return ordered ? valueRows(line, ordered, message.po.currency).flatMap((row) => row.confirmed.flatMap((shown) => shown.quotes)) : [];
    }),
  ),
];

/** What is wrong with the email as a whole. Problems of one line are shown on that line. */
function Problems({ message }: { readonly message: MessageDetail }) {
  const isWholeEmail = message.reasons.length > 0 || !message.finished;
  const problems = isWholeEmail ? [] : problemsOf(message);
  const { liveProblem } = message;
  // One message says why the LLM did not answer, instead of one for each thing it did not do.
  const has = (reason: EmailReasonCode) => message.reasons.some(({ code }) => code === reason);
  const missing = has('EXTRACTION_FAILED') ? 'EXTRACTION_FAILED' : 'SAFETY_CHECK_FAILED';
  const reasons = message.reasons.filter(({ code }) =>
    code === 'SAFETY_FLAG' ? message.safetyActions.length === 0 : liveProblem === null || (code !== 'EXTRACTION_FAILED' && code !== 'SAFETY_CHECK_FAILED'),
  );
  return (
    <div className="mt-3 space-y-2 empty:hidden">
      {problems.length > 0 && (
        <ul className="font-semibold">
          {/* Two lines can have the same problem, so the text cannot be the key. */}
          {problems.map((problem, index) => (
            <li key={index}>{problem}</li>
          ))}
        </ul>
      )}
      {message.safetyActions.map((action) => (
        <Notice key={action} tone="red" title={SAFETY_LABELS[action].problem}>
          {SAFETY_LABELS[action].advice}
        </Notice>
      ))}
      {!message.finished && (
        <Notice tone="amber" title="Processing stopped before a decision">
          Nothing was checked. Read the email yourself and choose what to do.
        </Notice>
      )}
      {liveProblem && (
        <Notice tone="amber" title={EMAIL_REASON_LABELS[missing]}>
          {`${LIVE_PROBLEM_LABELS[liveProblem]} Read this email yourself. ${
            has('SAFETY_CHECK_FAILED') ? 'POGuard looked only for the safety problems that code can find.' : 'The safety check did finish.'
          }`}
        </Notice>
      )}
      {reasons.map(({ code, message: text }) => (
        <Notice key={code} tone="amber" title={EMAIL_REASON_LABELS[code]}>
          {text}
        </Notice>
      ))}
      {message.hasLaterReply && (
        <Notice tone="amber" title="A later reply has arrived for this PO">
          Read it before you decide.
        </Notice>
      )}
      {message.notes.map(({ code, message: text }) => (
        <p key={code} className="text-muted">
          {text}
        </p>
      ))}
    </div>
  );
}

const NOTICE = { red: 'bg-red-soft text-red', amber: 'bg-amber-soft text-amber' } as const;

const Notice = ({ tone, title, children }: { readonly tone: 'red' | 'amber'; readonly title: string; readonly children: string }) => (
  <div className={`rounded px-3 py-2 ${NOTICE[tone]}`}>
    <p className="font-semibold">{title}</p>
    <p className="max-w-[80ch] text-pretty text-ink">{children}</p>
  </div>
);

function HowDecided({ message: { log, reasons } }: { readonly message: MessageDetail }) {
  if (log === null) return null;
  const isStored = log.llmProvider === 'fake';
  const isSafetyReadMissing = reasons.some(({ code }) => code === 'SAFETY_CHECK_FAILED');
  const items = [
    ['Decided on', showMoment(log.decidedAt)],
    ['Decided by', `Code, with rules version ${log.rulesVersion}. The LLM only reads the email.`],
    [
      'Email read by',
      log.extraction.status !== 'ok'
        ? 'Nothing. No usable answer from an LLM.'
        : isStored
          ? 'A stored sample answer, not a live LLM'
          : `${log.extraction.model}, prompt ${log.extraction.promptVersion}`,
    ],
    ['Safety check', isSafetyReadMissing ? 'Code patterns only' : isStored ? 'Code patterns, and a stored sample answer' : `Code patterns, and ${log.safety.model}, prompt ${log.safety.promptVersion}`],
  ];
  return (
    <details className="border-t border-line pt-3 text-sm">
      <summary className="min-h-8 cursor-pointer text-muted hover:text-ink">How this was decided</summary>
      <dl className="mt-2 space-y-1">
        {items.map(([title, text]) => (
          <div key={title} className="sm:flex sm:gap-x-3">
            <dt className="shrink-0 text-muted sm:w-32">{title}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
