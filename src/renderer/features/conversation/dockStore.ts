/**
 * The foot of each conversation: what main last said it is (`conversation:dock`),
 * and what the person does there with the session itself.
 */
import { create } from 'zustand';
import type { Dock, PanelAction, SessionVersion } from '@shared/conversation/dock';
import type { PaneButton } from '@shared/conversation/pane';
import type { OptionItem } from '@shared/conversation/panelItems';
import { confirm, openLink, request, toast } from '@renderer/platform';
import { takeGivenBack } from './draftStore';
import { followPanel } from './panelDraftStore';
import { tell } from './tell';

interface TaskDock {
  /** None before main has said. */
  dock?: Dock;
  /** The Claude Code its session runs. */
  version?: SessionVersion;
  /** The setting whose choices were opened last in the open settings: the keyboard goes back to it. */
  openedSetting?: string;
}

const UNSAID: TaskDock = Object.freeze({});

type Docks = Readonly<Record<string, TaskDock>>;

export const useDocks = create<Docks>(() => ({}));

export const dockIn = (all: Docks, taskId: string): TaskDock => all[taskId] ?? UNSAID;

const now = (taskId: string): TaskDock => dockIn(useDocks.getState(), taskId);

const change = (taskId: string, to: TaskDock): void =>
  useDocks.setState({ [taskId]: { ...now(taskId), ...to } });

export const noteSetting = (taskId: string, label: string): void =>
  change(taskId, { openedSetting: label });

/** Main's word on a dock. A message an interrupt gave back goes on in Dash's own box. */
export function takeDock(taskId: string, dock: Dock): void {
  // First too: the panel's view reads it as it mounts.
  followPanel(taskId, dock);
  if (dock.kind !== 'compose') return change(taskId, { dock });
  // Before the dock that tells of it: whoever sees that finds the message in Dash's box already.
  takeGivenBack(taskId, { text: dock.draft, pasted: dock.pasted });
  change(taskId, { dock, openedSetting: undefined });
}

/** Main says it with each dock: a session's version is known only once it has said it. */
export function takeVersion(taskId: string, version: SessionVersion): void {
  if (now(taskId).version?.version !== version.version) change(taskId, { version });
}

export const actOn = (taskId: string, rev: number, action: PanelAction): Promise<boolean> =>
  tell('Not answered', request('conversation:act', { taskId, rev, action }));

/** Opens what the open panel's `option` copies the link of. Only then does Claude Code say the link. */
export async function openCopied(taskId: string, { key, label }: OptionItem): Promise<boolean> {
  const panelNow = () => {
    const { dock } = now(taskId);
    return dock?.kind === 'panel' ? dock : null;
  };
  const rev = panelNow()?.rev;
  if (rev === undefined || !(await actOn(taskId, rev, { do: 'pick', keys: [key], label }))) {
    return false;
  }
  const link = panelNow()?.panel.copied;
  if (link) await openLink(link);
  else toast.failure('Not opened', new Error('Claude Code did not say the link.'));
  return !!link;
}

/** Opens the panel of what runs in the background, by a script's command or what a subagent is for. */
export const showRunning = (taskId: string, words: string): Promise<boolean> =>
  tell('It was not opened', request('conversation:showRunning', { taskId, words }));

export const interrupt = (taskId: string): Promise<boolean> =>
  tell('Not stopped', request('conversation:interrupt', { taskId }));

export const cycleMode = (taskId: string): Promise<boolean> =>
  tell('The mode was not changed', request('conversation:cycleMode', { taskId }));

export const pressInPane = (taskId: string, { label, nth }: PaneButton): Promise<boolean> =>
  tell('Not pressed', request('conversation:pressInPane', { taskId, button: { label, nth } }));

export const reopen = (taskId: string): Promise<boolean> =>
  tell('The session was not attached', request('conversation:reopen', { taskId }));

/** Bring a session over now, its turn cut off, rather than when the turn ends. */
export async function switchNow(taskId: string): Promise<void> {
  const agreed = await confirm({
    title: 'Restart the session now?',
    message:
      'Claude is in the middle of a turn, which a restart cuts off. The session resumes the same conversation.',
    confirmLabel: 'Restart session',
    focusCancel: true,
  });
  if (!agreed) return;
  if (await tell('The session was not restarted', request('pty:restartSession', taskId))) {
    await reopen(taskId);
  }
}
