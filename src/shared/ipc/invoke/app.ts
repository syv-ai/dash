import type { ClaudeCliInfo, ControlInfo, IpcResponse, SecretStorage } from '../../types';
import type { Invoke } from '../contract';

/** App info, dialogs, the clipboard, external/editor/IDE launch, detection and control info. */
export interface AppInvoke {
  'app:getVersion': Invoke<'getAppVersion', [], IpcResponse<string>>;
  /** How this run keeps the secrets Dash saves: encrypted or not, and whether it may write them. */
  'app:secretStorage': Invoke<'secretStorage', [], IpcResponse<SecretStorage>>;
  'app:showOpenDialog': Invoke<'showOpenDialog', [], IpcResponse<string[]>>;
  'app:clipboardReadText': Invoke<'clipboardReadText', [], IpcResponse<string>>;
  'app:clipboardHasImage': Invoke<'clipboardHasImage', [], IpcResponse<boolean>>;
  'app:openInEditor': Invoke<
    'openInEditor',
    [args: { cwd: string; filePath: string; line?: number; col?: number }],
    IpcResponse
  >;
  'app:openInIDE': Invoke<
    'openInIDE',
    [args: { folderPath: string; ide?: string; customCommand?: { path: string; args: string[] } }],
    IpcResponse
  >;
  'app:detectAvailableIDEs': Invoke<
    'detectAvailableIDEs',
    [],
    IpcResponse<Array<{ id: string; label: string }>>
  >;
  'app:pickExecutable': Invoke<'pickExecutable', [], IpcResponse<string | null>>;
  'app:getControlInfo': Invoke<'getControlInfo', [], IpcResponse<ControlInfo>>;
  'app:getClaudeAttribution': Invoke<
    'getClaudeAttribution',
    [projectPath?: string],
    IpcResponse<string | null>
  >;
  'app:detectGit': Invoke<
    'detectGit',
    [folderPath: string],
    IpcResponse<{ isGitRepo: boolean; remote: string | null; branch: string | null }>
  >;
  'git:init': Invoke<'gitInit', [folderPath: string], IpcResponse>;
  /** Startup `claude --version` probe. `refresh` re-runs it (after an install/update). */
  'app:detectClaude': Invoke<
    'detectClaude',
    [args?: { refresh?: boolean }],
    IpcResponse<ClaudeCliInfo>
  >;
}
