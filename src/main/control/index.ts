import { app } from 'electron';
import { DatabaseService } from '../services/DatabaseService';
import { TelemetryService } from '../services/TelemetryService';
import { createRegistry, type Registry } from './registry';
import { writeDashctl } from './dashctl';
import { controlPaths } from './paths';
import { ControlServer } from './server';
import { createAccessGate } from './accessGate';
import { askInWindow } from './accessPrompt';
import { initTokens, setOrchestratorFile } from './tokens';
import { dashSessionAccess, setReadOnlyCapabilities } from './taskAccess';
import { syncTaskSkills } from './taskSkills';
import { registerProjectCapabilities } from './capabilities/projects';
import { registerTaskCapabilities } from './capabilities/tasks';
import { registerServiceCapabilities } from './capabilities/services';
import { registerReviewCapabilities } from './capabilities/review';
import { registerShowCapabilities } from './capabilities/show';
import {
  cliDeps,
  projectDeps,
  reviewDeps,
  serviceDeps,
  showDeps,
  taskDeps,
} from './capabilities/appDeps';
import type { ControlInfo } from '../../shared/types';

/**
 * The control API's entry point: the only module outside `control/` imports.
 * Started after the HookServer at boot, stopped after it at quit.
 */

/** The app's capability registry, scoped against the real DB. */
export const registry: Registry = createRegistry(
  {
    getProjects: () => DatabaseService.getProjects(),
    getTask: (id) => DatabaseService.getTask(id),
    isOrchestratorAllowed: () => orchestratorAccess,
  },
  {
    // Which commands get used, by whom: once per command and caller kind a day.
    onCall: (name, callerKind) =>
      TelemetryService.captureDaily(`dashctl:${name}:${callerKind}`, 'dashctl_called', {
        command: name,
        source: callerKind,
      }),
  },
);

/**
 * What a task session needs from the control API: its dashctl access and the
 * skills in its checkout. main.ts hands it to ptyManager (setSessionAccess).
 */
export const sessionAccessPort = {
  sessionAccess: dashSessionAccess,
  syncSkills: syncTaskSkills,
};

let server: ControlServer | null = null;
let tokensReady = false;
let capabilitiesRegistered = false;
// Off until Settings turns it on (Task 12 restores the saved value at boot).
let orchestratorAccess = false;

/**
 * `dashctl` from outside Dash with access off: ask the person in Dash. Allow
 * turns the Settings switch on here at once (the renderer saves it too), so
 * the token file is there when `dashctl` looks again.
 */
const requestOrchestratorAccess = createAccessGate({
  isAllowed: () => orchestratorAccess,
  ask: async () => {
    const allowed = await askInWindow();
    if (allowed) setOrchestratorAccess(true);
    return allowed;
  },
});

/** Registers every capability. Each capability module adds itself here. */
function registerCapabilities(): void {
  if (capabilitiesRegistered) return;
  capabilitiesRegistered = true;
  registerProjectCapabilities(registry, projectDeps());
  registerTaskCapabilities(registry, taskDeps());
  registerServiceCapabilities(registry, serviceDeps());
  registerReviewCapabilities(registry, reviewDeps());
  registerShowCapabilities(registry, showDeps());
  setReadOnlyCapabilities(registry.readOnlyNames());
}

export async function startControl(): Promise<void> {
  if (server) return;
  if (process.platform === 'win32') {
    // dashctl is a shell script, like the hook commands; no win32 path.
    console.error('[control] Control API is not available on Windows; not starting');
    return;
  }
  initTokens(app.getPath('userData'));
  tokensReady = true;
  // Drops a stale orchestrator-token file left by a crash while access was on.
  setOrchestratorFile(orchestratorAccess);
  registerCapabilities();
  const next = new ControlServer({
    userDataDir: app.getPath('userData'),
    registry,
    isOrchestratorAllowed: () => orchestratorAccess,
    requestOrchestratorAccess,
    cli: cliDeps(),
    // An unpackaged run (`pnpm dev`) says so: it may be answering in place of an installed Dash.
    build: { version: app.getVersion(), packaged: app.isPackaged },
  });
  await next.start();
  server = next;
  try {
    writeDashctl(app.getPath('userData'));
  } catch (err) {
    // Best effort: the API still runs, and last boot's dashctl still talks to it.
    console.error('[control] Failed to write dashctl:', err);
  }
}

export async function stopControl(): Promise<void> {
  const current = server;
  server = null;
  await current?.stop();
}

/** The Settings switch: gates orchestrator calls and writes or removes its token file. */
export function setOrchestratorAccess(enabled: boolean): void {
  orchestratorAccess = enabled;
  if (!tokensReady) return; // applied by startControl
  try {
    setOrchestratorFile(enabled);
  } catch (err) {
    console.error('[control] Failed to update the orchestrator token file:', err);
  }
}

/** For Settings: where dashctl is, and whether the API runs here. */
export function controlInfo(): ControlInfo {
  return {
    dashctlPath: controlPaths(app.getPath('userData')).dashctl,
    supported: process.platform !== 'win32',
  };
}
