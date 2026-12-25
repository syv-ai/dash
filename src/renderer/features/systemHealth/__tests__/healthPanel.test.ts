import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BYTES_PER_GB, type SystemHealthSnapshot, type TaskHealth } from '@shared/systemHealth';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { confirmQueue } from '@renderer/platform';
import type { IconButton } from '@renderer/ui/components';

/** The icon buttons a render made: static markup has no clicks. */
const buttons = vi.hoisted(() => [] as Array<ComponentProps<typeof IconButton>>);
vi.mock('@renderer/ui/components', async (importOriginal) => {
  const real = await importOriginal<typeof import('@renderer/ui/components')>();
  return {
    ...real,
    IconButton: (props: ComponentProps<typeof IconButton>) => {
      buttons.push(props);
      return createElement(real.IconButton, props);
    },
  };
});

import { HealthPanel } from '../SystemHealthButton';

const task = (name: string, gb: number, leftRunning: TaskHealth['leftRunning'] = []) => ({
  taskId: name,
  name,
  archived: false,
  bytes: gb * BYTES_PER_GB,
  leftRunning,
});
const markup = (tasks: TaskHealth[]) => {
  const snapshot: SystemHealthSnapshot = {
    totalBytes: 4 * BYTES_PER_GB,
    thresholdBytes: 6 * BYTES_PER_GB,
    pressure: 'normal',
    level: 'ok',
    tasks,
    machine: null,
    sampledAt: 1,
  };
  const noop = () => {};
  return renderToStaticMarkup(
    createElement(HealthPanel, {
      snapshot,
      onSelectTask: noop,
      onSlept: noop,
      onOpenSettings: noop,
    }),
  );
};

describe('HealthPanel, what tasks left running', () => {
  const electron = {
    pid: 7,
    startedAt: 5,
    command: 'electron .',
    ageSec: 37 * 3600,
    memoryBytes: 13 * BYTES_PER_GB,
    processCount: 4,
    ports: [] as number[],
    detached: false,
    leftRunning: true,
  };

  it('lists each under its task with its age, memory and Stop', () => {
    const html = markup([task('one', 23, [electron]), task('two', 1)]);
    const row = html.slice(html.indexOf('>one<'), html.indexOf('>two<'));
    expect(row).toContain('electron .');
    expect(row).toContain('Running 37 h');
    expect(row).toContain('13 GB');
    expect(row).toContain('aria-label="Stop"');
    expect(html.slice(html.indexOf('>two<'))).not.toContain('aria-label="Stop"');
  });

  it('lists what runs on its own under a task with a session, one with none, an archived and a deleted one', () => {
    const python = { ...electron, command: 'python serve.py', detached: true };
    const none = { bytes: null, leftRunning: [python] };
    const html = markup([
      task('one', 23, [python]),
      { taskId: 'two', name: 'two', archived: false, ...none },
      { taskId: 'three', name: 'three', archived: true, ...none },
      { taskId: 'four', name: null, archived: false, ...none },
    ]);
    const said = `|${html
      .split(/<[^<>]*>/)
      .filter(Boolean)
      .join('|')}|`;
    expect(said).toMatch(/\|one\|23 GB\|python serve.py\|Running 37 h on its own\|13 GB\|/);
    expect(said).toMatch(/\|two\|Not running\|python/);
    expect(said).toMatch(/\|three\|Archived\|python/);
    expect(said).toMatch(/\|From a deleted task\|python/);
  });

  it('says what one listens on', () => {
    const listening = (...ports: number[]) => markup([task('one', 23, [{ ...electron, ports }])]);
    expect(listening(3000)).toContain('Running 37 h · listens on 3000<');
    expect(listening(3000, 8080)).toContain('listens on 3000 and 8080<');
    expect(listening(1, 2, 3, 4, 5)).toContain('listens on 1, 2, 3 and 2 more<');
    expect(listening()).toContain('Running 37 h<');
  });

  it('keeps a button’s place in a row without one, only when another row has one', () => {
    const spacers = (html: string) =>
      html.split('<span aria-hidden="true" class="size-6">').length - 1;
    expect(spacers(markup([task('one', 23, [electron]), task('two', 1)]))).toBe(2);
    expect(spacers(markup([task('one', 23), task('two', 1)]))).toBe(0);
  });

  describe('its Stop', () => {
    afterEach(() => {
      delete (globalThis as unknown as { window?: unknown }).window;
    });

    it('asks main to stop that process of that task', async () => {
      const stopProcess = vi.fn(async () => ({
        success: true,
        data: { kind: 'stopped', apart: [] },
      }));
      (globalThis as unknown as { window: unknown }).window = {
        electronAPI: withChannels({ 'systemHealth:stopProcess': stopProcess }),
      };
      buttons.length = 0;
      markup([task('one', 23, [{ ...electron, pid: 6 }, electron]), task('two', 1)]);
      const stops = buttons.filter((b) => b.title === 'Stop');
      expect(stops).toHaveLength(2);
      stops[1]!.onClick!({} as never);
      await vi.waitFor(() =>
        expect(stopProcess.mock.calls).toEqual([
          [{ taskId: 'one', pid: 7, startedAt: 5, detached: false }],
        ]),
      );
    });
  });

  describe('the Stop of one that runs on its own', () => {
    const docker = {
      ...electron,
      detached: true,
      ageSec: 34 * 3600,
      command: '/Applications/Docker.app/Contents/MacOS/com.docker.backend services',
    };
    /** Presses its Stop: what it asks, and what `answer` lets through to main. */
    const press = async (process: typeof electron, name: string | null, answer: boolean) => {
      const stopProcess = vi.fn(async () => ({
        success: true,
        data: { kind: 'stopped', apart: [] },
      }));
      (globalThis as unknown as { window: unknown }).window = {
        electronAPI: withChannels({ 'systemHealth:stopProcess': stopProcess }),
      };
      buttons.length = 0;
      markup([{ taskId: 'one', name, archived: false, bytes: null, leftRunning: [process] }]);
      buttons.find((b) => b.title === 'Stop')!.onClick!({} as never);
      const { title, message, settle, close } = confirmQueue.pending()!;
      settle({ confirmed: answer, checked: false });
      close();
      await new Promise((resolve) => setTimeout(resolve));
      return { asked: `${title} ${message}`, stopped: stopProcess.mock.calls };
    };
    afterEach(() => {
      delete (globalThis as unknown as { window?: unknown }).window;
    });

    it('asks first, by the program, its age and what is under it, and stops nothing on a no', async () => {
      const command = '/usr/local/bin/python3 -m http.server';
      const python = { ...docker, command, ports: [8080] };
      expect(await press(python, 'Fix login', false)).toEqual({
        asked:
          'Stop python3? Fix login started it 34 h ago, and it runs on its own. It listens on 8080. Stopping it also ends the 3 processes under it.',
        stopped: [],
      });
    });

    it('calls an app an app, and stops it on a yes', async () => {
      expect(await press({ ...docker, processCount: 1 }, null, true)).toEqual({
        asked: 'Stop the app Docker? A deleted task started it 34 h ago, and it runs on its own.',
        stopped: [[{ taskId: 'one', pid: 7, startedAt: 5, detached: true }]],
      });
    });
  });

  it('shows a task with one below the heaviest, and no other task there', () => {
    const heavier = ['a', 'b', 'c', 'd', 'e'].map((name) => task(name, 30));
    const html = markup([...heavier, task('quiet', 20), task('leaver', 14, [electron])]);
    expect(html).toContain('>leaver<');
    expect(html).not.toContain('>quiet<');
  });
});
