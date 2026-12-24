import type { MessageDetail, Review, ReviewRequest } from '@poguard/api/contract';
import type { OrderAction } from '@poguard/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRevalidator } from 'react-router';
import { api, ApiError } from '../api.ts';
import { showMoment } from '../format.ts';
import { ACTION_LABELS } from '../labels.ts';
import { decidedActions, draftFor, type Choices } from './draft.ts';

const ACTIONS = Object.keys(ACTION_LABELS) as OrderAction[];
const MAX_REPLY = 4_000;

/** The button says what it does. "Approve" is only for an order that is accepted. */
function suggestionOf(message: MessageDetail): string {
  if (message.status === 'ACCEPTED') return 'Approve';
  const labels = ACTIONS.filter((action) => action !== 'ACCEPT' && message.lines.some(({ actions }) => actions.includes(action))).map(
    (action, index) => (index === 0 ? ACTION_LABELS[action] : ACTION_LABELS[action].toLowerCase()),
  );
  return new Intl.ListFormat('en-GB').format(labels) || 'Save decision';
}

/** The API checks all of this again. An order that needs review can never be saved as it is. */
export function Decision({ message, onSaved }: { readonly message: MessageDetail; readonly onSaved: () => void }) {
  const { revalidate } = useRevalidator();
  const hasSuggestion = message.finished && message.status !== 'NEEDS_REVIEW';
  const [isChanging, setIsChanging] = useState(!hasSuggestion);
  const [choices, setChoices] = useState<Choices>(() => decidedActions(message));
  const [reason, setReason] = useState('');
  /** Null while the reply still follows the template. */
  const [ownReply, setOwnReply] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [wasChecked, setWasChecked] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const openLines = message.po.lines.filter(({ lineNo }) => (choices.get(lineNo) ?? []).length === 0);
  const template = draftFor(message, isChanging ? choices : decidedActions(message));
  const reply = ownReply ?? template;
  const isReasonMissing = wasChecked && isChanging && reason.trim() === '';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (isSaving) return;
    if (isChanging && (openLines.length > 0 || reason.trim() === '')) {
      setWasChecked(true);
      const first = openLines[0] ? `[data-line="${openLines[0].lineNo}"] input` : '[name="reason"]';
      form.current?.querySelector<HTMLElement>(first)?.focus();
      return;
    }
    const request: ReviewRequest = isChanging
      ? { kind: 'OVERRIDE', reason, reply, lines: [...choices].map(([lineNo, actions]) => ({ lineNo, actions })) }
      : { kind: 'APPROVE', reply };
    setIsSaving(true);
    setFailure(null);
    try {
      await api.review(message.id, request);
      onSaved();
      await revalidate();
    } catch (error) {
      setFailure(error instanceof ApiError ? error : new ApiError(0, 'Your decision could not be saved. Try again.'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form ref={form} noValidate onSubmit={(event) => void submit(event)} aria-labelledby="decision" className="space-y-4">
      <h2 id="decision" className="text-lg font-semibold">
        Your decision
      </h2>

      {isChanging && (
        <div className="space-y-3">
          <p className="max-w-[65ch] text-pretty">
            {hasSuggestion ? 'Choose what should happen with each line.' : 'This order needs a person. Choose what should happen with each line.'}
          </p>
          {message.po.lines.map(({ lineNo, item }) => (
            <LineChoice
              key={lineNo}
              lineNo={lineNo}
              item={item}
              chosen={choices.get(lineNo) ?? []}
              isMissing={wasChecked && openLines.some((line) => line.lineNo === lineNo)}
              onChange={(actions) => setChoices(new Map(choices).set(lineNo, actions))}
            />
          ))}
          <div>
            <label htmlFor="reason" className="font-medium">
              Reason
            </label>
            <textarea
              id="reason"
              name="reason"
              rows={2}
              maxLength={1_000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              aria-invalid={isReasonMissing}
              aria-describedby="reason-help"
              className="input mt-1 block"
            />
            <p id="reason-help" className={`mt-1 min-h-lh text-sm ${isReasonMissing ? 'text-red' : 'text-muted'}`}>
              {isReasonMissing ? 'Give a reason for your decision.' : 'Saved with your decision.'}
            </p>
          </div>
        </div>
      )}

      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <label htmlFor="reply" className="font-medium">
            Draft reply to the supplier
          </label>
          {ownReply !== null && ownReply !== template && (
            <button type="button" className="text-link min-h-8 cursor-pointer text-sm" onClick={() => setOwnReply(null)}>
              Undo my edits
            </button>
          )}
        </div>
        <textarea
          id="reply"
          name="reply"
          rows={9}
          maxLength={MAX_REPLY}
          value={reply}
          onChange={(event) => setOwnReply(event.target.value)}
          aria-describedby="reply-help"
          className="input mt-1 block field-sizing-content min-h-40 leading-relaxed"
        />
        <p id="reply-help" className="mt-1 text-sm text-muted">
          You can edit it. No email is sent. The reply is only saved with your decision.
        </p>
      </div>

      {failure && (
        <div role="alert" className="rounded bg-red-soft px-3 py-2 text-red">
          {failure.message}{' '}
          {failure.status === 409 && (
            <button type="button" className="cursor-pointer underline underline-offset-4" onClick={() => void revalidate()}>
              Show that decision
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="button button-primary" disabled={isSaving}>
          {isSaving ? 'Saving' : isChanging ? 'Save decision' : suggestionOf(message)}
        </button>
        {hasSuggestion && (
          <button
            type="button"
            className="button"
            disabled={isSaving}
            onClick={() => {
              setIsChanging(!isChanging);
              setChoices(decidedActions(message));
              setWasChecked(false);
            }}
          >
            {isChanging ? 'Keep the suggestion' : 'Change decision'}
          </button>
        )}
        <p className="text-sm text-muted">You can decide each order once.</p>
      </div>
    </form>
  );
}

function LineChoice({
  lineNo,
  item,
  chosen,
  isMissing,
  onChange,
}: {
  readonly lineNo: number;
  readonly item: string;
  readonly chosen: readonly OrderAction[];
  readonly isMissing: boolean;
  readonly onChange: (actions: OrderAction[]) => void;
}) {
  const problem = `line-${lineNo}-problem`;
  /** Accept stands alone. Choosing it clears the others, and the other way round. */
  const toggle = (action: OrderAction) => {
    if (chosen.includes(action)) onChange(chosen.filter((other) => other !== action));
    else onChange(action === 'ACCEPT' ? ['ACCEPT'] : [...chosen.filter((other) => other !== 'ACCEPT'), action]);
  };
  return (
    <fieldset data-line={lineNo} aria-describedby={isMissing ? problem : undefined}>
      <legend className="font-medium">
        Line {lineNo}: {item}
      </legend>
      <div className="flex flex-wrap gap-x-4">
        {ACTIONS.map((action) => (
          <label key={action} className="flex min-h-8 cursor-pointer items-center gap-x-2 pointer-coarse:min-h-11">
            <input
              type="checkbox"
              name={`line-${lineNo}`}
              checked={chosen.includes(action)}
              onChange={() => toggle(action)}
              className="size-4 shrink-0 accent-accent"
            />
            {ACTION_LABELS[action]}
          </label>
        ))}
      </div>
      {isMissing && (
        <p id={problem} className="text-sm text-red">
          Choose at least one action for this line.
        </p>
      )}
    </fieldset>
  );
}

/** What the visitor decided. It cannot be changed. */
export function SavedDecision({
  message,
  review,
  isNew,
}: {
  readonly message: MessageDetail;
  readonly review: Review;
  /** Saved just now, so the focus moves here from the button that is gone. */
  readonly isNew: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (isNew) heading.current?.focus();
  }, [isNew]);
  return (
    <section aria-labelledby="decision" className="space-y-3">
      <h2 ref={heading} id="decision" tabIndex={-1} className="text-lg font-semibold">
        {review.kind === 'OVERRIDE' ? 'You changed the decision' : message.status === 'ACCEPTED' ? 'You approved the order' : 'You kept the suggestion'}
      </h2>
      <p className="text-muted">Saved on {showMoment(review.createdAt)}. No email was sent.</p>
      <dl className="space-y-1.5">
        {review.outcome.map(({ lineNo, actions }) => (
          <div key={lineNo} className="sm:flex sm:gap-x-3">
            <dt className="text-muted sm:w-48">
              Line {lineNo}: {message.po.lines.find((line) => line.lineNo === lineNo)?.item}
            </dt>
            <dd>{actions.map((action) => ACTION_LABELS[action]).join(', ')}</dd>
          </div>
        ))}
        {review.reason !== null && (
          <div className="sm:flex sm:gap-x-3">
            <dt className="text-muted sm:w-48">Reason</dt>
            <dd className="min-w-0 wrap-anywhere whitespace-pre-wrap">{review.reason}</dd>
          </div>
        )}
      </dl>
      {review.reply !== null && (
        <div>
          <h3 className="font-medium">Saved reply</h3>
          <p className="mt-1 max-w-[65ch] border border-line bg-surface px-3 py-2 leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {review.reply}
          </p>
        </div>
      )}
    </section>
  );
}
