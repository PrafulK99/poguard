import { useSyncExternalStore } from 'react';

/** How many requests have been waiting so long that the server is probably still waking up. */
let waiting = 0;
const listeners = new Set<() => void>();

function change(by: number) {
  waiting += by;
  for (const listener of listeners) listener();
}

/** Shows the waking message while this work takes longer than `afterMs`. */
export async function noticeWaking<T>(afterMs: number, work: Promise<T>): Promise<T> {
  let isCounted = false;
  const timer = setTimeout(() => {
    isCounted = true;
    change(1);
  }, afterMs);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
    if (isCounted) change(-1);
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useIsWaking = () => useSyncExternalStore(subscribe, () => waiting > 0);
