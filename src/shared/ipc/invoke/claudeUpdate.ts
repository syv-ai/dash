import type { ClaudeUpdateMode } from '../../claudeUpdate';
import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** A Claude Code update that live task sessions don't run yet. */
export interface ClaudeUpdateInvoke {
  'claudeUpdate:restart': Invoke<
    'claudeUpdateRestart',
    [mode: ClaudeUpdateMode],
    IpcResponse<void>
  >;
  'claudeUpdate:cancel': Invoke<'claudeUpdateCancel', [], IpcResponse<void>>;
}
