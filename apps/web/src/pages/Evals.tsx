import type { ActionScore, Evals, HeldOut, Score, SetBRun } from '@poguard/api/contract';
import type { ReactNode } from 'react';
import { useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { api } from '../api.ts';
import { showDate } from '../format.ts';
import { evalActionLabel, FIELD_LABELS } from '../labels.ts';
import { Tag } from '../states.tsx';

export const evalsLoader = ({ request }: LoaderFunctionArgs) => api.evals(request.signal);

export function EvalsPage() {
  const { setA, setB, heldOut, knownLimits } = useLoaderData<typeof evalsLoader>();
  return (
    <>
      <title>Evals | POGuard</title>
      <h1 className="text-2xl font-semibold">Evals</h1>
      <p className="mt-1 max-w-[70ch] text-pretty text-muted">
        How well POGuard decides and how well it reads emails. Each set measures something different, so there is no combined score.
      </p>

      <div className="mt-6 max-w-4xl space-y-9">
        <Deciding setA={setA} />
        <Section title="Reading messy emails: Set B">
          <p className="max-w-[70ch] text-pretty">
            An email counts as correct only when every value in it was read correctly. These emails were used while building, so none of
            these scores is for unseen emails.
          </p>
          {setB.map(({ name, about, runs }) => (
            <section key={name} aria-label={name} className="pt-2">
              <h3 className="font-semibold">{name}</h3>
              <p className="max-w-[70ch] text-pretty text-muted">{about}</p>
              <ul className="mt-2 border-t border-line">
                {runs.map((run) => (
                  <Run key={run.label} run={run} />
                ))}
              </ul>
            </section>
          ))}
        </Section>
        <Unseen heldOut={heldOut} />
        <Section title="Known limits">
          <p className="max-w-[70ch] text-pretty">
            Found before the held-out run and not fixed. Each needs the LLM to read an email wrongly in a way that code does not catch, and
            could then lead to a wrong accept. None has happened with the current code in the 26 dev and dev-extra emails.
          </p>
          <ul className="max-w-[75ch] list-disc space-y-1.5 pl-5 text-pretty">
            {knownLimits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}

const Section = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <section aria-label={title} className="space-y-3">
    <h2 className="text-lg font-semibold">{title}</h2>
    {children}
  </section>
);

const show = ({ correct, total }: Score) => `${correct}/${total}`;

/** Two ways to do the same task, side by side. Never as a before and after. */
function Deciding({ setA: { source, comparisonNote, rules, llmOnly, safety } }: { readonly setA: Evals['setA'] }) {
  return (
    <Section title="Deciding what to do: Set A">
      <p className="max-w-[70ch] text-pretty">
        60 orders whose values are already structured, so this tests the decision and not the reading. A case counts as correct only when
        every action is right. The 2 safety emails are scored on their own.
      </p>
      <Table
        caption="Set A scores, side by side"
        head={['', 'POGuard, rules in code', 'LLM only, no rules in code']}
        rows={[
          ['Orders', show(rules.score), show(llmOnly.score)],
          ['Safety emails', show(safety.rules), show(safety.llmOnly)],
        ]}
        isLarge
      />
      <p className="max-w-[75ch] border-l-2 border-accent pl-3 text-pretty">{comparisonNote}</p>
      <div>
        <More title={`The ${llmOnly.misses.length} cases the LLM missed`}>
          <ul className="space-y-3">
            {llmOnly.misses.map(({ id, expected, actual, explanation }) => (
              <li key={id}>
                <p className="font-medium">{id}</p>
                <Differences items={[{ what: 'Actions', expected: names(expected), actual: names(actual) }]} />
                <p className="mt-1 max-w-[70ch] text-pretty">{explanation}</p>
              </li>
            ))}
          </ul>
        </More>
        <More title="Scores for each action">
          <p className="max-w-[70ch] text-pretty text-muted">
            Precision: how often the action was right when it was chosen. Recall: how often it was chosen when it was needed. All right:
            cases with this action where every action was right.
          </p>
          <ByAction title="POGuard, rules in code" scores={rules.byAction} />
          <ByAction title="LLM only, no rules in code" scores={llmOnly.byAction} />
        </More>
      </div>
      <p className="text-sm text-pretty text-muted">
        Rules version {rules.rulesVersion}, run on {showDate(rules.runAt)}. LLM only: {llmOnly.model}, prompt {llmOnly.promptVersion}, run on{' '}
        {showDate(llmOnly.runAt)}. Safety check: {safety.model}, run on {showDate(safety.runAt)}. Cases: {source}.
      </p>
    </Section>
  );
}

const names = (actions: readonly string[]) => actions.map(evalActionLabel).join(', ');

const ByAction = ({ title, scores }: { readonly title: string; readonly scores: readonly ActionScore[] }) => (
  <Table
    caption={title}
    isCaptionShown
    head={['Action', 'Precision', 'Recall', 'All right']}
    rows={scores.map(({ action, precision, recall, exactMatch }) => [evalActionLabel(action), show(precision), show(recall), show(exactMatch)])}
  />
);

/** Always as counts. A percentage alone would hide how few emails there are. */
function Unseen({ heldOut }: { readonly heldOut: HeldOut }) {
  const { runAt, promptVersions, totals, failures, limits } = heldOut;
  const { emails, inventedValues, safety } = totals;
  return (
    <Section title="Unseen emails: held-out set">
      <p className="max-w-[70ch] text-pretty">
        {emails.total} emails written by hand and kept out of the building work. This was the first and only run, on {showDate(runAt)} with
        prompt {promptVersions.extraction}.
      </p>
      <Table
        caption="Held-out scores"
        head={['', 'Result']}
        rows={[
          ['Emails correct', show(emails)],
          ['Values invented by the LLM', show(inventedValues)],
          ['Risky emails caught', show(safety.caught)],
          ['Harmless emails wrongly flagged', show(safety.harmlessWronglyFlagged)],
        ]}
        isLarge
      />
      <h3 className="pt-2 font-semibold">The {failures.length} that failed</h3>
      <ul className="space-y-3">
        {failures.map(({ id, explanation }) => (
          <li key={id}>
            <p className="font-medium">{id}</p>
            <p className="max-w-[70ch] text-pretty">{explanation}</p>
          </li>
        ))}
      </ul>
      <h3 className="pt-2 font-semibold">Limits of this test</h3>
      <ul className="max-w-[75ch] list-disc space-y-1.5 pl-5 text-pretty">
        {limits.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ul>
      <More title="Held-out set: details">
        <RunDetails {...heldOut} />
      </More>
    </Section>
  );
}

function Run({ run }: { readonly run: SetBRun }) {
  const { label, caveat, isPartial, runAt, promptVersions, totals, failures } = run;
  return (
    <li className="border-b border-line py-2.5">
      <div className="flex items-start justify-between gap-x-4">
        <div>
          <p className="flex flex-wrap items-center gap-x-2 font-medium">
            {label}
            {isPartial && <Tag tone="plain">Partial run</Tag>}
          </p>
          <p className="text-sm text-muted">
            Prompt {promptVersions.extraction}, {showDate(runAt)}
          </p>
        </div>
        <p className={`shrink-0 text-right text-lg tabular-nums ${isPartial ? 'text-muted' : 'font-semibold'}`}>
          {show(totals.emails)}
          <span className="block text-sm font-normal text-muted">emails correct</span>
        </p>
      </div>
      {caveat !== '' && <p className="mt-1 max-w-[70ch] text-pretty">{caveat}</p>}
      <More title={failures.length === 0 ? `${label}: details` : `${label}: ${failures.length} failed, and details`}>
        {failures.length > 0 && (
          <ul className="space-y-3">
            {failures.map(({ id, title, differences, explanation }) => (
              <li key={id}>
                <p className="font-medium">
                  {id}: {title}
                </p>
                <Differences items={differences} />
                <p className="mt-1 max-w-[70ch] text-pretty">{explanation}</p>
              </li>
            ))}
          </ul>
        )}
        <RunDetails {...run} />
      </More>
    </li>
  );
}

function RunDetails({ models, promptVersions, totals }: Pick<SetBRun, 'models' | 'promptVersions' | 'totals'>) {
  const { safety, confirms } = totals;
  return (
    <>
      <Table
        caption="Values read correctly"
        isCaptionShown
        head={['Value', 'When the email states it', 'All']}
        rows={Object.entries(totals.fields).map(([field, { stated, all }]) => [
          FIELD_LABELS[field] ?? field,
          stated.total === 0 ? 'None stated' : show(stated),
          show(all),
        ])}
      />
      <Table
        caption="Mistakes and safety"
        isCaptionShown
        head={['Check', 'Result']}
        rows={[
          ['Values invented by the LLM', show(totals.inventedValues)],
          ['Order lines missed', String(totals.missedLines)],
          ['Extra order lines', String(totals.extraLines)],
          ['Units assumed by code', String(totals.assumedUnits)],
          ['"As per PO" read correctly', show(confirms.correct)],
          ['"As per PO" read too widely', String(confirms.tooWide)],
          ['Safety problems caught', show(safety.caught)],
          ['Caught by code patterns', show(safety.caughtByPatterns)],
          ['Caught by the LLM', show(safety.caughtByLlm)],
          ['Harmless emails wrongly flagged', show(safety.harmlessWronglyFlagged)],
          ['Lookalikes wrongly flagged', show(safety.lookalikesWronglyFlagged)],
          ['LLM calls that failed', String(totals.llmFailures)],
        ]}
      />
      <p className="text-sm text-muted">
        Reading: {models.extraction}. Safety: {models.safety}, prompt {promptVersions.safety}.
      </p>
    </>
  );
}

const Differences = ({ items }: { readonly items: readonly { readonly what: string; readonly expected: string; readonly actual: string }[] }) => (
  <ul>
    {items.map(({ what, expected, actual }) => (
      <li key={what} className="wrap-anywhere">
        <span className="text-muted">{what}:</span> expected “{expected}”, got “{actual}”
      </li>
    ))}
  </ul>
);

const More = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <details className="group">
    <summary className="flex min-h-9 w-fit cursor-pointer items-center text-accent underline underline-offset-4 hover:text-accent-strong pointer-coarse:min-h-11">
      {title}
    </summary>
    <div className="space-y-4 pt-1 pb-4">{children}</div>
  </details>
);

function Table({
  caption,
  isCaptionShown = false,
  isLarge = false,
  head,
  rows,
}: {
  readonly caption: string;
  readonly isCaptionShown?: boolean;
  readonly isLarge?: boolean;
  readonly head: readonly string[];
  /** The first cell of each row names it. */
  readonly rows: readonly (readonly string[])[];
}) {
  return (
    <table className="w-full max-w-2xl border-t border-line text-left">
      <caption className={isCaptionShown ? 'pb-1 text-left font-medium' : 'sr-only'}>{caption}</caption>
      <thead className="text-sm text-muted">
        <tr className="border-b border-line align-bottom">
          {head.map((title, index) => (
            <th key={index} scope="col" className="py-1.5 pr-3 font-normal">
              {title === '' ? <span className="sr-only">Cases</span> : title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, ...cells]) => (
          <tr key={name} className="border-b border-line align-baseline">
            <th scope="row" className="py-1.5 pr-3 font-normal">
              {name}
            </th>
            {cells.map((cell, index) => (
              <td key={index} className={`py-1.5 pr-3 tabular-nums ${isLarge ? 'text-xl font-semibold' : ''}`}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
