import { clock, onSelect, storage, type StorageKey, type StoreModule } from '@renderer/platform';
import { useRuntime } from '@renderer/state/runtime';

/**
 * How long the limits may take to arrive before the usage row stops waiting
 * for them. They come only with a session's status line, after its first API
 * reply, and never for an account without a subscription. [provisional]
 */
export const LIMITS_WAIT_MS = 8_000;

/**
 * Whether the limits came last time ('1'), or a status line came without
 * them ('0'). A first run has no answer yet: it waits, as for a subscriber.
 */
export const LIMITS_EXPECTED: StorageKey<boolean> = {
  name: 'dash:limits-expected',
  decode: (raw) => raw !== '0',
  encode: (expected) => (expected ? '1' : '0'),
};

/**
 * Learns, for the next start, whether the account has limits: yes once they
 * arrive; no once the startup wait is over and a status line came without
 * them. A wait with no status line at all (no session spoke yet) proves
 * nothing and leaves the answer as it was.
 */
export const limitsExpectedModule: StoreModule = {
  name: 'limitsExpected',
  after: ['runtime'],
  init({ add }) {
    let waited = false;
    const learn = () => {
      const { rateLimits, contextUsage } = useRuntime.getState();
      if (rateLimits !== undefined) storage.set(LIMITS_EXPECTED, true);
      else if (waited && Object.values(contextUsage).some((c) => c !== undefined)) {
        storage.set(LIMITS_EXPECTED, false);
      }
    };
    add(
      onSelect(useRuntime, (s) => [s.rateLimits !== undefined, s.contextUsage] as const, learn, {
        immediate: true,
        equals: (a, b) => a[0] === b[0] && a[1] === b[1],
      }),
    );
    add(
      clock.after(Math.max(0, LIMITS_WAIT_MS - performance.now()), () => {
        waited = true;
        learn();
      }),
    );
  },
};
