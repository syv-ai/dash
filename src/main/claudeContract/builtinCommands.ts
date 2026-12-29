import type { AgentDefinition, SlashCommand } from '@shared/slashCommands';

/** `[name, what it does, its arguments, its other names]`. */
type Row = [name: string, description: string, argumentHint?: string, aliases?: string[]];

/** In every session's `/` menu. The test holds these to the list `pnpm parity` records. */
const EVERYWHERE: Row[] = [
  ['add-dir', 'Add a working directory', '<path>'],
  ['auto-mode-setup', 'Teach auto mode about your environment'],
  ['autocompact', 'Set how full the context gets before auto-summarizing', '[auto|<tokens>]'],
  ['background', 'Send this session to the background', '[prompt]', ['bg']],
  ['batch', 'Plan a large change; background agents each open a PR', '<instruction>'],
  ['branch', 'Create a branch of the conversation at this point', '[name]'],
  ['btw', 'Ask a side question without interrupting Claude', '[question]'],
  ['bug', 'Report a bug or share your session', '[report]', ['share']],
  ['cd', 'Move this session to a new working directory', '<path>'],
  ['changelog', 'View release notes', undefined, ['release-notes']],
  ['claude-api', 'Build and debug apps that use the Claude API'],
  ['clear', 'Start a new session with empty context', '[name]', ['new', 'reset']],
  ['code-review', 'Review the current diff or a PR for bugs', '[level] [target]', ['review']],
  ['color', 'Set the prompt bar color for this session', '[color|default]'],
  ['compact', 'Free up context by summarizing the conversation so far', '[instructions]'],
  ['config', 'Open settings', '[key=value …]', ['settings']],
  ['context', 'Show what fills the context', '[all]'],
  ['copy', 'Copy the last response to the clipboard', '[N]'],
  ['dataviz', 'Chart and dashboard design guidance', '[request]'],
  ['debug', 'Turn on debug logging and investigate problems', '[description]'],
  ['deep-research', 'Research a question on the web into a cited report', '<question>'],
  ['diff', 'Toggle the diff panel showing uncommitted changes'],
  ['doctor', 'Health-check your setup and fix issues', '[prompt-audit [path]]', ['checkup']],
  ['effort', "Set the model's effort level", '[level|auto|status]'],
  ['exit', 'Detach; the session keeps running, /stop ends it', undefined, ['quit']],
  ['export', 'Export this session to a file or the clipboard', '[filename]'],
  ['fast', 'Toggle fast mode', '[on|off]'],
  ['feedback', 'Send feedback to Anthropic', '[report]'],
  ['fewer-permission-prompts', 'Pre-approve safe read-only commands based on your usage'],
  ['focus', 'Toggle focus view: just your prompt, summary and response'],
  ['fork', 'Copy this conversation into a new background session', '[prompt]'],
  ['goal', 'Set a goal Claude checks before stopping', '[condition|clear]'],
  ['help', 'Show help and available commands'],
  ['hooks', 'View hook configurations for tool events'],
  ['ide', 'Manage IDE integrations and show status'],
  ['init', 'Initialize a new CLAUDE.md file with codebase documentation'],
  ['insights', 'Generate a report analyzing your Claude Code sessions'],
  ['keybindings', 'Open your keyboard shortcuts file'],
  ['list-agents', 'List subagents, teammates and sessions you can message', undefined, ['peers']],
  ['login', 'Switch Anthropic accounts'],
  ['logout', 'Sign out from your Anthropic account'],
  ['loop', 'Repeat a prompt or command on an interval', '[interval] [prompt]', ['proactive']],
  ['mcp', 'Manage MCP servers', '[reconnect|enable|disable] [server|all]'],
  ['memory', 'Edit CLAUDE.md files and memory settings'],
  ['mobile', 'Show QR code to download the Claude mobile app', undefined, ['ios', 'android']],
  ['model', 'Switch model', '[model]'],
  ['output-style', 'List output styles or switch to one', '[style]'],
  ['permissions', 'Manage allow and deny tool permission rules', undefined, ['allowed-tools']],
  ['plan', 'Turn on plan mode or view the plan', '[open|description]'],
  ['plugin', 'Manage Claude Code plugins', '[subcommand]', ['plugins']],
  ['plugin-authoring', 'Write a mod: a live pane, view or behaviour change'],
  ['powerup', 'Learn Claude Code features in short lessons'],
  ['radio', 'Listen to Claude FM lo-fi radio'],
  ['recap', 'Generate a one-line session recap now'],
  ['reload-plugins', 'Activate pending plugin changes in this session', '[--force]'],
  ['reload-skills', 'Pick up skills added or changed on disk during this session'],
  ['rename', 'Rename the current conversation', '[name]'],
  ['resume', 'Resume a previous session', '[session]', ['continue']],
  ['rewind', 'Restore earlier code, conversation, or both', undefined, ['checkpoint', 'undo']],
  ['run', 'Launch the project’s app to see your change working'],
  ['run-skill-generator', 'Create a skill that knows how to run the project’s app'],
  ['sandbox', 'Toggle sandbox mode'],
  ['security-review', 'Review the pending changes on this branch for security'],
  ['simplify', 'Clean up the changed code without changing behavior', '[target]'],
  ['skills', 'List available skills'],
  ['status', 'Show version, account, model, MCP servers and setup warnings'],
  ['statusline', 'Set up the status line'],
  ['stickers', 'Check Claude Code sticker availability'],
  ['stop', 'Stop this session; its transcript and worktree are kept'],
  ['subtask', 'Send a subagent off with your full context', '<task>'],
  ['tasks', "View and manage this session's background work", undefined, ['bashes']],
  ['team-onboarding', 'Help teammates ramp on Claude Code with a guide from your usage'],
  ['terminal-setup', 'Set up Shift+Enter for newlines'],
  ['theme', 'Change the theme'],
  ['tui', 'Set the terminal UI renderer', '[classic|fullscreen]'],
  ['update-config', 'Change settings: hooks, permissions, environment variables', '[request]'],
  ['usage', 'Show session cost, plan usage and activity stats', undefined, ['cost', 'stats']],
  ['verify', 'Try your change and report if it works'],
  ['workflow-authoring', 'Load the reference for writing Workflow tool scripts'],
  ['workflows', 'Browse running and completed workflows'],
];

/**
 * Only where the account or its plan has them, which the recording has none of;
 * their words are the docs' (code.claude.com/docs/en/commands). The docs' two
 * artifact skills aren't here: a session has them only until its claude.ai
 * artifacts connector is up, which takes their place (2.1.358).
 */
const BY_ACCOUNT: Row[] = [
  ['artifacts', 'List your artifacts, to attach, open or link one'],
  ['autofix-pr', "Watch this branch's PR in the cloud and push fixes", '[prompt]'],
  ['chrome', 'Configure Claude in Chrome'],
  ['claude-approvals', 'Edit or explain a Claude Approvals policy', '[request]'],
  ['claude-in-chrome', 'Carry out a task in your browser', '[task]'],
  ['design', 'Draft mockups and screens on a canvas', '[brief]'],
  ['design-sync', "Publish your repo's design system to claude.ai", '[hint]'],
  ['desktop', 'Continue this session in the Claude desktop app', undefined, ['app']],
  ['eval-builder', "Test and tune code review on this repo's past", '[question]'],
  ['import', 'Bring configuration over from Codex, Gemini or Cursor', '[codex|gemini|cursor]'],
  ['install-github-app', 'Install the Claude GitHub App for a repository'],
  ['install-slack-app', 'Install the Claude Slack app'],
  ['motion', 'Make an animation from your brief', '[brief]'],
  ['notifications', "List this session's notifications"],
  ['privacy-settings', 'View and update your privacy settings'],
  ['rate-limit-options', 'Show ways to keep working at a usage limit'],
  ['remote-control', 'Make this session available from claude.ai', undefined, ['rc']],
  ['remote-env', 'Choose the default environment for cloud sessions'],
  ['schedule', 'Create, list or run cloud scheduled tasks', '[description]', ['routines']],
  ['ship', 'Commit, push, open a PR and watch it', '[level] [pr] [+bot]'],
  ['skill-doctor', 'Show what each skill costs and how often it is used'],
  ['slides', 'Make a presentation from your brief', '[brief]'],
  ['steward', 'Watch your open PR and push fixes', '[pr] [+bot]'],
  ['teleport', 'Pull a cloud session into this one', undefined, ['tp']],
  ['ultrareview', 'Run a deep code review in the cloud', '[PR or branch]'],
  ['upgrade', 'Open the page to switch to a higher plan'],
  ['usage-credits', 'Configure usage credits for when you hit a limit'],
  ['voice', 'Toggle voice dictation', '[hold|tap|off]'],
  ['web-setup', 'Connect your GitHub account for cloud sessions'],
  ['whiteboard', 'Make a whiteboard from your brief', '[brief]'],
];

const read = ([name, description, argumentHint, aliases]: Row): SlashCommand => ({
  name,
  description,
  ...(argumentHint && { argumentHint }),
  ...(aliases && { aliases }),
  source: 'builtin',
});

/** @internal Test seam: the ones a recording can hold. */
export const EVERY_SESSIONS = EVERYWHERE.map(read);

/**
 * Claude Code's own commands and bundled skills, which it lists nowhere on
 * disk: for a session that hasn't said what it has. One it lacks answers
 * "Unknown command" there, as it would typed.
 */
export const BUILTIN_COMMANDS: SlashCommand[] = [...EVERY_SESSIONS, ...BY_ACCOUNT.map(read)];

/**
 * Whether a prompt runs one of those. Such a command can do all it does, or open
 * a dialog, without a line in the transcript (seen live, 2.1.358: `/cost`).
 */
export function runsBuiltinCommand(prompt: string): boolean {
  const name = /^\s*\/([\w-]+)(?=\s|$)/.exec(prompt)?.[1];
  return BUILTIN_COMMANDS.some((c) => c.name === name || !!c.aliases?.some((a) => a === name));
}

/** The agents every session has, by the names its `@` list gives them. */
export const BUILTIN_AGENTS: AgentDefinition[] = [
  ['claude', "Catch-all for a task that doesn't fit a more specific agent"],
  ['claude-code-guide', 'Answers questions about Claude Code and the Claude API'],
  ['Explore', 'Read-only search agent for locating code'],
  ['general-purpose', 'Researches complex questions and runs multi-step tasks'],
  ['Plan', 'Software architect agent for designing implementation plans'],
  ['statusline-setup', "Configures the person's Claude Code status line"],
].map(([name = '', description = '']) => ({ name, description, source: 'builtin' }));
