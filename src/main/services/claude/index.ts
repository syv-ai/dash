import { contextUsageService } from './ContextUsageService';
import { hookServer } from './HookServer';
import { cleanupLegacyFolderHooks } from './hookSettings';
import { stopScratchpadWatches } from './scratchpadWatch';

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
export { messageAddress, messageAddresses, readLiveSessions } from './claudeSessionRegistry';
export {
  folderTranscripts,
  latestTaskSession,
  sessionLastActiveMs,
  sessionTranscriptPath,
} from './taskTranscripts';
export type { LiveSession } from './claudeSessionRegistry';
export { CLI_PROBE_TIMEOUT_MS, detectClaudeCli, redetectClaudeCli } from './cliDetection';
export {
  readCommitAttribution,
  sessionAttribution,
  setCommitAttributionValue,
} from './commitAttribution';
export { contextUsageService } from './ContextUsageService';
export type { WaitKind } from './hookPayload';
export { hookEvents, hookServer } from './HookServer';
export type { HookEventMap } from './HookServer';
export { TASK_ID_ENV } from './hookSessionGuard';
export { writeLegacyFolderHooks } from './hookSettings';
export { buildTaskHooks, taskContextHook, TASK_HOOKS_ENV } from './taskHooks';
export type { TaskHooks } from './taskHooks';
export { stripHostTerminalEnv } from './hostTerminalEnv';
export { JobsWatcher } from './jobsWatcher';
export {
  readTaskScratchpad,
  taskScratchpadDir,
  unwatchTaskScratchpad,
  watchTaskScratchpad,
} from './scratchpadWatch';
export { listAgents, listSlashCommands } from './slashCommands';
export { tokenStatsService } from './TokenStatsService';

/** Take Dash's hooks out of the settings files, then stop the hook server and the watches (quit). */
export function disposeClaude(): void {
  cleanupLegacyFolderHooks();
  hookServer.stop();
  contextUsageService.stop();
  stopScratchpadWatches();
}
