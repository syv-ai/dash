import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnfinishedProcessList } from '../types';
import { ListHelper } from '../win32Helper';

/** A stand-in for PowerShell: `body` runs for each line asked, as `ask`, with `say` to print. */
const standIn = (body: string) => () => ({
  file: process.execPath,
  args: [
    '-e',
    `let n = 0; const say = (s) => process.stdout.write(s);
     require('readline').createInterface({ input: process.stdin })
       .on('line', (ask) => { n += 1; ${body} }).on('close', () => process.exit());`,
  ],
});
const ANSWER = 'say(`${process.pid}\\t${n}\\r\\nEND ${ask}\\r\\n`);';
const limits = { answerMs: 10_000, idleMs: 10_000 };
const pidOf = ([line]: string[]) => Number(line!.split('\t')[0]);
const runs = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe('the helper that lists the processes', () => {
  // Vitest runs under Electron, which is Node to its children by this alone.
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
  let started: number[] = [];
  afterEach(() => {
    for (const pid of started.filter(runs)) process.kill(pid);
    started = [];
  });

  it('answers each ask by itself, from one process', async () => {
    const helper = new ListHelper(standIn(ANSWER), limits);
    const answers = await Promise.all([helper.ask(), helper.ask()]);
    answers.push(await helper.ask());
    const pid = pidOf(answers[0]!);
    started.push(pid);
    expect(answers).toEqual([[`${pid}\t1`], [`${pid}\t2`], [`${pid}\t3`]]);
  });

  it('asks of the pids it is given', async () => {
    const helper = new ListHelper(
      standIn("const [id, pids] = ask.split(' '); say(`${pids}\\nEND ${id}\\n`);"),
      limits,
    );
    await expect(helper.ask([7, 12])).resolves.toEqual(['7,12']);
  });

  it('reads an answer that comes in pieces', async () => {
    const pieces = `say('1\\ta'); setTimeout(() => { say('b\\n2\\tc\\nEN');
      setTimeout(() => say('D ' + ask + '\\n'), 50) }, 50);`;
    await expect(new ListHelper(standIn(pieces), limits).ask()).resolves.toEqual(['1\tab', '2\tc']);
  });

  it('ends once nobody asks for a while, and starts again for the next', async () => {
    const helper = new ListHelper(standIn(ANSWER), { ...limits, idleMs: 100 });
    const first = pidOf(await helper.ask());
    await vi.waitFor(() => expect(runs(first)).toBe(false), 10_000);
    const second = pidOf(await helper.ask());
    started.push(second);
    expect(second).not.toBe(first);
  });

  it('fails what was asked of one that ends, and asks a new one next', async () => {
    const helper = new ListHelper(standIn('process.exit(1)'), limits);
    await expect(Promise.all([helper.ask(), helper.ask()])).rejects.toThrow('ended before');
    await expect(helper.ask()).rejects.toThrow('ended before');
  });

  it('has not finished where it ends in the middle of an answer', async () => {
    const helper = new ListHelper(
      standIn("say('1\\ta\\n'); setTimeout(() => process.exit(), 100);"),
      limits,
    );
    await expect(helper.ask()).rejects.toThrow(UnfinishedProcessList);
  });

  it('gives up on one that says nothing, and ends it', async () => {
    const helper = new ListHelper(standIn(''), { ...limits, answerMs: 300 });
    await expect(helper.ask()).rejects.toThrow(UnfinishedProcessList);
  });

  it('fails where the program is missing', async () => {
    const helper = new ListHelper(() => ({ file: '/no/such/powershell', args: [] }), limits);
    await expect(helper.ask()).rejects.toThrow('did not start');
  });
});
