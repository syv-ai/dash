import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/* What the person sent before in a task's folder, from the file Claude Code keeps it in. */

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), on: vi.fn() } }));
const reportFindings = vi.hoisted(() => vi.fn());
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings }));
vi.mock('@main/db', () => ({ databaseService: { getAccounts: () => [], getTask: () => null } }));

import { readPromptHistory } from '../promptHistory';

let root: string;
let folder: string;
const task = () => ({ id: 't', path: folder, jobId: null, sessionId: 'now', sessionHome: null });
const line = (display: string, more: object = {}) =>
  JSON.stringify({ display, pastedContents: {}, project: folder, sessionId: 'now', ...more });
const writes = (...lines: string[]) =>
  fs.writeFileSync(path.join(root, 'history.jsonl'), lines.join('\n') + '\n');
const texts = async () => (await readPromptHistory(task())).map(({ text }) => text);

beforeEach(() => {
  reportFindings.mockReset();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-history-')));
  folder = path.join(root, 'repo');
  fs.mkdirSync(folder);
  vi.stubEnv('CLAUDE_CONFIG_DIR', root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

it("gives this session's prompts first, then the folder's others, each newest first", async () => {
  writes(line('one'), line('two'), line('elsewhen', { sessionId: 'before' }), line('/model'));
  expect(await texts()).toEqual(['/model', 'two', 'one', 'elsewhen']);
});

it("leaves out another folder's, one inside it too", async () => {
  writes(line('mine'), line('inner', { project: path.join(folder, 'worktree') }));
  expect(await texts()).toEqual(['mine']);
});

it('finds them where the task names its folder by a link', async () => {
  const link = path.join(root, 'link');
  fs.symlinkSync(folder, link, 'junction');
  writes(line('mine'));
  expect(await readPromptHistory({ ...task(), path: link })).toHaveLength(1);
});

it('puts long pastes back in their place, marked as pasted, from the line or the file beside it', async () => {
  fs.mkdirSync(path.join(root, 'paste-cache'));
  fs.writeFileSync(path.join(root, 'paste-cache', 'abc.txt'), 'kept');
  const display =
    'a [Pasted text #1 +2 lines] b [Pasted text #2] c [Pasted text #3] d [Pasted text #9]';
  const pastedContents = {
    1: { content: 'x\ny\nz' },
    2: { contentHash: 'abc' },
    3: { contentHash: 'gone' },
  };
  writes(line(display, { pastedContents }));
  expect(await readPromptHistory(task())).toEqual([
    {
      // The third is no longer kept; the last names no paste, so the person wrote it.
      text: 'a x\ny\nz b kept c  d [Pasted text #9]',
      pasted: [
        { start: 2, end: 7 },
        { start: 10, end: 14 },
      ],
    },
  ]);
});

it('goes past a line half written or of another shape, and reports the latter', async () => {
  writes(line('mine'), JSON.stringify({ project: folder, prompt: 'new' }), `{"project":"${folder}`);
  expect(await texts()).toEqual(['mine']);
  expect(reportFindings).toHaveBeenCalledWith(
    'prompt-history',
    [expect.objectContaining({ path: 'display' })],
    expect.anything(),
  );
});

it('is empty before anything was sent', async () => {
  expect(await texts()).toEqual([]);
});
