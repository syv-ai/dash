/** The operating systems Dash ships on, by Node's `process.platform` names. */
export type Os = 'darwin' | 'win32' | 'linux';

/** The OS a `navigator.platform` string names ("MacIntel", "Win32", "Linux x86_64"). */
export function osOf(platform: string): Os {
  if (platform.startsWith('Mac')) return 'darwin';
  if (platform.startsWith('Win')) return 'win32';
  return 'linux';
}

/**
 * The OS this renderer runs on. Read from `navigator.platform`, deprecated but
 * the only source that works in Electron, the gallery and tests alike without
 * crossing the lib layer: main's `process.platform` is behind IPC, which lib and
 * ui (key labels, the submit chord) may not reach.
 */
export const os: Os = osOf(typeof navigator === 'undefined' ? '' : (navigator.platform ?? ''));
