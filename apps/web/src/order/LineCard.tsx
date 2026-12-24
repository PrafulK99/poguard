import type { MessageDetail } from '@poguard/api/contract';
import type { LineDecision } from '@poguard/core';
import { withUnitNames } from '@poguard/core/unit-names';
import { useId, type ReactNode } from 'react';
import { LINE_REASON_LABELS, NEEDED_LABELS, RULE_LABELS } from '../labels.ts';
import { Tag } from '../states.tsx';
import { valueRows, type Shown, type ValueRow } from './line-values.ts';

/** The value being looked at, and the words it came from. */
export interface Look {
  readonly key: string;
  readonly quotes: readonly string[];
}

interface Props {
  readonly line: LineDecision;
  readonly message: MessageDetail;
  readonly active: string | null;
  readonly onHover: (look: Look | null) => void;
  readonly onFocus: (look: Look | null) => void;
}

export function LineCard({ line, message, active, onHover, onFocus }: Props) {
  const heading = useId();
  const ordered = message.po.lines.find(({ lineNo }) => lineNo === line.lineNo);
  if (ordered === undefined) return null;
  const isOrderAccepted = message.finished && message.status === 'ACCEPTED';
  const isAccepted = line.status === 'ACCEPTED';
  const actions = line.actions.filter((action) => action !== 'ACCEPT');

  return (
    <section aria-labelledby={heading} className="border border-line bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-3 py-2 sm:px-4">
        <h2 id={heading} className="font-semibold">
          Line {line.lineNo}: {line.item}
        </h2>
        <span className="flex flex-wrap gap-1.5">
          {actions.map((action) => (
            <Tag key={action} tone={action === 'DISPUTE_PRICE' ? 'red' : 'amber'}>
              {NEEDED_LABELS[action]}
            </Tag>
          ))}
          {line.status === 'NEEDS_REVIEW' && <Tag tone="amber">Needs review</Tag>}
          {/* "Accepted" is only for a whole accepted order. */}
          {isAccepted && <Tag tone="plain">{isOrderAccepted ? 'Accepted' : 'No problem found'}</Tag>}
          {line.acceptedByPoReference && <Tag tone="plain">By PO reference</Tag>}
        </span>
      </header>

      <table className="w-full table-fixed text-left">
        <thead className="text-sm text-muted">
          <tr className="border-b border-line">
            <th scope="col" className="w-[26%] px-3 py-1 font-normal sm:px-4">
              <span className="sr-only">Value</span>
            </th>
            <th scope="col" className="w-[32%] py-1 pr-3 font-normal">
              Ordered
            </th>
            <th scope="col" className="px-3 py-1 font-normal">
              Confirmed
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {valueRows(line, ordered, message.po.currency).map((row) => (
            <Row key={row.label} row={row} id={`${line.lineNo} ${row.label}`} active={active} onHover={onHover} onFocus={onFocus} />
          ))}
        </tbody>
      </table>

      <Reasons line={line} isAccepted={isAccepted} />
    </section>
  );
}

const PROBLEM_CELL = { red: 'bg-red-soft', amber: 'bg-amber-soft' } as const;
const PROBLEM_TEXT = { red: 'text-red', amber: 'text-amber' } as const;

function Row({ row, id, active, onHover, onFocus }: { readonly row: ValueRow; readonly id: string } & Pick<Props, 'active' | 'onHover' | 'onFocus'>) {
  return (
    <tr className="border-b border-line align-baseline">
      <th scope="row" className="px-3 py-1.5 font-normal text-muted sm:px-4 pointer-coarse:py-2.5">
        {row.label}
      </th>
      <td className="py-1.5 pr-3 pointer-coarse:py-2.5">{row.ordered}</td>
      <td className={`p-0 ${row.problem ? PROBLEM_CELL[row.problem] : ''}`}>
        {row.confirmed.map((shown, index) => (
          <Value
            key={index}
            shown={shown}
            problem={row.problem}
            look={{ key: `${id} ${index}`, quotes: shown.quotes }}
            isActive={active === `${id} ${index}`}
            onHover={onHover}
            onFocus={onFocus}
          />
        ))}
      </td>
    </tr>
  );
}

function Value({
  shown,
  problem,
  look,
  isActive,
  onHover,
  onFocus,
}: {
  readonly shown: Shown;
  readonly problem: ValueRow['problem'];
  readonly look: Look;
  readonly isActive: boolean;
} & Pick<Props, 'onHover' | 'onFocus'>) {
  const hint = useId();
  const body = (
    <>
      <span className={`${problem ? `font-semibold ${PROBLEM_TEXT[problem]}` : ''} ${shown.quotes.length > 0 ? 'underline decoration-accent decoration-dotted underline-offset-4' : ''}`}>
        {shown.text}
      </span>
      {shown.change !== '' && <span className={`text-sm ${problem ? PROBLEM_TEXT[problem] : 'text-muted'}`}>{shown.change}</span>}
      {shown.origin && <span className="text-sm text-muted">{shown.origin}</span>}
    </>
  );
  const layout = 'flex flex-wrap items-baseline gap-x-2 px-3 py-1.5 pointer-coarse:py-2.5';
  if (shown.quotes.length === 0) return <div className={layout}>{body}</div>;
  return (
    <>
      <button
        type="button"
        aria-describedby={hint}
        // A tap also sends false mouse events. Only a real mouse hovers.
        onPointerEnter={(event) => event.pointerType === 'mouse' && onHover(look)}
        onPointerLeave={(event) => event.pointerType === 'mouse' && onHover(null)}
        onFocus={() => onFocus(look)}
        onBlur={() => onFocus(null)}
        // Safari does not focus a button on tap.
        onClick={(event) => event.currentTarget.focus()}
        className={`${layout} w-full cursor-pointer text-left -outline-offset-2 ${isActive ? 'bg-accent-soft' : ''}`}
      >
        {body}
      </button>
      {/* The email is out of sight on a phone, so the words are shown here too. */}
      <span id={hint} className={isActive ? 'block bg-accent-soft px-3 pb-2 text-sm text-accent-strong md:sr-only' : 'sr-only'}>
        In the email: {shown.quotes.map((quote) => `“${quote}”`).join(', ')}
      </span>
    </>
  );
}

/** Why the line got its result. "Within the rules" is left out unless the line is accepted, because it would mislead. */
function Reasons({ line, isAccepted }: { readonly line: LineDecision; readonly isAccepted: boolean }) {
  const isClean = line.reasons.length === 1 && line.engineActions?.length === 1 && line.engineActions[0] === 'ACCEPT';
  const items: { readonly title: string; readonly text: ReactNode }[] = [
    ...line.reasons.map(({ code, message }) =>
      code === 'EMAIL_NEEDS_REVIEW' && isClean
        ? { title: 'This line', text: 'It is within the rules, but the email as a whole needs review.' }
        : { title: LINE_REASON_LABELS[code], text: withUnitNames(message) },
    ),
    ...line.findings
      .filter(({ ruleId }) => ruleId !== 'R9_WITHIN_RULES' || isAccepted)
      .map(({ ruleId, reason }) => ({ title: `Rule: ${RULE_LABELS[ruleId]}`, text: withUnitNames(reason) })),
    ...line.notes.map(({ message }) => ({ title: 'Note', text: withUnitNames(message) })),
    ...(line.copiedFields.length > 0
      ? [
          {
            title: 'As per PO',
            text: 'The supplier confirmed this line by referring to the PO. Values marked “From PO” were copied from it, not stated in the email.',
          },
        ]
      : []),
  ];
  if (items.length === 0) return null;
  return (
    <dl className="space-y-1 px-3 py-2 sm:px-0">
      {items.map(({ title, text }, index) => (
        <div key={index} className="sm:grid sm:grid-cols-[26%_minmax(0,1fr)]">
          <dt className="text-muted sm:pr-3 sm:pl-4">{title}</dt>
          <dd className="text-pretty sm:pr-4">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
