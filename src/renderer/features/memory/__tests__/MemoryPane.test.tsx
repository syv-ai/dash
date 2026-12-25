// @vitest-environment happy-dom
import { render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { MemoryEntry, ProjectMemory } from '@shared/memory';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { MemoryPane } from '../MemoryPane';

const entry = (file: string, mtimeMs: number): MemoryEntry => ({
  file,
  name: file.replace('.md', ''),
  description: `All of what ${file} says`,
  type: 'project',
  body: '',
  mtimeMs,
  addedAt: null,
  inIndex: true,
  pastIndexLimit: false,
});
const memory = (index: ProjectMemory['index']): ProjectMemory => ({
  dir: '/m',
  exists: true,
  index,
  entries: [entry('old.md', 50), entry('fresh.md', 150)],
  dangling: [],
});
const show = (index: ProjectMemory['index'] = { lines: 2, chars: 60 }) =>
  render(
    <MemoryPane
      surface="project"
      projectId="p"
      projectPath="/p"
      memory={memory(index)}
      emptyHint=""
      activePath={null}
      onOpenFile={() => {}}
      query=""
      onQuery={() => {}}
      search={{ field: { open: false, inputProps: {} } as never, listRef: { current: null } }}
    />,
  );
const row = (name: string) => screen.getByText(name).closest('button')!;

const capture = vi.fn(() => Promise.resolve({ success: true }));

beforeEach(() => {
  window.electronAPI = makeElectronApiMock({
    'telemetry:capture': capture,
    'memory:markSeen': vi.fn(() => Promise.resolve({ success: true, data: { seenBefore: 100 } })),
  }) as unknown as typeof window.electronAPI;
});

it('marks the memories changed since the look before, and only those', async () => {
  show();
  await waitFor(() => expect(within(row('fresh')).queryByText('New')).not.toBeNull());
  expect(within(row('old')).queryByText('New')).toBeNull();
});

it('says on MEMORY.md’s row how full it is, with a caution near and past the limit', () => {
  const { unmount } = show();
  expect(row('MEMORY.md').textContent).toContain('2 of 200 lines');
  expect(screen.queryByText('nearly full')).toBeNull();
  unmount();
  const near = show({ lines: 170, chars: 60 });
  expect(within(row('MEMORY.md')).queryByText('nearly full')).not.toBeNull();
  near.unmount();
  show({ lines: 201, chars: 60 });
  expect(within(row('MEMORY.md')).queryByText('over the limit')).not.toBeNull();
});

it('counts that it was opened, and where', () => {
  show();
  expect(capture).toHaveBeenCalledExactlyOnceWith('memory_opened', { surface: 'project' });
});
