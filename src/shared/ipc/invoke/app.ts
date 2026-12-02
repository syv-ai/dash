import type { ClaudeCliInfo, ControlInfo, IpcResponse, SecretStorage } from '../../types';
import type { Direct } from '../contract';

/** App info, dialogs, the clipboard, external/editor/IDE launch, detection and control info. */
export interface AppInvoke {
  'app:getVersion': Direct<'getAppVersion', [], IpcResponse<string>>;
  /** How this run keeps the secrets Dash saves: encrypted or not, and whether it may write them. */
  'app:secretStorage': Direct<'secretStorage', [], IpcResponse<SecretStorage>>;
  'app:showOpenDialog': Direct<'showOpenDialog', [], IpcResponse<string[]>>;
  'app:clipboardReadText': Direct<'clipboardReadText', [], IpcResponse<string>>;
  'app:clipboardHasImage': Direct<'clipboardHasImage', [], IpcResponse<boolean>>;
  'app:openInEditor': Direct<
    'openInEditor',
    [args: { cwd: string; filePath: string; line?: number; col?: number }],
    IpcResponse
  >;
  'app:openInIDE': Direct<
    'openInIDE',
    [args: { folderPath: string; ide?: string; customCommand?: { path: string; args: string[] } }],
    IpcResponse
  >;
  'app:detectAvailableIDEs': Direct<
    'detectAvailableIDEs',
    [],
    IpcResponse<Array<{ id: string; label: string }>>
  >;
  'app:pickExecutable': Direct<'pickExecutable', [], IpcResponse<string | null>>;
  'app:getControlInfo': Direct<'getControlInfo', [], IpcResponse<ControlInfo>>;
  'app:getClaudeAttribution': Direct<
    'getClaudeAttribution',
    [projectPath?: string],
    IpcResponse<string | null>
  >;
  'app:detectGit': Direct<
    'detectGit',
    [folderPath: string],
    IpcResponse<{ isGitRepo: boolean; remote: string | null; branch: string | null }>
  >;
  'git:init': Direct<'gitInit', [folderPath: string], IpcResponse>;
  /** Startup `claude --version` probe. `refresh` re-runs it (after an install/update). */
  'app:detectClaude': Direct<
    'detectClaude',
    [args?: { refresh?: boolean }],
    IpcResponse<ClaudeCliInfo>
  >;
}
