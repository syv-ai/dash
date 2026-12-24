/**
 * What to start in a real PTY on any platform: `script`, run by the `node` on
 * PATH. Not `process.execPath`: on Windows Electron is no console program and
 * prints nothing to a PTY.
 */
export const nodeScript = (script: string) => ({
  command: process.platform === 'win32' ? 'node.exe' : 'node',
  args: ['-e', script],
});
