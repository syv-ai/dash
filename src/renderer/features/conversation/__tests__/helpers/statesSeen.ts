import type { StoreApi } from 'zustand';

/** Each state a subscriber of `store` sees while `act` runs. */
export async function statesSeen<T>(
  store: Pick<StoreApi<T>, 'subscribe'>,
  act: () => unknown,
): Promise<T[]> {
  const seen: T[] = [];
  const stop = store.subscribe((state) => seen.push(state));
  await act();
  stop();
  return seen;
}
