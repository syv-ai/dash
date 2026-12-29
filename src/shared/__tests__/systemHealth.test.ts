import { describe, expect, it } from 'vitest';
import {
  clampMemoryWarningGb,
  healthLevel,
  memoryWarningDefaultGb,
  type MemoryPressure,
  isLeftRunning,
  leftByTaskToast,
  leftToast,
  whyLeft,
} from '../systemHealth';

const level = (totalBytes: number, pressure: MemoryPressure | null) =>
  healthLevel({ totalBytes, thresholdBytes: 1000, pressure });

describe('healthLevel', () => {
  it('is ok under the threshold with no pressure', () => {
    expect(level(999, 'normal')).toBe('ok');
    expect(level(0, null)).toBe('ok');
  });

  it('warns at or past the threshold', () => {
    expect(level(1000, 'normal')).toBe('warn');
    expect(level(5000, null)).toBe('warn');
  });

  it('warns under macOS warn pressure, even under the threshold', () => {
    expect(level(10, 'warn')).toBe('warn');
  });

  it('is critical under critical pressure, wherever usage is', () => {
    expect(level(10, 'critical')).toBe('critical');
    expect(level(5000, 'critical')).toBe('critical');
  });
});

describe('memoryWarningDefaultGb', () => {
  it('is 6 GB for macOS footprint and stays 8 GB where RSS or working set is measured', () => {
    expect(memoryWarningDefaultGb(true)).toBe(6);
    expect(memoryWarningDefaultGb(false)).toBe(8);
  });
});

describe('clampMemoryWarningGb', () => {
  it("gives a garbage value the given platform's default", () => {
    expect(clampMemoryWarningGb(NaN, true)).toBe(6);
    expect(clampMemoryWarningGb(NaN, false)).toBe(8);
  });

  it('holds a value to the range in half-GB steps', () => {
    expect(clampMemoryWarningGb(0.1, true)).toBe(0.5);
    expect(clampMemoryWarningGb(3.3, false)).toBe(3.5);
    expect(clampMemoryWarningGb(999, true)).toBe(256);
  });
});

describe('isLeftRunning', () => {
  const age = 3_600;
  const bytes = 1024 ** 3;
  it.each([
    [age, bytes, false, true],
    [age - 1, bytes, false, false],
    [age, bytes - 1, false, false],
    [600, 0, true, true],
    [599, bytes, true, false],
  ])('%d s and %d bytes, on its own %s: %s', (ageSec, memoryBytes, detached, expected) => {
    expect(isLeftRunning({ ageSec, memoryBytes, detached })).toBe(expected);
  });
});

describe('whyLeft', () => {
  const [a, b] = [1, 2].map((pid) => ({ pid, command: 'x' }));
  it('says that an app was only asked to quit', () => {
    expect(whyLeft({ unended: [], open: [a!], apart: [] })).toBe(
      'It was asked to quit and is still running.',
    );
    expect(whyLeft({ unended: [a!], open: [b!], apart: [] })).toBe(
      'Dash could not end pid 1. Pid 2 was asked to quit and is still running.',
    );
  });
  it('says who has a window open that Dash leaves', () => {
    expect(whyLeft({ unended: [], windowed: [a!], apart: [] })).toBe(
      'It has a window open, which only you can close.',
    );
    expect(whyLeft({ unended: [a!], windowed: [b!], apart: [] })).toBe(
      'Dash could not end pid 1. Pid 2 has a window open, which only you can close.',
    );
  });
  it('sends the person to where what runs on its own can be stopped', () => {
    expect(whyLeft({ unended: [], apart: [], alone: [a!] })).toBe(
      'It runs on its own: stop it in System health.',
    );
    expect(whyLeft({ unended: [a!], apart: [], alone: [b!] })).toBe(
      'Dash could not end pid 1. Pid 2 runs on its own: stop it in System health.',
    );
  });
});

describe('what a task left running, in a toast', () => {
  const vite = { pid: 48213, command: 'node ./node_modules/vite/bin/vite.js --port 4100' };
  const apart = (...processes: Array<typeof vite>) => ({
    processes,
    reason: whyLeft({ unended: [], apart: processes }),
  });

  it('names the process first, its command cut to leave room for the pid and the reason', () => {
    const { description, whole } = leftToast(apart(vite));
    expect(description).toBe(
      'node ./node_modules/vite/bin/vi… (pid 48213). It runs in its own session and may be another Claude Code session.',
    );
    expect(whole).toContain(`${vite.command} (pid 48213). It runs`);
  });

  it('names the first two of several and counts the rest, and all of them in the whole', () => {
    const { description, whole } = leftToast(
      apart(...[1, 2, 3, 4].map((pid) => ({ pid, command: 'vite' }))),
    );
    expect(description).toBe(
      'vite (pid 1), vite (pid 2) and 2 more. They run in their own sessions and may be other Claude Code sessions.',
    );
    expect(whole).toContain('vite (pid 3), vite (pid 4). They run');
  });

  it('tells by pid which it could not end and which it does not, when there are both', () => {
    const [one, two, three] = [1, 2, 3].map((pid) => ({ pid, command: 'x' }));
    expect(whyLeft({ unended: [one!], apart: [two!, three!] })).toBe(
      'Dash could not end pid 1. Pids 2, 3 run in their own sessions and may be other Claude Code sessions.',
    );
    expect(whyLeft({ unended: [one!, two!], apart: [] })).toBe('Dash could not end them.');
  });

  it("puts a project's processes first too, each by its task, whose long name is cut", () => {
    const name = 'Rework the login page';
    expect(leftByTaskToast([{ name, left: apart(vite) }]).description).toBe(
      'Rework the logi…: node ./node_modules/vit… (pid 48213). It runs in its own session and may be another Claude Code session.',
    );
    const unread = { processes: [], reason: 'Dash could not check what still runs.' };
    expect(leftByTaskToast([{ name, left: unread }]).description).toBe(
      'Rework the login page: Dash could not check what still runs.',
    );
  });
});
