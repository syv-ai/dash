import {
  clock,
  onSelect,
  shallowEqual,
  storage,
  type StorageKey,
  type StoreModule,
} from '@renderer/platform';
import { useRuntime, type RuntimeState } from '@renderer/state/runtime';

/**
 * How long the limits may take to arrive before the usage row stops waiting
 * for them. They come only with a session's status line, after its first API
 * reply, and never for an account without a subscription.
 */
export const LIMITS_WAIT_MS = 8_000;

/**
 * Whether the limits came last time ('1'), or a status line came without
 * them ('0'). A first run has no answer yet: it waits, as for a subscriber.
 */
export const LIMITS_EXPECTED: StorageKey<boolean> = {
  name: 'limitsExpected',
  decode: (raw) => raw !== '0',
  encode: (expected) => (expected ? '1' : '0'),
};

/** The name `LIMITS_EXPECTED` had before the keys took one style; read once into the new name. */
const OLD_NAME = 'dash:limits-expected';

function adoptOldName(): void {
  const old = storage.byName.getItem(OLD_NAME);
  if (old === null) return;
  if (storage.byName.getItem(LIMITS_EXPECTED.name) === null) {
    storage.byName.setItem(LIMITS_EXPECTED.name, old);
  }
  storage.byName.removeItem(OLD_NAME);
}

/**
 * Learns, for the next start, whether the account has limits. A wait with no
 * status line at all (no session spoke yet) proves nothing and leaves the
 * answer as it was.
 */
export const limitsExpectedModule: StoreModule = {
  name: 'limitsExpected',
  after: ['runtime'],
  init({ add }) {
    adoptOldName();
    let waited = false;
    // What storage holds, so a status line that changes nothing writes nothing.
    let stored = storage.get(LIMITS_EXPECTED);
    const store = (expected: boolean) => {
      if (expected === stored) return;
      stored = expected;
      storage.set(LIMITS_EXPECTED, expected);
    };
    const heard = (s: RuntimeState) => ({
      limits: s.rateLimits !== undefined,
      status: Object.values(s.contextUsage).some((c) => c !== undefined),
    });
    const learn = ({ limits, status }: ReturnType<typeof heard>) => {
      if (limits) store(true);
      else if (waited && status) store(false);
    };
    add(onSelect(useRuntime, heard, learn, { immediate: true, equals: shallowEqual }));
    add(
      clock.after(Math.max(0, LIMITS_WAIT_MS - performance.now()), () => {
        waited = true;
        learn(heard(useRuntime.getState()));
      }),
    );
  },
};
