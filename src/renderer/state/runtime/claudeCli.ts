/**
 * The Claude Code CLI Dash found: one value for the whole renderer. The task
 * terminal is gated on it (MainContent, ClaudeCliGate) and Settings → Claude
 * shows it, all through this resource.
 */
import type { ClaudeCliInfo } from '@shared/types';
import { createResource, ipc, isAbortError, unwrap } from '@renderer/platform';

async function detect(opts?: { refresh?: boolean }): Promise<ClaudeCliInfo> {
  const info = unwrap(await ipc().detectClaude(opts));
  if (!info) throw new Error('No Claude Code CLI info');
  return info;
}

/** The CLI probe, under its one key `'cli'`. */
export const claudeCli = createResource<'cli', ClaudeCliInfo>({
  name: 'claudeCli',
  key: () => 'cli',
  fetch: () => detect(),
});

const ignore = (): void => {};
// The state carries the failure; a superseded read is no failure at all.
const warn = (err: unknown): void => {
  if (!isAbortError(err)) console.warn('[detectClaude] failed:', err);
};

/** Read main's probe again (Settings opening); the value shown meanwhile stays. */
export function readClaudeCli(): Promise<void> {
  return claudeCli.refresh('cli').then(ignore, warn);
}

/** Have main run `claude --version` again ("Check again" on the gate). */
export function recheckClaudeCli(): Promise<void> {
  return claudeCli.refresh('cli', () => detect({ refresh: true })).then(ignore, warn);
}
