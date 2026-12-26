import type { WebContents } from 'electron';
import * as path from 'path';
import { Worker } from 'worker_threads';
import { caught } from '@shared/caught';
import { broadcast } from '@main/utils/broadcast';
import { htmlPages } from './HtmlPages';
import { BEAT_MS, BEATS, ENDED } from './pageGuardBeat';
import { pageProcesses } from './pageProcesses';

/** What the guard needs of its thread. */
type GuardThread = Pick<Worker, 'postMessage' | 'on' | 'unref' | 'terminate'>;

const startGuardThread = (shared: Int32Array): GuardThread =>
  new Worker(path.join(__dirname, 'pageGuardThread.js'), { workerData: shared });

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    // Gone, or another user's by now: either way no page's.
    return false;
  }
}

/**
 * Keeps a page whose scripts run (`HtmlPages`) from freezing Dash. Its own
 * process isn't enough: every console line and every message to its parent
 * passes through main, so a page that sends them without end leaves main no
 * time for anything else, closing the page included. While such a page has a
 * process, main beats and a thread listens (`pageGuardThread`); when the beat
 * stops, the thread ends the pages' processes, all of them, as nothing outside
 * says which one it was.
 *
 * That is what an untrusted page did, not a fault of Dash's, so it isn't
 * reported: the person is told, in the preview's bar.
 */
export class PageGuard {
  private readonly shared = new Int32Array(new SharedArrayBuffer(8));
  /** The processes that hold only such pages, each with the file versions it shows. Kept until the
   *  process is gone, not its frame: Chromium takes seconds to end one that hangs. */
  private readonly running = new Map<number, ReadonlySet<string>>();
  private guard: { thread: GuardThread; beat: NodeJS.Timeout } | null = null;

  constructor(
    private readonly onEnded: (versions: string[]) => void,
    private readonly startThread: (shared: Int32Array) => GuardThread = startGuardThread,
  ) {}

  /** Watch the processes of the pages `window` shows, from each one's commit, before its scripts run. */
  follow(window: Pick<WebContents, 'on' | 'mainFrame'>): void {
    window.on('did-frame-navigate', () => {
      this.settle();
      const { pages, others } = pageProcesses(window.mainFrame, (url) => htmlPages.versionAt(url));
      for (const pid of others) this.running.delete(pid);
      for (const [pid, versions] of pages) {
        this.running.set(pid, new Set([...(this.running.get(pid) ?? []), ...versions]));
      }
      this.update();
    });
  }

  /** Tell whose pages the thread ended, if it did since the last look. */
  private settle(): void {
    if (Atomics.exchange(this.shared, ENDED, 0) === 0) return;
    const versions = new Set([...this.running.values()].flatMap((shown) => [...shown]));
    this.running.clear();
    this.onEnded([...versions]);
  }

  private beat(): void {
    Atomics.add(this.shared, BEATS, 1);
    this.settle();
    const gone = [...this.running.keys()].filter((pid) => !isAlive(pid));
    for (const pid of gone) this.running.delete(pid);
    if (gone.length > 0 || this.running.size === 0) this.update();
  }

  /** Name the processes to the thread, which runs only while there are any. */
  private update(): void {
    if (this.running.size === 0) return this.stop();
    this.guard ??= this.start();
    this.guard.thread.postMessage([...this.running.keys()]);
  }

  private start(): { thread: GuardThread; beat: NodeJS.Timeout } {
    const thread = this.startThread(this.shared);
    thread.on('error', (error) => {
      caught('pageGuard.thread', error, 'no page is watched until the next one starts');
      this.stop();
    });
    // Neither keeps Dash from quitting.
    thread.unref();
    return { thread, beat: setInterval(() => this.beat(), BEAT_MS).unref() };
  }

  private stop(): void {
    if (!this.guard) return;
    clearInterval(this.guard.beat);
    void this.guard.thread.terminate();
    this.guard = null;
  }
}

export const pageGuard = new PageGuard((versions) =>
  broadcast('editor:pagesStopped', { versions }),
);
