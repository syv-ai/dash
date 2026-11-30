import type { InvokeChannel, InvokeMap, WatchTopic } from '@shared/ipc';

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

/** How a merged channel names its op in telemetry: read from its first argument, kept only if allowed. */
export interface ReportKeyRow<A> {
  /** Runs on the raw, unvalidated argument: a throw, or a value outside `ops`, reports the bare channel. */
  readonly op: (first: A) => unknown;
  /** The only ops that may reach telemetry, so no renderer string does (D166). */
  readonly ops: readonly Literals<A>[];
}

/** One row per merged channel, typed against that channel's first wire argument. */
export type ReportKeyRows<W = WireMap> = { readonly [C in keyof W]?: ReportKeyRow<First<W[C]>> };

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

/** Both watch channels report by the topic's kind. */
const WATCH: ReportKeyRow<WatchTopic> = {
  op: (topic) => topic.kind,
  ops: ['scratchpad', 'git', 'tree', 'ports', 'drawerTabs', 'health'],
};

/** Each IPC-merge step adds its channel's row here (D166). */
const ROWS: ReportKeyRows = { 'watch:hold': WATCH, 'watch:release': WATCH };

export const reportKey: ReportKey = createReportKey(ROWS);
