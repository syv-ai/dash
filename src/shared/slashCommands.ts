/** Where a slash command, skill or agent comes from: a place Claude Code finds it, an MCP server, or Claude Code itself. */
export type SlashCommandSource = 'user' | 'project' | 'plugin' | 'mcp' | 'builtin';

/**
 * A slash command or skill a person can run in a project's sessions: a skill
 * (`.claude/skills/<name>/SKILL.md`), a command (`.claude/commands/<name>.md`)
 * or a plugin's (`/<plugin>:<name>`). `name` is what follows the `/`.
 */
export interface SlashCommand {
  name: string;
  description: string;
  /** The frontmatter's `argument-hint`, e.g. `[issue-number]`. */
  argumentHint?: string;
  /** Other names it runs under (`/cost` for `/usage`). */
  aliases?: string[];
  source: SlashCommandSource;
}

/**
 * A custom subagent a session can run as (`claude --agent <name>`): a user or
 * project `.claude/agents/**\/*.md`, or an enabled plugin's `agents/`
 * (code.claude.com/docs/en/sub-agents). `name` is what `--agent` takes: the
 * frontmatter name, or for a plugin's its scoped `<plugin>:<folders>:<name>`.
 */
export interface AgentDefinition {
  name: string;
  description: string;
  source: SlashCommandSource;
}

/** What `/` and `@` can name in a session, but for its folder's files. */
export interface SessionNames {
  commands: SlashCommand[];
  agents: AgentDefinition[];
}
