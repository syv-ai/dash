import { app } from 'electron';
import { createRegistry, type Registry } from './registry';
import { writeDashctl } from './dashctl';
import { controlPaths } from './paths';
import { ControlServer } from './server';
import { createAccessGate } from './accessGate';
import { askInWindow } from './accessPrompt';
import { initTokens, setOrchestratorFile } from './tokens';
import { dashSessionAccess, setReadOnlyCapabilities } from './taskAccess';
import { registerProjectCapabilities } from './capabilities/projects';
import { registerTaskCapabilities } from './capabilities/tasks';
import { registerServiceCapabilities } from './capabilities/services';
import { registerReviewCapabilities } from './capabilities/review';
import { registerShowCapabilities } from './capabilities/show';
import { registerSystemCapabilities } from './capabilities/system';
import {
  cliDeps,
  projectDeps,
  registryDeps,
  reviewDeps,
  serviceDeps,
  showDeps,
  systemDeps,
  taskDeps,
} from './capabilities/appDeps';
import { caught } from '@shared/caught';
import type { ControlInfo } from '@shared/control';
import { isControlSupported } from '@main/utils/controlSupport';
import type { TaskSessionPorts } from './capabilities/appDeps';

/** Started after the HookServer at boot, stopped after it at quit. */

/** The app's capability registry, scoped against the real DB. */
const { lookups, hooks } = registryDeps();
export const registry: Registry = createRegistry(
  {
    ...lookups,
    isOrchestratorAllowed: () => orchestratorAccess,
    isOrchestratorEnabled: () => orchestratorEnabled,
  },
  hooks,
);

/** A task session's dashctl access; main.ts hands it to taskSessionService. */
export const sessionAccessPort = {
  sessionAccess: dashSessionAccess,
} satisfies Pick<TaskSessionPorts, 'sessionAccess'>;

let server: ControlServer | null = null;
let tokensReady = false;
let capabilitiesRegistered = false;
// Off until the renderer pushes the saved setting at boot (settingsSync), so access fails closed.
let orchestratorAccess = false;
// Unknown (null) until the renderer pushes the saved setting at boot: the
// orchestrator's session can outlive the last quit, holding its token, and
// call before the person's choice is known here. Its calls are refused then.
let orchestratorEnabled: boolean | null = null;

/** Allow turns the Settings switch on here at once (the renderer saves it too),
 *  so the token file is there when `dashctl` looks again. */
const requestOrchestratorAccess = createAccessGate({
  isAllowed: () => orchestratorAccess,
  ask: async () => {
    const allowed = await askInWindow();
    if (allowed) setOrchestratorAccess(true);
    return allowed;
  },
});

/** The person's answer to an access prompt, which ipc hands over (the control port). */
export { answerOrchestratorAccess } from './accessPrompt';

/** Registers every capability. Each capability module adds itself here. */
function registerCapabilities(): void {
  if (capabilitiesRegistered) return;
  capabilitiesRegistered = true;
  registerProjectCapabilities(registry, projectDeps());
  registerTaskCapabilities(registry, taskDeps());
  registerServiceCapabilities(registry, serviceDeps());
  registerReviewCapabilities(registry, reviewDeps());
  registerShowCapabilities(registry, showDeps());
  registerSystemCapabilities(registry, systemDeps());
  setReadOnlyCapabilities(registry.readOnlyNames());
}

export async function startControl(): Promise<void> {
  if (server) return;
  if (!isControlSupported()) {
    console.info('[control] Control API is not available on Windows; not starting');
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
    caught('control.writeDashctl', err, 'dashctl was not written');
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
    caught('control.orchestratorFile', err, "the orchestrator's token file was not updated");
  }
}

/** The Settings switch for Dash's orchestrator task: off, its calls are refused (scope.ts). */
export function setOrchestratorEnabled(enabled: boolean): void {
  orchestratorEnabled = enabled;
}

/** For Settings: where dashctl is, and whether the API runs here. */
export function controlInfo(): ControlInfo {
  return {
    dashctlPath: controlPaths(app.getPath('userData')).dashctl,
    supported: isControlSupported(),
  };
}
