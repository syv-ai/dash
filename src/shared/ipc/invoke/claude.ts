import type { BypassAvailability } from '../../types';
import type { IpcResponse } from '../../ipcResponse';
import type { ClaudeCliInfo } from '../../claude';
import type { AgentDefinition, SlashCommand } from '../../slashCommands';
import type { Invoke } from '../contract';

/** The Claude Code CLI: its detection, the settings Dash reads from it, and what a project's sessions can run. */
export interface ClaudeInvoke {
  /** Startup `claude --version` probe. `refresh` re-runs it (after an install/update). */
  'claude:detect': Invoke<
    'detectClaude',
    [args?: { refresh?: boolean }],
    IpcResponse<ClaudeCliInfo>
  >;
  'claude:getAttribution': Invoke<
    'getClaudeAttribution',
    [projectPath?: string],
    IpcResponse<string | null>
  >;
  /** Whether Claude Code's settings let a session in `cwd` (a task's checkout, or a
   *  project's folder) skip permissions (claudeBypassPolicy). */
  'claude:bypassAvailability': Invoke<
    'getBypassAvailability',
    [cwd: string],
    IpcResponse<BypassAvailability>
  >;
  'claude:listSlashCommands': Invoke<
    'slashCommandsList',
    [args: { projectPath: string }],
    IpcResponse<SlashCommand[]>
  >;
  /** The custom agents a session can run as (`--agent`): the New task dialog's Agent picker.
   *  `extraArgs`: the task's, whose `--plugin-dir` plugins are listed too. */
  'claude:listAgents': Invoke<
    'agentsList',
    [args: { projectPath: string; extraArgs?: string }],
    IpcResponse<AgentDefinition[]>
  >;
}
