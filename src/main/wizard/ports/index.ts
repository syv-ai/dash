import type { BrowserWindow } from 'electron';
import { sendTo } from '@main/utils/broadcast';
import path from 'path';
import * as fs from 'fs';
import { registerWizard, type RequestStartPayload } from '../wizardRegistry';
import type { SpawnOpts } from '../WizardHost';
import { getTuiHost } from '../hostInstance';
import { PortsOnboardingWizard } from './PortsOnboardingWizard';
import { PortsSetupWizard } from './PortsSetupWizard';
import {
  detectPortsNeed,
  buildPortsSetupPrompt,
  WorkspacePortsRuntime,
  events as portsConfigEvents,
  ensureWatching as ensurePortsConfigWatch,
} from '@main/services/ports';
import { DatabaseService } from '@main/db';
import { worktreeService } from '@main/services/worktree';
import { setInitialPrompt } from '@main/services/session';
import { toastRenderer } from '../../utils/toast';

const FEATURE_ID = 'ports';

/**
 * Ports onboarding is only relevant when the worktree has no
 * `.dash/ports.json` yet — a project that already carries one (committed, or
 * written by a previous setup run) is configured; offering setup again would
 * re-onboard an already-onboarded project.
 * @internal Test seam: relevance.test.ts checks it without the registry.
 */
export function portsOnboardingRelevant(cwd: string): boolean {
  return !fs.existsSync(path.join(cwd, '.dash', 'ports.json'));
}

export function registerPortsWizard(): void {
  registerWizard({
    id: FEATURE_ID,
    buildSpawn: (payload, getMainWindow) => onboardingSpawn(payload, getMainWindow),
    // Only with no ports config yet and services the heuristic detects, or the
    // onboarding flow would start only to find nothing.
    isRelevant: (payload) =>
      portsOnboardingRelevant(payload.cwd) && detectPortsNeed(payload.cwd).needsPorts,
    isComplete: (cwd) => !portsOnboardingRelevant(cwd),
  });
}

/** Renderer-requested path: offer ports setup for the user's current task. */
function onboardingSpawn(
  payload: RequestStartPayload,
  getMainWindow: () => BrowserWindow | null,
): SpawnOpts {
  return {
    featureId: FEATURE_ID,
    taskId: payload.taskId,
    projectId: payload.projectId,
    cwd: payload.cwd,
    getMainWindow,
    createWizard: (wiring) =>
      new PortsOnboardingWizard(payload.taskId, payload.projectId, wiring, {
        heuristic: async () => {
          const result = detectPortsNeed(payload.cwd);
          return {
            signals: result.signals,
            guesses: result.guesses.map((g) => `${g.label} (${g.envVar} @ ${g.defaultPort})`),
          };
        },
        markDismissed: () => DatabaseService.markFeatureDismissed(payload.projectId, FEATURE_ID),
        migrate: ({ signals, guesses }) =>
          handleMigrate({
            currentTaskId: payload.taskId,
            currentProjectId: payload.projectId,
            signals,
            guesses,
            getMainWindow,
          }),
      }),
  };
}

/** Migrate-spawned path: drive the agent's setup run in the new task. */
function setupSpawn(args: {
  taskId: string;
  projectId: string;
  cwd: string;
  getMainWindow: () => BrowserWindow | null;
}): SpawnOpts {
  return {
    featureId: FEATURE_ID,
    taskId: args.taskId,
    projectId: args.projectId,
    cwd: args.cwd,
    getMainWindow: args.getMainWindow,
    createWizard: (wiring) =>
      new PortsSetupWizard(args.taskId, args.projectId, wiring, {
        portsEvents: portsConfigEvents,
        getPortCount: async (tid: string) => WorkspacePortsRuntime.getPortsForTask(tid).length,
        restartAllForTask: async (tid: string) => {
          const win = args.getMainWindow();
          if (win) sendTo(win, 'ports:restart-task', tid);
        },
      }),
  };
}

/** The user picked "Set it up": create a local `port-setup` worktree task, switch
 *  the renderer to it and spawn its setup wizard. The host records the spawn as
 *  pending synchronously, so the renderer's requestStart effect can't race in. */
async function handleMigrate(args: {
  currentTaskId: string;
  currentProjectId: string;
  signals: string[];
  guesses: string[];
  getMainWindow: () => BrowserWindow | null;
}): Promise<void> {
  const project = DatabaseService.getProjects().find((p) => p.id === args.currentProjectId);
  if (!project) throw new Error(`project ${args.currentProjectId} not found`);

  const worktreeInfo = await worktreeService.createWorktree(project.path, 'port-setup', {
    projectId: args.currentProjectId,
    pushRemote: false,
  });

  const task = DatabaseService.saveTask({
    id: worktreeInfo.id,
    projectId: args.currentProjectId,
    name: 'port-setup',
    branch: worktreeInfo.branch,
    path: worktreeInfo.path,
    useWorktree: true,
    branchCreatedByDash: true,
  });

  // `.dash/` made eagerly so `fs.watch` attaches now; ensureWatching would retry
  // later, but the agent may write ports.json before anything re-ensures it.
  try {
    const dashDir = path.join(task.path, '.dash');
    if (!fs.existsSync(dashDir)) fs.mkdirSync(dashDir, { recursive: true });
    WorkspacePortsRuntime.setupTask({ taskId: task.id, worktreePath: task.path });
    ensurePortsConfigWatch(task.id, task.path);
  } catch (err) {
    console.error('[ports] migrate bootstrap failed', err);
  }

  // The full setup prompt as the agent's initial argument: Claude Code submits it
  // once the trust gate is accepted, and the worktree gets no slash-command file.
  try {
    const setupPrompt = buildPortsSetupPrompt({
      signals: args.signals,
      guesses: args.guesses,
    });
    setInitialPrompt(task.id, setupPrompt);
  } catch (err) {
    // The setup flow still times out on ports.json, and setup can be re-run.
    console.error('[ports] migrate initial-prompt build failed', err);
  }

  // Started synchronously so the host's pending set holds the new task before
  // the renderer hears of it (its requestStart effect checks wizard:active);
  // awaited after, so failures reach migrate()'s caller.
  const spawnPromise = getTuiHost().spawn(
    setupSpawn({
      taskId: task.id,
      projectId: args.currentProjectId,
      cwd: task.path,
      getMainWindow: args.getMainWindow,
    }),
  );

  const win = args.getMainWindow();
  if (win) {
    sendTo(win, 'ports:tui:migrated', {
      fromTaskId: args.currentTaskId,
      toTaskId: task.id,
      projectId: args.currentProjectId,
    });
  }

  try {
    await spawnPromise;
  } catch (err) {
    // The renderer is on the new task already, so the old wizard's error screen
    // is off-screen: toast where the user looks.
    toastRenderer({
      kind: 'error',
      title: 'Port-setup TUI failed to start',
      description: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
