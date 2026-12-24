import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';

type Child = EventEmitter & {
  pid: number;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: ReturnType<typeof vi.fn>;
  stderr: EventEmitter;
};
const fake = vi.hoisted(() => ({
  spawned: [] as { file: string; args: string[]; opts: Record<string, unknown> }[],
  child: null as unknown,
}));
vi.mock('child_process', () => ({
  spawn: (file: string, args: string[], opts: Record<string, unknown>) => {
    fake.spawned.push({ file, args, opts });
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      exitCode: null,
      signalCode: null,
      kill: vi.fn(() => true),
      stderr: new EventEmitter(),
    });
    fake.child = child;
    return child;
  },
  execFile: vi.fn(),
}));
vi.mock('@main/services/claude', () => ({ stripHostTerminalEnv: (env: unknown) => env }));

import { execViaShell } from '../shellExec';

// Windows ends the tree with taskkill, which killTree's own tests cover.
pinPlatform('linux');

const child = () => fake.child as Child;

beforeEach(() => {
  fake.spawned = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('execViaShell', () => {
  it("answers with the command's exit and the tail of its stderr", async () => {
    const run = execViaShell('docker compose stop web', '/wt');
    expect(fake.spawned[0]!.opts).toMatchObject({
      cwd: '/wt',
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child().stderr.emit('data', 'no such service\n');
    child().emit('close', 1);
    expect(await run).toEqual({ code: 1, stderrTail: 'no such service' });
  });

  it('ends a hung command on its timeout and answers, though close never fires', async () => {
    const run = execViaShell('docker compose stop web', '/wt');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(child().kill).toHaveBeenCalledOnce();
    expect(await run).toEqual({ code: 1, stderrTail: 'Timed out after 60 s' });
  });
});
