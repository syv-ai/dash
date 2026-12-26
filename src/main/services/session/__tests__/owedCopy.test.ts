import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

const m = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: {
    getPath: () => m.userData,
    getLocale: () => 'en-US',
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: {},
}));

import { databaseService } from '@main/db';
import { DEFAULT_HOME, conversationExists } from '@main/services/claude';
import { noteHookSession, owedCopy } from '../taskSessions';

let root: string;
let taskId: string;
let transcript: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-owed-copy-'));
  m.userData = path.join(root, 'userData');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
  databaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  const project = databaseService.saveProject({ name: 'p', path: path.join(root, 'p') });
  const task = { projectId: project.id, name: 't', branch: 'b', path: path.join(root, 'wt') };
  taskId = databaseService.saveTask(task).id;
  databaseService.setForkedFrom(taskId, { sessionId: 'main-session', home: 'default' });
  transcript = path.join(DEFAULT_HOME.projectDir(task.path), 'its-own.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
});

afterEach(async () => {
  databaseService.close();
  vi.unstubAllEnvs();
  await removeDir(root);
});

const hook = () => noteHookSession(taskId, { session_id: 'its-own', transcript_path: transcript });

describe('a copy a task is owed', () => {
  it('is owed until a hook finds its own transcript, and not again when that is lost', () => {
    // SessionStart and the first prompt's hook name the file before it is there.
    hook();
    hook();
    expect(owedCopy(taskId)).toBe('main-session');
    fs.writeFileSync(transcript, '{}\n');
    hook();
    fs.rmSync(transcript);
    expect(owedCopy(taskId)).toBeNull();
  });

  it('is settled by its transcript though no hook was heard, as with Dash closed', () => {
    databaseService.setTaskSession(taskId, { jobId: 'j', sessionId: 'its-own' });
    fs.writeFileSync(transcript, '{}\n');
    expect(owedCopy(taskId)).toBeNull();
    fs.rmSync(transcript);
    expect(owedCopy(taskId)).toBeNull();
  });
});

it("finds a session's transcript by its id, whichever folder it ran in, and can't tell with no folder", () => {
  expect(conversationExists(DEFAULT_HOME, 'its-own')).toBe('no');
  fs.writeFileSync(transcript, '{}\n');
  expect(conversationExists(DEFAULT_HOME, 'its-own')).toBe('yes');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'none'));
  expect(conversationExists(DEFAULT_HOME, 'its-own')).toBe('unknown');
});
