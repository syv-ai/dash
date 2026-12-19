import { createElement, type ComponentType, type ReactElement } from 'react';
import type { PortsShow, PortsViewToMain } from '@shared/portsWizardProtocol';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { bus, ipc, onSelect, toast, type StoreModule, type Unsubscribe } from '@renderer/platform';

/** How a wizard screen sends the user's choice back to main. */
export type Send = (msg: PortsViewToMain) => void;

/** `WizardScreen` (views.ts); the app hands it in, since a boot module reaches no view. */
export type WizardScreenView = ComponentType<{
  show: PortsShow;
  send: Send;
  onCancelTask: () => void;
}>;

/** A wizard screen pinned to a task, kept so it can be re-shown on task switch. */
interface PinnedScreen {
  id: string;
  taskId: string;
  render: () => ReactElement;
  interactive: boolean;
}

/**
 * Drives the ports wizard toasts. Main pushes a screen at a time via
 * `wizard:show`; this turns each into a persistent toast (keyed by task so updates
 * replace in place) and sends the user's choices back via `wizard:message`.
 */
function showWizardToasts(WizardScreen: WizardScreenView): Unsubscribe {
  // The wizard toast is logically per-task, but sonner renders globally — so
  // we hold the latest screen per task and only surface the active task's.
  // Switching tasks dismisses the others and re-shows the one you land on.
  const screens = new Map<string, PinnedScreen>();
  const activeTaskId = () => useProjects.getState().activeTaskId;

  const show = (s: PinnedScreen) => {
    toast.custom(s.id, s.render, { dismissible: s.interactive });
  };

  const reconcile = () => {
    const active = activeTaskId();
    for (const s of screens.values()) {
      if (s.taskId === active) show(s);
      else toast.dismiss(s.id);
    }
  };

  const offShow = bus.on('wizard:show', ({ featureId, taskId, msg }) => {
    const id = `wizard:${featureId}:${taskId}`;
    const send: Send = (m) => ipc().send('wizard:message', { featureId, taskId, msg: m });

    if (msg.type === 'progress' || msg.type === 'shutdown') {
      if (msg.type === 'shutdown') {
        screens.delete(id);
        toast.dismiss(id);
      }
      return;
    }
    // msg.type === 'show'
    if (msg.screen === 'exit') {
      // The persistent toast is dismissed on teardown; only an error needs its
      // own surfacing (e.g. the migrate failed).
      if (msg.props.reason === 'error') {
        toast.error(msg.props.errorMessage ?? 'Port setup failed.');
      }
      screens.delete(id);
      toast.dismiss(id);
      return;
    }

    // "Cancel setup task" removes the whole port-setup task (worktree + agent).
    // task:delete → WizardHost.cancelForTask dismisses this toast.
    const onCancelTask = () => {
      const state = useProjects.getState();
      const { deleteTask } = state;
      const task = selectTaskById(state, taskId);
      if (task) {
        void deleteTask(task, {
          deleteWorktreeDir: true,
          deleteLocalBranch: true,
          deleteRemoteBranch: false,
        });
      }
    };

    const interactive = msg.screen === 'onboarding' || msg.screen === 'done';
    const pinned: PinnedScreen = {
      id,
      taskId,
      render: () => createElement(WizardScreen, { show: msg, send, onCancelTask }),
      interactive,
    };
    screens.set(id, pinned);
    // Only surface it when its task is the one in view; otherwise keep it
    // staged so navigating to that task re-shows it.
    if (taskId === activeTaskId()) show(pinned);
    else toast.dismiss(id);
  });

  const offDismiss = bus.on('wizard:dismiss', ({ featureId, taskId }) => {
    const id = `wizard:${featureId}:${taskId}`;
    screens.delete(id);
    toast.dismiss(id);
  });

  // Re-evaluate which toast is visible whenever the active task changes.
  const offActive = onSelect(useProjects, (s) => s.activeTaskId, reconcile);

  return () => {
    offShow();
    offDismiss();
    offActive();
  };
}

/** The ports wizard's toasts, drawn with the screen view the app hands in. */
export function wizardToastsModule(screen: WizardScreenView): StoreModule {
  return {
    name: 'wizardToasts',
    after: ['projects'],
    init: ({ add }) => add(showWizardToasts(screen)),
  };
}
