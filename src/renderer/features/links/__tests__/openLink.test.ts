import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { LinkOutcome } from '@shared/links';
import type { IpcResponse, Task } from '@shared/types';

// The stores behind the editor pull in renderer-only modules.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeByPrefix: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const task = { id: 't1', projectId: 'p1', path: '/wt/t1', archivedAt: null } as Task;
const ok = (data: LinkOutcome): Promise<IpcResponse<LinkOutcome>> =>
  Promise.resolve({ success: true, data });

/** The bridge methods the flow calls; the rest of the bridge is the shared mock. */
function linkBridge() {
  return {
    linksOpen: vi.fn((_args: { url: string; taskId?: string }) => ok({ status: 'opened' })),
    linksConfirm: vi.fn((_args: { ticket: string }) => ok({ status: 'opened' })),
    openInEditor: vi.fn((_args: unknown) => Promise.resolve<IpcResponse<void>>({ success: true })),
  };
}

type Platform = typeof import('@renderer/platform');
let platform: Platform;
let api: ReturnType<typeof linkBridge>;
let toasts: Array<{ title: string; action?: { label: string; onClick: () => void } }>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  api = linkBridge();
  installWindow(makeElectronApiMock({ ...api, getPlatform: () => 'darwin' }));
  platform = await import('@renderer/platform');
  const { useProjects } = await import('@renderer/state/projects');
  useProjects.setState({
    tasksByProject: { p1: [task] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  toasts = [];
  stops.push(
    platform.attachToastHost((command) => {
      if (command.type === 'show') toasts.push(command.toast);
    }),
  );
  const { linksModule } = await import('..');
  stops.push(platform.runInit(linksModule.init));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  resetWindow();
});

const settings = async () => (await import('@renderer/state/settings')).useSettings;

/** Opens `url` and answers the confirm it raises with `answer`. */
async function openAndAnswer(url: string, answer: { confirmed: boolean; checked: boolean }) {
  const done = platform.openLink(url);
  await vi.waitFor(() => expect(platform.confirmQueue.pending()).not.toBeNull());
  const asked = platform.confirmQueue.pending()!;
  asked.settle(answer);
  asked.close();
  await done;
  return asked;
}

const appAsk = (): LinkOutcome => ({
  status: 'confirm',
  ticket: 'k1',
  ask: { kind: 'app', scheme: 'slack', appName: 'Slack', url: 'slack://open' },
});
const fileAsk = (action: 'open' | 'reveal'): LinkOutcome => ({
  status: 'confirm',
  ticket: 'k2',
  ask: { kind: 'file', name: 'report.pdf', path: '/tmp/report.pdf', ext: 'pdf', action },
});

describe('openLink', () => {
  it('asks main with the active task', async () => {
    await platform.openLink('https://example.com');
    expect(api.linksOpen).toHaveBeenCalledWith({ url: 'https://example.com', taskId: 't1' });
    expect(toasts).toEqual([]);
  });

  it('a ticked Open on an app link redeems the ticket and remembers the scheme', async () => {
    api.linksOpen.mockImplementation(() => ok(appAsk()));
    const asked = await openAndAnswer('slack://open', { confirmed: true, checked: true });
    expect(asked).toMatchObject({
      title: 'Open in Slack?',
      message: 'slack://open',
      checkbox: "Don't ask again for slack: links",
      confirmLabel: 'Open',
      focusCancel: true,
    });
    expect(api.linksConfirm).toHaveBeenCalledWith({ ticket: 'k1' });
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual(['slack']);
  });

  it('a ticked Open on a file remembers its type', async () => {
    api.linksOpen.mockImplementation(() => ok(fileAsk('open')));
    const asked = await openAndAnswer('file:///tmp/report.pdf', { confirmed: true, checked: true });
    expect(asked).toMatchObject({
      title: 'Open report.pdf?',
      message: '/tmp/report.pdf',
      checkbox: "Don't ask again for .pdf files",
    });
    expect((await settings()).getState().links.alwaysOpenFileTypes).toEqual(['pdf']);
  });

  it('an unticked Open redeems without remembering', async () => {
    api.linksOpen.mockImplementation(() => ok(appAsk()));
    await openAndAnswer('slack://open', { confirmed: true, checked: false });
    expect(api.linksConfirm).toHaveBeenCalledTimes(1);
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
  });

  it('a ticked Cancel neither redeems nor remembers', async () => {
    api.linksOpen.mockImplementation(() => ok(appAsk()));
    await openAndAnswer('slack://open', { confirmed: false, checked: true });
    expect(api.linksConfirm).not.toHaveBeenCalled();
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
  });

  it('a link that changed while asked is not remembered and says so', async () => {
    api.linksOpen.mockImplementation(() => ok(appAsk()));
    api.linksConfirm.mockImplementation(() => ok({ status: 'refused', reason: 'changed' }));
    await openAndAnswer('slack://open', { confirmed: true, checked: true });
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
    expect(toasts.map((t) => t.title)).toEqual([
      'That link changed since you were asked; nothing was opened.',
    ]);
  });

  it('a file Dash only reveals asks to show it, with no checkbox', async () => {
    api.linksOpen.mockImplementation(() => ok(fileAsk('reveal')));
    const asked = await openAndAnswer('file:///tmp/run.command', {
      confirmed: true,
      checked: false,
    });
    expect(asked.title).toBe('Show report.pdf in Finder?');
    expect(asked.message).toBe("/tmp/report.pdf\n\nDash doesn't open files of this type.");
    expect(asked.checkbox).toBeUndefined();
    expect(asked.confirmLabel).toBe('Show');
    expect(api.linksConfirm).toHaveBeenCalledWith({ ticket: 'k2' });
  });

  describe('a file in the task', () => {
    const inDash: LinkOutcome = { status: 'inDash', taskId: 't1', path: 'src/a.ts', line: 3 };

    it("opens in Dash's editor at its line when files open in Dash", async () => {
      api.linksOpen.mockImplementation(() => ok(inDash));
      (await settings()).setState({ openFilesIn: 'dash' });
      await platform.openLink('file:///wt/t1/src/a.ts#L3');
      const { useEditorTabs } = await import('@renderer/features/editor');
      expect(useEditorTabs.getState().reveal).toMatchObject({ key: 't1', path: 'src/a.ts' });
      expect(api.openInEditor).not.toHaveBeenCalled();
    });

    it('opens in the external editor otherwise', async () => {
      api.linksOpen.mockImplementation(() => ok(inDash));
      (await settings()).setState({ openFilesIn: 'ide' });
      await platform.openLink('file:///wt/t1/src/a.ts#L3');
      expect(api.openInEditor).toHaveBeenCalledWith({
        cwd: '/wt/t1',
        filePath: 'src/a.ts',
        line: 3,
        col: undefined,
      });
    });
  });

  it.each<[LinkOutcome, string]>([
    [{ status: 'noHandler', scheme: 'slack' }, 'No app on this computer opens slack: links.'],
    [
      { status: 'refused', reason: 'denied', scheme: 'ms-msdt' },
      'Dash never opens ms-msdt: links.',
    ],
    [{ status: 'refused', reason: 'remote-file' }, "Dash doesn't open files on network shares."],
    [{ status: 'refused', reason: 'malformed' }, "That link isn't one Dash can open."],
    [
      { status: 'refused', reason: 'changed' },
      'That link changed since you were asked; nothing was opened.',
    ],
  ])('%o says so', async (outcome, title) => {
    api.linksOpen.mockImplementation(() => ok(outcome));
    await platform.openLink('x:y');
    expect(toasts.map((t) => t.title)).toEqual([title]);
    expect(toasts[0]!.action).toBeUndefined();
  });

  it('an unknown scheme says so and offers Settings › Links', async () => {
    api.linksOpen.mockImplementation(() =>
      ok({ status: 'refused', reason: 'unknown', scheme: 'foo' }),
    );
    await platform.openLink('foo://x');
    expect(toasts.map((t) => t.title)).toEqual(["Dash doesn't open foo: links."]);
    toasts[0]!.action!.onClick();
    const { useUi } = await import('@renderer/state/ui');
    expect(useUi.getState()).toMatchObject({ showSettings: true, settingsInitialTab: 'links' });
  });

  it('a failed request says the link did not open', async () => {
    api.linksOpen.mockImplementation(() => Promise.resolve({ success: false, error: 'boom' }));
    await platform.openLink('slack://open');
    expect(toasts.map((t) => t.title)).toEqual(["Couldn't open the link"]);
  });

  it('a link from a new window goes through the same flow', async () => {
    api.linksOpen.mockImplementation(() =>
      ok({ status: 'refused', reason: 'unknown', scheme: 'foo' }),
    );
    platform.bus.emit('links:incoming', { url: 'foo://x' });
    await vi.waitFor(() => expect(toasts).toHaveLength(1));
    expect(api.linksOpen).toHaveBeenCalledWith({ url: 'foo://x', taskId: 't1' });
    expect(toasts[0]!.title).toBe("Dash doesn't open foo: links.");
  });
});
