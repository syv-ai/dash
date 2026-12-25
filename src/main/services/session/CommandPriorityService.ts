import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { sourceFileHook } from '@main/utils/envFileHook';
import { caught } from '@shared/caught';
import { DEFAULT_COMMAND_PRIORITY, type CommandPriority } from '@shared/commandPriority';
import { commandPriorityScript } from './commandPriority';

/**
 * Keeps the file that puts a task's Bash commands below the person's own apps
 * at the level Settings holds. macOS only: Linux's autogroup scheduling weighs
 * a `nice` value only against the same session's processes, so it would not
 * yield to other apps, and Windows has no counterpart here.
 *
 * @internal Exported for its tests.
 */
export class CommandPriorityService {
  private written: CommandPriority | null = null;

  constructor(
    private readonly file = () =>
      path.join(app.getPath('userData'), 'session-env', 'command-priority.sh'),
  ) {}

  /**
   * Before any session starts. A file from the last run stands until the
   * renderer pushes the setting: it holds what the person chose.
   */
  start(): void {
    if (this.supported() && !fs.existsSync(this.file())) this.set(DEFAULT_COMMAND_PRIORITY);
  }

  /** Takes effect at each session's next command. */
  set(priority: CommandPriority): void {
    if (!this.supported() || priority === this.written) return;
    const file = this.file();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Atomic: a command may source it at any moment.
      writeFileAtomic(file, commandPriorityScript(priority));
      this.written = priority;
    } catch (err) {
      caught('commandPriority.write', err, 'the priority was not written');
    }
  }

  /** The SessionStart hooks that have a task's commands source the file, at either level, so a change needs no restart. */
  sessionStart(): { type: 'command'; command: string }[] {
    return this.supported() ? [sourceFileHook(this.file())] : [];
  }

  private supported(): boolean {
    return process.platform === 'darwin';
  }
}

export const commandPriorityService = new CommandPriorityService();
