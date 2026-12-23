import { ACTIONS, type Action } from '@poguard/core';

export interface Answer {
  readonly id: string;
  readonly expected: readonly Action[];
  /** Empty when the engine rejected the input, which always scores as wrong. */
  readonly actual: readonly Action[];
}

export interface Ratio {
  readonly correct: number;
  readonly total: number;
}

export interface ActionScore {
  readonly action: Action;
  /** Of the cases where the action was returned, how many expected it. */
  readonly precision: Ratio;
  /** Of the cases that expected the action, how many returned it. */
  readonly recall: Ratio;
  /** Of the cases that expected the action, how many matched the whole set. */
  readonly exactMatch: Ratio;
}

/** Order and duplicates are ignored. There is no partial credit. */
export function isExactMatch({ expected, actual }: Answer): boolean {
  const want = new Set(expected);
  const got = new Set(actual);
  return want.size === got.size && [...want].every((action) => got.has(action));
}

export function scoreExactMatch(answers: readonly Answer[]): Ratio {
  return { correct: answers.filter(isExactMatch).length, total: answers.length };
}

/** One row for each action that was expected or returned at least once. */
export function scoreByAction(answers: readonly Answer[]): ActionScore[] {
  return ACTIONS.flatMap((action) => {
    const expecting = answers.filter((answer) => answer.expected.includes(action));
    const returning = answers.filter((answer) => answer.actual.includes(action));
    if (expecting.length === 0 && returning.length === 0) return [];
    const hits = expecting.filter((answer) => answer.actual.includes(action)).length;
    return [
      {
        action,
        precision: { correct: hits, total: returning.length },
        recall: { correct: hits, total: expecting.length },
        exactMatch: scoreExactMatch(expecting),
      },
    ];
  });
}

/** "n/a" when there is nothing to divide by, which is not the same as 0%. */
export function formatRatio({ correct, total }: Ratio): string {
  if (total === 0) return 'n/a';
  return `${correct}/${total} (${((correct / total) * 100).toFixed(1)}%)`;
}
