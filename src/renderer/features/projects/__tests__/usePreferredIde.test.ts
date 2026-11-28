import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  return {
    useSettings: harnessedStore(createStore(() => ({ preferredIDE: 'auto' }))),
    useProjects: harnessedStore(
      createStore(() => ({ availableIDEs: [] as Array<{ id: string; label: string }> })),
    ),
  };
});
vi.mock('@renderer/state/settings/settingsStore', () => ({ useSettings: s.useSettings }));
vi.mock('@renderer/state/projects/projectsStore', () => ({ useProjects: s.useProjects }));

const { usePreferredIde } = await import('../usePreferredIde');

afterEach(() => unmountAll());

const ides = [
  { id: 'cursor', label: 'Cursor' },
  { id: 'vscode', label: 'VS Code' },
];

describe('usePreferredIde', () => {
  it('auto picks the first installed IDE and names it', () => {
    s.useSettings.setState({ preferredIDE: 'auto' });
    s.useProjects.setState({ availableIDEs: ides });
    expect(renderHook(() => usePreferredIde()).result).toEqual({
      ideId: 'cursor',
      openLabel: 'Open in Cursor',
    });
  });

  it('a chosen IDE wins', () => {
    s.useSettings.setState({ preferredIDE: 'vscode' });
    s.useProjects.setState({ availableIDEs: ides });
    expect(renderHook(() => usePreferredIde()).result.openLabel).toBe('Open in VS Code');
  });

  it('custom, or nothing installed, is the generic label', () => {
    s.useSettings.setState({ preferredIDE: 'custom' });
    s.useProjects.setState({ availableIDEs: ides });
    expect(renderHook(() => usePreferredIde()).result).toEqual({
      ideId: null,
      openLabel: 'Open in IDE',
    });
    s.useSettings.setState({ preferredIDE: 'auto' });
    s.useProjects.setState({ availableIDEs: [] });
    expect(renderHook(() => usePreferredIde()).result.openLabel).toBe('Open in IDE');
  });

  it('a chosen IDE that is not detected keeps its id but the generic label', () => {
    s.useSettings.setState({ preferredIDE: 'zed' });
    s.useProjects.setState({ availableIDEs: ides });
    expect(renderHook(() => usePreferredIde()).result).toEqual({
      ideId: 'zed',
      openLabel: 'Open in IDE',
    });
  });
});
