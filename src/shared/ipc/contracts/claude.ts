import { z } from 'zod';
import type { ClaudeCliInfo } from '../../claude';
import type { AgentDefinition, SlashCommand } from '../../slashCommands';
import type { BypassAvailability } from '../../types';
import { invoke, returns, type DomainContract } from './define';

const projectShape = { projectPath: z.string().min(1) };

/** The Claude Code CLI as Dash reads it: its detection, its settings, and what a project's sessions can run. */
export const claudeContract = {
  /** The startup `claude --version` probe, awaited; `refresh` runs it again (after an install or update). */
  'claude:detect': invoke(
    [z.object({ refresh: z.boolean().optional() }).optional()],
    returns<ClaudeCliInfo>(),
  ),
  /** Claude Code's commit trailer from the project's settings (the argument's folder), else the user's; null when neither names one. */
  'claude:getAttribution': invoke([z.string().optional()], returns<string | null>()),
  /**
   * Whether Claude Code's settings let a task's session skip permissions, or
   * a new task's in the project, on `account` where it isn't the project's. Read per ask: a settings file can change while
   * Dash runs.
   */
  'claude:bypassAvailability': invoke(
    [
      z.union([
        z.object({ taskId: z.string() }),
        z.object({ ...projectShape, account: z.string().optional() }),
      ]),
    ],
    returns<BypassAvailability>(),
  ),
  /** The New task dialog's `/` menu: what one of Dash's projects' sessions can use. */
  'claude:listSlashCommands': invoke([z.object(projectShape)], returns<SlashCommand[]>()),
  /** The custom agents a session can run as (`--agent`), for the New task dialog's Agent picker.
   *  `extraArgs`: the task's, whose `--plugin-dir` plugins are listed too. */
  'claude:listAgents': invoke(
    [z.object({ ...projectShape, extraArgs: z.string().optional() })],
    returns<AgentDefinition[]>(),
  ),
} satisfies DomainContract<'claude'>;
