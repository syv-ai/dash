import { spawn, type ChildProcess } from 'child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { endGroup, inOwnGroup } from '../killTree';

/** Starts a process that inherits its output, says that one's pid, and ends. */
const LEAVES_ONE_RUNNING = `
const left = require('child_process').spawn(
  process.execPath, ['-e', 'setTimeout(() => {}, 30_000)'], { detached: true, stdio: 'inherit' });
left.unref();
console.log(left.pid);`;

/** `event`, or a throw after `ms`: a child held open by its output never closes. */
const within = (child: ChildProcess, event: 'exit' | 'close', ms = 5_000) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms} ms`)), ms);
    child.once(event, () => {
      clearTimeout(timer);
      resolve();
    });
  });

describe.each([process.platform, 'win32'] as const)(
  'endGroup on a child that has exited, as on %s',
  { timeout: 15_000 },
  (platform) => {
    pinPlatform(platform);
    let left: number | undefined;
    beforeEach(() => (left = undefined));
    afterEach(() => {
      if (left !== undefined) process.kill(left);
    });

    it('lets go of the output what it left running still holds, and leaves that running', async () => {
      const child = spawn(process.execPath, ['-e', LEAVES_ONE_RUNNING], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        ...inOwnGroup(),
      });
      child.stdout.on('data', (chunk) => (left = Number(chunk)));
      await within(child, 'exit');
      await expect.poll(() => left).toBeGreaterThan(0);
      const closed = within(child, 'close');
      await endGroup(child);
      await closed;
      expect(process.kill(left!, 0)).toBe(true);
    });
  },
);
