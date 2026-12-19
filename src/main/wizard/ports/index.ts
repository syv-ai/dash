import { mainWindow } from '@main/utils/appWindow';
import { sendTo } from '@main/utils/broadcast';
import path from 'path';
import * as fs from 'fs';
import type { StartOpts } from '../WizardHost';
import { wizardHost } from '../hostInstance';
import { PortsOnboardingWizard } from './PortsOnboardingWizard';
import { PortsSetupWizard } from './PortsSetupWizard';
import {
  detectPortsNeed,
  buildPortsSetupPrompt,
  WorkspacePortsRuntime,
  portsConfigWatcher,
} from '@main/services/ports';
import { DatabaseService } from '@main/db';
import { worktreeService } from '@main/services/worktree';
import { TaskService } from '@main/services/tasks';
import { toastRenderer } from '@main/utils/toast';
import type { WizardFeatureId } from '@shared/wizards';

/** The ports wizard's feature id: its engagements, toasts and dismissal row. */
export const PORTS_FEATURE_ID: WizardFeatureId = 'ports';

/**
 * Whether ports setup already wrote `.dash/ports.json` in `cwd` (committed, or
 * written by a previous setup run): the drawer menu's checkmark.
 */
export function isPortsSetupComplete(cwd: string): boolean {
  return fs.existsSync(path.join(cwd, '.dash', 'ports.json'));
}

/**
 * Offer onboarding only with no ports config yet (offering it again would
 * re-onboard a configured project) and services the heuristic detects, or the
 * flow would start only to find nothing.
 */
export function isPortsOnboardingRelevant(cwd: string): boolean {
  return !isPortsSetupComplete(cwd) && detectPortsNeed(cwd).needsPorts;
}

/** Renderer-requested path: offer ports setup for the user's current task. */
export function portsOnboardingStart(payload: {
  taskId: string;
  projectId: string;
  cwd: string;
}): StartOpts {
  return {
    featureId: PORTS_FEATURE_ID,
    taskId: payload.taskId,
    projectId: payload.projectId,
    createWizard: (io) =>
      new PortsOnboardingWizard(payload.taskId, payload.projectId, io, {
        heuristic: async () => {
          const result = detectPortsNeed(payload.cwd);
          return {
            signals: result.signals,
            guesses: result.guesses.map((g) => `${g.label} (${g.envVar} @ ${g.defaultPort})`),
          };
        },
        markDismissed: () =>
          DatabaseService.markFeatureDismissed(payload.projectId, PORTS_FEATURE_ID),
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
function setupStart(args: { taskId: string; projectId: string }): StartOpts {
  return {
    featureId: PORTS_FEATURE_ID,
    taskId: args.taskId,
    projectId: args.projectId,
    createWizard: (io) =>
      new PortsSetupWizard(args.taskId, args.projectId, io, {
        portsEvents: portsConfigWatcher.events,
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
