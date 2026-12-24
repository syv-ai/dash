import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { watchFolder, type WatchFolderOptions } from '../watchFolder';

const DEBOUNCE_MS = 100;

let tmp: string;
let changes: number;
let close: () => void;

function watch(dir: string, opts: Partial<WatchFolderOptions> = {}): void {
  close = watchFolder(dir, { debounceMs: DEBOUNCE_MS, onChange: () => changes++, ...opts });
}

/**
 * Repeat `act` until the watch reports a change. A watch just started can miss
 * the first event (macOS starts its FSEvents stream asynchronously), and under
 * a loaded test run that window grows.
 */
async function untilChanged(act: () => void, ms = 10_000): Promise<void> {
  const start = Date.now();
  changes = 0;
  while (changes === 0) {
    if (Date.now() - start > ms) throw new Error('timed out');
    act();
    await new Promise((r) => setTimeout(r, DEBOUNCE_MS * 5));
  }
}

const writeUntilChanged = (file: string) =>
  untilChanged(() => fs.writeFileSync(file, String(Date.now())));

/** Longer than the debounce, and than FSEvents' latency under load. */
const quiet = () => new Promise((r) => setTimeout(r, 1000));

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-watchfolder-')));
  changes = 0;
  close = () => {};
});

afterEach(() => {
  close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// FSEvents can lag by seconds while the full suite loads the machine.
describe('watchFolder', { timeout: 20_000 }, () => {
  it('reports a change in the folder, and nothing once closed', async () => {
    const dir = path.join(tmp, 'w');
    fs.mkdirSync(dir);
    watch(dir);
    await writeUntilChanged(path.join(dir, 'a.txt'));
    close();
    await quiet();
    changes = 0;
    fs.writeFileSync(path.join(dir, 'b.txt'), 'x');
    await quiet();
    expect(changes).toBe(0);
  });

  it('waits under an ancestor for a folder that appears later', async () => {
    const dir = path.join(tmp, 'late', 'w');
    watch(dir);
    // Each try starts over from the watched ancestor, the one folder that sees it appear.
    await untilChanged(() => {
      fs.rmSync(path.join(tmp, 'late'), { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
    });
    await quiet();
    await writeUntilChanged(path.join(dir, 'a.txt'));
  });

  it('keeps reporting after the folder is replaced at its path', async () => {
    const dir = path.join(tmp, 'w');
    fs.mkdirSync(dir);
    watch(dir);
    await writeUntilChanged(path.join(dir, 'before.txt'));
    await quiet();
    fs.rmSync(dir, { recursive: true });
    // Windows frees the name once the watch lets go of the old folder.
    await vi.waitFor(() => fs.mkdirSync(dir));
    await quiet();
    await writeUntilChanged(path.join(dir, 'after.txt'));
  });

  it('drops the events `ignore` names', async () => {
    const dir = path.join(tmp, 'w');
    fs.mkdirSync(dir);
    watch(dir, { ignore: (rel) => rel !== 'keep.json' });
    await writeUntilChanged(path.join(dir, 'keep.json'));
    await quiet();
    changes = 0;
    fs.writeFileSync(path.join(dir, 'other.json'), 'x');
    await quiet();
    expect(changes).toBe(0);
  });

  it('watches nothing above `root`', async () => {
    const root = path.join(tmp, 'root');
    const dir = path.join(root, 'w');
    watch(dir, { root });
    // With no root, tmp would be watched and see it appear.
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
    await quiet();
    expect(changes).toBe(0);
  });
});
