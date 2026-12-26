import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import { powerMonitor } from 'electron';
import { caught } from '@shared/caught';
import type { AccountReading, RateLimits } from '@shared/rateLimits';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { broadcast } from '@main/utils/broadcast';
import { createTurns } from '@main/utils/turns';
import {
  accountsService,
  claudeAccount,
  claudeHomes,
  homeOf,
  type ClaudeHome,
} from '@main/services/claude';
import {
  hasNews,
  keepAccounts,
  loginOf,
  NO_READINGS,
  noteReply,
  noteReport,
  noteSession,
  savedReadings,
  shownReading,
  type LimitReadings,
} from './limitReadings';

/** In Dash's data folder: the readings, by session id and by a hash of the login. */
const READINGS_FILE = 'limit-readings.json';
/** setTimeout's ceiling; past it a timer fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** How soon a login as somebody else is seen: a look at each state file's time this often. */
const LOGIN_POLL_MS = 5_000;
/** Replies that say the same figures count as news of their age this far apart: it is shown in minutes. */
const HEARD_STEP_MS = 60_000;

/** What a task's process last reported. */
interface TaskReport {
  sessionId: string;
  limits: RateLimits;
  /** How long its session has waited on the API so far: longer than before, and a reply came. */
  apiMs: number;
  /** Set aside, as nothing says which login its figures are of; its session's next reply does. */
  isDoubtful?: boolean;
}

/**
 * The one owner of what each account has used of its limits (limitReadings):
 * takes each session's reports, files them under who is signed in to the
 * account of the task that reported, saves what they change, and sends the
 * windows every account's reading (`usage:rateLimits`). Saved with each
 * session's last figures, so that a session that repeats an old one after a
 * restart of Dash is still known to repeat it.
 */
class LimitReadingsServiceImpl {
  /** `logins`: somebody else is signed in to an account, or an account came or went. */
  readonly events = new EventEmitter<{ logins: [] }>();
  private state: LimitReadings = NO_READINGS;
  private file: string | null = null;
  /** By task, since Dash started, whichever session id it gave. */
  private byTask = new Map<string, TaskReport>();
  /** Each login's number for the windows, which get no hash. */
  private numbers = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watches = new Map<string, () => void>();
  private pollMs = LOGIN_POLL_MS;
  private readonly turns = createTurns();

  /** Read what the last run saved in `dir`; an account's login may have changed while Dash was closed. */
  start(dir: string, { pollMs = LOGIN_POLL_MS } = {}): Promise<void> {
    this.file = path.join(dir, READINGS_FILE);
    this.pollMs = pollMs;
    this.state = this.read(this.file);
    this.publish();
    powerMonitor.on('resume', this.onResume);
    accountsService.events.on('changed', this.onAccounts);
    return this.syncAccounts();
  }

  /** What each account has to show now, by its id; none for one that has reported nothing. */
  get(): Record<string, AccountReading> {
    const now = Date.now();
    return Object.fromEntries(
      claudeHomes().flatMap(({ id }) => {
        const login = loginOf(this.state, id);
        const reading = shownReading(this.state, login, now);
        return reading ? [[id, { ...reading, login: this.numberOf(login.key) }]] : [];
      }),
    );
  }

  /** `loginKey` as it is now, read after every report before this. */
  currentLoginKey(home: ClaudeHome): Promise<string> {
    return this.turns('readings', async () => {
      await this.readLogin(home);
      return this.loginKey(home.id);
    });
  }

  /** Who is signed in to an account when last read, as a key for main alone: a hash. */
  loginKey(accountId: string): string {
    return loginOf(this.state, accountId).key;
  }

  /**
   * What a task's status line says of the limits, none before its process's
   * first reply, and how long its session has waited on the API.
   */
  noteLimits(taskId: string, sessionId: string, limits: RateLimits, apiMs = 0): Promise<void> {
    // Now: by its turn the task can be deleted, and nothing says whose account it was on.
    const home = homeOf(taskId);
    return this.turns('readings', async () => {
      const last = this.byTask.get(taskId);
      const hasReplied = last?.sessionId === sessionId && apiMs > last.apiMs;
      const isSettled = !!last?.isDoubtful && hasReplied;
      const isRepeat = !hasNews(limits, last?.limits);
      const isDoubtful = isRepeat && !isSettled && last?.isDoubtful;
      this.byTask.set(taskId, { sessionId, limits, apiMs, isDoubtful });
      // The login is read only for news: a status line comes many times a minute.
      if (!isSettled && !hasNews(limits, this.state.sessions[sessionId])) {
        if (hasReplied) await this.noteReply(home, limits);
        return;
      }
      if (!isSettled && isRepeat) {
        // The figures of the session its process had before, so of that one's login.
        const login = last && this.state.sessions[last.sessionId]?.login;
        this.state = noteSession(this.state, { sessionId, limits, login }, Date.now());
        this.save();
        return;
      }
      await this.readLogin(home);
      const login = loginOf(this.state, home.id);
      const report = { login, sessionId, limits, fresh: last !== undefined };
      const next = noteReport(this.state, report, Date.now());
      // Noted for its session alone.
      if (next.accounts === this.state.accounts) {
        this.byTask.set(taskId, { sessionId, limits, apiMs, isDoubtful: true });
      }
      this.state = next;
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
    accountsService.events.removeListener('changed', this.onAccounts);
    for (const unwatch of this.watches.values()) unwatch();
    this.watches.clear();
  }

  /** A reply that said its session's last figures again. */
  private async noteReply(home: ClaudeHome, limits: RateLimits): Promise<void> {
    const heardAt = this.get()[home.id]?.heardAt ?? 0;
    if (Date.now() - heardAt < HEARD_STEP_MS) return;
    await this.readLogin(home);
    const next = noteReply(this.state, { login: this.loginKey(home.id), limits }, Date.now());
    if (next === this.state) return;
    this.state = next;
    this.save();
    this.publish();
  }

  /** A timer runs late after a sleep, so a window may have ended meanwhile. */
  private onResume = (): void => this.publish();

  private onAccounts = (): void => void this.syncAccounts();

  /** Follow the login of each account Dash has now, and of no other. */
  private syncAccounts(): Promise<void> {
    const homes = claudeHomes();
    const ids = new Set(homes.map(({ id }) => id));
    for (const [id, unwatch] of this.watches) {
      if (ids.has(id)) continue;
      unwatch();
      this.watches.delete(id);
    }
    for (const home of homes) {
      if (!this.watches.has(home.id)) this.watches.set(home.id, this.watchLogin(home));
    }
    return this.turns('readings', async () => {
      if (!this.file) return;
      this.state = keepAccounts(this.state, ids);
      // Before the reads: they can all find the logins as they were.
      this.loginsMoved();
      for (const home of homes) await this.readLogin(home);
    });
  }

  /**
   * Nothing tells of a `/login`, in a task or in any terminal, and the figures
   * of whoever was signed in before must go at once, not with the next reply. By
   * the file's time and not by `fs.watch`: Claude Code replaces the file, and the
   * default account's is in the home folder.
   */
  private watchLogin(home: ClaudeHome): () => void {
    const file = home.stateFile();
    const look = () => void this.turns('readings', () => this.readLogin(home));
    fs.watchFile(file, { interval: this.pollMs, persistent: false }, look);
    return () => fs.unwatchFile(file, look);
  }

  /** Read who is signed in, and tell of somebody else, whatever asked; one that can't be read just now stays as it was. */
  private async readLogin(home: ClaudeHome): Promise<void> {
    const login = await claudeAccount(home);
    // Stopped, or the account removed, while it was read.
    if (!login || !this.file || !claudeHomes().includes(home)) return;
    const before = loginOf(this.state, home.id);
    if (login.key === before.key && login.plan === before.plan) return;
    this.state = { ...this.state, logins: { ...this.state.logins, [home.id]: login } };
    this.loginsMoved();
  }

  private loginsMoved(): void {
    this.save();
    this.publish();
    this.events.emit('logins');
  }

  private numberOf(key: string): number {
    const known = this.numbers.get(key);
    if (known !== undefined) return known;
    this.numbers.set(key, this.numbers.size);
    return this.numbers.size - 1;
  }

  /** Send the readings, and again as the next window ends. */
  private publish(): void {
    const readings = this.get();
    broadcast('usage:rateLimits', readings);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const resets = Object.values(readings).flatMap(({ limits }) =>
      Object.values(limits).flatMap((info) => info?.resetsAt || []),
    );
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
