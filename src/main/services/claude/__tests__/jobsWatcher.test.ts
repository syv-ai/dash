import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import * as os from 'os';
import * as path from 'path';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return { ...actual, watch: vi.fn(actual.watch) };
});

import * as fs from 'fs';
import { diffJobDirs, isJobStateEvent, JobsWatcher } from '../jobsWatcher';

describe('isJobStateEvent', () => {
  it("counts the job's state file", () => {
    expect(isJobStateEvent('state.json')).toBe(true);
  });

  it('counts an event the platform gave no filename for', () => {
    expect(isJobStateEvent(null)).toBe(true);
  });

  it.each([
    'state.json.tmp.02e8495f', // the atomic write's temp file, before its rename
    'timeline.jsonl',
    'recap.trigger',
    'adopt.json',
    'tmp',
  ])('ignores %s', (filename) => {
    expect(isJobStateEvent(filename)).toBe(false);
  });
});

describe('diffJobDirs', () => {
  it('names the job folders that appeared and went', () => {
    expect(diffJobDirs(['aaaa', 'bbbb'], ['bbbb', 'cccc'])).toEqual({
      added: ['cccc'],
      removed: ['aaaa'],
    });
  });

  it('is empty when the folders are the same', () => {
    expect(diffJobDirs(['aaaa', 'bbbb'], ['bbbb', 'aaaa'])).toEqual({ added: [], removed: [] });
  });
});

describe('JobsWatcher', () => {
  let dir: string;
  let watcher: JobsWatcher;
  const onChange = vi.fn();
  const makeJob = (id: string) => fs.mkdirSync(path.join(dir, id));

  beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-jobs-')));
    for (const id of ['j1', 'j2', 'j3']) makeJob(id);
    vi.mocked(fs.watch).mockClear();
    onChange.mockClear();
    watcher = new JobsWatcher(dir, onChange);
  });
  afterEach(async () => {
    watcher.stop();
    await removeDir(dir);
  });

  it("tells of a job's state, of a new job and its state, and of one that went", async () => {
    // Done until heard: a watch just started can miss the first event.
    const heard = async (act: () => void) => {
      onChange.mockClear();
      const again = () => {
        act();
        expect(onChange).toHaveBeenCalled();
      };
      await vi.waitFor(again, { timeout: 10_000, interval: 300 });
    };
    const writeState = (id: string) => () => {
      const file = path.join(dir, id, 'state.json');
      fs.writeFileSync(`${file}.tmp.1`, '{}');
      fs.renameSync(`${file}.tmp.1`, file);
    };
    watcher.start();
    await heard(writeState('j2'));
    await heard(() => fs.existsSync(path.join(dir, 'j4')) || makeJob('j4'));
    await heard(writeState('j4'));
    onChange.mockClear();
    await removeDir(path.join(dir, 'j3'));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 10_000 });
  }, 45_000);

  describe('on macOS', () => {
    pinPlatform('darwin');

    it("holds one watch, however many jobs there are, and hears only a job's state in it", () => {
      const root = Object.assign(new EventEmitter(), { close: vi.fn() });
      vi.mocked(fs.watch).mockReturnValueOnce(root as unknown as fs.FSWatcher);
      watcher = new JobsWatcher(dir, onChange);
      watcher.start();
      expect(fs.watch).toHaveBeenCalledExactlyOnceWith(
        dir,
        { recursive: true },
        expect.any(Function),
      );

      const listener = vi.mocked(fs.watch).mock.lastCall!.at(-1) as fs.WatchListener<string>;
      const tells = (filename: string | null) => {
        onChange.mockClear();
        listener('rename', filename);
        return onChange.mock.calls.length > 0;
      };
      expect(tells(path.join('j1', 'state.json'))).toBe(true);
      expect(tells(null)).toBe(true);
      expect(tells(path.join('j1', 'timeline.jsonl'))).toBe(false);
      expect(tells(path.join('j1', 'tmp', 'state.json'))).toBe(false);
      expect(tells('j1')).toBe(false);
      makeJob('j4');
      expect(tells('j4')).toBe(true);
    });
  });
});
