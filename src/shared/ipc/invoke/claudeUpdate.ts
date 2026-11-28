import type { ClaudeUpdateMode, ClaudeUpdateState, IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** A Claude Code update that live task sessions don't run yet. */
export interface ClaudeUpdateInvoke {
  'claudeUpdate:getState': Direct<'claudeUpdateGetState', [], IpcResponse<ClaudeUpdateState>>;
  'claudeUpdate:restart': Direct<
    'claudeUpdateRestart',
    [mode: ClaudeUpdateMode],
    IpcResponse<void>
  >;
  'claudeUpdate:cancel': Direct<'claudeUpdateCancel', [], IpcResponse<void>>;
}
