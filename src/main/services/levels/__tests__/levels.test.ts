import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

const m = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => m.userData, getLocale: () => 'en-US', on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('@main/utils/broadcast');

import { databaseService as db } from '@main/db';
import { broadcast } from '@main/utils/broadcast';
import { levelValue, readLevel, setLevel } from '..';

let project: string;
const task = (name: string, parentTaskId: string | null = null) =>
  db.saveTask({ projectId: project, name, branch: name, path: `/wt/${name}`, parentTaskId }).id;
const at = (id: string) => ({ scope: 'task', id }) as const;
const set = (scope: Parameters<typeof setLevel>[1], value: string | null) =>
  setLevel('account', scope, value);

beforeEach(() => {
  m.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-levels-'));
  db.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  project = db.saveProject({ name: 'p', path: '/p' }).id;
});
afterEach(async () => {
  db.close();
  await removeDir(m.userData);
});

it('takes the value of the nearest level that sets one, and says which', () => {
  const main = task('main');
  const under = task('under', main);
  const read = () => levelValue('account', at(under));
  expect(read()).toEqual({ value: 'default', from: 'app' });
  set({ scope: 'app' }, 'a');
  expect(read()).toEqual({ value: 'a', from: 'app' });
  set({ scope: 'project', id: project }, 'p');
  expect(read()).toEqual({ value: 'p', from: 'project' });
  set(at(main), 'm');
  expect(read()).toEqual({ value: 'm', from: 'mainTask' });
  set(at(under), 't');
  expect(read()).toEqual({ value: 't', from: 'task' });
  // What it would get without its own; and back to it.
  expect(readLevel('account', at(under))).toEqual({
    own: 't',
    inherited: { value: 'm', from: 'mainTask' },
  });
  set(at(under), null);
  expect(read()).toEqual({ value: 'm', from: 'mainTask' });
  expect(broadcast).toHaveBeenLastCalledWith('levels:changed', { key: 'account' });
});

it("passes a main task's value down, never up, and no longer once it is archived", () => {
  const main = task('main');
  const under = task('under', main);
  set(at(under), 't');
  expect(levelValue('account', at(main)).from).toBe('app');
  set(at(under), null);
  set(at(main), 'm');
  db.archiveTask(main);
  expect(levelValue('account', at(under)).from).toBe('app');
});

it('answers for a task not made yet, by where it would go', () => {
  const main = task('main');
  set({ scope: 'project', id: project }, 'p');
  set(at(main), 'm');
  const inherited = (mainTaskId: string | null) =>
    readLevel('account', { scope: 'newTask', projectId: project, mainTaskId }).inherited;
  expect(inherited(null)).toEqual({ value: 'p', from: 'project' });
  expect(inherited(main)).toEqual({ value: 'm', from: 'mainTask' });
});

it("forgets a task's and a project's values with them", () => {
  const [a, b] = [task('a'), task('b')];
  for (const scope of [at(a), at(b), { scope: 'project', id: project }] as const) set(scope, 'x');
  set({ scope: 'app' }, 'x');
  db.deleteTask(a);
  expect(db.getLevelsSetTo('account', 'x')).toHaveLength(3);
  db.deleteProject(project);
  expect(db.getLevelsSetTo('account', 'x')).toEqual([{ scope: 'app' }]);
  expect(levelValue('account', at(b))).toEqual({ value: 'x', from: 'app' });
});
