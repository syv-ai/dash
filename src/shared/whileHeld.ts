/** What a file or folder in use answers; anything else won't pass by waiting. */
const HELD = new Set<unknown>(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EMFILE', 'ENFILE']);
const TRIES = 10;

/** Runs a file operation again while something holds what it works on, for about 2.5 s, then throws its last error. */
export async function retryWhileHeld<T>(work: () => Promise<T>): Promise<T> {
  for (let tried = 1; ; tried++) {
    try {
      return await work();
    } catch (err) {
      if (tried === TRIES || !HELD.has((err as { code?: unknown }).code)) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 50 * tried));
  }
}
