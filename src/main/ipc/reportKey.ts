import { SNAPSHOT_EVENTS, type WatchKind, type WatchTopic } from '@shared/ipc';
import type { ArgsIn, Contract, InvokeChannel } from '@shared/ipc/contracts';
import type { GitIndexOp } from '@shared/git';
import type { TaskPatch } from '@shared/types';
import type { PortsServiceRequest } from '@shared/ports';

type PortsServiceOp = PortsServiceRequest['op'];

/** Each invoke channel's arguments as the caller sends them (a row reads them unparsed). */
type ArgsMap = { [C in InvokeChannel]: ArgsIn<Contract[C]> };

type First<W> = W extends readonly [infer A, ...unknown[]] ? A : never;

type Literal<T> = T extends string ? (string extends T ? never : T) : never;

/** The string literals an argument carries: itself, or any of its fields'; distributes over a union. */
type Literals<A> = A extends string
  ? Literal<A>
  : A extends object
    ? { [K in keyof A]-?: Literal<A[K]> }[keyof A]
    : never;

/** A channel whose op is not a literal of its argument, with the ops it may name. */
interface OpsOverride {
  /** A one-key patch's key; a patch has no literal to name. */
  'task:update': keyof TaskPatch;
}

type RowOps<C, A> = C extends keyof OpsOverride ? OpsOverride[C] : Literals<A>;

/** How a channel with several ops names its op in telemetry: read from its first argument, kept only if allowed. */
export interface ReportKeyRow<A, O extends string = Literals<A>> {
  /** Runs on the raw, unvalidated argument: a throw, or a value outside `ops`, reports the bare channel. */
  readonly op: (first: A) => unknown;
  /** The only ops that may reach telemetry, so no renderer string does. */
  readonly ops: readonly O[];
}

/** One row per channel with several ops, typed against that channel's first argument. */
export type ReportKeyRows<W = ArgsMap> = {
  readonly [C in keyof W]?: ReportKeyRow<First<W[C]>, RowOps<C, First<W[C]>>>;
};

/** The name a channel's failures are reported under: `channel#op` for a channel with several ops, else the channel. */
export type ReportKey = (channel: string, raw: readonly unknown[]) => string;

type UntypedRow = { readonly op: (first: never) => unknown; readonly ops: readonly unknown[] };

/** `W` is the invoke contract; a test passes its own channels' arguments instead. */
export function createReportKey<W = ArgsMap>(rows: ReportKeyRows<W>): ReportKey {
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

/** Both watch channels report by the topic's kind. */
const WATCH: ReportKeyRow<WatchTopic> = {
  op: (topic) => topic.kind,
  ops: allOps<WatchKind>({
    scratchpad: true,
    conversation: true,
    git: true,
    tree: true,
    ports: true,
    drawerTabs: true,
    health: true,
  }),
};

/** One row per channel that carries several ops, naming the ops it may report. */
const ROWS: ReportKeyRows = {
  'watch:hold': WATCH,
  'watch:release': WATCH,
  'git:index': { op: (req) => req.op, ops: allOps<GitIndexOp>({ stage: true, unstage: true }) },
  'task:update': {
    // A multi-key patch has no one op, so it reports the bare channel.
    op: ({ patch }) => {
      const keys = Object.keys(patch);
      return keys.length === 1 ? keys[0] : undefined;
    },
    ops: allOps<keyof TaskPatch>({
      name: true,
      permissionMode: true,
      model: true,
      favorite: true,
      protected: true,
      dashAccess: true,
      parentTaskId: true,
      sidebarTabs: true,
      showConversation: true,
      launchOptions: true,
    }),
  },
  'service:run': {
    op: (req) => req.op,
    ops: allOps<PortsServiceOp>({
      start: true,
      stop: true,
      logs: true,
      startAll: true,
      stopAll: true,
    }),
  },
  'events:snapshot': {
    op: (channel) => channel,
    ops: SNAPSHOT_EVENTS,
  },
};

export const reportKey: ReportKey = createReportKey(ROWS);

/** Every key `reportKey` can answer for these channels. */
export function reportKeys(channels: readonly string[]): string[] {
  const rows = ROWS as Partial<Record<string, UntypedRow>>;
  return channels.flatMap((channel) => [
    channel,
    ...(rows[channel]?.ops ?? []).map((op) => `${channel}#${String(op)}`),
  ]);
}
