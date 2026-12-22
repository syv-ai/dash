import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BYTES_PER_GB, type SystemHealthSnapshot, type TaskHealth } from '@shared/systemHealth';
import { HealthPanel } from '../SystemHealthButton';

const task = (name: string, gb: number, leftRunning: TaskHealth['leftRunning'] = []) => ({
  taskId: name,
  name,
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
    command: 'electron .',
    ageSec: 37 * 3600,
    memoryBytes: 13 * BYTES_PER_GB,
    processCount: 4,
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

  it('shows a task with one below the heaviest, and no other task there', () => {
    const heavier = ['a', 'b', 'c', 'd', 'e'].map((name) => task(name, 30));
    const html = markup([...heavier, task('quiet', 20), task('leaver', 14, [electron])]);
    expect(html).toContain('>leaver<');
    expect(html).not.toContain('>quiet<');
  });
});
