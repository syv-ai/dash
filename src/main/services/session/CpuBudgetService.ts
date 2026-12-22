import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { app } from 'electron';
import type { EventEmitter } from 'events';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import type { ActivityInfo } from '@shared/activity';
import { activityEvents, activityMonitor, type ActivityEventMap } from './ActivityMonitor';
import { sessionCounts } from './activityTelemetry';
import { cpuBudget, cpuBudgetHook, cpuBudgetScript } from './cpuBudget';

/** A turn's hooks arrive in bursts; one write covers them. */
const WRITE_DELAY_MS = 1000;

interface CpuBudgetDeps {
  events: Pick<EventEmitter<ActivityEventMap>, 'on' | 'off'>;
  /** Every session's activity right now. */
  activity: () => Record<string, ActivityInfo>;
  cores: () => number;
  file: () => string;
}

const APP_DEPS: CpuBudgetDeps = {
  events: activityEvents,
  activity: () => activityMonitor.getAll(),
  cores: () => os.availableParallelism(),
  file: () => path.join(app.getPath('userData'), 'session-env', 'cpu-budget.sh'),
};

/**
 * Keeps the file behind `DASH_CPU_BUDGET` at the working tasks' equal share of
 * the cores. None of it on Windows: hooks run through Git Bash there, and
 * sourcing a `C:\` path from it is unproven.
 *
 * @internal Exported for its tests.
 */
export class CpuBudgetService {
  private written: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: CpuBudgetDeps = APP_DEPS) {}

  /** Before any session starts, so its first command finds the file. */
  start(): void {
    if (!this.supported()) return;
    this.write();
    this.deps.events.on('change', this.onChange);
  }

  /** Leaves the file: sessions outlive Dash and keep its last value. */
  dispose(): void {
    this.deps.events.off('change', this.onChange);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** The SessionStart hooks that give a task's commands the budget. */
  sessionStart(): { type: 'command'; command: string }[] {
    return this.supported() ? [cpuBudgetHook(this.deps.file())] : [];
  }

  private supported(): boolean {
    return process.platform !== 'win32';
  }

  private onChange = (): void => {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.write();
    }, WRITE_DELAY_MS);
  };

  private write(): void {
    const budget = cpuBudget(this.deps.cores(), sessionCounts(this.deps.activity()).busy);
    if (budget === this.written) return;
    const file = this.deps.file();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Atomic: a command may source it at any moment.
      writeFileAtomic(file, cpuBudgetScript(budget));
      this.written = budget;
    } catch (err) {
      console.error('[CpuBudget] writing the budget failed:', err);
    }
  }
}

export const cpuBudgetService = new CpuBudgetService();
