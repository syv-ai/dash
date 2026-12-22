import type { ListedSession } from '../../taskOwnership';

/**
 * The processes after Claude Code's supervisor was replaced while task A ran a dev Dash with a
 * `claude attach` open: the attach client started the new supervisor, and the sessions started
 * since hang under it.
 *
 * 1 ─┬─ 100 Dash ─┬─ 101 renderer
 *    │            └─ 110 claude attach (A)
 *    └─ 190 pty host ── 200 session A ─┬─ 210 zsh ─┬─ 211 dev Dash ─┬─ 212 renderer
 *                                      │           │                └─ 220 claude attach
 *                                      │           │                    └─ 230 supervisor
 *                                      │           └─ 213 vite
 *                                      └─ 260 MCP server
 *    230 supervisor ─┬─ 231 pty host ── 232 session B ── 233 what B runs
 *                    ├─ 241 pty host ── 242 a session of nobody's task ── 243 what it runs
 *                    └─ 251 pty host ── 252 a spare no listing names
 */
export const restartTree = [
  { pid: 1, ppid: 0, command: '/sbin/launchd' },
  { pid: 100, ppid: 1, command: 'Dash' },
  { pid: 101, ppid: 100, command: 'Dash Helper (Renderer)' },
  { pid: 110, ppid: 100, command: '/Users/me/.local/bin/claude attach a' },
  { pid: 190, ppid: 1, command: 'claude bg-pty-host --bg-pty-host /tmp/a.pty.sock' },
  { pid: 200, ppid: 190, command: 'claude bg-spare --bg-spare /tmp/a.claim.sock' },
  { pid: 210, ppid: 200, command: '/bin/zsh -c pnpm dev' },
  { pid: 211, ppid: 210, command: 'electron . --dev' },
  { pid: 212, ppid: 211, command: 'electron --type=renderer' },
  { pid: 213, ppid: 210, command: 'node vite' },
  { pid: 220, ppid: 211, command: '/Users/me/.local/bin/claude attach x' },
  { pid: 230, ppid: 220, command: '/Users/me/.local/bin/claude daemon run --log-file /tmp/log' },
  { pid: 231, ppid: 230, command: 'claude bg-pty-host --bg-pty-host /tmp/b.pty.sock' },
  { pid: 232, ppid: 231, command: 'claude bg-spare --bg-spare /tmp/b.claim.sock' },
  { pid: 233, ppid: 232, command: 'node b.js' },
  { pid: 241, ppid: 230, command: 'claude bg-pty-host --bg-pty-host /tmp/c.pty.sock' },
  { pid: 242, ppid: 241, command: 'claude bg-spare --bg-spare /tmp/c.claim.sock' },
  { pid: 243, ppid: 242, command: 'node c.js' },
  { pid: 251, ppid: 230, command: 'claude bg-pty-host --bg-pty-host /tmp/d.pty.sock' },
  { pid: 252, ppid: 251, command: 'claude bg-spare --bg-spare /tmp/d.claim.sock' },
  { pid: 260, ppid: 200, command: 'node mcp.js' },
];

/** Sessions of the supervisor's, as Claude Code lists them while they run. */
export const background = (...pids: number[]): ListedSession[] =>
  pids.map((pid) => ({ pid, background: true, running: true }));

/** What Claude Code lists there: A's session, B's and nobody's. */
export const RESTART_SESSIONS: readonly ListedSession[] = background(200, 232, 242);

/** What the new supervisor started, and itself: of a newer version than A's session. */
export const isNewer = (row: { pid: number }): boolean => row.pid >= 230 && row.pid < 260;

/** `rows` with one of Claude Code's subcommands renamed, as another version may; `where` picks
 *  the processes of that version. */
export function renamed<T extends { pid: number; command: string }>(
  rows: readonly T[],
  from: string,
  to: string,
  where: (row: T) => boolean = () => true,
): T[] {
  const name = new RegExp(`(claude) (--)?${from}\\b`);
  return rows.map((r) => (where(r) ? { ...r, command: r.command.replace(name, `$1 ${to}`) } : r));
}
