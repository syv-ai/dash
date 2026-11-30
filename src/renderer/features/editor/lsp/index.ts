import { startDocumentSync } from './documentSync';
import { startDiagnostics } from './diagnostics';
import { registerOpeners } from './opener';
import { registerProviders } from './providers';
import { startLspStatusFeed } from '../lspStatusStore';
import { startLspHealthWatch } from './healthWatch';

let installed = false;

/**
 * Code intelligence from the language servers main runs: document sync,
 * Monaco's language features, diagnostics, cross-file navigation and links, the
 * status feed and its health watch. Once per window; it lives as long as the
 * window does.
 */
export function installLsp(): void {
  if (installed) return;
  installed = true;
  registerProviders();
  registerOpeners();
  startDiagnostics();
  startLspStatusFeed();
  startLspHealthWatch();
  startDocumentSync();
}
