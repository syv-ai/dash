import * as path from 'path';
import type { DevMemoryFields, RendererMemoryReport } from '@shared/devMemory';
import { appendRotating } from './rotatingLog';

/** The dev memory log (D205), in Dash's data folder; `pnpm memlog` reads it. */
export const MEMORY_LOG_FILE = 'memory-log.jsonl';
/** What a full log rotates into (replaced on each rotation). */
export const MEMORY_LOG_ROTATED_FILE = 'memory-log.1.jsonl';
/** ~1.5 KB a sample a minute plus events: about a day a file. */
const MAX_LOG_BYTES = 2 * 1024 * 1024;

/**
 * A dev run's memory log: one `sample` line a minute (written by
 * `systemHealthService`) and an `event` line for each lifecycle step that can
 * move memory, so a jump in a sample lines up with what happened before it.
 * Off until `start`, which only a dev run calls, so every `event` call site
 * is a no-op in a packaged build. Writing never throws; the first failure is
 * logged once.
 */
export class DevMemoryLog {
  private dir: string | null = null;
  private failed = false;
  private awaiting: ((report: RendererMemoryReport) => void) | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  start(dir: string): void {
    this.dir = dir;
  }

  get on(): boolean {
    return this.dir !== null;
  }

  event(name: string, fields?: DevMemoryFields): void {
    if (!this.on) return;
    this.write({ ...fields, t: this.iso(), type: 'event', name });
  }

  /** One sample's line: `buildMemoryRecord`'s record (services/health). */
  sample(record: object): void {
    if (!this.on) return;
    this.write({ t: this.iso(), type: 'sample', ...record });
  }

  /**
   * The renderer's report for this sample: `ask` sends the request, and the
   * reply (`noteRenderer`) resolves it; null when none lands within
   * `timeoutMs` (a busy or reloading page), so a sample never waits long.
   * A later request supersedes an earlier one.
   */
  requestRenderer(ask: () => void, timeoutMs: number): Promise<RendererMemoryReport | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.awaiting === reply) this.awaiting = null;
        resolve(null);
      }, timeoutMs);
      const reply = (report: RendererMemoryReport) => {
        clearTimeout(timer);
        resolve(report);
      };
      this.awaiting = reply;
      ask();
    });
  }

  /** The renderer's reply to `requestRenderer`; an unasked one is dropped. */
  noteRenderer(report: RendererMemoryReport): void {
    const reply = this.awaiting;
    this.awaiting = null;
    reply?.(report);
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private write(line: object): void {
    try {
      appendRotating(
        path.join(this.dir!, MEMORY_LOG_FILE),
        path.join(this.dir!, MEMORY_LOG_ROTATED_FILE),
        MAX_LOG_BYTES,
        `${JSON.stringify(line)}\n`,
      );
    } catch (err) {
      if (!this.failed) console.warn('[devMemoryLog] writing the log failed:', err);
      this.failed = true;
    }
  }
}

/** The app's one log; `main.ts` starts it on a dev run. */
export const devMemoryLog = new DevMemoryLog();
