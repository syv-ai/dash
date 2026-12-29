import { describe, expect, it } from 'vitest';
import { buildMemoryRecord, classifyCommand, type MemoryRecordInput } from '../memoryRecord';
import type { ProcRow } from '../host';
import { processOwnership } from '../taskOwnership';
import { background, RESTART_SESSIONS, restartTree } from './helpers/restartTree';

describe('classifyCommand', () => {
  it.each([
    ['/Users/me/.local/bin/claude attach 9ce89502', 'claudeAttach'],
    ['claude attach d804839', 'claudeAttach'],
    ['/Users/me/.local/share/claude/versions/2.1.3 attach abc', 'claudeAttach'],
    ['/bin/bash /tmp/fixture/claude-stub.sh attach job7', 'claudeAttach'],
    ['cmd.exe /c C:\\Users\\me\\claude.cmd attach abc', 'claudeAttach'],
    ['/opt/node_modules/typescript7/bin/tsgo --lsp --stdio', 'lsp'],
    ['/Applications/Dash.app/Dash /x/pyright/langserver.index.js --stdio', 'lsp'],
    ['/usr/local/bin/gopls', 'lsp'],
    ['/Users/me/.cargo/bin/rust-analyzer', 'lsp'],
    ['-zsh', 'shell'],
    ['/bin/zsh -l', 'shell'],
    ['/bin/bash -lc pnpm dev', 'shell'],
    ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'shell'],
    ['"C:\\Program Files\\Git\\bin\\bash.exe" -c "npm run dev"', 'shell'],
    ['/usr/bin/git status', 'other'],
    ['claude --bg', 'other'],
    ['', 'other'],
  ])('%s is %s', (command, kind) => {
    expect(classifyCommand(command)).toBe(kind);
  });
});

const MB = 1024 * 1024;

// 100 main ─┬─ 101 renderer, 102 GPU (Electron's)
//           ├─ 110 claude attach
//           ├─ 120 zsh ── 121 dev server
//           └─ 130 tsgo --lsp
// 200 a session (under the supervisor) ── 201 its MCP server
const rows = [
  { pid: 100, ppid: 1, rssKb: 0, startedAt: 0, command: 'Dash' },
  { pid: 101, ppid: 100, rssKb: 0, startedAt: 0, command: 'Dash Helper (Renderer)' },
  { pid: 102, ppid: 100, rssKb: 0, startedAt: 0, command: 'Dash Helper (GPU)' },
  { pid: 110, ppid: 100, rssKb: 0, startedAt: 0, command: '/bin/claude attach j1' },
  { pid: 120, ppid: 100, rssKb: 0, startedAt: 0, command: '-zsh' },
  { pid: 121, ppid: 120, rssKb: 0, startedAt: 0, command: 'node vite' },
  { pid: 130, ppid: 100, rssKb: 0, startedAt: 0, command: 'tsgo --lsp --stdio' },
  { pid: 200, ppid: 1, rssKb: 0, startedAt: 0, command: 'claude --bg' },
  { pid: 201, ppid: 200, rssKb: 0, startedAt: 0, command: 'node mcp' },
].map((r): ProcRow => ({ ...r, leadsSession: false }));
const bytes = new Map<number, number>([
  [100, 120 * MB],
  [101, 700 * MB],
  [102, 90 * MB],
  [110, 60 * MB],
  [120, 5 * MB],
  [121, 300 * MB],
  [130, 200 * MB],
  [200, 400 * MB],
  [201, 50.4 * MB],
]);

function input(over: Partial<MemoryRecordInput> = {}): MemoryRecordInput {
  const facts = { listed: background(200), dashPid: 100 };
  return {
    ownership: processOwnership(over.rows ?? rows, facts),
    now: 10_000_000,
    uptimeS: 3600,
    version: '0.25.0',
    metric: 'footprint',
    mainPid: 100,
    rows,
    electron: [
      { pid: 100, type: 'Browser' },
      { pid: 101, type: 'Tab' },
      { pid: 102, type: 'GPU' },
    ],
    sessions: [{ taskId: 't1', pid: 200, startedAt: 10_000_000 - 7_200_000 }],
    bytesByPid: bytes,
    machine: { totalBytes: 16384 * MB, availableBytes: 4096 * MB },
    pressure: 'normal',
    memoryUsage: {
      rss: 120 * MB,
      heapUsed: 40 * MB,
      heapTotal: 60 * MB,
      external: 5 * MB,
      arrayBuffers: 1 * MB,
    },
    counts: { ptys: { agent: 1, shell: 1 }, lsp: { servers: 1, docs: 2 } },
    renderer: null,
    ...over,
  };
}

describe('buildMemoryRecord', () => {
  it('splits Dash by process kind, main’s children by command, and each session', () => {
    const record = buildMemoryRecord(input());
    expect(record.dash).toEqual({ main: 120, renderer: 700, gpu: 90, utility: 0 });
    expect(record.children).toEqual({
      claudeAttach: { mb: 60, count: 1 },
      shell: { mb: 305, count: 1 },
      lsp: { mb: 200, count: 1 },
      other: { mb: 0, count: 0 },
    });
    expect(record.sessions).toEqual([{ taskId: 't1', mb: 450, ageS: 7200 }]);
    expect(record.machine).toEqual({ totalMB: 16384, availableMB: 4096, pressure: 'normal' });
    expect(record.main).toEqual({
      rssMB: 120,
      heapUsedMB: 40,
      heapTotalMB: 60,
      externalMB: 5,
      arrayBuffersMB: 1,
      ptys: { agent: 1, shell: 1 },
      lsp: { servers: 1, docs: 2 },
    });
  });

  it('counts a session that runs under main as the session, not a child', () => {
    const underMain = rows.map((r) => (r.pid === 200 ? { ...r, ppid: 100 } : r));
    const record = buildMemoryRecord(input({ rows: underMain }));
    expect(record.sessions?.[0]?.mb).toBe(450);
    expect(record.children?.other).toEqual({ mb: 0, count: 0 });
  });

  it("leaves the supervisor and other sessions out of a task's figure and of main's children", () => {
    const facts = { listed: RESTART_SESSIONS, dashPid: 100 };
    const recordOf = (tree: typeof restartTree) =>
      buildMemoryRecord(
        input({
          rows: tree.map((r) => ({ ...r, rssKb: 0, startedAt: 0 })),
          ownership: processOwnership(tree, facts),
          bytesByPid: new Map(tree.map((r) => [r.pid, MB])),
          sessions: [
            { taskId: 'a', pid: 200 },
            { taskId: 'b', pid: 232 },
          ],
        }),
      );
    expect(recordOf(restartTree).sessions).toEqual([
      { taskId: 'a', mb: 7 },
      { taskId: 'b', mb: 2 },
    ]);
    const underMain = restartTree.map((r) => (r.pid === 230 ? { ...r, ppid: 110 } : r));
    expect(recordOf(underMain).children?.claudeAttach).toEqual({ mb: 1, count: 1 });
  });

  it('leaves out what a platform without ps cannot know, and an unknown age', () => {
    const record = buildMemoryRecord(
      input({ rows: [], machine: null, pressure: null, sessions: [] }),
    );
    expect(record).not.toHaveProperty('children');
    expect(record).not.toHaveProperty('sessions');
    expect(record).not.toHaveProperty('machine');
    expect(record.dash.renderer).toBe(700);

    const ageless = buildMemoryRecord(input({ sessions: [{ taskId: 't1', pid: 200 }] }));
    expect(ageless.sessions).toEqual([{ taskId: 't1', mb: 450 }]);
  });

  it('carries the renderer’s latest report', () => {
    const record = buildMemoryRecord(input({ renderer: { domNodes: 4000, ageS: 12 } }));
    expect(record.renderer).toEqual({ domNodes: 4000, ageS: 12 });
  });
});
