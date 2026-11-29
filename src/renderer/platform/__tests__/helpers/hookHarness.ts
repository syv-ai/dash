/*
 * TEMPORARY: scaffolding until P8 moves these hooks' logic into stores, which
 * test without React. P11 deletes this file and its test. Don't build on it.
 *
 * A minimal stand-in for React's hook runtime, so a hook's effects can be
 * pinned in Node without jsdom (refactor plan D11): which IPC calls a hook
 * makes, in what order, and what it returns, as its deps change and when it
 * unmounts. It implements only the hooks below, with React's rules for them
 * (effects run after the render, in order; a changed dep runs the cleanup
 * first; unmount runs every cleanup). No scheduling, batching or
 * concurrency: a setState outside a render re-renders at once.
 *
 * Use: `vi.mock('react', async () => (await import('<path>/hookHarness')).fakeReact)`,
 * then `renderHook((props) => useThing(props.x), { x: 1 })`. A hook that
 * reads a Zustand store needs that store mocked too: zustand reaches the real
 * React, which this does not replace.
 */

type Deps = readonly unknown[] | undefined;

interface EffectSlot {
  kind: 'effect';
  deps: Deps;
  create: () => void | (() => void);
  cleanup?: void | (() => void);
  pending: boolean;
}

const depsChanged = (prev: Deps, next: Deps) =>
  prev === undefined ||
  next === undefined ||
  prev.length !== next.length ||
  prev.some((d, i) => !Object.is(d, next[i]));

let current: Instance<unknown, unknown> | null = null;

class Instance<P, T> {
  slots: unknown[] = [];
  index = 0;
  result!: T;
  rendering = false;
  dirty = false;
  mounted = true;
  constructor(
    private readonly hook: (props: P) => T,
    public props: P,
  ) {}

  render(): void {
    if (!this.mounted) return;
    let passes = 0;
    do {
      if (++passes > 50) throw new Error('hookHarness: render loop (a setState on every render?)');
      this.dirty = false;
      this.rendering = true;
      this.index = 0;
      current = this as Instance<unknown, unknown>;
      try {
        this.result = this.hook(this.props);
      } finally {
        current = null;
        this.rendering = false;
      }
      this.flushEffects();
    } while (this.dirty && this.mounted);
  }

  private flushEffects(): void {
    this.rendering = true; // a setState inside an effect re-renders after the flush
    try {
      // As React does: every changed effect's cleanup, then every create.
      const due = this.slots.filter(
        (slot): slot is EffectSlot =>
          (slot as EffectSlot)?.kind === 'effect' && (slot as EffectSlot).pending,
      );
      for (const s of due) {
        s.pending = false;
        if (typeof s.cleanup === 'function') s.cleanup();
        s.cleanup = undefined;
      }
      for (const s of due) s.cleanup = s.create();
    } finally {
      this.rendering = false;
    }
  }

  requestRender(): void {
    if (!this.mounted) return;
    if (this.rendering) this.dirty = true;
    else this.render();
  }

  unmount(): void {
    if (!this.mounted) return;
    this.mounted = false;
    for (const slot of this.slots) {
      const s = slot as EffectSlot;
      if (s?.kind === 'effect' && typeof s.cleanup === 'function') s.cleanup();
    }
  }
}

function instance(): Instance<unknown, unknown> {
  if (!current) throw new Error('hookHarness: a hook was called outside renderHook');
  return current;
}

function useState<S>(init: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
  const inst = instance();
  const i = inst.index++;
  if (!(i in inst.slots)) {
    const value = typeof init === 'function' ? (init as () => S)() : init;
    const slot = {
      value,
      set: (next: S | ((prev: S) => S)) => {
        const v = typeof next === 'function' ? (next as (p: S) => S)(slot.value) : next;
        if (Object.is(v, slot.value)) return;
        slot.value = v;
        inst.requestRender();
      },
    };
    inst.slots[i] = slot;
  }
  const slot = inst.slots[i] as { value: S; set: (next: S | ((prev: S) => S)) => void };
  return [slot.value, slot.set];
}

function useEffect(create: () => void | (() => void), deps?: readonly unknown[]): void {
  const inst = instance();
  const i = inst.index++;
  const prev = inst.slots[i] as EffectSlot | undefined;
  if (!prev) {
    inst.slots[i] = { kind: 'effect', deps, create, pending: true } satisfies EffectSlot;
    return;
  }
  if (depsChanged(prev.deps, deps)) {
    prev.deps = deps;
    prev.create = create;
    prev.pending = true;
  }
}

function useRef<R>(init: R): { current: R } {
  const inst = instance();
  const i = inst.index++;
  if (!(i in inst.slots)) inst.slots[i] = { current: init };
  return inst.slots[i] as { current: R };
}

// One slot for both useMemo and useCallback, not named as a hook: the lint
// rule would read this file's own useCallback as a call to React's.
function memo<V>(make: () => V, deps: readonly unknown[]): V {
  const inst = instance();
  const i = inst.index++;
  const prev = inst.slots[i] as { deps: Deps; value: V } | undefined;
  if (prev && !depsChanged(prev.deps, deps)) return prev.value;
  const value = make();
  inst.slots[i] = { deps, value };
  return value;
}

const useMemo = memo;

function useCallback<F>(fn: F, deps: readonly unknown[]): F {
  return memo(() => fn, deps);
}

function useSyncExternalStore<V>(subscribe: (cb: () => void) => () => void, get: () => V): V {
  const [, force] = useState(0);
  useEffect(() => subscribe(() => force((n) => n + 1)), [subscribe]);
  return get();
}

/** The module `vi.mock('react', …)` should return. */
export const fakeReact = {
  useState,
  useEffect,
  useLayoutEffect: useEffect,
  useInsertionEffect: useEffect,
  useRef,
  useMemo,
  useCallback,
  useSyncExternalStore,
  default: {
    useState,
    useEffect,
    useLayoutEffect: useEffect,
    useInsertionEffect: useEffect,
    useRef,
    useMemo,
    useCallback,
    useSyncExternalStore,
  },
};

export interface HookHandle<P, T> {
  /** What the hook returned on its latest render. */
  readonly result: T;
  /** Render again with new props (deps that changed re-run their effects). */
  rerender(props?: P): void;
  /** Run every effect cleanup. */
  unmount(): void;
}

const live = new Set<Instance<unknown, unknown>>();

/** Unmount every hook still mounted (call in afterEach): a hook left mounted
 *  keeps its intervals and subscriptions into the next test. */
export function unmountAll(): void {
  for (const inst of live) inst.unmount();
  live.clear();
}

/** Mount `hook` with `props` and run its effects. */
export function renderHook<P, T>(hook: (props: P) => T, props?: P): HookHandle<P, T> {
  const inst = new Instance(hook, props as P);
  live.add(inst as Instance<unknown, unknown>);
  inst.render();
  return {
    get result() {
      return inst.result;
    },
    rerender(next?: P) {
      if (next !== undefined) inst.props = next;
      inst.render();
    },
    unmount: () => {
      inst.unmount();
      live.delete(inst as Instance<unknown, unknown>);
    },
  };
}

/**
 * A Zustand store a harnessed hook can read: `useStore(selector)` goes
 * through this runtime, and `getState`/`setState`/`subscribe` are the store's
 * own. Mock a store module with it, over a `createStore` from zustand/vanilla.
 */
export function harnessedStore<S>(store: {
  getState: () => S;
  setState: (partial: Partial<S> | ((s: S) => Partial<S>)) => void;
  subscribe: (listener: (s: S, prev: S) => void) => () => void;
}) {
  const useHarnessed = <T = S>(selector: (s: S) => T = (s) => s as unknown as T): T =>
    useSyncExternalStore(store.subscribe, () => selector(store.getState()));
  return Object.assign(useHarnessed, {
    getState: store.getState,
    setState: store.setState,
    subscribe: store.subscribe,
  });
}
