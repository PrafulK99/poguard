import { useMemo } from 'react';
import { cut } from '../quotes.ts';

interface Props {
  readonly text: string;
  /** Every quote a value came from. */
  readonly quotes: readonly string[];
  readonly safetyQuotes: readonly string[];
  /** The quotes of the value being looked at now. */
  readonly active: readonly string[];
}

/** The supplier's words, as plain text. React escapes them, so nothing in an email can become part of the page. */
export function EmailText({ text, quotes, safetyQuotes, active }: Props) {
  const pieces = useMemo(
    () =>
      cut(text, [
        ...quotes.map((quote) => ({ tag: 'quote', quote })),
        ...safetyQuotes.map((quote) => ({ tag: 'safety', quote })),
        ...active.map((quote) => ({ tag: 'active', quote })),
      ]),
    [text, quotes, safetyQuotes, active],
  );
  return (
    <p className="leading-relaxed wrap-anywhere whitespace-pre-wrap">
      {pieces.map((piece, index) => {
        const className = piece.tags.includes('active')
          ? 'bg-accent text-surface'
          : piece.tags.includes('safety')
            ? 'bg-red-soft text-red'
            : piece.tags.includes('quote')
              ? 'bg-transparent text-ink underline decoration-accent decoration-dotted underline-offset-4'
              : null;
        return className === null ? (
          <span key={index}>{piece.text}</span>
        ) : (
          <mark key={index} className={className} data-active={piece.tags.includes('active') || undefined}>
            {piece.text}
          </mark>
        );
      })}
    </p>
  );
}
