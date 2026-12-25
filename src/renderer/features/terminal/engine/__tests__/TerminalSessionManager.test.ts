import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ILink, ILinkProvider } from '@xterm/xterm';
import type { FileLinkOpener } from '../fileLinkOpener';
import { REATTACH_TIMEOUT_MS } from '../ptyExitFallback';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import '../TerminalSessionManager';

/*
 * TerminalSessionManager's lifecycle outside attach (restart, PTY exit,
 * input, dispose), pinned through its public surface with xterm faked out:
 * the order of IPC calls and what the pane is told. attach() needs a laid-out
 * DOM container and is left to the dev-instance checks.
 */

const { FakeTerminal } = vi.hoisted(() => {
  class FakeTerminal {
    static last: FakeTerminal | null = null;
    options: Record<string, unknown>;
    cols = 80;
    rows = 24;
    element = undefined;
    buffer = { active: { viewportY: 0 } };
    writes: string[] = [];
    keyHandler: ((e: Partial<KeyboardEvent>) => boolean) | null = null;
    dataHandler: ((d: string) => void) | null = null;
    osc = new Map<number, (data: string) => boolean>();
    linkProviders: ILinkProvider[] = [];
    /** Addons and link providers, in the order the session gave them. */
    registered: unknown[] = [];
    selection = '';
    disposed = 0;
    resets = 0;
    selectedAll = 0;
    textarea = new EventTarget();
    /** CSI handlers by `prefix|intermediates|final`, in the order given. */
    csi = new Map<string, Array<(params: (number | number[])[]) => boolean>>();
    parser = {
      registerCsiHandler: (
        id: { prefix?: string; intermediates?: string; final: string },
        fn: (params: (number | number[])[]) => boolean,
      ) => {
        const key = `${id.prefix ?? ''}|${id.intermediates ?? ''}|${id.final}`;
        this.csi.set(key, [...(this.csi.get(key) ?? []), fn]);
        return { dispose() {} };
      },
      registerOscHandler: (id: number, fn: (data: string) => boolean) => {
        this.osc.set(id, fn);
        return { dispose() {} };
      },
    };
    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      FakeTerminal.last = this;
    }
    loadAddon(addon: unknown) {
      this.registered.push(addon);
    }
    registerLinkProvider(provider: ILinkProvider) {
      this.linkProviders.push(provider);
      this.registered.push(provider);
    }
    onSelectionChange() {}
    attachCustomKeyEventHandler(fn: (e: Partial<KeyboardEvent>) => boolean) {
      this.keyHandler = fn;
    }
    onData(fn: (d: string) => void) {
      this.dataHandler = fn;
    }
    write(d: string) {
      this.writes.push(d);
    }
    /** Parse one CSI as xterm does: the latest handler first, until one takes it; true when one did. */
    runCsi(key: string, params: (number | number[])[]): boolean {
      return [...(this.csi.get(key) ?? [])].reverse().some((fn) => fn(params));
    }
    reset() {
      this.resets++;
    }
    dispose() {
      this.disposed++;
    }
    getSelection() {
      return this.selection;
    }
    hasSelection() {
      return this.selection !== '';
    }
    selectAll() {
      this.selectedAll++;
    }
    paste() {}
    focus() {}
    open() {}
    resize() {}
  }
  return { FakeTerminal };
});

vi.mock('@xterm/xterm', () => ({ Terminal: FakeTerminal }));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    proposeDimensions() {
      return undefined;
    }
  },
}));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: class {} }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-clipboard', () => ({ ClipboardAddon: class {} }));

type Listener<T> = (payload: T) => void;

/** The PTY side of electronAPI, recording every call in order. */
function makeApi() {
  const order: string[] = [];
  const data = new Map<string, Set<Listener<string>>>();
  const exit = new Map<string, Set<Listener<{ exitCode: number; reattach?: boolean }>>>();
  // The bridge's one subscription, as platform's bus reaches it: `pty:data:<id>`, `pty:exit:<id>`.
  const on = (channel: string, fn: Listener<never>) => {
    const [, kind, ...rest] = channel.split(':');
    const map = (kind === 'data' ? data : exit) as Map<string, Set<Listener<never>>>;
    const id = rest.join(':');
    order.push(channel);
    if (!map.has(id)) map.set(id, new Set());
    map.get(id)!.add(fn);
    return () => {
      order.push(`off-${channel}`);
      map.get(id)!.delete(fn);
    };
  };
  const deferred = () => {
    let resolve!: (v: unknown) => void;
    const promise = new Promise((r) => (resolve = r));
    return { promise, resolve };
  };
  let killGate: ReturnType<typeof deferred> | null = null;
  const api = withChannels({
    order,
    /** Hold pty:kill until `release()`. */
    holdKill() {
      killGate = deferred();
      return () => killGate!.resolve({ success: true });
    },
    emitData(id: string, chunk: string) {
      for (const fn of data.get(id) ?? []) fn(chunk);
    },
    emitExit(id: string, info: { exitCode: number; reattach?: boolean }) {
      for (const fn of exit.get(id) ?? []) fn(info);
    },
    listeners(id: string) {
      return { data: data.get(id)?.size ?? 0, exit: exit.get(id)?.size ?? 0 };
    },
    on: vi.fn(on),
    'pty:kill': vi.fn(async (id: string) => {
      order.push(`ptyKill:${id}`);
      if (killGate) await killGate.promise;
      return { success: true };
    }),
    'pty:start': vi.fn(async (o: { id: string }) => {
      order.push(`ptyStart:${o.id}`);
      return { success: true };
    }),
    'pty:startDirect': vi.fn(async (o: { id: string }) => {
      order.push(`ptyStartDirect:${o.id}`);
      return { success: true };
    }),
    'pty:restartSession': vi.fn(async (id: string) => {
      order.push(`ptyRestartSession:${id}`);
      return { success: true };
    }),
    'session:attach': vi.fn(async (o: { jobId: string }) => {
      order.push(`session:attach:${o.jobId}`);
      return { success: true };
    }),
    'pty:input': vi.fn(),
    'app:clipboardWriteText': vi.fn(),
    'app:clipboardReadText': vi.fn(async () => ({ success: true, data: '' })),
    'app:clipboardHasImage': vi.fn(async () => ({ success: true, data: false })),
  });
  return api;
}

let api: ReturnType<typeof makeApi>;
let TSM: typeof import('../TerminalSessionManager').TerminalSessionManager;

beforeEach(async () => {
  vi.useFakeTimers();
  api = makeApi();
  (globalThis as unknown as { window: unknown }).window = {
    electronAPI: api,
    matchMedia: () => ({ matches: false }),
  };
  vi.stubGlobal('navigator', { platform: 'Linux x86_64' });
  // A fresh platform bus: it attaches to this test's api on a channel's first handler.
  vi.resetModules();
  TSM = (await import('../TerminalSessionManager')).TerminalSessionManager;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as unknown as { window?: unknown }).window;
});

const term = () => FakeTerminal.last!;
const shell = (id = 'shell:t1') => new TSM({ id, cwd: '/w', shellOnly: true });
const agent = (id = 't1') => new TSM({ id, cwd: '/w', isDark: false });
const flush = () => vi.advanceTimersByTimeAsync(0);
/** The terminal's buffer shows one line of `text`, a character a cell. */
const showLine = (text: string) => {
  const cell = { char: '', getChars: () => cell.char, getWidth: () => 1 };
  Object.assign(term().buffer.active, {
    length: 1,
    getNullCell: () => cell,
    getLine: (y: number) =>
      y === 0
        ? {
            isWrapped: false,
            length: text.length,
            getCell: (x: number) => ((cell.char = text[x] ?? ''), cell),
            translateToString: () => text,
          }
        : undefined,
  });
};
/** Every link the terminal's providers find on its first line. */
const shownLinks = () =>
  term().linkProviders.flatMap((p) => {
    let links: ILink[] | undefined;
    p.provideLinks(1, (l) => (links = l));
    return links ?? [];
  });

describe('TerminalSessionManager: what kind of pane', () => {
  it('only an agent pane is a task pane', () => {
    expect(agent().isTaskPane).toBe(true);
    expect(shell().isTaskPane).toBe(false);
    expect(
      new TSM({ id: 'service:t1:web', cwd: '/w', shellOnly: true, mainOwned: true }).isTaskPane,
    ).toBe(false);
    expect(new TSM({ id: 'session:job1', cwd: '/w' }).isTaskPane).toBe(false);
  });

  it('a new session is not shown, live, busy or detached', () => {
    const s = agent();
    expect([s.isShown, s.isLive, s.isBusy, s.isDetached]).toEqual([false, false, false, false]);
  });

  it('tells onLive each time it connects to its PTY', async () => {
    const onLive = vi.fn();
    const s = new TSM({ id: 'shell:t1', cwd: '/w', shellOnly: true, onLive });
    await s.restart();
    expect([s.isLive, onLive.mock.calls.length]).toEqual([true, 1]);
    await s.restart();
    expect(onLive).toHaveBeenCalledTimes(2);
  });
});

describe('TerminalSessionManager: restart (shell)', () => {
  it('restart (shell) kills, then starts, then listens', async () => {
    const s = shell();
    const restarting = vi.fn();
    s.onRestarting(restarting);
    await s.restart();
    expect(restarting).toHaveBeenCalledTimes(1);
    expect(api.order).toEqual([
      'ptyKill:shell:t1',
      'ptyStart:shell:t1',
      'pty:data:shell:t1',
      'pty:exit:shell:t1',
    ]);
    expect(api['pty:start']).toHaveBeenCalledWith({
      id: 'shell:t1',
      cwd: '/w',
      cols: 80,
      rows: 24,
    });
    expect(s.isLive).toBe(true);
  });

  it('is busy from the restart until ready', async () => {
    const s = shell();
    const ready = vi.fn();
    s.onReady(ready);
    const run = s.restart();
    expect(s.isBusy).toBe(true);
    await run;
    api.emitData('shell:t1', 'prompt$ ');
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(800);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(s.isBusy).toBe(false);
    // Ready re-hides xterm's cursor, which Ink's start-up showed.
    expect(term().writes.at(-1)).toBe('\x1b[?25l');
  });

  it('with no output, ready comes on the 10s fallback', async () => {
    const s = shell();
    const ready = vi.fn();
    s.onReady(ready);
    await s.restart();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('ready fires once, and a callback registered after it is called at once', async () => {
    const s = shell();
    const first = vi.fn();
    s.onReady(first);
    await s.restart();
    api.emitData('shell:t1', 'a');
    api.emitData('shell:t1', 'b');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(first).toHaveBeenCalledTimes(1);
    const late = vi.fn();
    s.onReady(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('output after the restart is written in order', async () => {
    const s = shell();
    await s.restart();
    api.emitData('shell:t1', 'one');
    api.emitData('shell:t1', 'two');
    expect(term().writes.filter((w) => w === 'one' || w === 'two')).toEqual(['one', 'two']);
  });

  it('drops the old listeners before the kill, so the exit fallback does not run', async () => {
    const s = shell();
    await s.restart();
    api.order.length = 0;
    await s.restart();
    expect(api.order.slice(0, 3)).toEqual([
      'off-pty:exit:shell:t1',
      'off-pty:data:shell:t1',
      'ptyKill:shell:t1',
    ]);
    expect(api.listeners('shell:t1')).toEqual({ data: 1, exit: 1 });
  });

  it('two overlapping restarts start the PTY once', async () => {
    const s = shell();
    const release = api.holdKill();
    const a = s.restart();
    const b = s.restart();
    release();
    await Promise.all([a, b]);
    expect(api['pty:start']).toHaveBeenCalledTimes(1);
  });

  it('dispose during restart: no pty:start after the kill resolves', async () => {
    const s = shell();
    const release = api.holdKill();
    const run = s.restart();
    s.dispose();
    release();
    await run;
    expect(api['pty:start']).not.toHaveBeenCalled();
    expect(api.listeners('shell:t1')).toEqual({ data: 0, exit: 0 });
  });

  it('a restart after dispose does nothing', async () => {
    const s = shell();
    s.dispose();
    api.order.length = 0;
    await s.restart();
    expect(api.order).toEqual([]);
  });
});

describe('TerminalSessionManager: restart (agent)', () => {
  it('restart (agent) restarts the session, resets, listens, then starts the PTY', async () => {
    const s = agent();
    const detached = vi.fn();
    s.onDetached(detached);
    detached.mockClear();
    await s.restart();
    expect(api.order).toEqual([
      'ptyRestartSession:t1',
      'pty:data:t1',
      'pty:exit:t1',
      'ptyStartDirect:t1',
    ]);
    expect(api['pty:startDirect']).toHaveBeenCalledWith({
      id: 't1',
      cols: 80,
      rows: 24,
      isDark: false,
    });
    expect(term().resets).toBe(1);
    // The pane is told it is attached again.
    expect(detached).toHaveBeenCalledWith(null);
    expect(api['pty:kill']).not.toHaveBeenCalled();
  });

  it('a foreign session only gets a fresh attach client', async () => {
    const s = new TSM({ id: 'session:job9', cwd: '/w' });
    await s.restart();
    expect(api.order).toEqual([
      'ptyKill:session:job9',
      'pty:data:session:job9',
      'pty:exit:session:job9',
      'session:attach:job9',
    ]);
    expect(api['pty:restartSession']).not.toHaveBeenCalled();
  });

  it('a failed start writes why and still counts as started', async () => {
    const s = agent();
    api['pty:startDirect'].mockResolvedValueOnce({ success: false, error: 'boom' } as never);
    await s.restart();
    expect(term().writes.join('')).toContain('Could not start the Claude session.');
    expect(term().writes.join('')).toContain('boom');
    expect(s.isLive).toBe(true);
  });

  it('a start cancelled by a kill writes nothing', async () => {
    const s = agent();
    api['pty:startDirect'].mockResolvedValueOnce({
      success: false,
      code: 'CANCELLED',
      error: 'The terminal t1 was closed while it started',
    } as never);
    await s.restart();
    expect(term().writes.join('')).not.toContain('Could not start');
    expect(term().writes.join('')).not.toContain('closed while it started');
  });

  it('a hidden task pane holds its output unwritten', async () => {
    const s = agent();
    await s.restart();
    const before = term().writes.length;
    api.emitData('t1', 'held');
    expect(term().writes.slice(before)).not.toContain('held');
    void s;
  });
});

describe('TerminalSessionManager: PTY exit', () => {
  it('a shell that exits says so and respawns a shell', async () => {
    const s = shell();
    await s.restart();
    api.order.length = 0;
    api.emitExit('shell:t1', { exitCode: 3 });
    await flush();
    expect(api.order).toEqual([
      'ptyKill:shell:t1',
      'ptyStart:shell:t1',
      'off-pty:data:shell:t1',
      'off-pty:exit:shell:t1',
      'pty:data:shell:t1',
      'pty:exit:shell:t1',
    ]);
    // xterm's own cursor comes back for the fallback shell.
    expect(term().writes).toContain('\x1b[?25h');
  });

  it('an agent pane whose attach client exits shows the Detached card', async () => {
    const s = agent();
    await s.restart();
    const detached = vi.fn();
    s.onDetached(detached);
    api.emitExit('t1', { exitCode: 0 });
    expect(api['pty:kill']).toHaveBeenCalledWith('t1');
    expect(detached).toHaveBeenLastCalledWith({ exitCode: 0 });
    expect(s.isDetached).toBe(true);
    expect(s.isLive).toBe(false);
    expect(api['pty:start']).not.toHaveBeenCalled();
  });

  it('onDetached hands a late subscriber the current state at once', async () => {
    const s = agent();
    await s.restart();
    api.emitExit('t1', { exitCode: 2 });
    const late = vi.fn();
    s.onDetached(late);
    expect(late).toHaveBeenCalledWith({ exitCode: 2 });
  });

  it('a hidden pane that Dash cycled (reattach hint) waits to re-attach until shown', async () => {
    const s = agent();
    await s.restart();
    const detached = vi.fn();
    s.onDetached(detached);
    detached.mockClear();
    api.order.length = 0;
    api.emitExit('t1', { exitCode: 0, reattach: true });
    await flush();
    expect(detached).not.toHaveBeenCalled();
    expect(api.order).toEqual(['ptyKill:t1']);
    expect(s.isLive).toBe(false);
  });

  it('a service that exits says so and does not respawn', async () => {
    const s = new TSM({ id: 'service:t1:web', cwd: '/w', mainOwned: true, shellOnly: true });
    await s.restart();
    api.order.length = 0;
    api.emitExit('service:t1:web', { exitCode: 1 });
    await flush();
    expect(api.order).toEqual(['ptyKill:service:t1:web']);
    expect(term().writes.join('')).toContain('press Run in the Ports panel');
  });

  it("an evicted session's late pty:exit does not touch the new session", async () => {
    const old = agent();
    await old.restart();
    const oldTerm = term();
    old.dispose();
    const fresh = agent();
    await fresh.restart();
    const detached = vi.fn();
    fresh.onDetached(detached);
    detached.mockClear();
    api.emitExit('t1', { exitCode: 0 });
    // Only the new session's listener hears it: one kill, its own card.
    expect(api['pty:kill'].mock.calls.filter(([id]) => id === 't1')).toHaveLength(2);
    expect(detached).toHaveBeenCalledTimes(1);
    expect(oldTerm.resets).toBe(1);
  });

  it('a disposed session ignores its PTY’s late exit', async () => {
    const s = shell();
    await s.restart();
    // Listeners are dropped on dispose; a late event from a leftover
    // subscriber (a second session on the id) must not reach this one.
    s.dispose();
    api.order.length = 0;
    api.emitExit('shell:t1', { exitCode: 0 });
    expect(api.order).toEqual([]);
  });
});

describe('TerminalSessionManager: input and keys', () => {
  it('typed input goes to the PTY', () => {
    shell();
    term().dataHandler!('ls\r');
    expect(api['pty:input']).toHaveBeenCalledWith({ id: 'shell:t1', data: 'ls\r' });
  });

  it('writeInput writes to the PTY', () => {
    const s = agent();
    s.writeInput('y');
    expect(api['pty:input']).toHaveBeenCalledWith({ id: 't1', data: 'y' });
  });

  const keydown = (over: Partial<KeyboardEvent>) =>
    ({
      type: 'keydown',
      key: '',
      code: '',
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault: vi.fn(),
      ...over,
    }) as unknown as KeyboardEvent;

  it('Shift+Enter sends Ctrl+J (a new line in Claude Code)', () => {
    agent();
    expect(term().keyHandler!(keydown({ key: 'Enter', shiftKey: true }))).toBe(false);
    expect(api['pty:input']).toHaveBeenCalledWith({ id: 't1', data: '\x0A' });
  });

  it('⌘← ⌘→ ⌘⌫ send line start, line end and kill line', () => {
    agent();
    term().keyHandler!(keydown({ key: 'ArrowLeft', metaKey: true }));
    term().keyHandler!(keydown({ key: 'ArrowRight', metaKey: true }));
    term().keyHandler!(keydown({ key: 'Backspace', metaKey: true }));
    expect(api['pty:input'].mock.calls.map((c) => c[0].data)).toEqual(['\x01', '\x05', '\x15']);
  });

  it('owns the keys it takes from xterm, and only those', () => {
    const s = agent();
    expect(s.ownsKey(keydown({ code: 'KeyA', ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(s.ownsKey(keydown({ code: 'KeyV', ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(s.ownsKey(keydown({ key: 'Tab', ctrlKey: true }))).toBe(false);
    expect(s.ownsKey(keydown({ key: 'k', code: 'KeyK', ctrlKey: true }))).toBe(false);
  });

  it('off macOS, Ctrl+Shift+C copies the selection and Ctrl+C copies only with one', () => {
    agent();
    term().selection = 'picked';
    expect(term().keyHandler!(keydown({ code: 'KeyC', ctrlKey: true, shiftKey: true }))).toBe(
      false,
    );
    expect(api['app:clipboardWriteText']).toHaveBeenCalledWith('picked');
    term().selection = '';
    expect(term().keyHandler!(keydown({ code: 'KeyC', ctrlKey: true }))).toBe(true);
    expect(api['app:clipboardWriteText']).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+F opens find only when the pane asked for it', () => {
    const s = agent();
    expect(term().keyHandler!(keydown({ code: 'KeyF', ctrlKey: true }))).toBe(true);
    const find = vi.fn();
    s.setOnFindKey(find);
    expect(term().keyHandler!(keydown({ code: 'KeyF', ctrlKey: true }))).toBe(false);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+Shift+A selects all', () => {
    agent();
    term().keyHandler!(keydown({ code: 'KeyA', ctrlKey: true, shiftKey: true }));
    expect(term().selectedAll).toBe(1);
  });

  it('keyup and plain keys pass through to xterm', () => {
    agent();
    expect(term().keyHandler!({ ...keydown({ key: 'a' }), type: 'keyup' } as KeyboardEvent)).toBe(
      true,
    );
    expect(term().keyHandler!(keydown({ key: 'a' }))).toBe(true);
  });
});

describe('TerminalSessionManager: cwd tracking (OSC 7)', () => {
  /** Opens the file path the terminal shows on its line, and returns the folders it opened against. */
  const openShownPath = async (path: string) => {
    const open = vi.fn<FileLinkOpener>(async () => {});
    // This test's copy: beforeEach resets modules, so a static import would set another
    // copy's opener than the one TSM loaded (and the next test starts with none set).
    (await import('../fileLinkOpener')).setFileLinkOpener(open);
    showLine(path);
    const [link] = shownLinks();
    link!.activate({} as MouseEvent, link!.text);
    return open.mock.calls[0]?.[0];
  };

  it('links a full Windows path on Windows', async () => {
    vi.stubGlobal('navigator', { platform: 'Win32' });
    vi.resetModules();
    TSM = (await import('../TerminalSessionManager')).TerminalSessionManager;
    shell();
    showLine('at C:\\x\\a.ts:3');
    expect(shownLinks().map((l) => l.text)).toEqual(['C:\\x\\a.ts:3']);
  });

  it('a file link names its own cwd, and apart from it the one the last OSC 7 reported, decoded', async () => {
    shell();
    term().osc.get(7)!('file://host/Users/me/my%20dir');
    expect(await openShownPath('src/a.ts')).toEqual({
      cwd: '/w',
      reported: '/Users/me/my dir',
    });
  });

  it('takes no folder from malformed and non-file URLs', async () => {
    shell();
    const osc7 = term().osc.get(7)!;
    osc7('http://x/y');
    osc7('not a url');
    expect(await openShownPath('src/a.ts')).toEqual({ cwd: '/w', reported: undefined });
  });
});

describe('TerminalSessionManager: OSC 8 links', () => {
  /** Click the link a line shows, `text` in cells 1…n, pointing at `uri`. */
  const click = (text: string, uri: string) => {
    Object.assign(term().buffer.active, {
      // No link ids on the cells: the range's own text.
      getLine: () => ({
        getCell: () => undefined,
        translateToString: (_t: boolean, a: number, b: number) => text.slice(a, b),
      }),
    });
    const handler = term().options.linkHandler as {
      activate: (e: unknown, uri: string, range: unknown) => void;
    };
    handler.activate({}, uri, { start: { x: 1, y: 1 }, end: { x: text.length, y: 1 } });
  };

  /** The links port's handler, as the links module sets it at boot. */
  const linkPort = async () => {
    const { setLinkHandler } = await import('@renderer/platform');
    const opened = vi.fn(async (_url: string, _options?: { text?: string }) => {});
    setLinkHandler(opened);
    return opened;
  };

  it('takes any scheme and hands each link to the opener with the text it shows', async () => {
    const opened = await linkPort();
    shell();
    expect(term().options.linkHandler).toMatchObject({ allowNonHttpProtocols: true });
    click('https://bank.com', 'https://evil.example/login');
    click('docs', 'slack://channel?id=1');
    expect(opened.mock.calls).toEqual([
      ['https://evil.example/login', { text: 'https://bank.com' }],
      ['slack://channel?id=1', { text: 'docs' }],
    ]);
  });
});

describe('TerminalSessionManager: scheme links', () => {
  it('registers them before the web links addon, so xterm prefers an app link over a URL inside it', async () => {
    const { SchemeLinkProvider } = await import('../SchemeLinkProvider');
    const { WebLinksAddon } = await import('@xterm/addon-web-links');
    shell();
    const at = (type: abstract new (...args: never[]) => unknown) =>
      term().registered.findIndex((r) => r instanceof type);
    expect(at(SchemeLinkProvider)).toBeGreaterThanOrEqual(0);
    expect(at(SchemeLinkProvider)).toBeLessThan(at(WebLinksAddon));
  });

  it('underlines an app link it shows, which opens through the links port without its full stop', async () => {
    const { setLinkHandler } = await import('@renderer/platform');
    const opened = vi.fn(async (_url: string) => {});
    setLinkHandler(opened);
    shell();
    showLine('see slack://channel?id=1.');
    const [link] = shownLinks();
    expect(link!.text).toBe('slack://channel?id=1');
    link!.activate({} as MouseEvent, link!.text);
    expect(opened).toHaveBeenCalledWith('slack://channel?id=1', undefined);
  });

  it('links a scheme only once the person added it', async () => {
    const { useSettings } = await import('@renderer/state/settings');
    shell();
    showLine('foo://x');
    expect(shownLinks()).toEqual([]);
    const links = useSettings.getState().links;
    useSettings.getState().setLinks({ ...links, schemes: ['foo'] });
    expect(shownLinks().map((l) => l.text)).toEqual(['foo://x']);
  });
});

describe('TerminalSessionManager: reconnect', () => {
  /** What the pane was told that shows a card, not "Reconnecting…". */
  const cardsShown = (detached: ReturnType<typeof vi.fn>) =>
    detached.mock.calls.map(([info]) => info).filter((info) => info && !info.reconnecting);
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });

  it('a reconnect whose attach a newer pane op superseded leaves the pane to that op: no Detached card', async () => {
    const s = agent();
    const pane = {} as HTMLElement;
    await s.attach(pane);
    const detached = vi.fn();
    s.onDetached(detached);
    // Dash cycles the session: the reconnect's start fails late…
    let failLate!: () => void;
    api['pty:startDirect'].mockImplementationOnce(
      () =>
        new Promise(
          (resolve) => (failLate = () => resolve({ success: false, error: 'gone' })),
        ) as never,
    );
    api.emitExit('t1', { exitCode: 0, reattach: true });
    await flush();
    // …while the pane remounts and its own attach starts the session.
    s.detach();
    s.onDetached(detached);
    await s.attach(pane);
    detached.mockClear();
    failLate();
    await flush();
    expect(cardsShown(detached)).toEqual([]);
    expect(s.isDetached).toBe(false);
  });

  it.each([
    ['at once', 0],
    ['after the card is up', REATTACH_TIMEOUT_MS],
  ])('a reconnect main refuses %s says why, and Re-attach starts it again', async (_, wait) => {
    const s = agent();
    await s.attach({} as HTMLElement);
    const detached = vi.fn();
    s.onDetached(detached);
    let refuse!: () => void;
    api['pty:startDirect'].mockImplementationOnce(
      () =>
        new Promise(
          (resolve) =>
            (refuse = () => resolve({ success: false, error: 'no room', code: 'UNAVAILABLE' })),
        ) as never,
    );
    api.emitExit('t1', { exitCode: 0, reattach: true });
    await vi.advanceTimersByTimeAsync(wait);
    if (wait) expect(detached).toHaveBeenLastCalledWith({ exitCode: 0, pending: true });
    refuse();
    await flush();
    expect(detached).toHaveBeenLastCalledWith({ exitCode: 0, failure: 'no room' });
    await s.reattach();
    expect(s.isLive).toBe(true);
    expect(s.isDetached).toBe(false);
  });

  it('a restart that overtakes a reconnect and outlasts its timeout keeps the session: no Detached card', async () => {
    const s = agent();
    const pane = {} as HTMLElement;
    await s.attach(pane);
    const detached = vi.fn();
    s.onDetached(detached);
    const held = () => {
      let release!: () => void;
      api['pty:startDirect'].mockImplementationOnce(
        () => new Promise((resolve) => (release = () => resolve({ success: true }))) as never,
      );
      return () => release();
    };
    // Dash cycles the session: the reconnect's start is in flight…
    const releaseReconnect = held();
    api.emitExit('t1', { exitCode: 0, reattach: true });
    await flush();
    // …when a restart overtakes it, and its own start runs past the reconnect's timeout.
    const releaseRestart = held();
    const restart = s.restart();
    await flush();
    releaseReconnect();
    await vi.advanceTimersByTimeAsync(REATTACH_TIMEOUT_MS);
    releaseRestart();
    await restart;
    await flush();
    expect(cardsShown(detached)).toEqual([]);
    expect(s.isDetached).toBe(false);
    expect(s.isLive).toBe(true);
  });
});

describe('TerminalSessionManager: detach and dispose', () => {
  it('detach drops the pane’s restart and ready callbacks', async () => {
    const s = shell();
    const restarting = vi.fn();
    const ready = vi.fn();
    s.onRestarting(restarting);
    s.onReady(ready);
    s.detach();
    await s.restart();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(restarting).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });

  it('detach during restart keeps the session busy, so eviction holds it', async () => {
    const s = shell();
    const release = api.holdKill();
    const run = s.restart();
    s.detach();
    expect(s.isBusy).toBe(true);
    release();
    await run;
  });

  it('dispose stops listening, kills the PTY client and frees xterm, once', async () => {
    const s = shell();
    await s.restart();
    api['pty:kill'].mockClear();
    s.dispose();
    s.dispose();
    expect(api.listeners('shell:t1')).toEqual({ data: 0, exit: 0 });
    expect(api['pty:kill']).toHaveBeenCalledTimes(1);
    expect(term().disposed).toBe(1);
    expect(s.isLive).toBe(false);
  });
});

describe('TerminalSessionManager: the cursor', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });

  it('holds still until focused, then blinks for a while', async () => {
    const s = agent();
    await s.attach({} as HTMLElement);
    expect(term().options.cursorBlink).toBe(false);
    term().textarea.dispatchEvent(new Event('focus'));
    expect(term().options.cursorBlink).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(term().options.cursorBlink).toBe(false);
  });

  it('blinks again on a key, but not on input xterm sends by itself', () => {
    agent();
    term().dataHandler!('\x1b[?1;2c');
    expect(term().options.cursorBlink).toBe(false);
    term().keyHandler!({ type: 'keydown', key: 'a', code: 'KeyA' } as KeyboardEvent);
    expect(term().options.cursorBlink).toBe(true);
  });

  it("sends a program's blinking cursor shape on steady, and lets a steady one through", () => {
    agent();
    expect(term().runCsi('| |q', [5])).toBe(true);
    expect(term().writes).toEqual(['\x1b[6 q']);
    expect(term().runCsi('| |q', [6])).toBe(false);
    expect(term().runCsi('| |q', [0])).toBe(false);
  });

  it("drops a program's blink mode from a DECSET and keeps its other modes", () => {
    agent();
    expect(term().runCsi('?||h', [12])).toBe(true);
    expect(term().runCsi('?||h', [12, 25])).toBe(true);
    expect(term().writes).toEqual(['\x1b[?25h']);
    expect(term().runCsi('?||h', [25])).toBe(false);
  });
});
