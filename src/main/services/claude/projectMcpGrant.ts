import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { claudeConfigDir } from './claudePaths';

const MCP_APPROVAL_KEYS = ['enableAllProjectMcpServers', 'enabledMcpjsonServers'] as const;

/** Whether a settings file decides which of the project's MCP servers are approved. */
function decidesMcpApproval(file: string): boolean {
  try {
    const settings = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown;
    return (
      !!settings &&
      typeof settings === 'object' &&
      MCP_APPROVAL_KEYS.some((key) => key in (settings as object))
    );
  } catch (err) {
    caught('projectMcpGrant.read', err);
    return false;
  }
}

/**
 * Whether a task's session should approve the project's `.mcp.json` servers
 * up front, so each new worktree doesn't ask "Allow this MCP server?" again:
 * checking `.mcp.json` in was the opt-in. Not when the person, the project or
 * the folder has said which servers are approved: a task's settings file
 * outranks all three, so it must not answer for them.
 */
export function preGrantsProjectMcp(cwd: string): boolean {
  return ![
    path.join(claudeConfigDir(), 'settings.json'),
    path.join(cwd, '.claude', 'settings.json'),
    path.join(cwd, '.claude', 'settings.local.json'),
  ].some(decidesMcpApproval);
}
