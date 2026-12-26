import { joinNames } from '@shared/accounts';
import type { UsageLimitHit } from '@shared/rateLimits';
import { broadcast } from '@main/utils/broadcast';
import { accountsService, claudeHomes, homeOf } from '@main/services/claude';
import { activityMonitor } from '@main/services/session';
import { limitReadingsService } from './LimitReadingsService';
import {
  freeTasks,
  hitLimit,
  inferLimitHit,
  limitExpired,
  NO_LIMIT,
  type UsageLimitState,
} from './usageLimitState';

/** setTimeout's ceiling (~24.8 days); a weekly reset is re-armed past it. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The usage limits the accounts are at (usageLimitState), one state per login,
 * as a limit is a login's. A StopFailure `rate_limit` sets it; it holds until
 * the window's reset time passes, Claude Code's auto-resume fires (the limit is
 * over), or a turn of any task on that login succeeds. On clearing, the tasks
 * it turned red go back to idle.
 */
class UsageLimitServiceImpl {
  /** By `limitReadingsService.loginKey`; a login at no limit has none. */
  private readonly limits = new Map<string, UsageLimitState>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Another login at an account: its limit, or none, is the one to show there.
    limitReadingsService.events.on('logins', () => {
      if (this.limits.size > 0) this.emit();
    });
  }

  /** The limit each account is at, by its id; none for one that isn't. */
  get(): Record<string, UsageLimitHit> {
    return Object.fromEntries(
      claudeHomes().flatMap(({ id }) => {
        const hit = this.limits.get(limitReadingsService.loginKey(id))?.hit;
        return hit ? [[id, hit]] : [];
      }),
    );
  }

  /**
   * A turn ended on `rate_limit`: the hit to notify about, once per hit, and
   * where there are several accounts those it is for; null for a repeat.
   */
  async noteRateLimited(
    ptyId: string,
    text: string | undefined,
  ): Promise<{ hit: UsageLimitHit; account: string | undefined } | null> {
    const home = homeOf(ptyId);
    // Read now: a `/login` past a limit can land on one that is at its own.
    const login = await limitReadingsService.currentLoginKey(home);
    const now = Date.now();
    const held = this.limits.get(login) ?? NO_LIMIT;
    const limits = limitReadingsService.get()[home.id]?.limits;
    const r = hitLimit(held, ptyId, inferLimitHit(text, limits, now), now);
    this.limits.set(login, r.state);
    if (r.state.hit !== held.hit) {
      this.arm();
      this.emit();
    }
    if (!r.notify || !r.state.hit) return null;
    return { hit: r.state.hit, account: this.accountsOn(login) };
  }

  /** The accounts signed in as `login`, by name; undefined with one account, where there is none to tell apart. */
  private accountsOn(login: string): string | undefined {
    if (accountsService.isOnlyDefault()) return undefined;
    const on = accountsService
      .list()
      .filter(({ id }) => limitReadingsService.loginKey(id) === login);
    return joinNames(on.map(({ name }) => name));
  }

  /** The limit of the task's account is over: a turn succeeded, or auto-resume fired (or found it reset). */
  noteLimitOver(taskId: string): void {
    if (this.limits.size === 0) return;
    const { id } = homeOf(taskId);
    const own = limitReadingsService.loginKey(id);
    // A `/login` past a limit: the old login's stands, but holds no task of this account's.
    for (const [login, held] of this.limits) {
      if (login === own) continue;
      const { state, revert } = freeTasks(held, (task) => homeOf(task).id === id);
      this.limits.set(login, state);
      this.putBack(revert);
    }
    if (this.limits.has(own)) this.clear([own]);
  }

  stop(): void {
    this.disarm();
    this.limits.clear();
  }

  private clear(logins: readonly string[]): void {
    for (const login of logins) {
      const tasks = [...(this.limits.get(login)?.tasks ?? [])];
      this.limits.delete(login);
      this.putBack(tasks);
    }
    this.arm();
    this.emit();
  }

  private putBack(tasks: readonly string[]): void {
    for (const id of tasks) activityMonitor.clearError(id, 'rate_limit');
  }

  /** One timer, for the next of the limits to reset. */
  private arm(): void {
    this.disarm();
    const resets = [...this.limits.values()].flatMap(({ hit }) => hit?.resetsAt || []);
    if (resets.length === 0) return;
    const delay = Math.max(0, Math.min(...resets) * 1000 - Date.now());
    this.timer = setTimeout(
      () => {
        const now = Date.now();
        const over = [...this.limits].flatMap(([key, held]) =>
          limitExpired(held, now) ? [key] : [],
        );
        if (over.length > 0) this.clear(over);
        else this.arm();
      },
      Math.min(delay, MAX_TIMER_MS),
    );
    this.timer.unref?.();
  }

  private disarm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private emit(): void {
    broadcast('usage:limit', this.get());
  }
}

export const usageLimitService = new UsageLimitServiceImpl();
