import { afterEach, describe, expect, it, vi } from 'vitest';

type Done = (err: Error | null, stdout: string) => void;
const ran = vi.hoisted(() => [] as { file: string; args: string[]; done: Done }[]);
vi.mock('child_process', () => ({
  execFile: (file: string, args: string[], _opts: unknown, done: Done) => {
    ran.push({ file, args, done });
  },
}));

import { processName, tasklistImage } from '../processName';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const onPlatform = (name: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value: name });

afterEach(() => {
  ran.length = 0;
  Object.defineProperty(process, 'platform', platform);
});

describe('tasklistImage', () => {
  it("reads the image name off tasklist's CSV row", () => {
    expect(tasklistImage('\r\n"com.docker.backend.exe","900","Console","1","81,220 K"\r\n')).toBe(
      'com.docker.backend.exe',
    );
  });

  it('finds none when no task matched', () => {
    expect(
      tasklistImage('INFO: No tasks are running which match the specified criteria.\r\n'),
    ).toBe(null);
  });
});

describe('processName', () => {
  it('asks ps off Windows and keeps the executable name, not its path', async () => {
    onPlatform('darwin');
    const name = processName(900);
    expect(ran[0]).toMatchObject({ file: 'ps', args: ['-o', 'comm=', '-p', '900'] });
    ran[0]!.done(null, '/Applications/Docker.app/Contents/MacOS/com.docker.backend\n');
    expect(await name).toBe('com.docker.backend');
  });

  it('asks tasklist on Windows', async () => {
    onPlatform('win32');
    const name = processName(4);
    expect(ran[0]).toMatchObject({
      file: 'tasklist',
      args: ['/fi', 'PID eq 4', '/fo', 'csv', '/nh'],
    });
    ran[0]!.done(null, '"System","4","Services","0","144 K"\r\n');
    expect(await name).toBe('System');
  });

  it('is null when the process is gone', async () => {
    onPlatform('linux');
    const name = processName(9);
    ran[0]!.done(new Error('exit 1'), '');
    expect(await name).toBeNull();
  });
});
