import type { editor as monacoEditor } from 'monaco-editor';

/*
 * A Monaco diff editor that only records: which listeners and decorations
 * what binds to it made, and whether each was let go. Tests fire its events
 * by name and count what is left (`'dispose leaves no listener'`).
 */

type Listener = (payload: unknown) => void;

/** Every listener and decoration made on one fake widget (both its sides). */
export class Ledger {
  created = 0;
  disposed = 0;
  /** Listeners still attached. */
  get live(): number {
    return this.created - this.disposed;
  }
}

class Emitter {
  private readonly listeners = new Map<string, Set<Listener>>();
  constructor(private readonly ledger: Ledger) {}

  on(event: string, listener: Listener): { dispose(): void } {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    // Each call is its own subscription.
    const mine: Listener = (payload) => listener(payload);
    set.add(mine);
    this.ledger.created++;
    let done = false;
    return {
      dispose: () => {
        if (done) return;
        done = true;
        set.delete(mine);
        this.ledger.disposed++;
      },
    };
  }

  fire(event: string, payload?: unknown): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(payload);
  }

  count(event: string): number {
    return this.listeners.get(event)?.size ?? 0;
  }
}

export interface FakeDecoration {
  range: { startLineNumber: number; endLineNumber: number };
  options: {
    className?: string;
    isWholeLine?: boolean;
    marginClassName?: string;
    lineNumberClassName?: string;
    linesDecorationsClassName?: string;
    stickiness?: number;
  };
}

export interface FakeTextModel {
  uri: { toString(): string };
  getValue(): string;
}

/** A model of `lines` lines that tracks decorations by id and moves them
 *  with its edits as Monaco's does: whole lines put in or taken out, and the
 *  whole text swapped (which shoves every decoration onto the last line). */
export class FakeLineModel implements FakeTextModel {
  private next = 0;
  private readonly ranges = new Map<string, FakeDecoration['range']>();
  private readonly contentListeners = new Set<Listener>();
  constructor(
    public lines: number,
    private readonly name = 'file:///w/a.ts',
  ) {}
  uri = { toString: () => this.name };
  getValue = () => Array.from({ length: this.lines }, (_, i) => `line ${i + 1}`).join('\n');
  getLineCount = () => this.lines;
  deltaDecorations(old: string[], added: FakeDecoration[]): string[] {
    for (const id of old) this.ranges.delete(id);
    return added.map((d) => {
      const id = `d${++this.next}`;
      const { startLineNumber, endLineNumber } = d.range;
      this.ranges.set(id, { startLineNumber, endLineNumber });
      return id;
    });
  }
  getDecorationRange = (id: string) => this.ranges.get(id) ?? null;
  private disposed = false;
  isDisposed = () => this.disposed;
  /** As Monaco's: a disposed model takes no decorations. */
  dispose(): void {
    this.disposed = true;
    this.ranges.clear();
    this.contentListeners.clear();
  }
  onDidChangeContent = (listener: Listener) => {
    this.contentListeners.add(listener);
    return { dispose: () => void this.contentListeners.delete(listener) };
  };

  // ── What tests drive ──
  /** Listeners still on the model's content. */
  get listening(): number {
    return this.contentListeners.size;
  }
  /** Every tracking decoration now on the model, as `[start, end]` lines. */
  tracked(): Array<[number, number]> {
    return [...this.ranges.values()].map((r) => [r.startLineNumber, r.endLineNumber]);
  }
  /** As Monaco's: one more with every change of the text, an undo too. */
  getVersionId = () => this.changes;
  private changes = 1;
  private changed(e: { isFlush?: boolean; changes: unknown[] }): void {
    this.changes++;
    for (const listener of [...this.contentListeners]) listener({ isFlush: false, ...e });
  }
  /** As Monaco's: a new id with every edit, the earlier one back on an undo. */
  getAlternativeVersionId = () => this.version;
  private version = 1;
  private nextVersion = 2;
  /** How to take each edit back, with the version before it. */
  private readonly undos: Array<{ version: number; revert(): void }> = [];
  private edited(revert: () => void): void {
    this.undos.push({ version: this.version, revert });
    this.version = this.nextVersion++;
  }
  private insert(at: number, count: number): void {
    this.lines += count;
    for (const r of this.ranges.values()) {
      if (r.startLineNumber >= at) r.startLineNumber += count;
      if (r.endLineNumber >= at) r.endLineNumber += count;
    }
    this.changed({
      changes: [
        {
          range: { startLineNumber: at, startColumn: 1, endLineNumber: at, endColumn: 1 },
          rangeOffset: at * 8,
          text: '\n'.repeat(count),
        },
      ],
    });
  }
  private remove(from: number, to: number): void {
    const count = to - from + 1;
    this.lines -= count;
    const land = (line: number) => (line > to ? line - count : Math.min(line, from));
    for (const r of this.ranges.values()) {
      r.startLineNumber = land(r.startLineNumber);
      r.endLineNumber = land(r.endLineNumber);
    }
    this.changed({
      changes: [
        {
          range: { startLineNumber: from, startColumn: 1, endLineNumber: to + 1, endColumn: 1 },
          rangeOffset: from * 8,
          text: '',
        },
      ],
    });
  }
  /** Type `count` new lines above line `at`. */
  insertLines(at: number, count: number): void {
    this.edited(() => this.remove(at, at + count - 1));
    this.insert(at, count);
  }
  /** Delete lines `from`..`to` whole. */
  deleteLines(from: number, to: number): void {
    this.edited(() => this.insert(from, to - from + 1));
    this.remove(from, to);
  }
  /** Take the last edit back: its lines return, a decoration it collapsed
   *  stays collapsed. */
  undo(): void {
    const last = this.undos.pop();
    if (!last) return;
    this.version = last.version;
    last.revert();
  }
  /** Swap the whole text for `lines` lines (a file's load): no undo past it. */
  replaceAll(lines: number): void {
    this.lines = lines;
    this.undos.length = 0;
    this.version = this.nextVersion++;
    for (const r of this.ranges.values()) r.startLineNumber = r.endLineNumber = lines;
    this.changed({ isFlush: true, changes: [] });
  }
}

/** A view zone as the fake widget holds it. */
export interface FakeZone {
  afterLineNumber: number;
  heightInPx?: number;
  onDomNodeTop?: (top: number) => void;
  onComputedHeight?: (height: number) => void;
}

const LINE_HEIGHT = 18;

export class FakeCodeEditor {
  private readonly events: Emitter;
  private readonly collections = new Set<FakeDecoration[]>();
  model: FakeTextModel | null = null;
  position: { lineNumber: number; column: number } | null = null;
  selection: unknown = null;
  /** Calls that move the view, in order: `['revealLinesInCenter', 3, 5]`. */
  readonly calls: unknown[][] = [];
  readonly actions: Array<{ id: string; run(): void }> = [];
  height = 400;
  scrollHeight = 1800;
  private zoneIds = 0;
  /** The view zones now on the editor, by id. */
  readonly zones = new Map<string, FakeZone>();
  /** How many times the zones were changed (`changeViewZones`). */
  zoneChanges = 0;
  /** How many times a zone was laid out again (`layoutZone`). */
  zoneLayouts = 0;

  constructor(ledger: Ledger) {
    this.events = new Emitter(ledger);
  }

  // ── What tests drive ──
  fire(event: string, payload?: unknown): void {
    this.events.fire(event, payload);
  }
  listeners(event: string): number {
    return this.events.count(event);
  }
  /** Every decoration now on the editor, across its collections. */
  decorations(): FakeDecoration[] {
    return [...this.collections].flat();
  }
  setModelSilently(model: FakeTextModel | null): void {
    this.model = model;
  }

  // ── Monaco's surface ──
  onMouseMove = (l: Listener) => this.events.on('mouseMove', l);
  onMouseLeave = (l: Listener) => this.events.on('mouseLeave', l);
  onMouseDown = (l: Listener) => this.events.on('mouseDown', l);
  onDidLayoutChange = (l: Listener) => this.events.on('layoutChange', l);
  onDidScrollChange = (l: Listener) => this.events.on('scrollChange', l);
  onDidContentSizeChange = (l: Listener) => this.events.on('contentSizeChange', l);
  onDidChangeModel = (l: Listener) => this.events.on('changeModel', l);
  onDidChangeModelContent = (l: Listener) => this.events.on('changeModelContent', l);
  onDidChangeCursorPosition = (l: Listener) => this.events.on('changeCursorPosition', l);

  createDecorationsCollection(initial: FakeDecoration[] = []) {
    let mine: FakeDecoration[] = [...initial];
    this.collections.add(mine);
    const swap = (next: FakeDecoration[]) => {
      this.collections.delete(mine);
      mine = next;
      this.collections.add(mine);
    };
    return { set: (next: FakeDecoration[]) => swap([...next]), clear: () => swap([]) };
  }
  changeViewZones(change: (accessor: unknown) => void): void {
    this.zoneChanges++;
    change({
      addZone: (zone: FakeZone) => {
        const id = `z${++this.zoneIds}`;
        this.zones.set(id, zone);
        return id;
      },
      removeZone: (id: string) => void this.zones.delete(id),
      layoutZone: () => void this.zoneLayouts++,
    });
  }
  getOption = () => LINE_HEIGHT;
  getDomNode = () => null;
  getLayoutInfo = () => ({ height: this.height });
  getScrollHeight = () => this.scrollHeight;
  getTopForLineNumber = (line: number) => (line - 1) * LINE_HEIGHT;
  getModel = () => this.model;
  getValue = () => this.model?.getValue() ?? '';
  getSelection = () => this.selection;
  /** The line under the pointer, for `getTargetAtClientPoint`. */
  pointerLine: number | null = null;
  getTargetAtClientPoint = () =>
    this.pointerLine === null ? null : { position: { lineNumber: this.pointerLine } };
  setPosition(position: { lineNumber: number; column: number }) {
    this.position = position;
  }
  setSelection(selection: unknown) {
    this.selection = selection;
    this.calls.push(['setSelection', selection]);
  }
  revealLinesInCenter(start: number, end: number) {
    this.calls.push(['revealLinesInCenter', start, end]);
  }
  revealLineInCenter(line: number) {
    this.calls.push(['revealLineInCenter', line]);
  }
  revealRangeInCenter(range: unknown) {
    this.calls.push(['revealRangeInCenter', range]);
  }
  focus() {
    this.calls.push(['focus']);
  }
  addAction(action: { id: string; run(): void }) {
    this.actions.push(action);
    return {
      dispose: () => void this.actions.splice(this.actions.indexOf(action), 1),
    };
  }
}

export class FakeDiffEditor {
  readonly ledger = new Ledger();
  readonly original = new FakeCodeEditor(this.ledger);
  readonly modified = new FakeCodeEditor(this.ledger);
  private readonly events = new Emitter(this.ledger);
  private viewStates = 0;
  /** The view states handed back to the widget, in order. */
  readonly restored: unknown[] = [];
  readonly options: unknown[] = [];
  lineChanges: unknown[] | null = null;

  fire(event: string, payload?: unknown): void {
    this.events.fire(event, payload);
  }

  getModifiedEditor = () => this.modified;
  getOriginalEditor = () => this.original;
  getModel() {
    const { model: original } = this.original;
    const { model: modified } = this.modified;
    return original && modified ? { original, modified } : null;
  }
  setModel(models: { original: FakeTextModel; modified: FakeTextModel } | null) {
    this.original.setModelSilently(models?.original ?? null);
    this.modified.setModelSilently(models?.modified ?? null);
    this.original.fire('changeModel');
    this.modified.fire('changeModel');
  }
  /** A token naming the file on screen when it was taken. */
  saveViewState() {
    return { at: this.modified.model?.uri.toString(), n: ++this.viewStates };
  }
  restoreViewState(state: unknown) {
    this.restored.push(state);
  }
  onDidUpdateDiff = (l: Listener) => this.events.on('updateDiff', l);
  getLineChanges = () => this.lineChanges;
  updateOptions(options: unknown) {
    this.options.push(options);
  }

  /** The widget as Monaco types it. */
  get asMonaco(): monacoEditor.IStandaloneDiffEditor {
    return this as unknown as monacoEditor.IStandaloneDiffEditor;
  }
}

class FakeRange {
  constructor(
    public startLineNumber: number,
    public startColumn: number,
    public endLineNumber: number,
    public endColumn: number,
  ) {}
}

/** The part of the `monaco` namespace the editor's bindings read. */
export const fakeMonaco = {
  Range: FakeRange,
  KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
  KeyCode: { KeyS: 49, F9: 67 },
  editor: {
    ScrollType: { Smooth: 0, Immediate: 1 },
    EditorOption: { lineHeight: 75 },
    MouseTargetType: { GUTTER_GLYPH_MARGIN: 2, GUTTER_LINE_NUMBERS: 3, GUTTER_LINE_DECORATIONS: 4 },
    defineTheme: () => {},
    setTheme: () => {},
  },
} as unknown as typeof import('monaco-editor');
