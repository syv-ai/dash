import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as os from 'os';
import {
  ACCOUNT_NAME_MAX,
  DEFAULT_ACCOUNT_ID,
  accountName,
  isUnnamed,
  type Account,
} from '@shared/accounts';
import { caught } from '@shared/caught';
import { pathIn } from '@shared/paths';
import { databaseService } from '@main/db';
import { expandUserPath } from '@main/services/projects';
import { telemetryService } from '@main/services/telemetry';
import { broadcast } from '@main/utils/broadcast';
import { IpcError } from '@main/utils/errors';
import { realPathOf } from '@main/utils/samePath';
import { ClaudeHome, DEFAULT_HOME } from './claudePaths';

/** A folder an account can have, or why not: Claude Code keeps one sign-in, one service and one set of jobs per folder. */
function accountDir(input: string, taken: readonly { name: string; home: ClaudeHome }[]): string {
  let dir: string;
  try {
    dir = realPathOf(expandUserPath(input));
  } catch {
    throw new IpcError('Give the full path of a folder, or one from ~.', 'VALIDATION');
  }
  if (pathIn(dir, realPathOf(os.homedir())) !== null) {
    throw new IpcError(
      'That folder holds your home folder. Give the account its own.',
      'VALIDATION',
    );
  }
  for (const { name, home } of taken) {
    const other = realPathOf(home.configDir());
    if (pathIn(other, dir) !== null || pathIn(dir, other) !== null) {
      throw new IpcError(`That folder is ${name}'s, or shares one with it.`, 'VALIDATION');
    }
  }
  return dir;
}

/**
 * The person's Claude accounts, each with its home: the one place a home other
 * than Dash's own environment's is made. Read once at start, so that asking
 * for a home costs no read, and changed only here.
 */
class AccountsServiceImpl {
  /** `changed`: an account was added, renamed or removed. For main; the renderer hears `accounts:changed`. */
  readonly events = new EventEmitter<{ changed: [] }>();
  private accounts: Account[] = [];
  private homes = new Map<string, ClaudeHome>();

  /** Called once, as soon as the database is open. */
  start(): void {
    this.reload();
  }

  private reload(): void {
    this.accounts = databaseService.getAccounts();
    // The same home for an account as long as it is there.
    this.homes = new Map(
      this.accounts.flatMap(({ id, configDir }) =>
        configDir ? [[id, this.homes.get(id) ?? new ClaudeHome(id, configDir)] as const] : [],
      ),
    );
  }

  /** The default account first. */
  list(): readonly Account[] {
    return this.accounts;
  }

  /** Whether there is only the default account, so every home is Dash's own. */
  isOnlyDefault(): boolean {
    return this.homes.size === 0;
  }

  /** The account's home; undefined for one Dash doesn't have. */
  home(id: string): ClaudeHome | undefined {
    return id === DEFAULT_ACCOUNT_ID ? DEFAULT_HOME : this.homes.get(id);
  }

  allHomes(): readonly ClaudeHome[] {
    return [DEFAULT_HOME, ...this.homes.values()];
  }

  /** Its name as the interface has it, for what the person is told. */
  nameOf(id: string): string | undefined {
    const account = this.accounts.find((a) => a.id === id);
    return account && accountName(account);
  }

  /** A name the account can have beside `others`, or why not. */
  private checkedName(input: string, others: readonly Pick<Account, 'name'>[]): string {
    const name = input.trim();
    if (!name) throw new IpcError('Give the account a name.', 'VALIDATION');
    if (name.length > ACCOUNT_NAME_MAX) {
      throw new IpcError(`Keep the name to ${ACCOUNT_NAME_MAX} characters.`, 'VALIDATION');
    }
    if (isUnnamed({ name })) {
      throw new IpcError(
        'Give it another name: Default says nothing of whose it is.',
        'VALIDATION',
      );
    }
    if (others.some((a) => accountName(a).toLowerCase() === name.toLowerCase())) {
      throw new IpcError(`There is an account named ${name} already.`, 'VALIDATION');
    }
    return name;
  }

  private othersThan(id: string): readonly Account[] {
    return this.accounts.filter((a) => a.id !== id);
  }

  /**
   * Add an account on `folder`, made if it isn't there; one that is keeps what
   * it holds. `firstName` names the default account too, or neither is done.
   */
  add(input: { name: string; folder: string; firstName?: string }): Account {
    const others = this.othersThan(DEFAULT_ACCOUNT_ID);
    const firstName =
      input.firstName === undefined ? undefined : this.checkedName(input.firstName, others);
    const name = this.checkedName(
      input.name,
      firstName === undefined ? this.accounts : [{ name: firstName }, ...others],
    );
    const configDir = accountDir(
      input.folder,
      this.accounts.map((a) => ({ name: accountName(a), home: this.home(a.id)! })),
    );
    let isFile = false;
    try {
      isFile = fs.statSync(configDir, { throwIfNoEntry: false })?.isFile() ?? false;
      if (!isFile) {
        // Only the person's, as Claude Code makes its own.
        fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
        fs.accessSync(configDir, fs.constants.W_OK);
      }
    } catch (err) {
      caught('accounts.folder', err, configDir);
      throw new IpcError('Dash could not make or write to that folder.', 'VALIDATION');
    }
    if (isFile) throw new IpcError('That is a file, not a folder.', 'VALIDATION');
    const account = { id: randomUUID(), name, configDir };
    databaseService.addAccount(account);
    if (firstName !== undefined) databaseService.renameAccount(DEFAULT_ACCOUNT_ID, firstName);
    telemetryService.capture('account_added');
    this.changed();
    return account;
  }

  rename(id: string, name: string): void {
    databaseService.renameAccount(id, this.checkedName(name, this.othersThan(id)));
    this.changed();
  }

  /** Forget the account; its folder stays. Whether anything still uses it is the caller's to ask first. */
  remove(id: string): void {
    if (id === DEFAULT_ACCOUNT_ID) {
      throw new IpcError("The default account is Claude Code's own and stays.", 'VALIDATION');
    }
    databaseService.deleteAccount(id);
    this.changed();
  }

  private changed(): void {
    this.reload();
    this.events.emit('changed');
    broadcast('accounts:changed', { count: this.accounts.length });
  }
}

export const accountsService = new AccountsServiceImpl();
