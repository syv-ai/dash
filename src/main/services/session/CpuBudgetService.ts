import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { app } from 'electron';
import type { EventEmitter } from 'events';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { sourceFileHook } from '@main/utils/envFileHook';
import { caught } from '@shared/caught';
import type { ActivityInfo } from '@shared/activity';
import { activityEvents, activityMonitor, type ActivityEventMap } from './ActivityMonitor';
import { cpuBudget, cpuBudgetScript, tasksMidTurn } from './cpuBudget';
import { supervisorService } from './SupervisorService';

/** A turn's hooks arrive in bursts; one write covers them. */
const WRITE_DELAY_MS = 1000;

interface CpuBudgetDeps {
  events: Pick<EventEmitter<ActivityEventMap>, 'on' | 'off'>;
  /** Emits `sessions` once a listing has been applied to the activity. */
  listings: Pick<EventEmitter, 'once' | 'off'>;
  /** Every session's activity right now. */
  activity: () => Record<string, ActivityInfo>;
  cores: () => number;
  file: () => string;
}

const APP_DEPS: CpuBudgetDeps = {
  events: activityEvents,
  listings: supervisorService,
  activity: () => activityMonitor.getAll(),
  cores: () => os.availableParallelism(),
  file: () => path.join(app.getPath('userData'), 'session-env', 'cpu-budget.sh'),
};

/**
 * Keeps the file behind `DASH_CPU_BUDGET` at an equal share of the cores for
 * each task in the middle of a turn. None of it on Windows: hooks run through
 * Git Bash there, and sourcing a `C:\` path from it is unproven.
 *
 * @internal Exported for its tests.
 */
export class CpuBudgetService {
  private written: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: CpuBudgetDeps = APP_DEPS) {}

  /**
   * Before any session starts, so its first command finds the file. One from
   * the last run stands until the first listing: sessions work on while Dash
   * is closed, and until then their activity is unknown, not idle.
   */
  start(): void {
    if (!this.supported()) return;
    if (!fs.existsSync(this.deps.file())) this.write();
    this.deps.listings.once('sessions', this.onFirstListing);
  }

  /** Leaves the file: sessions outlive Dash and keep its last value. */
  dispose(): void {
    this.deps.listings.off('sessions', this.onFirstListing);
    this.deps.events.off('change', this.onChange);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** The SessionStart hooks that give a task's commands the budget. */
  sessionStart(): { type: 'command'; command: string }[] {
    return this.supported() ? [sourceFileHook(this.deps.file())] : [];
  }

  private supported(): boolean {
    return process.platform !== 'win32';
  }

  private onFirstListing = (): void => {
    this.write();
    this.deps.events.on('change', this.onChange);
  };

  private onChange = (): void => {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.write();
    }, WRITE_DELAY_MS);
  };

  private write(): void {
    const budget = cpuBudget(this.deps.cores(), tasksMidTurn(this.deps.activity()));
    if (budget === this.written) return;
    const file = this.deps.file();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Atomic: a command may source it at any moment.
      writeFileAtomic(file, cpuBudgetScript(budget));
      this.written = budget;
    } catch (err) {
      caught('cpuBudget.write', err, 'the budget was not written');
    }
  }
}

export const cpuBudgetService = new CpuBudgetService();
