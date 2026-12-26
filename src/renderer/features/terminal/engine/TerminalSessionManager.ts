import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { ClipboardAddon } from '@xterm/addon-clipboard';
import type { WebglAddon } from '@xterm/addon-webgl';
import { Utf8Base64 } from './Utf8Base64';
import { openTerminalFileLink } from './fileLinkOpener';
import { linkText } from './oscLink';
import { FilePathLinkProvider } from './FilePathLinkProvider';
import { SchemeLinkProvider } from './SchemeLinkProvider';
import { terminalLinkVerdict } from './linkVerdict';
import type { ITheme } from '@xterm/xterm';
import { resolveTheme } from './terminalThemes';
import { getTerminalFont } from './terminalFonts';
import { ptyExitFallback, reattachWithin, REATTACH_TIMEOUT_MS } from './ptyExitFallback';
import { clackBlock, clackExitBlock } from './clackLines';
import { startFailureBlock } from './startFailure';
import type { TerminalActivity } from './resizeVeil';
import { FitScheduler } from './FitScheduler';
import { domCellAdvance, nextDomCellWidth, PROBE_GLYPHS } from './domCellAdvance';
import { WebglLifecycle } from './WebglLifecycle';
import { repaintOnCanvasResize } from './webglCanvasRepaint';
import { MouseModeTracker } from './mouseModeFilter';
import { HiddenOutput } from './hiddenOutput';
import { terminalKeyAction, type TerminalKeyAction } from './terminalKeys';
import { SessionLifecycle, type OpToken } from './sessionLifecycle';
import {
  runAttach,
  runReattach,
  runRespawn,
  runRestart,
  type DetachedInfo,
  type PtyPort,
  type SessionHost,
} from './sessionRuns';
import { bus, clock, ipc, openLink } from '@renderer/platform';
import { CursorBlink, os } from '@renderer/lib';
import { caught } from '@shared/caught';
import { basename } from '@shared/paths';
import { parsePtyId } from '@shared/ptyIds';
import type { JobRef } from '@shared/supervisor';
import { osc7Path } from './fileLinkTarget';
import { steadyCursorStyle, withoutBlinkMode } from './steadyCursor';

// Heap mark above which a terminal trims its own scrollback. `usedJSHeapSize` is
// the WHOLE renderer heap (Monaco alone puts a working app at 130–160MB), so the
// mark must clear baseline usage or the trim fires constantly.
const MEMORY_LIMIT_BYTES = 600 * 1024 * 1024; // 600MB
// The trim is sticky, so one pass per window; never per output chunk (flicker).
const MEMORY_CHECK_INTERVAL_MS = 5_000;
const MIN_SCROLLBACK = 10_000;
// A drawer shell's scrollback while shown. Hidden, it keeps MIN_SCROLLBACK:
// main's mirror restores only its last 1,000 lines on a reload anyway, so a
// hidden shell can't hold 100k lines (118 MB of heap at 86 columns,
// measured) for nobody to see. Lines trimmed while hidden don't come back
// when it is shown again.
const SHELL_SCROLLBACK = 100_000;
// An agent pane is a `claude attach` view: the session keeps its own history
// and repaints on every attach, so the pane needs no deep scrollback (10k
// lines: 12 MB at 86 columns, against 118 MB for 100k). Claude Code's
// fullscreen TUI uses the alternate screen, which has none.
const AGENT_SCROLLBACK = MIN_SCROLLBACK;

export type { DetachedInfo };

export class TerminalSessionManager {
  readonly id: string;
  readonly cwd: string;
  private terminal: Terminal;
  private fitAddon: FitAddon;
  private searchAddon: SearchAddon;
  private readonly lifecycle = new SessionLifecycle(() => this.onLive?.());
  private readonly port: PtyPort;
  /** The xterm side of the session's runs (see sessionRuns). */
  private readonly host: SessionHost;
  private resizeObserver: ResizeObserver | null = null;
  private dataBuffer: string[] | null = null;
  private unsubData: (() => void) | null = null;
  private unsubExit: (() => void) | null = null;
  private opened = false;
  private currentContainer: HTMLElement | null = null;
  private isDark = true;
  private onRestartingCallback: (() => void) | null = null;
  private onDetachedCallback: ((info: DetachedInfo | null) => void) | null = null;
  private detachedInfo: DetachedInfo | null = null;
  /** Whether the last startPty got a session, and why not (left out: it was
   *  cancelled); null while a reconnect waits for its own. */
  private lastStart: { ok: boolean; failure?: string } | null = null;
  private onReadyCallback: (() => void) | null = null;
  private readyFired = false;
  private readyFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  /** Where the shell says it is now (OSC 7); file links resolve against it first. */
  private reportedCwd: string | undefined;
  private onFindKey: (() => void) | null = null;
  private readonly onActivity: ((activity: TerminalActivity) => void) | null;
  private readonly onShown: (() => void) | null;
  private readonly onLive: (() => void) | null;
  /** The supervisor job a session that belongs to no task is attached by. */
  private readonly foreignJob: JobRef | null;
  /** The scrollback while shown; memory pressure lowers it (checkMemory). */
  private scrollbackCap: number;
  // A trailing debounce: a panel ease resizes every frame, so the fit lands
  // once, at the final size
  private fitScheduler = new FitScheduler(() => this.fit(), 250);
  // Swallows Claude Code's redundant mouse-mode re-assertions, which would
  // otherwise make xterm drop the selection on every TUI growth.
  private mouseModes = new MouseModeTracker();
  private readonly hiddenOutput = new HiddenOutput();
  private lastPtyCols = 0;
  private lastPtyRows = 0;
  private lastMemoryCheckAt = 0;
  private savedViewportY: number | null = null;
  // WebGL renderer while shown (see WebglLifecycle). Null for terminals that
  // always use xterm's DOM renderer (see createGpu).
  private readonly gpu: WebglLifecycle<WebglAddon> | null;
  private readonly cursorBlink: CursorBlink;
  private stopCanvasRepaint: () => void = () => {};
  // The DOM renderer (shell-only sessions, every terminal on Linux, and any
  // terminal whose WebGL isn't loaded) lays glyphs at the font's real
  // advance, slightly wider than xterm's reported `css.cell.width`; over a row
  // that drift pushes the last glyph past the gutter, so the grid is sized by
  // the measured advance. Unset until a row renders; always unset under WebGL.
  private domCellWidth?: number;
  // A fresh shell stays blank ~1.5s while dotfiles load, so a dim `folder $`
  // ghost shows until real output wipes it. True only while it is on screen.
  private placeholderActive = false;
  readonly shellOnly: boolean;
  readonly mainOwned: boolean;
  private themeId: string;
  // Claude Code's TUI rewrites cells continuously, so xterm drops the selection
  // before the copy shortcut; the copy keys fall back to the last non-empty one.
  private lastSelection = '';
  constructor(opts: {
    id: string;
    cwd: string;
    isDark?: boolean;
    shellOnly?: boolean;
    /**
     * True when the underlying PTY was spawned by main (a service run). The
     * attach path then verifies the PTY exists instead of falling back to a
     * shell, and renders an error line if it's gone.
     */
    mainOwned?: boolean;
    themeId?: string;
    /** Hears its resizes, fits and output (see `ResizeVeil`). */
    onActivity?: (activity: TerminalActivity) => void;
    /** Called on every attach to a pane (see keptTerminals). */
    onShown?: () => void;
    /** Called each time it connects to its PTY (see `isLive`). */
    onLive?: () => void;
    /** main, for the runs (default: the bridge). */
    port?: PtyPort;
  }) {
    this.id = opts.id;
    this.onActivity = opts.onActivity ?? null;
    this.onShown = opts.onShown ?? null;
    this.onLive = opts.onLive ?? null;
    this.cwd = opts.cwd;
    this.isDark = opts.isDark ?? true;
    this.shellOnly = opts.shellOnly ?? false;
    this.mainOwned = opts.mainOwned ?? false;
    const pty = parsePtyId(opts.id);
    this.foreignJob =
      pty.kind === 'session' && pty.jobId ? { home: pty.home, jobId: pty.jobId } : null;
    this.themeId = opts.themeId ?? 'default';
    this.scrollbackCap = this.shellOnly ? SHELL_SCROLLBACK : AGENT_SCROLLBACK;
    this.gpu = this.createGpu();
    this.port = opts.port ?? ipc();
    this.host = this.createHost();

    this.terminal = new Terminal({
      scrollback: this.scrollbackCap,
      fontSize: 13,
      lineHeight: 1.2,
      fontFamily: getTerminalFont(),
      allowProposedApi: true,
      // Shell-only sessions sit on the right pane's glass, which shows through.
      allowTransparency: this.shellOnly,
      theme: this.effectiveTheme(resolveTheme(this.themeId, this.isDark)),
      // Blinks only after a key or focus (`CursorBlink`).
      cursorBlink: false,
      // OSC 8 links of any scheme go to the opener with the text they show:
      // main asks when that text names another target, since only main knows
      // the real path, the host and the task root to classify it.
      linkHandler: {
        allowNonHttpProtocols: true,
        activate: (_event, uri, range) => {
          void openLink(uri, { text: linkText(this.terminal.buffer.active, range) });
        },
      },
    });

    this.cursorBlink = new CursorBlink(
      (blink) => {
        this.terminal.options.cursorBlink = blink;
      },
      (ms, fn) => clock.after(ms, fn),
    );
    this.fitAddon = new FitAddon();
    this.searchAddon = new SearchAddon();

    this.terminal.loadAddon(this.fitAddon);
    this.terminal.loadAddon(this.searchAddon);
    this.terminal.loadAddon(new ClipboardAddon(new Utf8Base64()));
    // Before the web links addon: xterm prefers the first provider's link, so an
    // app link holding an https URL (`vscode://…?url=https://…`) stays one link.
    this.terminal.registerLinkProvider(
      new SchemeLinkProvider(this.terminal, terminalLinkVerdict, (url) => void openLink(url)),
    );
    this.terminal.loadAddon(
      new WebLinksAddon((_event, uri) => {
        void openLink(uri);
      }),
    );

    // A file path is a link: Settings → Editor › Open files in says where
    // (openFileLink, set at boot as the file-link opener).
    this.terminal.registerLinkProvider(
      new FilePathLinkProvider(
        this.terminal,
        (filePath, line, col) => {
          const where = { cwd: this.cwd, reported: this.reportedCwd };
          openTerminalFileLink(where, filePath, line, col).catch((err) => {
            caught('terminal.openFileLink', err, 'a file link was not opened');
          });
        },
        os === 'win32',
      ),
    );

    this.terminal.onSelectionChange(() => {
      const sel = this.terminal.getSelection();
      if (sel) this.lastSelection = sel;
    });

    // Keep selections alive across Claude Code re-renders (#144): drop a
    // DECSET that only re-asserts mouse modes already in effect. See
    // mouseModeFilter.ts for why xterm would otherwise clear the selection.
    this.terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) =>
      this.mouseModes.onSet(params),
    );
    this.terminal.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (params) => {
      this.mouseModes.onReset(params);
      return false;
    });

    // A program's own blink requests are sent on steady (steadyCursor.ts).
    // Registered after the mouse-mode handler, so it runs first and the
    // DECSET it sends on goes through that one.
    this.terminal.parser.registerCsiHandler({ intermediates: ' ', final: 'q' }, (params) => {
      const steady = steadyCursorStyle(params);
      if (steady === null) return false;
      this.terminal.write(`\x1b[${steady} q`);
      return true;
    });
    this.terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
      const rest = withoutBlinkMode(params);
      if (rest === null) return false;
      if (rest.length > 0) this.terminal.write(`\x1b[?${rest.join(';')}h`);
      return true;
    });

    // Track cwd via OSC 7 (emitted by zsh on macOS by default)
    this.terminal.parser.registerOscHandler(7, (data) => {
      const path = osc7Path(data, os === 'win32');
      if (path) this.reportedCwd = path;
      return false;
    });

    // Keys, not `onData`: that also carries xterm's own replies (device
    // attributes, focus reports), which would keep the cursor blinking.
    this.terminal.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown') this.cursorBlink.wake();
      return this.runKey(e, this.keyAction(e));
    });

    this.terminal.onData((data) => this.writeInput(data));
  }

  /** Whether the terminal takes this key for itself (copy, paste, find…) rather than leave it to xterm or the app. */
  ownsKey(e: KeyboardEvent): boolean {
    return this.keyAction(e).kind !== 'pass';
  }

  private keyAction(e: KeyboardEvent): TerminalKeyAction {
    return terminalKeyAction(e, os, {
      shellOnly: this.shellOnly,
      hasSelection: this.terminal.hasSelection(),
      canFind: this.onFindKey !== null,
    });
  }

  /** Does what `terminalKeyAction` decided; false when the key is taken from xterm. */
  private runKey(e: KeyboardEvent, action: TerminalKeyAction): boolean {
    switch (action.kind) {
      case 'pass':
        return true;
      case 'copy': {
        const sel = this.terminal.getSelection() || (action.explicit ? this.lastSelection : '');
        if (!sel) return true;
        e.preventDefault();
        ipc().send('app:clipboardWriteText', sel);
        return false;
      }
      case 'input':
        e.preventDefault();
        this.writeInput(action.data);
        return false;
      case 'paste':
        e.preventDefault();
        void this.pasteFromClipboard();
        return false;
      case 'selectAll':
        e.preventDefault();
        this.terminal.selectAll();
        return false;
      case 'find':
        e.preventDefault();
        this.onFindKey?.();
        return false;
    }
  }

  private createHost(): SessionHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the host's getter reads the live pane
    const session = this;
    return {
      id: this.id,
      cwd: this.cwd,
      shellOnly: this.shellOnly,
      mainOwned: this.mainOwned,
      foreign: this.foreignJob !== null,
      get container() {
        return session.currentContainer;
      },
      show: (container) => this.show(container),
      mount: (container) => this.mount(container),
      reveal: () => this.reveal(),
      observe: (container) => this.observe(container),
      bufferStartup: () => this.bufferStartup(),
      write: (data) => this.terminal.write(data),
      activity: (kind) => this.onActivity?.(kind),
      setDetached: (info) => this.setDetached(info),
      startPty: () => this.startPty(),
      spawnSize: () => this.spawnSize(),
      finishAttach: (result, token) => this.finishAttach(result, token),
      beginRestart: () => this.beginRestart(),
      resetTerminal: () => this.resetTerminal(),
      connectPtyListeners: () => this.connectPtyListeners(),
      dropPtyListeners: () => this.dropPtyListeners(),
      flushBuffered: () => this.flushBuffered(),
      armReadyFallback: () => this.armReadyFallback(),
      clearBuffer: () => {
        this.dataBuffer = null;
      },
    };
  }

  /** `terminal.reset()` drops every DEC private mode, so the mouse-mode
   *  tracker must forget them too or the next real DECSET would be swallowed. */
  private resetTerminal(): void {
    this.terminal.reset();
    this.mouseModes.clear();
    this.hiddenOutput.clear();
  }

  /**
   * A kept task terminal that is hidden holds its output unparsed (see
   * hiddenOutput). Nothing reads its screen meanwhile: the status orb runs on
   * hooks in main, and search, selection and the veil only act while shown.
   * A terminal query is parsed at once, so the program gets its reply; the
   * mouse-mode tracker catches up when the rest is written, in order.
   */
  private get holdsOutput(): boolean {
    return this.isTaskPane && !this.isShown;
  }

  private writeHeldOutput(): void {
    this.writeOutput(this.hiddenOutput.take());
  }

  /** Parse output that skipped the live path (held while hidden). */
  private writeOutput(chunks: readonly string[]): void {
    if (chunks.length === 0) return;
    for (const chunk of chunks) this.terminal.write(chunk);
    this.onActivity?.('output');
    this.checkMemory();
  }

  private createGpu(): WebglLifecycle<WebglAddon> | null {
    // xterm 6's WebGL renderer paints a transparent background solid black;
    // the DOM renderer composites alpha correctly. (Opaque main terminals keep
    // WebGL for output performance.)
    if (this.shellOnly) return null;

    // xterm 6 removed the canvas renderer; the choices are WebGL or the DOM
    // renderer. On Linux, WebGL has had compositing bugs that blank the terminal on
    // content updates.
    if (os === 'linux') return null;

    return new WebglLifecycle({
      create: async () => {
        const { WebglAddon } = await import('@xterm/addon-webgl');
        return new WebglAddon();
      },
      install: (addon) => {
        this.terminal.loadAddon(addon);
        this.stopCanvasRepaint();
        const canvas = this.webglCanvas();
        this.stopCanvasRepaint = canvas ? repaintOnCanvasResize(this.terminal, canvas) : () => {};
      },
      findContext: () => this.webglCanvas()?.getContext('webgl2') ?? null,
    });
  }

  /**
   * The WebGL addon's canvas. It sits in `.xterm-screen` beside the link
   * layer, whose canvas already has a 2d context, so getContext('webgl2')
   * returns null there and the existing context on the renderer's canvas.
   */
  private webglCanvas(): HTMLCanvasElement | null {
    const canvases = this.terminal.element?.querySelectorAll('.xterm-screen canvas') ?? [];
    for (const canvas of canvases) {
      if ((canvas as HTMLCanvasElement).getContext('webgl2')) return canvas as HTMLCanvasElement;
    }
    return null;
  }

  attach(container: HTMLElement, opts?: { autoFocus?: boolean }): Promise<void> {
    return runAttach(this.lifecycle, this.port, this.host, container, opts);
  }

  private show(container: HTMLElement): void {
    this.currentContainer = container;
    // In the same task as the switch to shown, so later output lands after it.
    this.writeHeldOutput();
    this.onShown?.();
    this.terminal.options.scrollback = this.scrollbackCap;
  }

  private async mount(container: HTMLElement): Promise<void> {
    if (!this.opened) {
      this.terminal.open(container);
      this.opened = true;
      this.terminal.textarea?.addEventListener('focus', () => this.cursorBlink.wake());
      const bg = this.effectiveTheme(resolveTheme(this.themeId, this.isDark)).background;
      if (this.terminal.element && bg) {
        this.terminal.element.style.backgroundColor = bg;
      }
      // Windows: pad right so fit addon leaves room for the scrollbar.
      if (this.terminal.element && os === 'win32') {
        this.terminal.element.style.paddingRight = '24px';
      }
    } else {
      const xtermEl = this.terminal.element;
      if (xtermEl && xtermEl.parentElement !== container) {
        container.appendChild(xtermEl);
      }
    }
    if (!this.gpu) return;
    // Hidden until the WebGL addon is (re)loaded, which reveal() ends: a frame
    // painted before it shows the DOM renderer's rows, whose glyphs sit at the
    // font's advance, not the grid's. In the page meanwhile, so xterm measures
    // the cell; the swap repaints every row and the fit re-reads the size.
    this.terminal.element?.style.setProperty('visibility', 'hidden');
    await this.gpu.attach();
  }

  private reveal(): void {
    this.terminal.element?.style.removeProperty('visibility');
  }

  private observe(container: HTMLElement): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    this.resizeObserver = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect?.height ?? 0;
      this.fitScheduler.onResize(height);
      if (this.gridWillChange(height)) this.onActivity?.('resize');
    });
    this.resizeObserver.observe(container);

    // Reset per attach — only a fresh shell spawn below re-arms the ghost, so
    // a reattach (which already has real content) never clears the screen.
    this.placeholderActive = false;
  }

  private bufferStartup(): void {
    // Buffer PTY data while the process starts and the snapshot restores.
    this.dataBuffer = [];
    this.connectPtyListeners();

    // Size the grid to the pane before spawning so the PTY's initial cols
    // match the visible width. Otherwise the process spawns against xterm's
    // default 80 cols and visibly reflows once the first rAF fit lands.
    const initDims = this.proposeDims();
    if (initDims && initDims.cols > 0 && initDims.rows > 0) {
      this.terminal.resize(initDims.cols, initDims.rows);
    }
  }

  private finishAttach(
    result: { isDirectSpawn: boolean; showShellPlaceholder: boolean; autoFocus?: boolean },
    token: OpToken,
  ): void {
    // Ink (direct spawns) draws its own caret; xterm's would blink at the
    // wrong position.
    if (result.isDirectSpawn && !this.shellOnly) {
      this.terminal.write('\x1b[?25l');
    }

    if (this.dataBuffer !== null) {
      const buffered = this.dataBuffer;
      this.dataBuffer = null;
      for (const chunk of buffered) {
        this.terminal.write(chunk);
      }
      if (buffered.length > 0) this.onActivity?.('output');
    }

    if (!this.unsubData) {
      this.connectPtyListeners();
    }

    requestAnimationFrame(() => {
      if (!token.current) return;
      // Disable focus reporting before focusing — a restored snapshot or
      // previous Ink process may have left it enabled, and the focus event
      // would send \x1b[I as PTY input before the new Ink process is ready,
      // causing stray "O"/"I" chars in the input field.
      this.terminal.write('\x1b[?1004l');
      this.fitTerminal();
      if (result.autoFocus !== false) {
        this.terminal.focus();
      }

      // The ghost mirrors the two-line zsh prompt so the real one lands in the
      // same spot.
      if (result.showShellPlaceholder) {
        const folder = basename(this.cwd);
        this.terminal.write(`\x1b[2m${folder}\r\n$ \x1b[0m`);
        this.placeholderActive = true;
      }

      if (this.savedViewportY !== null) {
        this.forceScrollToLine(this.savedViewportY);
        this.savedViewportY = null;
      }
    });
  }

  /**
   * Re-link to a PTY main just respawned under the same id (service Run-again);
   * unlike dispose(), it does not kill the PTY. Without it the cached session
   * keeps ptyStarted=true and a live service renders a blank terminal.
   */
  resetForRespawn(): Promise<void> {
    return runRespawn(this.lifecycle, this.host, (container, opts) => this.attach(container, opts));
  }

  detach() {
    // Trimmed first, so the saved viewport line is one that still exists.
    if (this.isDrawerShell) this.terminal.options.scrollback = MIN_SCROLLBACK;
    this.savedViewportY = this.terminal.buffer.active.viewportY;

    if (this.readyFallbackTimer) {
      clearTimeout(this.readyFallbackTimer);
      this.readyFallbackTimer = null;
    }
    this.fitScheduler.cancel();

    // Clear callbacks to prevent stale setState on unmounted components
    this.onRestartingCallback = null;
    this.onDetachedCallback = null;
    this.onReadyCallback = null;
    this.lifecycle.detach();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.currentContainer = null;
    // A hidden pane holds no WebGL context; show() reloads it.
    this.gpu?.detach();
  }

  dispose() {
    if (this.lifecycle.disposed) return;
    this.lifecycle.dispose();

    this.fitScheduler.cancel();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.unsubData) this.unsubData();
    if (this.unsubExit) this.unsubExit();

    void this.port.invoke('pty:kill', this.id);
    this.stopCanvasRepaint();
    this.gpu?.dispose(); // frees the WebGL context now, not at GC
    this.cursorBlink.dispose();
    this.terminal.dispose();
  }

  onRestarting(cb: (() => void) | null) {
    this.onRestartingCallback = cb;
  }

  /**
   * Agent panes: called with the exit info when the attach client exits and
   * the pane shows the Detached card, and with null when a (re)attach starts.
   */
  onDetached(cb: ((info: DetachedInfo | null) => void) | null) {
    this.onDetachedCallback = cb;
    if (cb) cb(this.detachedInfo);
  }

  /** Connected to its PTY, so input reaches the process. */
  get isLive(): boolean {
    return this.lifecycle.ptyStarted && !this.lifecycle.disposed;
  }

  /** Its scrollback's lines and whether it holds a WebGL context (the dev memory log). */
  memoryStats(): { bufferLines: number; webgl: boolean } {
    return { bufferLines: this.terminal.buffer.normal.length, webgl: this.gpu?.loaded ?? false };
  }

  /** A task's agent pane: not a drawer shell, service tab or foreign
   *  session. Only these are kept or disposed by recency. */
  get isTaskPane(): boolean {
    return !this.shellOnly && !this.mainOwned && this.foreignJob === null;
  }

  /** Mounted in a pane now. */
  get isShown(): boolean {
    return this.currentContainer !== null;
  }

  /** A restart or reconnect is in flight. */
  get isBusy(): boolean {
    return this.lifecycle.busy;
  }

  /** A drawer shell (not a service tab, whose output only main can
   *  replay). */
  private get isDrawerShell(): boolean {
    return this.shellOnly && !this.mainOwned;
  }

  get isDetached(): boolean {
    return this.detachedInfo !== null;
  }

  private setDetached(info: DetachedInfo | null) {
    this.detachedInfo = info;
    this.onDetachedCallback?.(info);
  }

  /**
   * Dash stopped and is restarting the session under this pane (the API's
   * tasks.restart): attach again without a click. Main registers
   * that start before the client exits, so the attach waits for it and finds
   * the session live. Shows "Reconnecting…" meanwhile, and the Detached card
   * if the attach fails or takes longer than REATTACH_TIMEOUT_MS (a late
   * success still clears it).
   */
  private async reconnect(exitCode: number): Promise<void> {
    const container = this.currentContainer;
    // A hidden pane attaches when it is shown again.
    if (!container) return;
    const token = this.lifecycle.begin('reconnect');
    this.lifecycle.reconnecting = true;
    this.setDetached({ exitCode, reconnecting: true });
    // The pane generation this reconnect's attach began; a later pane op (a
    // remount, the user's Re-attach) or a detach takes the pane over, and
    // then decides what it shows.
    let mark = -1;
    this.lastStart = null;
    const ok = await reattachWithin(async () => {
      this.dataBuffer = null;
      const attaching = this.attach(container, { autoFocus: false });
      mark = this.lifecycle.paneMark;
      await attaching;
      if (this.lifecycle.paneMark !== mark) return false;
      // Settled after the card was shown.
      if (this.detachedInfo && !this.lifecycle.reconnecting) {
        if (this.lastStart?.ok) this.setDetached(null);
        else if (token.ptyCurrent) this.offerReattach(exitCode);
      }
      return !!this.lastStart?.ok;
    }, REATTACH_TIMEOUT_MS);
    this.lifecycle.reconnecting = false;
    if (!token.current) return;
    // A later pane op or detach took the pane over, or a restart took the PTY
    // over (it began during the wait, or is still running): that op decides
    // what the pane shows.
    const superseded =
      this.lifecycle.paneMark !== mark ||
      !token.ptyCurrent ||
      this.lifecycle.inFlight('restart') !== undefined;
    if (superseded) {
      // Only take down this reconnect's own "Reconnecting…" card.
      if (this.detachedInfo?.reconnecting) this.setDetached(null);
      return;
    }
    if (ok) {
      this.setDetached(null);
      return;
    }
    this.offerReattach(exitCode);
  }

  /** The Detached card, whose Re-attach starts a new client, with why the last start failed, or that it goes on. */
  private offerReattach(exitCode: number): void {
    const failure = this.lastStart?.failure;
    this.lifecycle.stopped();
    this.setDetached({
      exitCode,
      ...(failure && { failure }),
      ...(!this.lastStart && { pending: true }),
    });
  }

  /** Re-attach after a detach (Detached card → Re-attach). */
  reattach(): Promise<void> {
    return runReattach(this.lifecycle, this.host, (container, opts) =>
      this.attach(container, opts),
    );
  }

  /**
   * Kill the PTY and respawn so the process picks up changed env (ports), the
   * session kept by `claude --continue`. Branches on shellOnly because
   * `restartAllForTask` iterates every PTY of the task, drawer shells too; a
   * shell must not respawn as Claude. Listeners go before the kill so the
   * exit's shell fallback doesn't fire.
   */
  restart(): Promise<void> {
    return runRestart(this.lifecycle, this.port, this.host);
  }

  private beginRestart(): void {
    this.readyFired = false;
    this.onRestartingCallback?.();
    this.dataBuffer = [];
    if (this.unsubExit) {
      this.unsubExit();
      this.unsubExit = null;
    }
    if (this.unsubData) {
      this.unsubData();
      this.unsubData = null;
    }
  }

  private dropPtyListeners(): void {
    if (this.unsubData) {
      this.unsubData();
      this.unsubData = null;
    }
    if (this.unsubExit) {
      this.unsubExit();
      this.unsubExit = null;
    }
  }

  /** Write what was buffered and stop buffering: left on, the pty:data handler would keep
   *  pushing into the buffer and the terminal would look frozen. */
  private flushBuffered(): void {
    if (this.dataBuffer !== null) {
      const buffered = this.dataBuffer;
      this.dataBuffer = null;
      for (const chunk of buffered) {
        this.terminal.write(chunk);
      }
    }
  }

  private armReadyFallback(): void {
    if (this.readyFallbackTimer) clearTimeout(this.readyFallbackTimer);
    this.readyFallbackTimer = setTimeout(() => {
      this.fireReady();
    }, 10_000);
  }

  onReady(cb: (() => void) | null) {
    this.onReadyCallback = cb;
    if (cb && this.readyFired) {
      cb();
    }
  }

  writeInput(data: string) {
    this.port.send('pty:input', { id: this.id, data });
  }

  /**
   * Cmd+V's paste. Text goes straight to the pty. With only an image on the
   * clipboard, a Claude pane gets Ctrl+V instead, so Claude Code reads the
   * image from the clipboard itself. A shell would take Ctrl+V as "insert the
   * next key literally", so shells get nothing.
   */
  private async pasteFromClipboard(): Promise<void> {
    const api = ipc();
    const read = await api.invoke('app:clipboardReadText');
    const text = read.success ? read.data : '';
    if (text) {
      this.writeInput(text);
      return;
    }
    if (this.shellOnly) return;
    const image = await api.invoke('app:clipboardHasImage');
    if (image.success && image.data) this.writeInput('\x16');
  }

  /** Paste as the user would: bracketed when the program asked for it. */
  paste(text: string) {
    this.terminal.paste(text);
  }

  focus() {
    this.terminal.focus();
  }

  /**
   * Columns/rows that fill the padded content box: FitAddon's
   * proposeDimensions without its ~15–19px scrollbar reserve, for a scrollbar
   * Dash hides (a lopsided gutter otherwise). Falls back to FitAddon if xterm's
   * internal render metrics move.
   */
  private proposeDims(): { cols: number; rows: number } | undefined {
    const el = this.terminal.element;
    const cell = (
      this.terminal as unknown as {
        _core?: {
          _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } };
        };
      }
    )._core?._renderService?.dimensions?.css?.cell;
    if (!el || !cell?.width || !cell?.height) {
      return this.fitAddon.proposeDimensions();
    }
    // The element's OWN clientWidth, not the parent's computed width: it
    // subtracts an ancestor scrollbar the element can't paint into (~16px of
    // overlap under the DOM renderer otherwise). It includes padding, so
    // subtract that.
    const es = window.getComputedStyle(el);
    const availW =
      el.clientWidth -
      (parseInt(es.getPropertyValue('padding-left')) +
        parseInt(es.getPropertyValue('padding-right')));
    const availH =
      el.clientHeight -
      (parseInt(es.getPropertyValue('padding-top')) +
        parseInt(es.getPropertyValue('padding-bottom')));
    // Hidden or not laid out: skip the resize rather than ship a squashed grid.
    if (!Number.isFinite(availW) || !Number.isFinite(availH) || availW <= 0 || availH <= 0) {
      return undefined;
    }
    const colWidth = this.usesDomRenderer() && this.domCellWidth ? this.domCellWidth : cell.width;
    return {
      cols: Math.max(2, Math.floor(availW / colWidth)),
      rows: Math.max(1, Math.floor(availH / cell.height)),
    };
  }

  /**
   * Cache the DOM renderer's real per-column advance in `domCellWidth`, from a
   * probe run of glyphs (`domCellAdvance`), never a row's width over its
   * columns: read before xterm re-renders a resize, that self-confirms a wrong
   * advance. Re-fits once when the answer changes, so it converges.
   */
  private measureDomCellWidth(): void {
    if (!this.usesDomRenderer()) return;
    const el = this.terminal.element;
    requestAnimationFrame(() => {
      const rows = el?.querySelector('.xterm-rows');
      const cell = this.cellWidth();
      if (!rows || !cell) return;
      const probe = document.createElement('span');
      probe.textContent = 'W'.repeat(PROBE_GLYPHS);
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
      rows.appendChild(probe);
      const read = domCellAdvance(probe.getBoundingClientRect().width, PROBE_GLYPHS, cell);
      probe.remove();
      const next = nextDomCellWidth(this.domCellWidth, read);
      if (next === undefined) return;
      this.domCellWidth = next;
      this.fit();
    });
  }

  /** True unless the WebGL addon is loaded: then xterm draws with its DOM renderer. */
  private usesDomRenderer(): boolean {
    return !this.gpu?.loaded;
  }

  /** The cell width xterm reports (CSS px), or undefined before it has laid out. */
  private cellWidth(): number | undefined {
    return (
      this.terminal as unknown as {
        _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number } } } } };
      }
    )._core?._renderService?.dimensions?.css?.cell?.width;
  }

  getSearchAddon(): SearchAddon {
    return this.searchAddon;
  }

  setOnFindKey(cb: (() => void) | null): void {
    this.onFindKey = cb;
  }

  setTheme(isDark: boolean) {
    this.setTerminalTheme(this.themeId, isDark);
  }

  /** The palette the terminal draws in now (its theme and the app's look). */
  get palette(): ITheme {
    return resolveTheme(this.themeId, this.isDark);
  }

  /** Shell-only sessions sit on the right pane's glass: a transparent background (with `allowTransparency`) lets its frost show through. */
  private effectiveTheme(theme: ITheme): ITheme {
    return this.shellOnly ? { ...theme, background: 'rgba(0,0,0,0)' } : theme;
  }

  setTerminalTheme(themeId: string, isDark: boolean) {
    this.themeId = themeId;
    this.isDark = isDark;
    const theme = this.effectiveTheme(resolveTheme(themeId, isDark));
    try {
      this.terminal.options.theme = theme;
    } catch {
      // The WebGL addon may throw while its GPU context is lost; the addon
      // the next attach loads reads the theme from the options.
    }

    // So the padding gutters match the theme
    if (this.terminal.element && theme.background) {
      this.terminal.element.style.backgroundColor = theme.background;
    }

    // rows+1 then rows forces a SIGWINCH so the TUI redraws in the new palette.
    if (this.lifecycle.ptyStarted && this.opened) {
      const dims = this.proposeDims();
      if (dims) {
        const cols = this.ptyCols(dims.cols);
        this.port.send('pty:resize', { id: this.id, cols, rows: dims.rows + 1 });
        setTimeout(() => {
          this.port.send('pty:resize', { id: this.id, cols, rows: dims.rows });
        }, 50);
      }
    }
  }

  setTerminalFont(fontFamily: string) {
    this.terminal.options.fontFamily = fontFamily;
    try {
      this.fitTerminal();
    } catch {
      // Throws before attach; the next attach() fits anyway.
    }
  }

  /** Columns handed to the PTY: the full grid, no right-side reserve (the
   *  scrollbar is hidden and NO_FLICKER Claude Code never uses it). */
  private ptyCols(cols: number): number {
    return Math.max(1, cols);
  }

  /**
   * The size to spawn a PTY at: the pane's measured grid, or, while the pane
   * has no size yet (a collapsed drawer, a hidden sidebar), the grid xterm
   * holds. Never a guess of its own: a PTY wider than xterm's grid makes the
   * shell's first output wrap — zsh's PROMPT_SP mark (`%` padded to the PTY's
   * width) spills onto a second row and stays above the prompt. The fit that
   * runs once the pane is shown resizes both together.
   */
  private spawnSize(): { cols: number; rows: number } {
    const dims = this.proposeDims();
    return {
      cols: this.ptyCols(dims?.cols ?? this.terminal.cols),
      rows: dims?.rows ?? this.terminal.rows,
    };
  }

  /** Size the xterm grid to the container and sync the PTY: the one place
   *  attach() and the resize observer route through. */
  private fitTerminal(): void {
    const dims = this.proposeDims();
    if (
      !dims ||
      !Number.isFinite(dims.cols) ||
      !Number.isFinite(dims.rows) ||
      dims.cols <= 0 ||
      dims.rows <= 0
    )
      return;
    if (this.terminal.cols !== dims.cols || this.terminal.rows !== dims.rows) {
      this.terminal.resize(dims.cols, dims.rows);
    }
    this.measureDomCellWidth();
    const cols = this.ptyCols(dims.cols);
    // Skip redundant PTY resizes to avoid SIGWINCH prompt redraw
    if (cols === this.lastPtyCols && dims.rows === this.lastPtyRows) return;
    this.lastPtyCols = cols;
    this.lastPtyRows = dims.rows;
    this.port.send('pty:resize', { id: this.id, cols, rows: dims.rows });
  }

  /** Whether a box `height` px tall (visible) fits a different grid than
   *  the one shown: the fit to come will resize it (and the PTY). */
  private gridWillChange(height: number): boolean {
    if (!this.onActivity || height < 10) return false;
    const dims = this.proposeDims();
    return !!dims && (dims.cols !== this.terminal.cols || dims.rows !== this.terminal.rows);
  }

  private fit() {
    try {
      // Never fit against a hidden container — FitAddon clamps to a 1-row
      // minimum, which would squash the PTY and desync the shell's prompt
      const containerEl = this.terminal.element?.parentElement;
      if (containerEl && containerEl.clientHeight < 10) return;
      this.fitTerminal();
      this.onActivity?.('fit');
    } catch (err) {
      // Ignore fit errors during transitions
      caught('terminal.fit', err);
    }
  }

  private async startPty(): Promise<{ ok: boolean; isDirectSpawn: boolean; cancelled: boolean }> {
    const { cols, rows } = this.spawnSize();

    // A foreign session (started outside Dash) is attached by job id; a task
    // pane is started by task id and main resolves the job.
    const { foreignJob } = this;
    const startDirect = () =>
      this.port.invoke('pty:startDirect', {
        id: this.id,
        cols,
        rows,
        isDark: this.isDark,
      });
    // Only a dispatch is refused as untrusted: an attach dispatches nothing.
    const startTrusted = async () => {
      const first = await startDirect();
      if (first.success) return first;
      const trusted =
        first.code === 'UNTRUSTED_WORKSPACE'
          ? await this.promptWorkspaceTrust(cols, rows)
          : first.code === 'UNTRUSTED_ADD_DIR' &&
            (await this.promptWorkspaceTrust(cols, rows, first.data.folder));
      return trusted ? startDirect() : first;
    };
    const resp = foreignJob
      ? await this.port.invoke('session:attach', {
          ...foreignJob,
          cwd: this.cwd,
          cols,
          rows,
          isDark: this.isDark,
        })
      : await startTrusted();
    this.lastStart = resp.success
      ? { ok: true }
      : { ok: false, failure: resp.code === 'CANCELLED' ? undefined : resp.error };
    if (resp.success) {
      // The PTY now has the size measured before the await. A fit that ran
      // while main was still starting it resized nothing (no PTY yet) but
      // recorded its size, so the next fit would skip the resize and leave
      // the attach client drawing at a stale width.
      this.lastPtyCols = cols;
      this.lastPtyRows = rows;
    }

    const failure = startFailureBlock(resp, import.meta.env.DEV);
    if (failure) this.terminal.write(failure);

    return {
      ok: resp.success,
      isDirectSpawn: resp.success,
      cancelled: !resp.success && resp.code === 'CANCELLED',
    };
  }

  /**
   * Claude Code refused the background session because its workspace trust
   * prompt was never accepted for the folder: the task's own, or `addedFolder`,
   * one the task adds with `--add-dir`. Run that prompt in this pane — live,
   * so the startup buffer is flushed first — and clear the pane once it is
   * answered, for the session (or the error, naming the way out) that follows.
   */
  private async promptWorkspaceTrust(
    cols: number,
    rows: number,
    addedFolder?: string,
  ): Promise<boolean> {
    const buffered = this.dataBuffer;
    this.dataBuffer = null;
    for (const chunk of buffered ?? []) this.terminal.write(chunk);
    this.terminal.write(
      addedFolder
        ? clackBlock(
            'info',
            `Claude Code doesn't trust ${addedFolder}, a folder this task adds.`,
            'Accept its prompt for that folder and the task session starts.',
            'Or decline, and remove the folder in Task settings → Advanced → Folders.',
          )
        : clackBlock(
            'info',
            'Claude Code needs you to trust this folder first.',
            'Accept its prompt and the task session starts.',
          ),
    );
    const resp = await this.port.invoke('pty:trustWorkspace', {
      id: this.id,
      cols,
      rows,
      isDark: this.isDark,
    });
    this.resetTerminal();
    if (buffered !== null) this.dataBuffer = [];
    return resp.success && !!resp.data?.trusted;
  }

  private fireReady() {
    if (this.readyFired) return;
    this.readyFired = true;
    this.lifecycle.awaitingReady = false;
    if (this.readyFallbackTimer) {
      clearTimeout(this.readyFallbackTimer);
      this.readyFallbackTimer = null;
    }
    // Ink's init sends \x1b[?25h, overriding the earlier hide
    this.terminal.write('\x1b[?25l');
    if (this.onReadyCallback) {
      this.onReadyCallback();
    }
  }

  private connectPtyListeners() {
    if (this.unsubData) this.unsubData();
    if (this.unsubExit) this.unsubExit();

    let firedDataReady = false;

    this.unsubData = bus.on(`pty:data:${this.id}`, (data) => {
      if (this.lifecycle.disposed) return;

      // Buffer data during snapshot restore to prevent interleaving
      if (this.dataBuffer !== null) {
        this.dataBuffer.push(data);
        return;
      }

      // After a restart, ready fires a beat after the first data so Ink
      // finishes rendering
      if (this.lifecycle.awaitingReady && !firedDataReady) {
        firedDataReady = true;
        setTimeout(() => this.fireReady(), 800);
      }

      if (this.holdsOutput) {
        // Held, or written through at once for a terminal query or past the cap.
        this.writeOutput(this.hiddenOutput.push(data));
        return;
      }

      // Real shell output has arrived — wipe the `folder $` ghost (screen +
      // scrollback) so the shell's own prompt replaces it cleanly, not below it.
      if (this.placeholderActive) {
        this.placeholderActive = false;
        this.terminal.write('\x1b[2J\x1b[3J\x1b[H');
      }

      this.terminal.write(data);
      this.onActivity?.('output');
      this.checkMemory();
    });

    // Listen for PTY exit → detached card (agent panes), shell fallback
    // (shell tabs) or a message (main-spawned tabs).
    this.unsubExit = bus.on(`pty:exit:${this.id}`, (info) => {
      if (this.lifecycle.disposed) return;

      void this.port.invoke('pty:kill', this.id);

      const fallback = ptyExitFallback(this.id, this.mainOwned, this.shellOnly, info.reattach);
      if (fallback.action === 'reattach') {
        this.lifecycle.stopped();
        this.resetTerminal();
        void this.reconnect(info.exitCode);
        return;
      }
      if (fallback.action === 'detached') {
        // The `claude attach` client exited (Esc out of agent view, Ctrl+Z,
        // or the session process went away); the session itself lives on
        // under the supervisor. Leave the alternate screen and mouse modes
        // the client enabled so the pane is a plain terminal again, then
        // hand the pane to the Detached card (TerminalPane).
        this.lifecycle.stopped();
        this.resetTerminal();
        this.setDetached({ exitCode: info.exitCode });
        return;
      }
      if (fallback.action === 'message') {
        this.terminal.write(clackExitBlock(info.exitCode, fallback.message));
        return;
      }
      this.terminal.write(clackExitBlock(info.exitCode));

      this.terminal.write('\x1b[?25h');

      void this.port
        .invoke('pty:start', { id: this.id, cwd: this.cwd, ...this.spawnSize() })
        .then(() => {
          this.connectPtyListeners();
        });
    });
  }

  /**
   * scrollToLine(n) is a no-op when viewportY already equals n — xterm skips
   * the scroll event so the Viewport never syncs the DOM scrollTop. After a
   * DOM re-attach (appendChild), scrollTop resets to 0 but viewportY keeps its
   * old value, leaving them desynced. Force the event by scrolling away first.
   */
  private forceScrollToLine(line: number) {
    const buf = this.terminal.buffer.active;
    if (buf.viewportY === line) {
      this.terminal.scrollToLine(line > 0 ? line - 1 : line + 1);
    }
    this.terminal.scrollToLine(line);
  }

  /**
   * Trim THIS terminal's scrollback when the heap runs genuinely high.
   * Throttled and non-destructive: lowering the cap drops the oldest
   * off-screen lines without clearing the viewport (no repaint, unlike
   * `terminal.clear()`, which flickered per chunk), and the cap is sticky.
   */
  private checkMemory() {
    if (typeof performance === 'undefined' || !('memory' in performance)) return;
    const now = Date.now();
    if (now - this.lastMemoryCheckAt < MEMORY_CHECK_INTERVAL_MS) return;
    this.lastMemoryCheckAt = now;
    const mem = (performance as unknown as { memory: { usedJSHeapSize: number } }).memory;
    if (mem.usedJSHeapSize <= MEMORY_LIMIT_BYTES) return;
    if (this.scrollbackCap <= MIN_SCROLLBACK) return;
    this.scrollbackCap = Math.max(MIN_SCROLLBACK, Math.floor(this.scrollbackCap / 2));
    if (this.isShown) this.terminal.options.scrollback = this.scrollbackCap;
  }
}
