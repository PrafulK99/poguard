export interface Range {
  readonly start: number;
  readonly end: number;
}

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * The same comparison as normaliseText in packages/core, but it remembers where each character came
 * from. The LLM's quote can differ from the email in case, spacing and the style of quotes and dashes.
 */
function normalise(text: string): { readonly text: string; readonly from: readonly number[]; readonly to: readonly number[] } {
  let out = '';
  const from: number[] = [];
  const to: number[] = [];
  for (const { segment, index } of graphemes.segment(text)) {
    const plain = segment
      .normalize('NFKC')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[‐-―]/g, '-')
      .replace(/\s+/g, ' ')
      .toLowerCase();
    if (plain === ' ' && out.endsWith(' ')) {
      to[to.length - 1] = index + segment.length;
      continue;
    }
    for (let i = 0; i < plain.length; i += 1) {
      from.push(index);
      to.push(index + segment.length);
    }
    out += plain;
  }
  return { text: out, from, to };
}

const isWord = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}]/u.test(character);

/** Every place the quote is in the email. "200" is not marked inside "1200" when it also stands alone. */
export function findQuote(email: string, quote: string): Range[] {
  const wanted = normalise(quote).text.trim();
  if (wanted === '') return [];
  const { text, from, to } = normalise(email);
  const found: (Range & { readonly whole: boolean })[] = [];
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + wanted.length)) {
    const end = at + wanted.length;
    found.push({
      start: from[at]!,
      end: to[end - 1]!,
      whole:
        !(isWord(text[at - 1]) && isWord(text[at])) && !(isWord(text[end - 1]) && isWord(text[end])),
    });
  }
  const whole = found.filter((range) => range.whole);
  return (whole.length > 0 ? whole : found).map(({ start, end }) => ({ start, end }));
}

export interface Piece<Tag> {
  readonly text: string;
  readonly tags: readonly Tag[];
}

/** Cuts the email where any mark starts or ends, so marks can overlap. The pieces always add up to the email. */
export function cut<Tag>(email: string, marks: readonly { readonly tag: Tag; readonly quote: string }[]): Piece<Tag>[] {
  const ranges = marks.flatMap(({ tag, quote }) => findQuote(email, quote).map((range) => ({ ...range, tag })));
  const edges = [...new Set([0, email.length, ...ranges.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b);
  return edges.slice(0, -1).map((start, index) => {
    const end = edges[index + 1]!;
    return {
      text: email.slice(start, end),
      tags: ranges.filter((range) => range.start <= start && range.end >= end).map(({ tag }) => tag),
    };
  });
}
