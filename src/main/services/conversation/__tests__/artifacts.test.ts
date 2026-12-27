import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DetachedArtifacts } from '@main/db';
import type { StoredTask } from '@shared/types';

const transcript = vi.hoisted(() => ({ file: '' }));
vi.mock('@main/services/claude', () => ({
  isMissing: (err: { code?: string }) => err.code === 'ENOENT',
  sessionTranscriptPath: () => transcript.file,
}));

const sessions = vi.hoisted(() => ({
  paths: [] as (string | null)[],
  detached: {} as DetachedArtifacts,
}));
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: () => {} } }));
vi.mock('@main/db', () => ({
  databaseService: {
    getTaskSessions: () => sessions.paths.map((transcriptPath) => ({ transcriptPath })),
    getDetachedArtifacts: () => sessions.detached,
    setDetachedArtifacts: (_id: string, detached: DetachedArtifacts) => {
      sessions.detached = detached;
    },
  },
}));

import { detachArtifact, readArtifacts, readArtifactTitle } from '../artifacts';

const task = { id: 't1', sessionId: 's1' } as StoredTask;
const read = async () => (await readArtifacts(task)).map(({ url, title }) => [url.at(-1), title]);
const at = (n: number) => `https://claude.ai/artifact/${n}`;
const write = (...lines: object[]) =>
  fs.appendFileSync(transcript.file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
const published = (n: number, title: string) => ({ type: 'frame-link', frameUrl: at(n), title });
const said = (content: unknown) => ({ type: 'user', message: { role: 'user', content } });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-artifacts-'));
  transcript.file = path.join(dir, 's1.jsonl');
  sessions.detached = {};
});
afterEach(() => fs.rmSync(dir, { recursive: true }));

it('lists what was published, attached and deleted, the latest first, and reads on from there', async () => {
  expect(await read()).toEqual([]);
  write(
    published(1, 'Map'),
    { type: 'frame-link', artifactCount: 1 },
    said(`<artifact-attached url="${at(2)}" title="Early version" own/> The user attached it.`),
    said(`What does "frame-link" and <artifact-attached url="${at(9)}"/> mean?`),
  );
  expect(await read()).toEqual([
    ['2', 'Early version'],
    ['1', 'Map'],
  ]);
  write(published(1, 'Map, again'), {
    ...said([]),
    toolUseResult: { artifact_delete: { url: at(2), deleted: true } },
  });
  expect(await read()).toEqual([['1', 'Map, again']]);
});

it('takes a title from the call and the address from its result, though read apart', async () => {
  const call = (id: string, input: object) =>
    said([{ type: 'tool_use', id, name: 'mcp__claude-artifacts__publish_files', input }]);
  const result = (id: string, text: string) =>
    said([{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }]);
  write(call('c1', { title: 'Deck' }));
  expect(await read()).toEqual([]);
  write(result('c1', JSON.stringify({ slug: 'x', url: at(3) })));
  expect(await read()).toEqual([['3', 'Deck']]);
  // Published again, which names no title.
  write(call('c2', { slug: 'x' }), result('c2', JSON.stringify({ url: at(3) })));
  write(call('c3', { title: 'Refused' }), result('c3', 'conflict'));
  expect(await read()).toEqual([['3', 'Deck']]);
});

it('waits for the end of a line that is being written, and starts over in a file written anew', async () => {
  const line = JSON.stringify(published(4, 'Plan'));
  fs.appendFileSync(transcript.file, line.slice(0, 30));
  expect(await read()).toEqual([]);
  fs.appendFileSync(transcript.file, `${line.slice(30)}\n`);
  expect(await Promise.all([read(), read()])).toEqual([[['4', 'Plan']], [['4', 'Plan']]]);
  fs.writeFileSync(transcript.file, '');
  write({ type: 'x' });
  expect(await read()).toEqual([]);
});

it("finds an artifact's title in the task's other sessions, the latest that has one", async () => {
  const [older, newer] = ['old.jsonl', 'new.jsonl'].map((name) => path.join(dir, name));
  fs.writeFileSync(older!, `${JSON.stringify(published(1, 'Map'))}\n`);
  fs.writeFileSync(newer!, `${JSON.stringify(published(1, 'Map, again'))}\n`);
  sessions.paths = [older!, newer!, null, path.join(dir, 'gone.jsonl')];
  expect(await readArtifactTitle(task, at(1))).toBe('Map, again');
  expect(await readArtifactTitle(task, at(2))).toBeNull();
});

it('keeps an artifact detached until its session names it again, or a new one does', async () => {
  const detached = async (of = task) =>
    (await readArtifacts(of)).flatMap(({ url, isDetached }) => (isDetached ? [url.at(-1)] : []));
  write(published(1, 'Map'), published(1, 'Map'), published(2, 'Deck'));
  await detachArtifact(task, at(1));
  // Only a watch from an earlier session names it.
  await detachArtifact(task, at(3));
  expect(await detached()).toEqual(['1', '3']);
  write(published(2, 'Deck'));
  expect(await detached()).toEqual(['1', '3']);
  expect(await detached({ ...task, sessionId: 's2' })).toEqual(['3']);
  write(published(1, 'Map, again'), published(3, 'Plan'));
  expect(await detached()).toEqual([]);
});
