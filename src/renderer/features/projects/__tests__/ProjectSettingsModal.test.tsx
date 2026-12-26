// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@shared/types';
import type { LocalWorkspaceConfig } from '@shared/workspaceConfig';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import { accountsModule } from '@renderer/state/accounts';
import { ProjectSettingsModal } from '../ProjectSettingsModal';

const PROJECT = { id: 'p1', name: 'Dash', path: '/repo', isGitRepo: false } as Project;

const writeLocal = vi.fn();
const writeShared = vi.fn();
const capture = vi.fn();
let onDisk: LocalWorkspaceConfig;

beforeEach(() => {
  const ok = (data?: unknown) => Promise.resolve({ success: true, data });
  writeLocal.mockReset().mockImplementation(() => ok());
  writeShared.mockReset().mockImplementation(() => ok());
  capture.mockReset().mockImplementation(() => ok());
  onDisk = { taskDefaults: { extraArgs: '--chrome' }, session: { autoCompactWindow: 600_000 } };
  window.electronAPI = makeElectronApiMock({
    'telemetry:capture': capture,
    'workspaceConfig:read': () => ok(null),
    'workspaceConfig:readLocal': () => ok(onDisk),
    'workspaceConfig:write': writeShared,
    'workspaceConfig:writeLocal': writeLocal,
  }) as unknown as typeof window.electronAPI;
});

const windowField = () => screen.findByLabelText<HTMLInputElement>(/^Auto-compact window/);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe("saving a project's personal settings", () => {
  it('leaves the personal file alone when nothing in it was changed', async () => {
    const onClose = vi.fn();
    render(<ProjectSettingsModal project={PROJECT} onClose={onClose} onRename={vi.fn()} />);
    await windowField();
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writeShared).toHaveBeenCalled();
    expect(writeLocal).not.toHaveBeenCalled();
  });

  it('sends only the section that was changed', async () => {
    render(<ProjectSettingsModal project={PROJECT} onClose={vi.fn()} onRename={vi.fn()} />);
    fireEvent.change(await windowField(), { target: { value: '200k' } });
    save();
    await waitFor(() => expect(writeLocal).toHaveBeenCalled());
    expect(writeLocal).toHaveBeenCalledWith({
      projectPath: '/repo',
      config: { session: { autoCompactWindow: 200_000 } },
    });
  });

  it('counts the tabs a save hides, not those hidden before it', async () => {
    onDisk = { sidebarTabs: { prs: 'hide', agent: 'show' } };
    render(<ProjectSettingsModal project={PROJECT} onClose={vi.fn()} onRename={vi.fn()} />);
    await windowField();
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'History tab' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Hide' }));
    save();
    await waitFor(() => expect(writeLocal).toHaveBeenCalled());
    await waitFor(() =>
      expect(capture.mock.calls).toEqual([
        ['sidebar_tab_hidden', { tab: 'history', level: 'project' }],
      ]),
    );
  });
});

describe("the account a project's tasks start on", () => {
  const levels = vi.fn();
  const open = async (accounts: object[]) => {
    const ok = (data?: unknown) => Promise.resolve({ success: true, data });
    levels.mockReset().mockImplementation(() => ok());
    const invoke = window.electronAPI.invoke as (...args: unknown[]) => Promise<unknown>;
    window.electronAPI.invoke = ((channel: string, ...args: unknown[]) => {
      if (channel === 'accounts:list') return ok(accounts);
      if (channel === 'levels:get') {
        return ok({ own: null, inherited: { value: 'default', from: 'app' }, held: null });
      }
      return channel === 'levels:set' ? levels(...args) : invoke(channel, ...args);
    }) as never;
    const stop = runInit(accountsModule.init);
    render(<ProjectSettingsModal project={PROJECT} onClose={vi.fn()} onRename={vi.fn()} />);
    await windowField();
    return stop;
  };
  const DEFAULT = { id: 'default', name: 'Default', configDir: null };

  it('is set by Save, not by the pick', async () => {
    const stop = await open([DEFAULT, { id: 'two', name: 'Work', configDir: '/w' }]);
    const field = await screen.findByRole('combobox', { name: 'Account' });
    expect(field.textContent).toBe('Main account');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Work' }));
    expect(levels).not.toHaveBeenCalled();
    save();
    await waitFor(() =>
      expect(levels).toHaveBeenCalledWith({
        key: 'account',
        scope: { scope: 'project', id: 'p1' },
        value: 'two',
      }),
    );
    stop();
  });

  it('is its own once picked, the inherited one too, and Reset gives it up again', async () => {
    const stop = await open([DEFAULT, { id: 'two', name: 'Work', configDir: '/w' }]);
    const field = await screen.findByRole('combobox', { name: 'Account' });
    const pickInherited = async () => {
      fireEvent.keyDown(field, { key: 'Enter' });
      const offered = await screen.findAllByRole('option');
      expect(offered.map((o) => o.textContent)).toEqual(['Main account', 'Work']);
      fireEvent.click(offered[0]!);
    };
    expect(screen.queryByRole('button', { name: 'Reset Account' })).toBeNull();
    await pickInherited();
    const reset = await screen.findByRole('button', { name: 'Reset Account' });
    // By keyboard: the button holds the focus as it goes.
    reset.focus();
    fireEvent.click(reset);
    expect(document.activeElement).toBe(field);
    expect(screen.queryByRole('button', { name: 'Reset Account' })).toBeNull();
    await pickInherited();
    save();
    await waitFor(() =>
      expect(levels).toHaveBeenCalledWith(expect.objectContaining({ value: 'default' })),
    );
    stop();
  });

  it('is not shown with one account', async () => {
    const stop = await open([DEFAULT]);
    expect(screen.queryByRole('combobox', { name: 'Account' })).toBeNull();
    stop();
  });
});
