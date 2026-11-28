import { execFile } from 'child_process';
import { promisify } from 'util';
import { checkVersionOutput } from '@main/claudeContract/cliSchemas';
import { claudeVersionFor, setInstalledClaudeVersion } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { TelemetryService } from '@main/services/telemetry';

const execFileAsync = promisify(execFile);

/** How long `which claude` or `claude --version` may take before Dash gives up on it. */
export const CLI_PROBE_TIMEOUT_MS = 10_000;

/** What the startup `claude --version` probe found. */
export interface ClaudeCliProbe {
  installed: boolean;
  version: string | null;
  path: string | null;
}

const NOT_FOUND: ClaudeCliProbe = { installed: false, version: null, path: null };

let cache: ClaudeCliProbe = NOT_FOUND;
let detection: Promise<ClaudeCliProbe> | null = null;

/** `claude_cli_missing` goes once a run (the gate's "Check again" re-probes). */
let missingSent = false;

/**
 * Dev runs only (`--dev`): `DASH_CLAUDE_BIN` names the `claude` Dash runs, for
 * example a wrapper that reports a newer `--version` to simulate a Claude Code
 * update. Ignored in the packaged app.
 */
export function devClaudeBinOverride(
  argv: readonly string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  return argv.includes('--dev') && env.DASH_CLAUDE_BIN ? env.DASH_CLAUDE_BIN : null;
}

/** The last probe's answer; "not installed" before the first probe settles. */
export function claudeCli(): ClaudeCliProbe {
  return cache;
}

/**
 * Probe `claude --version` once and cache the result. Memoised so the task
 * spawn gate (pty:startDirect) and the settings UI can `await` the same probe
 * instead of racing the fire-and-forget call at the end of startup.
 */
export function detectClaudeCli(): Promise<ClaudeCliProbe> {
  if (!detection) detection = probe();
  return detection;
}

/** Re-run the probe (after the user installs or updates the CLI). */
export function redetectClaudeCli(): Promise<ClaudeCliProbe> {
  detection = probe();
  return detection;
}

async function probe(): Promise<ClaudeCliProbe> {
  try {
    let claudePath = devClaudeBinOverride();
    if (!claudePath) {
      const findCmd = process.platform === 'win32' ? 'where.exe' : 'which';
      const { stdout } = await execFileAsync(findCmd, ['claude'], {
        timeout: CLI_PROBE_TIMEOUT_MS,
      });
      // where.exe may return multiple lines; take the first
      claudePath = stdout.trim().split(/\r?\n/)[0]!.trim();
    }
    // .cmd files on Windows must be invoked through cmd.exe
    const { stdout: versionOut } =
      process.platform === 'win32'
        ? await execFileAsync('cmd.exe', ['/c', claudePath, '--version'], {
            timeout: CLI_PROBE_TIMEOUT_MS,
          })
        : await execFileAsync(claudePath, ['--version'], { timeout: CLI_PROBE_TIMEOUT_MS });
    cache = { installed: true, version: versionOut.trim(), path: claudePath };
    setInstalledClaudeVersion(versionOut);
    reportFindings('cli-version', checkVersionOutput(versionOut), claudeVersionFor());
  } catch {
    cache = NOT_FOUND;
    if (!missingSent) {
      missingSent = true;
      TelemetryService.capture('claude_cli_missing');
    }
  }
  return cache;
}
