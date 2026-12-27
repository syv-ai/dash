// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BackgroundTask } from '@shared/conversation/backgroundTasks';

const URL = 'https://claude.ai/artifact/1';
const NOW = Date.now();
const live = {
  blocks: [],
  agents: [],
  scripts: [
    { id: 's1', description: 'Older', command: 'sleep 45', startedAt: NOW - 60_000, watches: null },
    { id: 's2', description: 'Newer', command: 'sleep 45', startedAt: NOW - 5_000, watches: null },
    { id: 'w1', description: 'live', command: '', startedAt: null, watches: URL },
  ],
};
vi.mock('../liveStore', () => ({ useLive: () => live, liveOf: () => live }));
vi.mock('../store', () => ({
  useArtifacts: () => [{ url: URL, title: 'A map', isDetached: false }],
  useArtifactTitle: (_taskId: string, artifact: { title: string }) => artifact.title,
}));
const openLink = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform', () => ({ openLink, useNow: () => NOW }));
const { BackgroundTasks } = await import('../BackgroundTasks');

afterEach(cleanup);

const shell = (key: string): BackgroundTask => ({
  key,
  label: `running: sleep 45, running`,
  type: 'Shell',
  name: 'sleep 45',
  isWhole: true,
  state: 'running',
  about: null,
});

it('lists each task by what it is for, with its kind and time, and opens it', () => {
  const act = vi.fn();
  render(
    <BackgroundTasks taskId="t1" tasks={[shell('1'), shell('2')]} disabled={false} act={act} />,
  );
  const [newer, older, artifact] = screen.getAllByRole('button');
  expect(newer!.textContent).toBe('Newersleep 45Shell5s');
  expect(older!.textContent).toBe('Oldersleep 45Shell1m 0s');
  expect(artifact!.textContent).toContain('A map');
  fireEvent.click(older!);
  expect(act).toHaveBeenCalledWith({ do: 'open', key: '2', label: 'running: sleep 45, running' });
  fireEvent.click(artifact!);
  expect(openLink).toHaveBeenCalledWith(URL);
  newer!.focus();
  fireEvent.keyDown(newer!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(older);
  fireEvent.keyDown(older!, { key: 'ArrowLeft' });
  expect(act).toHaveBeenLastCalledWith({ do: 'cancel' });
});
