import type { InvokeChannel, InvokeMap, WatchKind, WatchTopic } from '@shared/ipc';
import type { GitIndexOp, TaskPatch } from '@shared/types';

/** Each invoke channel's wire arguments. */
type WireMap = { [C in InvokeChannel]: InvokeMap[C]['wire'] };

type First<W> = W extends readonly [infer A, ...unknown[]] ? A : never;

type Literal<T> = T extends string ? (string extends T ? never : T) : never;

/** The string literals an argument carries: itself, or any of its fields'; distributes over a union. */
type Literals<A> = A extends string
  ? Literal<A>
  : A extends object
    ? { [K in keyof A]-?: Literal<A[K]> }[keyof A]
    : never;

/** Any `+`-joined run of distinct members of `K`, in any order. */
type KeyJoin<K extends string, All extends string = K> = K extends K
  ? K | `${K}+${KeyJoin<Exclude<All, K>>}`
  : never;

/** A channel whose op is not a literal of its argument, with the ops it may name. */
interface OpsOverride {
  /** The patch's keys: a patch has no literal to name. */
  'task:update': KeyJoin<keyof TaskPatch>;
}

type RowOps<C, A> = C extends keyof OpsOverride ? OpsOverride[C] : Literals<A>;

/** How a merged channel names its op in telemetry: read from its first argument, kept only if allowed. */
export interface ReportKeyRow<A, O extends string = Literals<A>> {
  /** Runs on the raw, unvalidated argument: a throw, or a value outside `ops`, reports the bare channel. */
  readonly op: (first: A) => unknown;
  /** The only ops that may reach telemetry, so no renderer string does (D166). */
  readonly ops: readonly O[];
}

/** One row per merged channel, typed against that channel's first wire argument. */
export type ReportKeyRows<W = WireMap> = {
  readonly [C in keyof W]?: ReportKeyRow<First<W[C]>, RowOps<C, First<W[C]>>>;
};

/** The name a channel's failures are reported under: `channel#op` for a merged channel, else the channel. */
export type ReportKey = (channel: string, raw: readonly unknown[]) => string;

type UntypedRow = { readonly op: (first: never) => unknown; readonly ops: readonly unknown[] };

/** `W` is the invoke contract; a test passes its own channels' wires instead. */
export function createReportKey<W = WireMap>(rows: ReportKeyRows<W>): ReportKey {
  // The rows' types guard authoring only: at run time any channel and argument arrive.
  const table = rows as Partial<Record<string, UntypedRow>>;
  return (channel, raw) => {
    const row = table[channel];
    if (!row) return channel;
    let op: unknown;
    try {
      op = row.op(raw[0] as never);
    } catch {
      return channel;
    }
    return typeof op === 'string' && row.ops.includes(op) ? `${channel}#${op}` : channel;
  };
}

/** Every op of a union, each named once: one left out or misspelled fails the type-check. */
export function allOps<K extends string>(ops: Record<K, true>): K[] {
  return Object.keys(ops) as K[];
}

/** Every non-empty set of the keys, each sorted and joined by `+`: the ops a patch can name. */
function keySets<K extends string>(keys: Record<K, true>): KeyJoin<K>[] {
  // Each set is built from `keys` alone, so it is a KeyJoin of K by construction.
  return (Object.keys(keys) as K[])
    .sort()
    .reduce<
      string[]
    >((sets, key) => [...sets, key, ...sets.map((set) => `${set}+${key}`)], []) as KeyJoin<K>[];
}

/** Both watch channels report by the topic's kind. */
const WATCH: ReportKeyRow<WatchTopic> = {
  op: (topic) => topic.kind,
  ops: allOps<WatchKind>({
    scratchpad: true,
    git: true,
    tree: true,
    ports: true,
    drawerTabs: true,
    health: true,
  }),
};

/** Each IPC-merge step adds its channel's row here (D166). */
const ROWS: ReportKeyRows = {
  'watch:hold': WATCH,
  'watch:release': WATCH,
  'git:index': { op: (req) => req.op, ops: allOps<GitIndexOp>({ stage: true, unstage: true }) },
  'task:update': {
    op: (input) => Object.keys(input.patch).sort().join('+'),
    ops: keySets<keyof TaskPatch>({
      favorite: true,
      protected: true,
      dashAccess: true,
      launchOptions: true,
    }),
  },
};

export const reportKey: ReportKey = createReportKey(ROWS);
