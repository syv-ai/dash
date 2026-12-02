import type { IpcResponse } from '@shared/types';
import { clackBlock } from './clackLines';

/**
 * What an agent pane writes when its session failed to start, or null when it
 * writes nothing: it started, or a kill superseded the start (`CANCELLED`: the
 * pane closed, the task was archived, deleted or put to sleep; the run offers
 * Re-attach if the pane still shows). `dev`: a dev build, told how to rebuild
 * a native module rather than to reinstall.
 */
export function startFailureBlock(
  resp: Pick<IpcResponse, 'success' | 'error' | 'code'>,
  dev: boolean,
): string | null {
  if (resp.success || resp.code === 'CANCELLED') return null;
  // Normally ClaudeCliGate shows instead of this terminal; if not, say why
  // and stay put: a shell here would hide the real problem.
  if (resp.code === 'UNSUPPORTED_CLI') {
    return clackBlock('error', 'Cannot start the task session.', resp.error ?? 'Unsupported CLI');
  }
  const errorLines = resp.error ? [resp.error] : [];
  if (resp.error?.includes('[native module]')) {
    return clackBlock(
      'error',
      'Terminal failed to start: native module error.',
      dev ? 'Rebuild native modules with: pnpm run rebuild' : 'Reinstall Dash to repair it.',
      ...errorLines,
    );
  }
  // Dispatch or attach failed (supervisor refused, CLI missing). No shell
  // fallback: the pane belongs to the session, and a shell here would hide the
  // failure behind a working prompt.
  return clackBlock(
    'error',
    'Could not start the Claude session.',
    ...errorLines,
    'Use Restart in the task menu to try again.',
  );
}
