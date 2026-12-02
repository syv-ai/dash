/** Result of the startup `claude --version` probe, as exposed to the renderer. */
export interface ClaudeCliInfo {
  installed: boolean;
  version: string | null;
  path: string | null;
  /** Oldest Claude Code Dash runs task sessions on. */
  minVersion: string;
  /** False when missing or below `minVersion`; `unsupportedReason` says why. */
  supported: boolean;
  unsupportedReason: string | null;
}
