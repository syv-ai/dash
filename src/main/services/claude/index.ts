import { contextUsageService } from './ContextUsageService';
import { hookServer } from './HookServer';
import { cleanupHookSettings } from './hookSettings';
import { stopScratchpadWatches } from './ScratchpadService';

export { readBypassAvailability } from './claudeBypassPolicy';
export {
  MIN_CLAUDE_VERSION,
  describeUnsupportedClaude,
  findClaudePath,
  findLatestSessionId,
  isClaudeVersionAtLeast,
  requireSupportedClaude,
} from './claudeCli';
export {
  buildClaudeEnv,
  buildSessionEnv,
  getDefaultEffort,
  setClaudeEnvVars,
  setDefaultEffort,
  setSyncShellEnv,
} from './claudeEnv';
export { claudeConfigDir, claudeProjectDir, isWorkspaceTrusted, mainRepoRoot } from './claudePaths';
export {
  messageAddress,
  messageAddresses,
  readLiveSessions,
  sessionLastActiveMs,
  sessionTranscriptPath,
} from './claudeSessionRegistry';
export type { LiveSession } from './claudeSessionRegistry';
export { CLI_PROBE_TIMEOUT_MS, detectClaudeCli, redetectClaudeCli } from './cliDetection';
export { readCommitAttribution } from './commitAttribution';
export { contextUsageService } from './ContextUsageService';
export type { WaitKind } from './hookPayload';
export { hookEvents, hookServer } from './HookServer';
export type { HookEventMap } from './HookServer';
export { TASK_ID_ENV } from './hookSessionGuard';
export { setCommitAttributionValue, taskContextHook, writeHookSettings } from './hookSettings';
export { stripHostTerminalEnv } from './hostTerminalEnv';
export { JobsWatcher } from './jobsWatcher';
export {
  readTaskScratchpad,
  taskScratchpadDir,
  unwatchTaskScratchpad,
  watchTaskScratchpad,
} from './ScratchpadService';
export { listAgents, listSlashCommands } from './SlashCommandService';
export { tokenStatsService } from './TokenStatsService';

/** Take Dash's hooks out of the settings files, then stop the hook server and the watches (quit). */
export function disposeClaude(): void {
  cleanupHookSettings();
  hookServer.stop();
  contextUsageService.stop();
  stopScratchpadWatches();
}
