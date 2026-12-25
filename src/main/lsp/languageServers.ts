import { webContents } from 'electron';
import { broadcast, sendTo } from '@main/utils/broadcast';
import { LanguageServerManager } from './LanguageServerManager';
import { registerNames, telemetryService } from '@main/services/telemetry';
import { SERVER_SPECS } from './serverRegistry';

registerNames(
  'language_id',
  SERVER_SPECS.map((spec) => spec.id),
);

/**
 * The app's one LanguageServerManager: diagnostics go to the renderer that
 * opened the document, status changes to every window. Task lifecycle
 * (`taskLifecycle`) and quit (`main.ts`) stop servers through it.
 */
export const languageServers = new LanguageServerManager({
  onDiagnostics: (owner, event) => {
    const target = webContents.fromId(owner);
    if (target) sendTo(target, 'lsp:diagnostics', event);
  },
  onStatus: (worktree, servers) => broadcast('lsp:statusChanged', { worktree, servers }),
  onFailed: (serverId) => telemetryService.capture('lsp_failed', { language_id: serverId }),
});

// Quit normally awaits `shutdownAll()`; this catches a forced exit so no server outlives Dash.
process.once('exit', () => languageServers.killAll());
