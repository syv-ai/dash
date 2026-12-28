import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

/* The conversation on screen while its task moves to another account, on the real database and files. */

const m = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: {
    getPath: () => m.userData,
    getLocale: () => 'en-US',
    getVersion: () => '0.0.0',
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false },
}));
vi.mock('@main/utils/broadcast');
vi.mock('@main/claudeContract/driftReporter');
/** Each account's jobs, by its folder: the session each is in. */
const jobs = new Map<string, Map<string, string>>();
vi.mock('@main/utils/cliExec', () => ({
  execCli: async (_file: string, args: string[], { env }: { env: Record<string, string> }) => {
    const dir = env.CLAUDE_CONFIG_DIR!;
    const own = jobs.get(dir) ?? jobs.set(dir, new Map()).get(dir)!;
    const [verb, id = ''] = args;
    if (verb === '--bg') own.set('job-2', args[args.indexOf('--resume') + 1]!);
    if (verb === 'rm') own.delete(id);
    const rows = [...own].map(([job, sessionId]) => ({ id: job, sessionId, status: 'idle' }));
    const said = { '--bg': 'backgrounded · job-2 · a', agents: JSON.stringify(rows) };
    return { stdout: said[verb as keyof typeof said] ?? '', stderr: '' };
  },
}));
vi.mock('@main/services/claude/claudeCli', async (original) => ({
  ...(await original<object>()),
  findClaudePath: async () => '/usr/local/bin/claude',
  isClaudeVersionAtLeast: () => true,
  requireSupportedClaude: async () => {},
}));

import { databaseService as db } from '@main/db';
import { accountsService, homeOf, tokenStatsService } from '@main/services/claude';
import { taskSessionService } from '@main/services/session';
import { readArtifacts } from '../artifacts';
import { readConversation, watchConversation } from '../conversation';

// On Windows Claude Code is started through cmd.exe, which the stand-in for it above doesn't read.
pinPlatform('linux');

let root: string;
beforeEach(() => {
  jobs.clear();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-conversation-move-')));
  m.userData = path.join(root, 'userData');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
  vi.stubEnv('HOME', path.join(root, 'home'));
  vi.spyOn(tokenStatsService, 'recomputeForTask').mockResolvedValue();
  db.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  accountsService.start();
});
afterEach(async () => {
  db.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await removeDir(root);
});

const line = (n: number) =>
  `${JSON.stringify({ uuid: `u${n}`, parentUuid: n ? `u${n - 1}` : null, type: 'user', message: { content: `message ${n}` } })}\n`;
const PUBLISHED = `${JSON.stringify({ type: 'frame-link', frameUrl: 'https://claude.ai/a/1', title: 'Plan' })}\n`;

it('goes on from the other account, where the transcript is by then', async () => {
  const work = accountsService.add({ name: 'Work', folder: path.join(root, 'work') });
  const { id: projectId } = db.saveProject({ name: 'p', path: path.join(root, 'repo') });
  const { id } = db.saveTask({ projectId, branch: 'b', name: 'a', path: path.join(root, 'wt') });
  db.setTaskSession(id, { jobId: 'job-1', sessionId: 's1' });
  const task = () => db.getTask(id)!;
  const fileIn = (home = homeOf(id)) => path.join(home.projectDir(task().path), 's1.jsonl');
  const before = fileIn();
  fs.mkdirSync(path.dirname(before), { recursive: true });
  fs.writeFileSync(before, line(0) + PUBLISHED);
  db.noteTaskSession(id, 's1', before);
  const read = async () =>
    (await readConversation(task(), { at: 'newest' }))?.entries.map((entry) => entry.id);
  expect(await read()).toEqual(['u0']);

  const onChange = vi.fn();
  const stop = watchConversation(task(), onChange);
  try {
    const after = fileIn(accountsService.home(work.id)!);
    const to = accountsService.home(work.id)!;
    expect(await taskSessionService.moveConversation(id, to, work.id, () => true)).toBe('moved');
    expect([before, after].map((file) => fs.existsSync(file))).toEqual([false, true]);
    expect(onChange).toHaveBeenCalled();
    expect(await read()).toEqual(['u0']);
    expect(await readArtifacts(task())).toMatchObject([{ title: 'Plan', isDetached: false }]);

    // Past what the old file's removal may still say.
    await new Promise((resolve) => setTimeout(resolve, 400));
    onChange.mockClear();
    fs.appendFileSync(after, line(1));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5_000 });
    expect(await read()).toEqual(['u0', 'u1']);
  } finally {
    stop();
  }
}, 15_000);
