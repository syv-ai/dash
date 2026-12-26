import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

import { htmlPages } from '../HtmlPages';
import { PageGuard } from '../PageGuard';

// The real thread, on real processes: this one stalls as main would.

let dir: string;
beforeAll(() => {
  // A thread loads compiled files, as in the app.
  dir = mkdtempSync(join(tmpdir(), 'dash-page-guard-'));
  for (const name of ['pageGuardThread', 'pageGuardBeat']) {
    const source = readFileSync(join(__dirname, `../${name}.ts`), 'utf8');
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 };
    writeFileSync(
      join(dir, `${name}.js`),
      ts.transpileModule(source, { compilerOptions }).outputText,
    );
  }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let threads: Worker[];
let ended: string[][];
let children: ChildProcess[];
let window: EventEmitter & { mainFrame: { framesInSubtree: unknown[] } };
beforeEach(() => {
  threads = [];
  ended = [];
  children = [];
  const mainFrame = {
    url: 'file:///app/index.html',
    osProcessId: process.pid,
    parent: null,
    isDestroyed: () => false,
  };
  window = Object.assign(new EventEmitter(), { mainFrame: { framesInSubtree: [mainFrame] } });
  const guard = new PageGuard(
    (versions) => ended.push(versions),
    (shared) => {
      const thread = new Worker(join(dir, 'pageGuardThread.js'), { workerData: shared });
      threads.push(thread);
      return thread;
    },
  );
  guard.follow(window as never);
});
afterEach(async () => {
  for (const child of children) child.kill('SIGKILL');
  await Promise.all(threads.map((thread) => thread.terminate()));
});

const isUp = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;
/** Shows a frame at `url` in a process of its own, or in `child`'s. */
async function show(url: string, child?: ChildProcess): Promise<ChildProcess> {
  const shownIn = child ?? spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  if (!child) {
    children.push(shownIn);
    await new Promise((up) => shownIn.once('spawn', up));
  }
  const parent = window.mainFrame.framesInSubtree[0];
  window.mainFrame.framesInSubtree.push({
    url,
    osProcessId: shownIn.pid,
    parent,
    isDestroyed: () => false,
  });
  window.emit('did-frame-navigate');
  return shownIn;
}
const page = (version: string) => htmlPages.serve('<script>go()</script>', version);
const threadUp = () => new Promise((up) => threads.at(-1)!.once('online', up));
/** This thread does nothing else for `ms`. */
const stall = (ms: number) => {
  for (const until = Date.now() + ms; Date.now() < until; );
};
const threadEnds = (thread: Worker) => new Promise((end) => thread.once('exit', end));

it('ends every page’s process once main stalls, no other, and tells which files they were', async () => {
  const one = await show(page('one.html'));
  const up = threadUp();
  const two = await show(page('two.html'));
  const preview = await show('about:srcdoc');
  await up;
  stall(3_000);
  await vi.waitFor(() => expect([one, two, preview].map(isUp)).toEqual([false, false, true]));
  await vi.waitFor(() => expect(ended).toEqual([['one.html', 'two.html']]));
}, 15_000);

it('lets main be slow for a moment', async () => {
  const child = await show(page('one.html'));
  await threadUp();
  stall(800);
  await new Promise((later) => setTimeout(later, 300));
  expect([isUp(child), ended]).toEqual([true, []]);
});

it('no longer ends a process once something else is shown in it', async () => {
  const child = await show(page('one.html'));
  await threadUp();
  const other = await show(page('two.html'));
  await show('about:srcdoc', child);
  stall(3_000);
  await vi.waitFor(() => expect(ended).toEqual([['two.html']]));
  expect([isUp(child), isUp(other)]).toEqual([true, false]);
}, 15_000);

it('runs its thread only while a page has a process, its frame gone or not', async () => {
  window.emit('did-frame-navigate');
  expect(threads).toHaveLength(0);
  const child = await show(page('one.html'));
  await threadUp();
  window.mainFrame.framesInSubtree.pop();
  window.emit('did-frame-navigate');
  await new Promise((later) => setTimeout(later, 300));
  expect(threads[0]!.threadId).toBeGreaterThan(0);

  const over = threadEnds(threads[0]!);
  child.kill('SIGKILL');
  await over;
  expect(ended).toEqual([]);
  await show(page('two.html'));
  expect(threads).toHaveLength(2);
});
