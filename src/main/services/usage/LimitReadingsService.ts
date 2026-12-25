import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import type { AccountLimits, RateLimits } from '@shared/rateLimits';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { broadcast } from '@main/utils/broadcast';
import { createTurns } from '@main/utils/turns';
import { claudeAccount } from '@main/services/claude';
import {
  hasNews,
  NO_READINGS,
  noteReport,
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
  /** The sessions heard from since Dash started. */
  private heard = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly turns = createTurns();

  /** Read what the last run saved in `dir`; the account may have changed while Dash was closed. */
  start(dir: string): Promise<void> {
    this.file = path.join(dir, READINGS_FILE);
    this.state = this.read(this.file);
    this.publish();
    return this.turns('readings', async () => {
      const account = await claudeAccount();
      if (!account || account.key === this.state.account) return;
      this.state = { ...this.state, account: account.key };
      this.publish();
    });
  }

  /** The limits to show now; null until the account has reported any. */
  get(): AccountLimits | null {
    return shownReadings(this.state, Date.now());
  }

  /** What a session's status line says of the limits: none before its first reply. */
  noteLimits(sessionId: string, limits: RateLimits): Promise<void> {
    return this.turns('readings', async () => {
      const heard = this.heard.has(sessionId);
      this.heard.add(sessionId);
      // The account is read only for news: a status line comes many times a minute.
      if (!hasNews(this.state, sessionId, limits)) return;
      const account = (await claudeAccount()) ?? {
        key: this.state.account ?? 'unknown',
        plan: null,
      };
      this.state = noteReport(this.state, { account, sessionId, limits, heard }, Date.now());
      this.save();
      this.publish();
    });
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.file = null;
    this.state = NO_READINGS;
    this.heard.clear();
  }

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
      return savedReadings(fs.readFileSync(file, 'utf8'), Date.now());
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
