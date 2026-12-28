import type { IPty } from 'node-pty';
import type { WebContents } from 'electron';
import { caught } from '@shared/caught';
import { sendTo } from '@main/utils/broadcast';
import { gracefulKillProc, type EndSignal } from './ptyKill';
import { createOutputBatcher, type OutputBatcher } from './ptyOutputBatcher';
import { createStartIntents } from './sessionOps';
import { TerminalMirror, type TerminalScreen } from './TerminalMirror';
import { terminalSnapshotService } from './TerminalSnapshotService';

/** `bridge`: the attach client behind a conversation, which main reads and no pane shows. */
export type PtyKind = 'agent' | 'bridge' | 'shell' | 'service' | 'scaffold' | 'signIn';
export type PtyExit = { exitCode: number; signal?: number };

interface KindRules {
  /**
   * The signal that asks it to end. An interactive shell ignores SIGTERM, so
   * it takes the hangup a terminal sends when it closes (its jobs get it too,
   * as in Terminal.app). The rest take SIGTERM: a service is `$SHELL -lc`
   * running a dev server that hooks SIGTERM to shut down (Vite, `docker
   * compose up`), a generator stops on it, and an attach client detaches.
   */
  end: EndSignal;
  /**
   * Whether it outlives the page that started it: main keeps a shell's or a
   * service's mirror and the next page re-adopts it by id. An attach client
   * (or the trust prompt) is never re-adopted, since the pane always spawns
   * afresh, and a generator's wizard is gone with its page, so either would
   * run until quit.
   */
  outlivesPage: boolean;
  /**
   * A headless xterm fed every chunk. `kept`: serialized on reattach so a fresh
   * pane sees output from while none was attached, and saved as it goes.
   * `screen`: only what is on screen, for main to read. An attach client repaints
   * its screen on every attach, and a generator's pane is never re-adopted.
   */
  mirror: 'kept' | 'screen' | null;
  /**
   * Whether what it prints after its removal still reaches its owner while it
   * ends: a service's shutdown messages ("Stopping… done"). Never an attach
   * client's: a killed one prints as it exits, over the pane's next client.
   */
  tail: boolean;
}

const KINDS: Record<PtyKind, KindRules> = {
  agent: { end: 'SIGTERM', outlivesPage: false, mirror: null, tail: false },
  bridge: { end: 'SIGTERM', outlivesPage: true, mirror: 'screen', tail: false },
  shell: { end: 'SIGHUP', outlivesPage: true, mirror: 'kept', tail: true },
  service: { end: 'SIGTERM', outlivesPage: true, mirror: 'kept', tail: true },
  scaffold: { end: 'SIGTERM', outlivesPage: false, mirror: null, tail: true },
  signIn: { end: 'SIGTERM', outlivesPage: false, mirror: null, tail: false },
};

export interface PtySpawn {
  id: string;
  kind: PtyKind;
  file: string;
  /** A string is the raw Windows command line, which node-pty passes on unquoted. */
  args: string[] | string;
  cwd: string;
  cols: number;
  rows: number;
  /** Built by the caller; spawned as given. */
  env: Record<string, string>;
  owner: WebContents | null;
  taskId?: string | null;
  featureId?: string | null;
  /** The supervisor job an attach client renders. */
  jobId?: string | null;
  /** No `pty:exit:<id>` when the process exits by itself (the trust prompt). */
  quietExit?: boolean;
  hooks?: {
    /** Rewrites output on its way to the owner (the agent banner). */
    filter?: (emit: (data: string) => void) => (data: string) => void;
    /** Every raw chunk as it lands, unbatched (activity clock, remote control). */
    onData?: (data: string) => void;
    /** Every write, before it reaches the process (the agent's Esc / Ctrl+C). */
    onInput?: (data: string) => void;
    /** The process exited by itself while still the id's record; `owner` is the one of that moment. */
    onExit?: (info: PtyExit, owner: WebContents | null) => void;
  };
}

/** One spawned process, for the caller that spawned it. */
export interface PtyHandle {
  /** Settles once the process exited, for any reason. */
  readonly exited: Promise<PtyExit>;
  /** Whether it is still the record at its id. */
  isCurrent(): boolean;
}

/** A start that awaits before it spawns (beginStart). */
export interface PtyStart {
  /** A kill for the id came in since the start began. */
  readonly superseded: boolean;
  /** Throws when the owner's page reloaded since the start began. */
  assertSamePage(): void;
  /** Throws when the page reloaded, or else when the start was superseded. */
  assertWanted(): void;
  end(): void;
}

/** A live record taken out. */
export interface PtyRemoval {
  id: string;
  kind: PtyKind;
  /** Dash starts its session again right after. */
  reattach: boolean;
}

interface PtyRecord {
  proc: IPty;
  kind: PtyKind;
  owner: WebContents | null;
  taskId: string | null;
  featureId: string | null;
  jobId: string | null;
  mirror: TerminalMirror | null;
  /** Coalesces output into `pty:data:<id>` sends (see ptyOutputBatcher). */
  output: OutputBatcher;
  onInput: ((data: string) => void) | undefined;
}

type LoadPty = () => typeof import('node-pty');

let ptyLoadError: string | null = null;

/** node-pty, loaded on first spawn so a broken native binding fails a spawn, not the app's start. */
function requirePty(): typeof import('node-pty') {
  if (ptyLoadError) throw new Error(ptyLoadError);
  try {
    return require('node-pty');
  } catch (err) {
    ptyLoadError =
      `[native module] node-pty failed to load: ${String(err)}. ` +
      'Try rebuilding native modules: pnpm run rebuild';
    throw new Error(ptyLoadError);
  }
}

/** Persist a mirror's state to the snapshot files (sync: quit-safe). */
function persistMirrorSync(id: string, mirror: TerminalMirror): void {
  try {
    const data = mirror.serializeNow();
    if (!data) return;
    const { cols, rows } = mirror.dims();
    terminalSnapshotService
      .saveSnapshot(id, { version: 1, createdAt: new Date().toISOString(), cols, rows, data })
      .catch((err: unknown) => {
        // Persistence is best-effort (also: no `app` under test env).
        caught('ptyRegistry.saveSnapshot', err);
      });
  } catch (err) {
    // Persistence is best-effort.
    caught('ptyRegistry.persistMirror', err);
  }
}

/**
 * Every PTY Dash runs, by id: spawn, I/O, owner, kill. It knows the kinds and
 * nothing of tasks or sessions; what a kind's caller adds arrives as a spawn's
 * hooks or through `onRemoved`.
 */
export class PtyRegistry {
  private readonly ptys = new Map<string, PtyRecord>();
  private readonly starts = createStartIntents();
  /**
   * Pages each WebContents has dropped (reload, crash). A reload keeps the
   * WebContents, so the owner alone can't tell the old page from the new one.
   */
  private readonly droppedPages = new WeakMap<WebContents, number>();
  private readonly removedListeners: ((removed: PtyRemoval) => void)[] = [];
  private readonly loadPty: LoadPty;

  constructor(deps: { loadPty?: LoadPty } = {}) {
    this.loadPty = deps.loadPty ?? requirePty;
  }

  /**
   * Spawn at `id`. A record already there is removed and ended, and what it
   * prints from then on is dropped: the pane is the new one's.
   */
  spawn(options: PtySpawn): PtyHandle {
    const proc = this.loadPty().spawn(options.file, options.args, {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: options.cwd,
      env: options.env,
    });
    const { id, hooks } = options;
    const rules = KINDS[options.kind];
    const record: PtyRecord = {
      proc,
      kind: options.kind,
      owner: options.owner,
      taskId: options.taskId ?? null,
      featureId: options.featureId ?? null,
      jobId: options.jobId ?? null,
      mirror: rules.mirror
        ? new TerminalMirror(options.cols, options.rows, { scrolls: rules.mirror === 'kept' })
        : null,
      // Read at send time, so a batch goes to the owner of the moment; every
      // path that replaces or removes a record flushes it first. Once another
      // record holds the id, the stream is that one's.
      output: createOutputBatcher((data) => {
        const current = this.ptys.get(id);
        if (current !== record && (current || !rules.tail)) return;
        if (record.owner) sendTo(record.owner, `pty:data:${id}`, data);
      }),
      onInput: hooks?.onInput,
    };
    const previous = this.ptys.get(id);
    if (previous) {
      this.detach(id, previous);
      void this.end(previous);
    }
    this.ptys.set(id, record);

    const emit = (data: string) => record.output.push(data);
    const show = hooks?.filter ? hooks.filter(emit) : emit;
    proc.onData((data: string) => {
      record.mirror?.write(data);
      show(data);
      hooks?.onData?.(data);
    });
    const exited = new Promise<PtyExit>((resolve) => {
      proc.onExit(({ exitCode, signal }: PtyExit) => {
        resolve({ exitCode, signal });
        // Removed (killed, replaced) first: the remover told whom it meant to.
        if (this.ptys.get(id) !== record) return;
        record.output.flush();
        if (!options.quietExit && record.owner) {
          sendTo(record.owner, `pty:exit:${id}`, { exitCode, signal });
        }
        this.disposeMirror(id, record);
        this.ptys.delete(id);
        hooks?.onExit?.({ exitCode, signal }, record.owner);
      });
    });
    return { exited, isCurrent: () => this.ptys.get(id) === record };
  }

  /**
   * Re-own a live PTY (a reloaded page): output still batched goes to the old
   * owner, as it would have unbatched. `withState`: the new owner gets that
   * output in the mirror's state instead. Null when there is none at `id`.
   */
  async adopt(
    id: string,
    owner: WebContents | null,
    opts: { withState?: boolean } = {},
  ): Promise<{ kind: PtyKind; attached: boolean; serializedState?: string } | null> {
    const record = this.ptys.get(id);
    if (!record) return null;
    // Serialized before the owner changes: a chunk arriving meanwhile lands
    // in the mirror only (the next output repaints it), never twice.
    const serializedState =
      opts.withState && record.mirror ? await record.mirror.serialize() : undefined;
    record.output.flush();
    record.owner = owner;
    return { kind: record.kind, attached: record.jobId !== null, serializedState };
  }

  write(id: string, data: string): void {
    const record = this.ptys.get(id);
    if (!record) return;
    record.onInput?.(data);
    record.proc.write(data);
  }

  /** What a pane types. One that a conversation took over from may still send: its focus, its size. */
  paneInput(id: string, data: string): void {
    if (!this.isKind(id, 'bridge')) this.write(id, data);
  }

  /** A pane's new size. A conversation's client keeps its own. */
  resize(id: string, cols: number, rows: number): void {
    const record = this.ptys.get(id);
    if (!record || record.kind === 'bridge') return;
    record.mirror?.resize(cols, rows);
    try {
      record.proc.resize(cols, rows);
    } catch {
      // EBADF can happen during transitions
    }
  }

  /**
   * The pane's kill: a start in flight for the id spawns nothing. Resolves
   * once the process is gone, so a respawn into the id never races it. A
   * conversation's client at the id is not the pane's: it may have taken the
   * pane's place before this came.
   */
  async kill(id: string): Promise<void> {
    this.starts.supersede(id);
    if (this.isKind(id, 'bridge')) return;
    return this.remove(id);
  }

  /**
   * Remove the id's record and end its process; a start in flight is left to
   * its caller. `notify`: send the owner the exit the process's own would
   * have sent (the removal silences that one), so an open agent pane shows
   * the Detached card instead of freezing; `reattach` tells it Dash starts
   * the session again right after.
   */
  remove(id: string, opts: { notify?: 'exit' | 'reattach' } = {}): Promise<void> {
    const record = this.ptys.get(id);
    if (!record) return Promise.resolve();
    if (opts.notify && record.owner) {
      sendTo(
        record.owner,
        `pty:exit:${id}`,
        opts.notify === 'reattach' ? { exitCode: 0, reattach: true } : { exitCode: 0 },
      );
    }
    this.detach(id, record, opts.notify === 'reattach');
    return this.end(record);
  }

  /** Quit: end every PTY in parallel (about one grace window), telling no listener. */
  killAll(): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const [id, record] of this.ptys) {
      this.disposeMirror(id, record);
      pending.push(this.end(record));
    }
    this.ptys.clear();
    return Promise.all(pending).then(() => {});
  }

  /** End the PTYs a window owns (it closed), fire-and-forget. */
  killByOwner(owner: WebContents): void {
    this.removeOwned(owner, () => true);
  }

  /**
   * The owner's page is gone (reload, crash): end the PTYs no later page can
   * re-adopt. Ending an attach client only detaches it; the session runs on
   * under the supervisor. No exit event: the page that would show it is gone.
   */
  releasePage(owner: WebContents): void {
    this.droppedPages.set(owner, this.pageOf(owner) + 1);
    this.removeOwned(owner, (record) => !KINDS[record.kind].outlivesPage);
  }

  /** A start that awaits before it spawns: `kill` and a page drop meanwhile refuse it. */
  beginStart(id: string, owner?: WebContents): PtyStart {
    const page = this.pageOf(owner);
    const intent = this.starts.begin(id);
    // A start that awaited across a page drop must not spawn: nothing on the
    // new page would ever own or kill the client.
    const assertSamePage = () => {
      if (owner && this.pageOf(owner) !== page) {
        throw new Error('The page that started this terminal has reloaded');
      }
    };
    return {
      get superseded() {
        return intent.superseded;
      },
      assertSamePage,
      assertWanted: () => {
        assertSamePage();
        this.starts.assertWanted(intent);
      },
      end: () => this.starts.end(intent),
    };
  }

  has(id: string): boolean {
    return this.ptys.has(id);
  }

  isKind(id: string, kind: PtyKind): boolean {
    return this.ptys.get(id)?.kind === kind;
  }

  /** The PTY ids attached to `taskId`, optionally by kind / featureId (never by id prefix). */
  listForTask(taskId: string, opts?: { kinds?: PtyKind[]; featureId?: string }): string[] {
    const result: string[] = [];
    for (const [id, rec] of this.ptys) {
      if (rec.taskId !== taskId) continue;
      if (opts?.kinds && !opts.kinds.includes(rec.kind)) continue;
      if (opts?.featureId && rec.featureId !== opts.featureId) continue;
      result.push(id);
    }
    return result;
  }

  /** Live PTYs by kind (the dev memory log). */
  counts(): Record<PtyKind, number> {
    const counts: Record<PtyKind, number> = {
      agent: 0,
      bridge: 0,
      shell: 0,
      service: 0,
      scaffold: 0,
      signIn: 0,
    };
    for (const record of this.ptys.values()) counts[record.kind] += 1;
    return counts;
  }

  /** The last `lines` lines a mirrored PTY shows, as plain text; null for none at `id` or no mirror. */
  async readText(id: string, lines: number): Promise<string | null> {
    const mirror = this.ptys.get(id)?.mirror;
    return mirror ? mirror.toPlainText(lines) : null;
  }

  /** What a mirrored PTY's screen shows now, its output so far drawn; null for none at `id`. */
  async readScreen(id: string): Promise<TerminalScreen | null> {
    const mirror = this.ptys.get(id)?.mirror;
    return mirror ? mirror.screen() : null;
  }

  /** Serialize every kept mirror to disk (before quit, and on the crash-resilience interval). */
  persistMirrors(): void {
    for (const [id, record] of this.ptys) {
      if (record.mirror && KINDS[record.kind].mirror === 'kept') {
        persistMirrorSync(id, record.mirror);
      }
    }
  }

  /** A live record was removed (killed, replaced, its window or page gone); not on its own exit, nor at quit. */
  onRemoved(listener: (removed: PtyRemoval) => void): void {
    this.removedListeners.push(listener);
  }

  private pageOf(owner: WebContents | undefined): number {
    return owner ? (this.droppedPages.get(owner) ?? 0) : 0;
  }

  private removeOwned(owner: WebContents, which: (record: PtyRecord) => boolean): void {
    for (const [id, record] of this.ptys) {
      if (record.owner === owner && which(record)) {
        this.detach(id, record);
        void this.end(record);
      }
    }
  }

  /**
   * Take a record out: output that arrived before the removal still reaches
   * the pane, ahead of any exit notice; what the dying process prints after
   * is dropped. The mirror is persisted before the kill: a restart into the
   * same id shows the snapshot.
   */
  private detach(id: string, record: PtyRecord, reattach = false): void {
    record.output.flush();
    this.ptys.delete(id);
    for (const listener of this.removedListeners) listener({ id, kind: record.kind, reattach });
    this.disposeMirror(id, record);
  }

  private disposeMirror(id: string, record: PtyRecord): void {
    const mirror = record.mirror;
    record.mirror = null;
    if (!mirror) return;
    if (KINDS[record.kind].mirror === 'kept') persistMirrorSync(id, mirror);
    mirror.dispose();
  }

  private end(record: PtyRecord): Promise<void> {
    return gracefulKillProc(record.proc, KINDS[record.kind].end);
  }
}

/** The app's PTYs. */
export const ptyRegistry = new PtyRegistry();
