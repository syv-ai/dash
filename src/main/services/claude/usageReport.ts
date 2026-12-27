import * as os from 'os';
import type { UsagePeriod } from '@shared/usageHistory';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { readUsageReport } from '@main/claudeContract/usageStats';
import type { ClaudeHome } from './claudePaths';
import { execClaude } from './execClaude';

/** It goes through a week's transcripts, gigabytes for some. */
const REPORT_TIMEOUT_MS = 60_000;

/** Answered by Claude Code itself: no message goes out, no session is kept and no MCP server starts. */
const REPORT_ARGS = ['-p', '--no-session-persistence', '--strict-mcp-config', '/usage'];

/** What Claude Code says the account's usage went to, a period each; none where it says nothing (an API key). */
export async function usagePeriods(home: ClaudeHome): Promise<UsagePeriod[]> {
  const { stdout } = await execClaude(REPORT_ARGS, {
    cwd: os.homedir(),
    env: { ...process.env, ...home.env() },
    timeout: REPORT_TIMEOUT_MS,
  });
  const { periods, drift } = readUsageReport(stdout);
  reportFindings('usage-report', drift, claudeVersionFor());
  return periods;
}
