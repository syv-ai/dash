import { mainWindow } from '@main/utils/appWindow';
import { sendTo } from '@main/utils/broadcast';
import path from 'path';
import * as fs from 'fs';
import { registerWizard, type RequestStartPayload } from '../wizardRegistry';
import type { StartOpts } from '../WizardHost';
import { wizardHost } from '../hostInstance';
import { PortsOnboardingWizard } from './PortsOnboardingWizard';
import { PortsSetupWizard } from './PortsSetupWizard';
import {
  detectPortsNeed,
  buildPortsSetupPrompt,
  WorkspacePortsRuntime,
  portsConfigEvents,
} from '@main/services/ports';
import { DatabaseService } from '@main/db';
import { worktreeService } from '@main/services/worktree';
import { TaskService } from '@main/services/tasks';
import { toastRenderer } from '@main/utils/toast';

const FEATURE_ID = 'ports';

/**
 * Ports onboarding is only relevant when the worktree has no
 * `.dash/ports.json` yet — a project that already carries one (committed, or
 * written by a previous setup run) is configured; offering setup again would
 * re-onboard an already-onboarded project.
 */
function portsOnboardingRelevant(cwd: string): boolean {
  return !fs.existsSync(path.join(cwd, '.dash', 'ports.json'));
}

export function registerPortsWizard(): void {
  registerWizard({
    id: FEATURE_ID,
    startOpts: onboardingStart,
    // Only with no ports config yet and services the heuristic detects, or the
    // onboarding flow would start only to find nothing.
    isRelevant: (payload) =>
      portsOnboardingRelevant(payload.cwd) && detectPortsNeed(payload.cwd).needsPorts,
    isComplete: (cwd) => !portsOnboardingRelevant(cwd),
  });
}

/** Renderer-requested path: offer ports setup for the user's current task. */
function onboardingStart(payload: RequestStartPayload): StartOpts {
  return {
    featureId: FEATURE_ID,
    taskId: payload.taskId,
    projectId: payload.projectId,
    cwd: payload.cwd,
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
          }),
      }),
  };
}

/** Migrate-started path: drive the agent's setup run in the new task. */
function setupStart(args: { taskId: string; projectId: string; cwd: string }): StartOpts {
  return {
    featureId: FEATURE_ID,
    taskId: args.taskId,
    projectId: args.projectId,
    cwd: args.cwd,
    createWizard: (wiring) =>
      new PortsSetupWizard(args.taskId, args.projectId, wiring, {
        portsEvents: portsConfigEvents,
        getPortCount: async (tid: string) => WorkspacePortsRuntime.getPortsForTask(tid).length,
        restartAllForTask: async (tid: string) => {
          const win = mainWindow();
          if (win) sendTo(win, 'ports:restartRequested', { taskId: tid });
        },
      }),
  };
}

/** The user picked "Set it up": create a local `port-setup` worktree task, switch
 *  the renderer to it and start its setup wizard. The host records the start as
 *  pending synchronously, so the renderer's requestStart effect can't race in. */
async function handleMigrate(args: {
  currentTaskId: string;
  currentProjectId: string;
  signals: string[];
  guesses: string[];
}): Promise<void> {
  const project = DatabaseService.getProjects().find((p) => p.id === args.currentProjectId);
  if (!project) throw new Error(`project ${args.currentProjectId} not found`);

  const { task } = await TaskService.create(
    {
      kind: 'worktree-new-branch',
      projectId: project.id,
      name: 'port-setup',
      baseRef: await worktreeService.resolveBaseRef(project.path),
      pushRemote: false,
      permissionMode: 'default',
      model: 'default',
      // The full setup prompt as the agent's first message: Claude Code submits
      // it once the trust gate is accepted, and the worktree gets no slash-command file.
      initialPrompt: setupPromptOrNone(args),
    },
    // The renderer switches to the task on wizard:migrated, and its pane starts the session.
    { startSession: false, source: 'ui' },
  );

  // Started synchronously so the host's pending set holds the new task before
  // the renderer hears of it (wizard:requestStart checks the host's isActive);
  // awaited after, so failures reach migrate()'s caller.
  const startPromise = wizardHost().start(
    setupStart({
      taskId: task.id,
      projectId: args.currentProjectId,
      cwd: task.path,
    }),
  );

  const win = mainWindow();
  if (win) {
    sendTo(win, 'wizard:migrated', {
      fromTaskId: args.currentTaskId,
      toTaskId: task.id,
      projectId: args.currentProjectId,
    });
  }

  try {
    await startPromise;
  } catch (err) {
    // The renderer is on the new task already, so the old wizard's error screen
    // is off-screen: toast where the user looks.
    toastRenderer({
      kind: 'error',
      title: 'Port setup failed to start',
      description: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

function setupPromptOrNone(args: { signals: string[]; guesses: string[] }): string | undefined {
  try {
    return buildPortsSetupPrompt({ signals: args.signals, guesses: args.guesses });
  } catch (err) {
    // The setup flow still times out on ports.json, and setup can be re-run.
    console.error('[ports] migrate initial-prompt build failed', err);
    return undefined;
  }
}
