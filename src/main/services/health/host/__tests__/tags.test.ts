import { spawn, type ChildProcess } from 'child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { inspect } from 'util';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { TASK_TAG, taskOfTag, taskTag } from '@main/utils/taskTag';
import { processHost } from '..';
import { readDarwinTags } from '../darwinTags';
import { taskOfEnviron } from '../linuxTags';

const DATA = '/Users/me/Library/Application Support/Dash';
const OTHER = '/Users/me/Library/Application Support/Dash-dev';
const SECRET = 'sk-ant-secret';

const dir = mkdtempSync(path.join(tmpdir(), 'dash-tags-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A `ps` that prints `lines` and exits with `code`. What follows a `|` is the environment, which
 *  it prints for `-E` alone. */
const fakePs = (lines: string[], code = 0): string => {
  const file = path.join(dir, `ps-${Math.random().toString(36).slice(2)}`);
  writeFileSync(
    file,
    [
      '#!/bin/sh',
      `echo 'ps: ${SECRET}' >&2`,
      `case "$1" in *E*) cat <<'LINES'`,
      ...lines.map((line) => line.replace(' |', '')),
      'LINES',
      ";; *) cat <<'LINES'",
      ...lines.map((line) => line.replace(/ \|.*/, '')),
      'LINES',
      ';; esac',
      `exit ${code}`,
    ].join('\n'),
  );
  chmodSync(file, 0o755);
  return file;
};
const all = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]);

describe('taskTag', () => {
  it("names a task of this Dash's, and none of another's", () => {
    expect(taskOfTag(DATA, taskTag(DATA, 't-1'))).toBe('t-1');
    expect(taskOfTag(OTHER, taskTag(DATA, 't-1'))).toBeNull();
    expect(taskOfTag(DATA, taskTag(DATA, ''))).toBeNull();
  });
});

// `/usr/bin/perl` is there on the CI's Linux too, but only macOS runs this.
describe.skipIf(process.platform !== 'darwin')('the macOS read', () => {
  const secrets = `DASH_TOKEN=${SECRET} ANTHROPIC_API_KEY=${SECRET}`;

  it('takes the environment’s tag of this Dash, and what hides its environment', async () => {
    const got = await readDarwinTags(
      all,
      DATA,
      fakePs([
        `    1 node x.js | ${secrets} ${TASK_TAG}=${taskTag(DATA, 'a')} HOME=/Users/me`,
        `    2 env ${TASK_TAG}=${taskTag(DATA, 'b')} node | ${TASK_TAG}=${taskTag(DATA, 'c')}`,
        `    3 node | ${TASK_TAG}=${taskTag(OTHER, 'd')} DASH_CALLER=task:e DASH_CONTROL_DIR=${DATA}/control`,
        `    4 /bin/sleep 9`,
        `    5 node y.js | ${secrets} PATH=/usr/bin`,
        `    6 node | DASH_CALLER=task:f DASH_CONTROL_DIR=${DATA}/control A=1`,
        `    7 node | DASH_CALLER=task:g DASH_CONTROL_DIR=${OTHER}/control HOME=/Users/me`,
        `    8 /bin/zsh -c export PATH=/x HOME=/y && FOO=1 node z.js`,
        `    9 node | A=1`,
        `   77 node | ${TASK_TAG}=${taskTag(DATA, 'unasked')}`,
      ]),
    );
    expect([...got.taskOf]).toEqual([
      [1, 'a'],
      [2, 'c'],
      [6, 'f'],
    ]);
    expect([...got.hidden]).toEqual([4, 8]);
  });

  it('lets nothing else of an environment through, a failed read included', async () => {
    const lines = [
      `    1 node | ${secrets} ${TASK_TAG}=${taskTag(DATA, 'a')} B=${SECRET}`,
      `    2 node | ${TASK_TAG}=${SECRET} ${secrets}`,
    ];
    expect(inspect(await readDarwinTags(all, DATA, fakePs(lines)))).not.toContain(SECRET);
    const failed = await readDarwinTags(all, DATA, fakePs(lines, 1)).catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(Error);
    expect(inspect(failed, { showHidden: true, depth: 5 })).not.toContain(SECRET);
    await expect(readDarwinTags(all, DATA, path.join(dir, 'none'))).rejects.toThrow();
  });
});

describe('a Linux environment', () => {
  const environ = (...vars: string[]) => Buffer.from(vars.map((v) => `${v}\0`).join(''));

  it('names the task by its tag, else by the caller of this Dash', () => {
    const caller = ['DASH_CALLER=task:old', `DASH_CONTROL_DIR=${DATA}/control`];
    expect(taskOfEnviron(environ('A=1', `${TASK_TAG}=${taskTag(DATA, 'a')}`), DATA)).toBe('a');
    expect(taskOfEnviron(environ(...caller), DATA)).toBe('old');
    expect(taskOfEnviron(environ(...caller), OTHER)).toBeNull();
    expect(
      taskOfEnviron(environ(`${TASK_TAG}=${taskTag(OTHER, 'a')}`, ...caller), DATA),
    ).toBeNull();
    expect(taskOfEnviron(environ(`A=x ${TASK_TAG}=${taskTag(DATA, 'a')}`), DATA)).toBeNull();
  });
});

it('keeps nothing of a Linux environment but the task’s id', () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  const held = (): number => {
    gc();
    return process.memoryUsage().heapUsed;
  };
  // Node keeps a string of a megabyte outside the heap.
  const HALF_MB = 512 * 1024;
  const before = held();
  const ids = Array.from({ length: 40 }, (_, i) =>
    taskOfEnviron(
      Buffer.from(
        `A=${'x'.repeat(HALF_MB)}\0${TASK_TAG}=${taskTag(DATA, `6f0c1a52-long-as-a-real-one-${i}`)}\0`,
      ),
      DATA,
    ),
  );
  expect(held() - before).toBeLessThan(10 * HALF_MB);
  expect(ids[39]).toBe('6f0c1a52-long-as-a-real-one-39');
});

describe.skipIf(process.platform === 'win32')('a real process', () => {
  let child: ChildProcess | null = null;
  afterEach(() => child?.kill());

  it('is read with the tag it was started with', async () => {
    child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {
      env: { ELECTRON_RUN_AS_NODE: '1', [TASK_TAG]: taskTag(DATA, 'real') },
    });
    const pid = child.pid!;
    // The environment is the parent's until the program is loaded.
    await expect
      .poll(async () => (await processHost().tagsOf(new Set([pid]), DATA)).taskOf.get(pid), {
        timeout: 10_000,
      })
      .toBe('real');
  });
});
