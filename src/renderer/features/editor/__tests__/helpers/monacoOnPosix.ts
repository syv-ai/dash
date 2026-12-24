/*
 * Imported before Monaco, which reads its platform once as it loads, from
 * `vscode.process` where there is one. The tests' worktrees are POSIX paths,
 * whose `Uri.fsPath` Monaco would write with backslashes on Windows.
 */
if (process.platform === 'win32') {
  const { arch, env } = process;
  Object.assign(globalThis, {
    vscode: { process: { platform: 'linux', arch, env, cwd: () => '/' } },
  });
}

export {};
