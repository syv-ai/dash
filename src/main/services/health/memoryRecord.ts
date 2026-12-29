/**
 * One dev memory-log sample, built from what a health sample already
 * read: the `ps` tree with commands, Electron's own processes, the task
 * sessions and the machine. Pure, so the record's shape is tested without a
 * process table. Every figure is whole MB; what a platform can't know (no
 * `ps` on Windows: no children, no sessions) is left out, not zeroed.
 */
import type { MachineMemory, MemoryMetric, MemoryPressure } from '@shared/systemHealth';
import type { ProcRow } from './host';
import { isShellCommand } from './processTree';
import type { ProcessOwnership } from './taskOwnership';

/** What a process under main is, from its command line. */
export type ChildKind = 'claudeAttach' | 'shell' | 'lsp' | 'other';

const MB = 1024 * 1024;
const mb = (bytes: number): number => Math.round(bytes / MB);

// `claude attach <job>` by any path or wrapper (`claude.cmd` under cmd.exe,
// the smoke fixture's `claude-stub.sh`), or a native install's
// `…/claude/versions/<v> attach <job>`.
const ATTACH =
  /(?:^|[\s/\\])claude[^\s/\\]*\s+attach(?:\s|$)|[/\\]claude[/\\]versions[/\\]\S+\s+attach(?:\s|$)/i;
// The servers in `lsp/serverRegistry.ts`: tsgo `--lsp`, pyright's
// `langserver.index.js`, gopls, rust-analyzer.
const LSP =
  /\s--lsp(?:\s|$)|langserver|language-server|(?:^|[\s/\\])gopls(?:\.exe)?(?:\s|$)|rust-analyzer/i;

/** Classify a process under main by its command line. */
export function classifyCommand(command: string): ChildKind {
  if (ATTACH.test(command)) return 'claudeAttach';
  if (LSP.test(command)) return 'lsp';
  return isShellCommand(command) ? 'shell' : 'other';
}

/** Electron's process type (`app.getAppMetrics()`) as the log's kind. */
function electronKind(type: string): 'main' | 'renderer' | 'gpu' | 'utility' {
  if (type === 'Browser') return 'main';
  if (type === 'Tab') return 'renderer';
  if (type === 'GPU') return 'gpu';
  return 'utility';
}

/** Main's own counts (PTYs, watchers, language servers), gathered by `main.ts`. */
export type MainCounts = Record<string, number | Record<string, number>>;

export interface MemoryRecordInput {
  now: number;
  uptimeS: number;
  version: string;
  metric: MemoryMetric;
  mainPid: number;
  /** The `ps` listing; empty where there is no `ps`. */
  rows: readonly ProcRow[];
  electron: readonly { pid: number; type: string }[];
  sessions: readonly { taskId: string; pid: number; startedAt?: number }[];
  /** What each session, and main, holds of the listing. */
  ownership: ProcessOwnership;
  bytesByPid: ReadonlyMap<number, number>;
  machine: MachineMemory | null;
  pressure: MemoryPressure | null;
  memoryUsage: NodeJS.MemoryUsage;
  counts: MainCounts;
  renderer: object | null;
}

export interface MemoryRecord {
  uptimeS: number;
  version: string;
  metric: MemoryMetric;
  dash: { main: number; renderer: number; gpu: number; utility: number };
  children?: Record<ChildKind, { mb: number; count: number }>;
  sessions?: { taskId: string; mb: number; ageS?: number }[];
  machine?: { totalMB: number; availableMB: number; pressure?: MemoryPressure };
  main: Record<string, number | Record<string, number>>;
  renderer?: object;
}

/** The sample's record (see the module doc). */
export function buildMemoryRecord(input: MemoryRecordInput): MemoryRecord {
  const { rows, bytesByPid, ownership } = input;
  const bytesOf = (pids: Iterable<number>): number => {
    let sum = 0;
    for (const pid of pids) sum += bytesByPid.get(pid) ?? 0;
    return sum;
  };

  const dashBytes = { main: 0, renderer: 0, gpu: 0, utility: 0 };
  for (const p of input.electron) dashBytes[electronKind(p.type)] += bytesByPid.get(p.pid) ?? 0;
  const dash = {
    main: mb(dashBytes.main),
    renderer: mb(dashBytes.renderer),
    gpu: mb(dashBytes.gpu),
    utility: mb(dashBytes.utility),
  };

  const { rss, heapUsed, heapTotal, external, arrayBuffers } = input.memoryUsage;
  const main = {
    rssMB: mb(rss),
    heapUsedMB: mb(heapUsed),
    heapTotalMB: mb(heapTotal),
    externalMB: mb(external),
    arrayBuffersMB: mb(arrayBuffers),
    ...input.counts,
  };

  const record: MemoryRecord = {
    uptimeS: input.uptimeS,
    version: input.version,
    metric: input.metric,
    dash,
    main,
  };

  if (rows.length > 0) {
    // Sessions first: a process in a session's tree is the session's.
    const taken = new Set(input.electron.map((p) => p.pid));
    record.sessions = input.sessions.map((s) => {
      const pids = [s.pid, ...ownership.task(s.pid).pids].filter((pid) => !taken.has(pid));
      for (const pid of pids) taken.add(pid);
      const ageS = s.startedAt ? Math.round((input.now - s.startedAt) / 1000) : undefined;
      return { taskId: s.taskId, mb: mb(bytesOf(pids)), ...(ageS !== undefined && { ageS }) };
    });

    // Each direct child of main is classified with everything under it: a
    // shell's dev server counts as the shell's.
    const children: Record<ChildKind, { bytes: number; count: number }> = {
      claudeAttach: { bytes: 0, count: 0 },
      shell: { bytes: 0, count: 0 },
      lsp: { bytes: 0, count: 0 },
      other: { bytes: 0, count: 0 },
    };
    const underMain = ownership.below(input.mainPid);
    for (const row of rows) {
      if (row.ppid !== input.mainPid || !underMain.has(row.pid) || taken.has(row.pid)) continue;
      const kind = children[classifyCommand(row.command ?? '')];
      kind.count += 1;
      for (const pid of [row.pid, ...ownership.below(row.pid)]) {
        if (taken.has(pid)) continue;
        taken.add(pid);
        kind.bytes += bytesByPid.get(pid) ?? 0;
      }
    }
    record.children = Object.fromEntries(
      Object.entries(children).map(([kind, c]) => [kind, { mb: mb(c.bytes), count: c.count }]),
    ) as MemoryRecord['children'];
  }

  if (input.machine) {
    record.machine = {
      totalMB: mb(input.machine.totalBytes),
      availableMB: mb(input.machine.availableBytes),
      ...(input.pressure && { pressure: input.pressure }),
    };
  }
  if (input.renderer) record.renderer = input.renderer;
  return record;
}
