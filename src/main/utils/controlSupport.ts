/**
 * Whether the control API runs on this platform: `dashctl` is a shell script,
 * like the hook commands, and has no win32 path. Dash's orchestrator lives on
 * it, so where it doesn't run there is no orchestrator either.
 */
export function isControlSupported(): boolean {
  return process.platform !== 'win32';
}
