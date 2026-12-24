import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { LinkOutcome } from '@shared/links';
import type { LocatedFile } from '@shared/editor';
import type { Task } from '@shared/types';
import type { IpcResponse } from '@shared/ipcResponse';
import '..';

// The stores behind the editor pull in renderer-only modules.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));
// The reveal ask names the platform's file manager; these words are macOS's.
vi.mock('@renderer/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/lib')>()),
  os: 'darwin',
}));

const task = { id: 't1', projectId: 'p1', path: '/wt/t1', archivedAt: null } as Task;
const ok = (data: LinkOutcome): Promise<IpcResponse<LinkOutcome>> =>
  Promise.resolve({ success: true, data });

/** The bridge methods the flow calls; the rest of the bridge is the shared mock. */
function linkBridge() {
  return {
    'links:open': vi.fn((_args: { url: string; taskId?: string; text?: string }) =>
      ok({ status: 'opened' }),
    ),
    'links:confirm': vi.fn((_args: { ticket: string }) => ok({ status: 'opened' })),
    // Main finds each file where the link says it is.
    'editor:locateFile': vi.fn(({ filePath, from }: { filePath: string; from: string[] }) =>
      Promise.resolve<IpcResponse<LocatedFile>>({
        success: true,
        data: { found: 'file', path: `${from[0]}/${filePath}` },
      }),
    ),
    'app:openInEditor': vi.fn((_args: unknown) =>
      Promise.resolve<IpcResponse<void>>({ success: true }),
    ),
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
  installWindow(makeElectronApiMock(api));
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
const fileAsk = (name: string, action: 'open' | 'reveal', rememberable: boolean): LinkOutcome => ({
  status: 'confirm',
  ticket: 'k2',
  ask: {
    kind: 'file',
    name,
    path: `/tmp/${name}`,
    ext: name.slice(name.lastIndexOf('.') + 1),
    action,
    rememberable,
  },
});

/** Waits for the link's ask to be up. */
async function asked() {
  await vi.waitFor(() => expect(platform.confirmQueue.asking()).toBe(true));
  return platform.confirmQueue.pending()!;
}

describe('openLink', () => {
  it('asks main with the active task', async () => {
    await platform.openLink('https://example.com');
    expect(api['links:open']).toHaveBeenCalledWith({ url: 'https://example.com', taskId: 't1' });
    expect(toasts).toEqual([]);
  });

  it("passes the link's text to main and asks its text question, with nothing to remember", async () => {
    api['links:open'].mockReturnValueOnce(
      ok({
        status: 'confirm',
        ticket: 'k3',
        ask: {
          kind: 'text',
          text: 'bank.com',
          destination: 'page',
          name: 'evil.example',
          href: 'https://evil.example/',
        },
      }),
    );
    const done = platform.openLink('https://evil.example/', { text: 'bank.com' });
    await vi.waitFor(() => expect(platform.confirmQueue.pending()).not.toBeNull());
    const asked = platform.confirmQueue.pending()!;
    expect(asked).toMatchObject({
      title: 'Open a page on\nevil.example?',
      message: 'The link reads:\nbank.com\n\nIt goes to https://evil.example/',
      focusCancel: true,
    });
    expect(asked.checkbox).toBeUndefined();
    asked.settle({ confirmed: true, checked: false });
    asked.close();
    await done;
    expect(api['links:open']).toHaveBeenCalledWith({
      url: 'https://evil.example/',
      taskId: 't1',
      text: 'bank.com',
    });
    expect(api['links:confirm']).toHaveBeenCalledWith({ ticket: 'k3' });
  });

  it('a ticked Open on an app link redeems the ticket and remembers the scheme', async () => {
    api['links:open'].mockImplementation(() => ok(appAsk()));
    const asked = await openAndAnswer('slack://open', { confirmed: true, checked: true });
    expect(asked).toMatchObject({
      title: 'Open in Slack?',
      message: 'slack://open',
      checkbox: "Don't ask again for slack: links",
      confirmLabel: 'Open',
      focusCancel: true,
    });
    expect(api['links:confirm']).toHaveBeenCalledWith({ ticket: 'k1' });
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual(['slack']);
  });

  it('a ticked Open on a file remembers its type', async () => {
    api['links:open'].mockImplementation(() => ok(fileAsk('report.pdf', 'open', true)));
    const asked = await openAndAnswer('file:///tmp/report.pdf', { confirmed: true, checked: true });
    expect(asked).toMatchObject({
      title: 'Open report.pdf?',
      message: '/tmp/report.pdf',
      checkbox: "Don't ask again for .pdf files",
    });
    expect((await settings()).getState().links.alwaysOpenFileTypes).toEqual(['pdf']);
  });

  it('offers no checkbox for a file type main says it cannot remember', async () => {
    api['links:open'].mockImplementation(() => ok(fileAsk('notes.pdf', 'open', false)));
    const asked = await openAndAnswer('file:///tmp/notes.pdf', { confirmed: true, checked: false });
    expect(asked.title).toBe('Open notes.pdf?');
    expect(asked.checkbox).toBeUndefined();
    expect(api['links:confirm']).toHaveBeenCalledWith({ ticket: 'k2' });
  });

  it('an unticked Open redeems without remembering', async () => {
    api['links:open'].mockImplementation(() => ok(appAsk()));
    await openAndAnswer('slack://open', { confirmed: true, checked: false });
    expect(api['links:confirm']).toHaveBeenCalledTimes(1);
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
  });

  it('a ticked Cancel neither redeems nor remembers', async () => {
    api['links:open'].mockImplementation(() => ok(appAsk()));
    await openAndAnswer('slack://open', { confirmed: false, checked: true });
    expect(api['links:confirm']).not.toHaveBeenCalled();
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
  });

  it('an ask another confirm replaced is neither redeemed nor remembered', async () => {
    api['links:open'].mockImplementation(() => ok(appAsk()));
    const done = platform.openLink('slack://open');
    await asked();
    const other = platform.confirm({ message: 'Discard the changes?', confirmLabel: 'Discard' });
    await done;
    expect(api['links:confirm']).not.toHaveBeenCalled();
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
    platform.confirmQueue.pending()!.settle({ confirmed: false, checked: false });
    await other;
  });

  it('a ticked Open main fails to open is not remembered and says so', async () => {
    api['links:open'].mockImplementation(() => ok(appAsk()));
    api['links:confirm'].mockImplementation(() =>
      Promise.resolve({ success: false, error: 'No application', code: 'UNAVAILABLE' }),
    );
    await openAndAnswer('slack://open', { confirmed: true, checked: true });
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
    expect(toasts.map((t) => t.title)).toEqual(["Couldn't open the link"]);
  });

  it('a link that changed while asked is not remembered and says so', async () => {
    api['links:open'].mockImplementation(() => ok(appAsk()));
    api['links:confirm'].mockImplementation(() => ok({ status: 'refused', reason: 'changed' }));
    await openAndAnswer('slack://open', { confirmed: true, checked: true });
    expect((await settings()).getState().links.alwaysOpenSchemes).toEqual([]);
    expect(toasts.map((t) => t.title)).toEqual([
      'That link changed since you were asked; nothing was opened.',
    ]);
  });

  it('a file Dash only reveals asks to show it, with no checkbox', async () => {
    api['links:open'].mockImplementation(() => ok(fileAsk('run.command', 'reveal', false)));
    const asked = await openAndAnswer('file:///tmp/run.command', {
      confirmed: true,
      checked: false,
    });
    expect(asked.title).toBe('Show run.command in Finder?');
    expect(asked.message).toBe("/tmp/run.command\n\nDash doesn't open files of this type.");
    expect(asked.checkbox).toBeUndefined();
    expect(asked.confirmLabel).toBe('Show');
    expect(api['links:confirm']).toHaveBeenCalledWith({ ticket: 'k2' });
  });

  describe('a file in the task', () => {
    const inDash: LinkOutcome = { status: 'inDash', taskId: 't1', path: 'src/a.ts', line: 3 };

    it("opens in Dash's editor at its line when files open in Dash", async () => {
      api['links:open'].mockImplementation(() => ok(inDash));
      (await settings()).setState({ openFilesIn: 'dash' });
      await platform.openLink('file:///wt/t1/src/a.ts#L3');
      const { useEditorTabs } = await import('@renderer/features/editor');
      expect(useEditorTabs.getState().reveal).toMatchObject({ key: 't1', path: 'src/a.ts' });
      expect(api['app:openInEditor']).not.toHaveBeenCalled();
    });

    it('opens in its own task when another is opened while main answers', async () => {
      const { useProjects } = await import('@renderer/state/projects');
      const other = { ...task, id: 't2', path: '/wt/t2' };
      useProjects.setState({ tasksByProject: { p1: [task, other] } });
      api['links:open'].mockImplementation(() => {
        useProjects.setState({ activeTaskId: 't2' });
        return ok(inDash);
      });
      (await settings()).setState({ openFilesIn: 'dash' });
      await platform.openLink('file:///wt/t1/src/a.ts#L3');
      const { useEditorTabs } = await import('@renderer/features/editor');
      expect(useEditorTabs.getState().reveal).toMatchObject({ key: 't1', path: 'src/a.ts' });
      expect(api['app:openInEditor']).not.toHaveBeenCalled();
    });

    it('opens in the external editor otherwise', async () => {
      api['links:open'].mockImplementation(() => ok(inDash));
      (await settings()).setState({ openFilesIn: 'ide' });
      await platform.openLink('file:///wt/t1/src/a.ts#L3');
      expect(api['app:openInEditor']).toHaveBeenCalledWith({
        cwd: '/wt/t1',
        filePath: '/wt/t1/src/a.ts',
        line: 3,
        col: undefined,
      });
    });

    it('says so when its task is gone', async () => {
      api['links:open'].mockImplementation(() => ok({ ...inDash, taskId: 'gone' }));
      await platform.openLink('file:///wt/gone/src/a.ts');
      expect(toasts.map((t) => t.title)).toEqual(['The task this link opens in is gone.']);
      expect(api['app:openInEditor']).not.toHaveBeenCalled();
    });
  });

  describe('while a question is up', () => {
    const WAIT = 'Finish the open question first, then click the link again.';

    it('a link from a new window leaves the ask alone and is dropped', async () => {
      api['links:open'].mockImplementation(() => ok(appAsk()));
      const done = platform.openLink('slack://open');
      const first = await asked();
      platform.bus.emit('links:incoming', { url: 'foo://x' });
      await vi.waitFor(() => expect(toasts.map((t) => t.title)).toEqual([WAIT]));
      expect(api['links:open']).toHaveBeenCalledTimes(1);
      expect(platform.confirmQueue.pending()).toBe(first);
      first.settle({ confirmed: true, checked: false });
      first.close();
      await done;
      expect(api['links:confirm']).toHaveBeenCalledWith({ ticket: 'k1' });
    });

    it('a clicked link is dropped too, whoever asked', async () => {
      const other = platform.confirm({ message: 'Discard the changes?', confirmLabel: 'Discard' });
      await platform.openLink('https://example.com');
      expect(api['links:open']).not.toHaveBeenCalled();
      expect(toasts.map((t) => t.title)).toEqual([WAIT]);
      platform.confirmQueue.pending()!.settle({ confirmed: false, checked: false });
      await other;
    });

    it('of two links main both asks about, only the first is asked; the second ticket is never redeemed', async () => {
      api['links:open']
        .mockImplementationOnce(() => ok(appAsk()))
        .mockImplementationOnce(() =>
          ok({
            status: 'confirm',
            ticket: 'k2',
            ask: { kind: 'app', scheme: 'slack', appName: 'Slack', url: 'slack://two' },
          }),
        );
      // Both pass the first check: neither has been asked about when they are clicked.
      const first = platform.openLink('slack://one');
      const second = platform.openLink('slack://two');
      await vi.waitFor(() => expect(api['links:open']).toHaveBeenCalledTimes(2));
      await new Promise((settled) => setTimeout(settled, 0));
      const shown = platform.confirmQueue.pending()!;
      expect(shown.message).toBe('slack://open');
      expect(toasts.map((t) => t.title)).toEqual([WAIT]);
      shown.settle({ confirmed: true, checked: false });
      shown.close();
      await Promise.all([first, second]);
      expect(api['links:confirm']).toHaveBeenCalledTimes(1);
      expect(api['links:confirm']).toHaveBeenCalledWith({ ticket: 'k1' });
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
    api['links:open'].mockImplementation(() => ok(outcome));
    await platform.openLink('x:y');
    expect(toasts.map((t) => t.title)).toEqual([title]);
    expect(toasts[0]!.action).toBeUndefined();
  });

  it('an unknown scheme says so and offers Settings › Links', async () => {
    api['links:open'].mockImplementation(() =>
      ok({ status: 'refused', reason: 'unknown', scheme: 'foo' }),
    );
    await platform.openLink('foo://x');
    expect(toasts.map((t) => t.title)).toEqual(["Dash doesn't open foo: links."]);
    const { useUi } = await import('@renderer/state/ui');
    useUi.getState().openSettings('ide');
    toasts[0]!.action!.onClick();
    expect(useUi.getState()).toMatchObject({ showSettings: true, settingsPage: 'links' });
  });

  it('a failed request says the link did not open', async () => {
    api['links:open'].mockImplementation(() =>
      Promise.resolve({ success: false, error: 'boom', code: 'UNKNOWN' }),
    );
    await platform.openLink('slack://open');
    expect(toasts.map((t) => t.title)).toEqual(["Couldn't open the link"]);
  });

  it('a link from a new window goes through the same flow', async () => {
    api['links:open'].mockImplementation(() =>
      ok({ status: 'refused', reason: 'unknown', scheme: 'foo' }),
    );
    platform.bus.emit('links:incoming', { url: 'foo://x' });
    await vi.waitFor(() => expect(toasts).toHaveLength(1));
    expect(api['links:open']).toHaveBeenCalledWith({ url: 'foo://x', taskId: 't1' });
    expect(toasts[0]!.title).toBe("Dash doesn't open foo: links.");
  });
});
