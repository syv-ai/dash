import { contextUsageService } from './ContextUsageService';
import { hookServer } from './HookServer';
import { scratchpadWatcher } from './ScratchpadWatcher';
import { tokenStatsService } from './TokenStatsService';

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
export { readAccountSignIn } from './accountSignIn';
export { accountsService } from './AccountsService';
export { ClaudeHome, DEFAULT_HOME, isWorkspaceTrusted, mainRepoRoot } from './claudePaths';
export { appHome, claudeHomes, homeAt, homeOf, homeOfProject, jobOf, keyOf, refOf } from './homes';
export type { ClaudeJob } from './homes';
export {
  currentSessionId,
  liveSessions,
  messageAddress,
  messageAddresses,
  resumedSession,
} from './claudeSessionRegistry';
export {
  folderTranscripts,
  conversationExists,
  findConversation,
  findSessionConversation,
  isMissing,
  latestConversation,
  sessionConversation,
  sessionsLastActiveMs,
  sessionTranscriptPath,
  taskTranscriptFolders,
} from './taskTranscripts';
export type { LiveSessionOf } from './claudeSessionRegistry';
/** @internal Test seam: other modules' tests make live sessions. */
export type { LiveSession } from './claudeSessionRegistry';
export { CLI_PROBE_TIMEOUT_MS, detectClaudeCli, redetectClaudeCli } from './cliDetection';
export {
  readCommitAttribution,
  sessionAttribution,
  setCommitAttributionValue,
} from './commitAttribution';
export { readOrganizationPolicies, record } from './claudeSettingsSources';
export { claudeAccount } from './claudeAccount';
export type { ClaudeAccount } from './claudeAccount';
export { claudeBillingService } from './ClaudeBillingService';
export { contextUsageService } from './ContextUsageService';
export type { WaitKind } from './hookPayload';
export { getHookPortFilePath, hookEvents, hookServer } from './HookServer';
export type { HookEventMap } from './HookServer';
/** @internal Test seam: the conversation's tests connect the hook server to nothing but themselves. */
export { noopHookPorts } from './hookPorts';
export type { HookElicitation, HookToolCall, ModPosts } from './hookPorts';
export { removeLegacyFolderHooks } from './legacyFolderHooks';
export { readPromptHistory } from './promptHistory';
export { readRemoteControlDefault } from './remoteControlDefault';
export { preGrantsProjectMcp } from './projectMcpGrant';
export { buildTaskHooks, taskContextHook } from './taskHooks';
export type { TaskHooks } from './taskHooks';
export { stripHostTerminalEnv } from './hostTerminalEnv';
export { JobsWatcher, JOB_STATE_FILE } from './jobsWatcher';
export { jobScratchDir } from './scratchpad';
export { scratchpadWatcher } from './ScratchpadWatcher';
export { listAgents, listSessionNames, listSlashCommands } from './slashCommands';
export { usagePeriods } from './usageReport';
export { tokenStatsService } from './TokenStatsService';

/** Stop the hook server, the watches and the token-stats recomputes (quit). */
export function disposeClaude(): void {
  hookServer.stop();
  contextUsageService.stop();
  scratchpadWatcher.dispose();
  tokenStatsService.stop();
}
