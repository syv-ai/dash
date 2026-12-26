import * as fs from 'fs';
import * as path from 'path';
import { powerMonitor } from 'electron';
import { caught } from '@shared/caught';
import type { AccountLimits, RateLimits } from '@shared/rateLimits';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { broadcast } from '@main/utils/broadcast';
import { createTurns } from '@main/utils/turns';
import { appHome, claudeAccount, homeOf } from '@main/services/claude';
import {
  hasNews,
  NO_READINGS,
  noteReport,
  noteSession,
  savedReadings,
  shownReadings,
  type LimitReadings,
} from './limitReadings';

/** In Dash's data folder: the readings, by session id and by a hash of the account. */
const READINGS_FILE = 'limit-readings.json';
/** setTimeout's ceiling; past it a timer fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The one owner of what the account has used of its limits (limitReadings):
 * takes each session's reports, saves what they change, and sends the windows
 * the reading to show (`usage:rateLimits`). Saved with each session's last
 * figures, so that a session that repeats an old one after a restart of Dash
 * is still known to repeat it.
 */
class LimitReadingsServiceImpl {
  private state: LimitReadings = NO_READINGS;
  private file: string | null = null;
  /** What each task's process last reported since Dash started, whichever session id it gave. */
  private byTask = new Map<string, RateLimits>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly turns = createTurns();

  /** Read what the last run saved in `dir`; the account may have changed while Dash was closed. */
  start(dir: string): Promise<void> {
    this.file = path.join(dir, READINGS_FILE);
    this.state = this.read(this.file);
    this.publish();
    powerMonitor.on('resume', this.onResume);
    return this.turns('readings', async () => {
      const account = await claudeAccount(appHome());
      if (!account) return;
      this.state = { ...this.state, account: account.key, plan: account.plan };
      this.publish();
    });
  }

  /** The limits to show now; null until the account has reported any. */
  get(): AccountLimits | null {
    return shownReadings(this.state, Date.now());
  }

  /** What a task's status line says of the limits: none before its process's first reply. */
  noteLimits(taskId: string, sessionId: string, limits: RateLimits): Promise<void> {
    // Now: by its turn the task can be deleted, and nothing says whose account it was on.
    const home = homeOf(taskId);
    return this.turns('readings', async () => {
      const last = this.byTask.get(taskId);
      this.byTask.set(taskId, limits);
      // The account is read only for news: a status line comes many times a minute.
      if (!hasNews(limits, this.state.sessions[sessionId])) return;
      if (!hasNews(limits, last)) {
        this.state = noteSession(this.state, { sessionId, limits }, Date.now());
        this.save();
        return;
      }
      const account = (await claudeAccount(home)) ?? {
        key: this.state.account ?? 'unknown',
        plan: this.state.plan,
      };
      const report = { account, sessionId, limits, fresh: last !== undefined };
      this.state = noteReport(this.state, report, Date.now());
      this.save();
      this.publish();
    });
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.file = null;
    this.state = NO_READINGS;
    this.byTask.clear();
    powerMonitor.removeListener('resume', this.onResume);
  }

  /** A timer runs late after a sleep, so a window may have ended meanwhile. */
  private onResume = (): void => this.publish();

  /** Send the limits, and again as the next window ends. */
  private publish(): void {
    const limits = this.get();
    broadcast('usage:rateLimits', limits);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const resets = Object.values(limits ?? {}).flatMap((info) => info?.resetsAt || []);
    if (resets.length === 0) return;
    const delay = Math.min(Math.min(...resets) * 1000 - Date.now(), MAX_TIMER_MS);
    this.timer = setTimeout(() => this.publish(), delay);
    this.timer.unref?.();
  }

  private read(file: string): LimitReadings {
    try {
      return savedReadings(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      caught('limitReadings.read', err);
      return NO_READINGS;
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      writeFileAtomic(this.file, JSON.stringify(this.state));
    } catch (err) {
      caught('limitReadings.write', err, 'the limit readings were not saved');
    }
  }
}

export const limitReadingsService = new LimitReadingsServiceImpl();
