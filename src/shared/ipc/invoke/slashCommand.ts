import type { IpcResponse } from '../../types';
import type { AgentDefinition, SlashCommand } from '../../slashCommands';
import type { Direct } from '../contract';

/** The slash commands, skills and agents a project's sessions can run. */
export interface SlashCommandInvoke {
  'slashCommands:list': Direct<
    'slashCommandsList',
    [args: { projectPath: string }],
    IpcResponse<SlashCommand[]>
  >;
  /** The custom agents a session can run as (`--agent`): the New task dialog's Agent picker.
   *  `extraArgs`: the task's, whose `--plugin-dir` plugins are listed too. */
  'agents:list': Direct<
    'agentsList',
    [args: { projectPath: string; extraArgs?: string }],
    IpcResponse<AgentDefinition[]>
  >;
}
