import type { ActivityState } from '@shared/activity';
import type { SessionPermissionMode, Task, TaskModel } from '@shared/types';
import type { TaskTokenTotals } from '@shared/tokenStats';
import { ago, fullDate, parseDbTime } from '@shared/time';
import { flagNoteText, validateExtraArgs } from '@shared/extraArgs';
import { EFFORT_LABELS } from '@shared/effort';
import { unreadableEnvMessage } from '@shared/taskEnv';
import { isOrchestratorTask } from '@shared/orchestrator';
import { agentState, liveModelDiffers, STATE_LABELS, stateLabel } from '@renderer/features/tasks';
import { tildePath, formatCost, formatTokensPrecise } from '@renderer/lib';

/** One key/value line in the Details tab. */
export interface DetailRow {
  label: string;
  value: string;
  /** Hover text: the exact value behind a rounded one. */
  title?: string;
  /** Text a copy button beside the value puts on the clipboard (ids, the
   *  full path behind a `~` one). */
  copy?: string;
  /** The value is command text (extra arguments): set in the code font. */
  mono?: boolean;
  /** A caution chip after the value, with this as its tooltip. */
  caution?: string;
  /** The value is on its way: the row keeps its place with a skeleton. */
  pending?: boolean;
}

export interface TaskDetailsInput {
  task: Task;
  /** None before its project's tasks load. */
  tokens: TaskTokenTotals | undefined;
  projectName: string | null;
  /** Its project is a git checkout (`selectProjectHasGit`): else no Kind, as a
   *  plain folder's tasks all run in it. */
  hasGit: boolean;
  /** The main task it is under, by name. */
  mainTaskName: string | null;
  /** The task that created it through the control API, by name; null when that is its main task. */
  createdByName: string | null;
  /** The live model from the session's status line, if it has reported. */
  liveModel: string | null;
  /** Context window used, 0–100; null until the session has replied. */
  contextPercent: number | null;
  showCost: boolean;
  /** The session's live state, absent while Dash isn't attached to one. */
  activity: ActivityState | null;
  /** The mode the session's hooks last reported, if it has. */
  livePermissionMode: SessionPermissionMode | null;
  /** When the conversation last changed (its transcript's mtime, epoch ms); undefined until read. */
  lastActiveMs: number | null | undefined;
  homeDir: string;
  /** Epoch ms: "4 minutes ago" is measured from it. */
  now: number;
}

/** The Details tab's plain sections; the rich ones (git, PRs, linked items,
 *  prompt) render from their own sources. */
export interface TaskDetailSections {
  task: DetailRow[];
  session: DetailRow[];
  usage: DetailRow[];
}

const PERMISSION_LABELS: Record<SessionPermissionMode, string> = {
  default: 'Ask every time',
  plan: 'Plan',
  acceptEdits: 'Accept edits',
  auto: 'Auto (classifier approves safe actions)',
  dontAsk: "Don't ask",
  bypassPermissions: 'Skip all prompts',
};

/** The session's state now, in the task dot's words: live when attached;
 *  else asleep, with when it last stopped or that it never started. The task
 *  on screen has been seen, so a finished session reads as idle. */
function sessionState(task: Task, activity: ActivityState | null): string {
  const state = agentState(activity ? { state: activity } : undefined, false);
  if (state !== 'asleep') return STATE_LABELS[state];
  const stopped = parseDbTime(task.sessionStoppedAt);
  if (stopped) return `${STATE_LABELS.asleep} since ${fullDate(stopped)}`;
  return task.jobId || activity === 'stopped'
    ? STATE_LABELS.asleep
    : stateLabel('asleep', 'Never started');
}

const MODEL_LABELS: Record<TaskModel, string> = {
  default: 'Claude Code default',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
};

/** "Active now" while the session works, else its conversation's last change (without a
 *  transcript, when it stopped) as "4 minutes ago"; null when it never ran. */
export function lastActiveRow(
  input: Pick<TaskDetailsInput, 'task' | 'activity' | 'lastActiveMs' | 'now'>,
): DetailRow | null {
  if (input.activity === 'busy') return { label: 'Last active', value: 'Active now' };
  if (input.lastActiveMs === undefined && input.task.sessionId) {
    return { label: 'Last active', value: '', pending: true };
  }
  const ms = input.lastActiveMs ?? parseDbTime(input.task.sessionStoppedAt)?.getTime() ?? null;
  if (ms === null) return null;
  return {
    label: 'Last active',
    value: ago(ms, input.now, 'long'),
    title: fullDate(ms),
  };
}

/**
 * The task's own `claude` flags, as typed, with a caution chip naming the
 * risky ones (they widen or strip what Claude Code guards). Null when none.
 */
export function extraArgsRow(task: Pick<Task, 'extraArgs'>): DetailRow | null {
  const value = task.extraArgs?.trim();
  if (!value) return null;
  const { risky } = validateExtraArgs(value);
  return {
    label: 'Extra arguments',
    value,
    copy: value,
    mono: true,
    caution: risky.length > 0 ? risky.map(flagNoteText).join('\n') : undefined,
  };
}

/** The task's own env vars by name, in the code font, with a caution naming
 *  those Dash can't read (the values never reach the renderer). Null when none. */
export function envRow(task: Pick<Task, 'env'>): DetailRow | null {
  const keys = Object.keys(task.env);
  if (keys.length === 0) return null;
  const unreadable = keys.filter((k) => task.env[k] === 'unreadable');
  return {
    label: 'Environment',
    value: keys.join(', '),
    title: keys.join('\n'),
    copy: keys.join('\n'),
    mono: true,
    caution: unreadable.length > 0 ? unreadableEnvMessage(unreadable) : undefined,
  };
}

/** Rows with a value; the rest are left out rather than shown as "—". */
function present(rows: Array<DetailRow | null | false>): DetailRow[] {
  return rows.filter((r): r is DetailRow => !!r && (r.value !== '' || !!r.pending));
}

/** The Details tab's task, session and usage rows: only what is set. */
export function taskDetailSections(input: TaskDetailsInput): TaskDetailSections {
  const { task, tokens } = input;
  const created = parseDbTime(task.createdAt);

  return {
    task: present([
      { label: 'Name', value: task.name },
      // The orchestrator belongs to no project: its built-in one is none to name.
      !!input.projectName &&
        !isOrchestratorTask(task) && { label: 'Project', value: input.projectName },
      input.hasGit && {
        label: 'Kind',
        value: task.useWorktree ? 'Worktree' : 'Main checkout',
        title: task.useWorktree
          ? 'Works in its own git worktree'
          : "Works in the project's own folder",
      },
      {
        label: task.useWorktree ? 'Worktree' : 'Folder',
        value: tildePath(task.path, input.homeDir),
        title: task.path,
        copy: task.path,
      },
      !!input.mainTaskName && { label: 'Main task', value: input.mainTaskName },
      !!input.createdByName && { label: 'Created by', value: input.createdByName },
      task.protected && {
        label: 'Protected',
        value: "Agents can't archive or delete it",
      },
      !!created && { label: 'Created', value: fullDate(created) },
      lastActiveRow(input),
    ]),
    session: present([
      {
        label: 'Model',
        value: input.liveModel ?? MODEL_LABELS[task.model],
        title: liveModelDiffers(task.model, input.liveModel)
          ? `Configured: ${MODEL_LABELS[task.model]}`
          : undefined,
      },
      { label: 'Effort', value: task.effort ? EFFORT_LABELS[task.effort] : 'Default' },
      !!task.agent && { label: 'Agent', value: task.agent, copy: task.agent },
      {
        label: 'Permissions',
        value: PERMISSION_LABELS[input.livePermissionMode ?? task.permissionMode],
        title:
          input.livePermissionMode && input.livePermissionMode !== task.permissionMode
            ? `Configured: ${PERMISSION_LABELS[task.permissionMode]}`
            : undefined,
      },
      task.denyInsteadOfPrompting && {
        label: 'Prompts',
        value: 'Denied, not asked',
        title: 'For a session nobody watches: permission prompts are denied and questions are off',
      },
      {
        label: 'State',
        value: sessionState(task, input.activity),
      },
      !!task.sessionId && { label: 'Session', value: task.sessionId, copy: task.sessionId },
      !!task.jobId && { label: 'Job', value: task.jobId, copy: task.jobId },
      { label: 'Dash access', value: task.dashAccess ? 'On' : 'Off' },
      task.addDirs.length > 0 && {
        label: task.addDirs.length === 1 ? 'Folder' : 'Folders',
        value: task.addDirs.map((d) => tildePath(d, input.homeDir)).join(', '),
        title: task.addDirs.join('\n'),
        copy: task.addDirs.join('\n'),
      },
      extraArgsRow(task),
      envRow(task),
    ]),
    usage: present([
      !!tokens &&
        tokens.totalTokens > 0 && {
          label: 'Tokens',
          value: formatTokensPrecise(tokens.totalTokens),
          title: `${tokens.totalTokens.toLocaleString()} tokens`,
        },
      input.showCost &&
        !!tokens &&
        tokens.totalCostUsd > 0 && { label: 'Cost', value: formatCost(tokens.totalCostUsd) },
      input.contextPercent !== null && {
        label: 'Context',
        value: `${Math.round(input.contextPercent)}%`,
      },
    ]),
  };
}
