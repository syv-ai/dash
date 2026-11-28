// Dash is a terminal host, so it must not hand its children the identity of
// the terminal that launched it (`pnpm dev` in Warp, iTerm, Kitty): each shell
// Dash spawns would boot that terminal's shell integration and claim a live
// tab. With Warp, an agent's first Bash call starts a stream of duplicate
// session traffic at the running Warp app.

/** Whole-namespace prefixes: everything under them is host-terminal identity. */
const HOST_TERMINAL_PREFIXES = [
  'WARP_',
  'ITERM_',
  'KITTY_',
  'GHOSTTY_',
  'WEZTERM_',
  'ALACRITTY_',
] as const;

/** Individual keys that identify the host terminal but carry no common prefix. */
const HOST_TERMINAL_KEYS = new Set([
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID',
  'LC_TERMINAL',
  'LC_TERMINAL_VERSION',
]);

// Deliberately NOT stripped: VSCODE_* — those entries are load-bearing for VS
// Code's `GIT_ASKPASS` helper, and removing half the pair would hang git auth
// prompts. TERM/COLORTERM stay too: they describe capabilities, not identity.

export function isHostTerminalEnvKey(key: string): boolean {
  return (
    HOST_TERMINAL_KEYS.has(key) || HOST_TERMINAL_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

/** `env` without the launching terminal's identity vars; a caller sets its own `TERM_PROGRAM` after. */
export function stripHostTerminalEnv<T extends Record<string, string | undefined>>(env: T): T {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!isHostTerminalEnvKey(key)) out[key] = value;
  }
  return out as T;
}
