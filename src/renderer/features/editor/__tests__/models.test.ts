import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { textModelMonaco } from './helpers/textModels';
// Transforms the graph at collection, which no test's timeout bounds.
import '../models';

/*
 * The editor's model registry (models.ts): who holds a model, when it is
 * disposed, and its dirty flag, pinned against a fake monaco before 8.6 moves
 * the editor onto EditorController (`'model retain/release balance across
 * open, switch and close'`).
 */

const { fake } = vi.hoisted(() => {
  class FakeModel {
    static all: FakeModel[] = [];
    private value: string;
    private alt = 1;
    private nextAlt = 2;
    private history: number[] = [];
    private listeners = new Set<() => void>();
    disposed = false;
    constructor(
      text: string,
      public language: string,
      public uri: { toString(): string },
    ) {
      this.value = text;
      FakeModel.all.push(this);
    }
    getValue() {
      return this.value;
    }
    /** A user edit: a new alternative version id. */
    edit(text: string) {
      this.history.push(this.alt);
      this.alt = this.nextAlt++;
      this.value = text;
      for (const l of this.listeners) l();
    }
    /** Undo: back to the previous version id. */
    undo(text: string) {
      this.alt = this.history.pop() ?? this.alt;
      this.value = text;
      for (const l of this.listeners) l();
    }
    setValue(text: string) {
      this.edit(text);
    }
    getAlternativeVersionId() {
      return this.alt;
    }
    getLanguageId() {
      return this.language;
    }
    onDidChangeContent(cb: () => void) {
      this.listeners.add(cb);
      return { dispose: () => this.listeners.delete(cb) };
    }
    listenerCount() {
      return this.listeners.size;
    }
    dispose() {
      this.disposed = true;
    }
  }
  const uri = (s: string) => ({ toString: () => s });
  const monaco = {
    Uri: {
      file: (p: string) => uri(`file://${p}`),
      from: (u: { scheme: string; path: string; query: string }) =>
        uri(`${u.scheme}:${u.path}?${u.query}`),
      parse: (s: string) => ({
        ...uri(s),
        scheme: s.slice(0, s.indexOf(':')),
        fsPath: decodeURIComponent(s.replace(/^\w+:(\/\/)?/, '').split('?', 1)[0]!),
      }),
    },
    editor: {
      createModel: vi.fn(
        (text: string, lang: string, u: { toString(): string }) => new FakeModel(text, lang, u),
      ),
      setModelLanguage: vi.fn((m: FakeModel, lang: string) => {
        m.language = lang;
      }),
    },
  };
  /** Monaco's own text models instead, for a test that sets it before
   *  importing `models` (undo history is theirs, not the fake's). */
  const real: { monaco: unknown } = { monaco: null };
  return { fake: { FakeModel, monaco, real } };
});
type FakeModel = InstanceType<typeof fake.FakeModel>;

vi.mock('../monaco-workers', () => ({
  get monaco() {
    return fake.real.monaco ?? fake.monaco;
  },
}));

let m: typeof import('../models');
let buffers: typeof import('../buffers');
const stamp = (mtimeMs = 1, sizeBytes = 1) => ({ mtimeMs, sizeBytes });
const tick = () => vi.advanceTimersByTimeAsync(0);
type Stamp = ReturnType<typeof stamp>;
/** A write of the file that lands with its new stamp, or writes nothing
 *  (null), when the test says. */
const pendingWrite = () => {
  let answer: ((next: Stamp | null) => void) | undefined;
  const write = vi.fn(
    (_content: string, _stamp: Stamp) => new Promise<Stamp | null>((done) => (answer = done)),
  );
  return {
    write,
    /** Once the write is under way. */
    async land(next: Stamp | null) {
      await vi.waitFor(() => expect(answer).toBeDefined());
      answer!(next);
    },
  };
};

beforeEach(async () => {
  vi.useFakeTimers();
  fake.real.monaco = null;
  fake.FakeModel.all = [];
  fake.monaco.editor.createModel.mockClear();
  vi.resetModules();
  m = await import('../models');
  buffers = await import('../buffers');
});
afterEach(() => vi.useRealTimers());

const working = (holder: string, path = '/w/a.ts', text = 'disk', force = false) =>
  m.acquireWorking(holder, path, text, 'typescript', stamp(), force) as unknown as FakeModel;

describe('models: uris', () => {
  it('a working file is file://<abs>; a revision is git:<abs>?<rev>', () => {
    expect(m.workingUri('/w/a.ts')).toBe('file:///w/a.ts');
    expect(m.snapshotUri('/w/a.ts', 'HEAD')).toBe('git:/w/a.ts?HEAD');
  });
});

describe('models: retain / release balance', () => {
  it('one model per working path, shared by every holder', () => {
    const a = working('pane1');
    const b = working('pane2');
    expect(a).toBe(b);
    expect(fake.monaco.editor.createModel).toHaveBeenCalledTimes(1);
  });

  it('a released model is disposed a macrotask later, not at once', async () => {
    const model = working('pane1');
    m.release('pane1', model as never);
    expect(model.disposed).toBe(false);
    await tick();
    expect(model.disposed).toBe(true);
  });

  it('stays while another holder shows it, and goes with the last release', async () => {
    const model = working('pane1');
    working('pane2');
    m.release('pane1', model as never);
    await tick();
    expect(model.disposed).toBe(false);
    m.release('pane2', model as never);
    await tick();
    expect(model.disposed).toBe(true);
  });

  it('switching file: acquiring the next before the macrotask keeps a re-shown model', async () => {
    const model = working('pane1');
    m.release('pane1', model as never);
    expect(working('pane1')).toBe(model);
    await tick();
    expect(model.disposed).toBe(false);
  });

  it('a released model reopened after disposal is a fresh one', async () => {
    const first = working('pane1');
    m.release('pane1', first as never);
    await tick();
    const second = working('pane1');
    expect(second).not.toBe(first);
  });

  it("a tab layout's retain keeps a released working file alive with its edits", async () => {
    const model = working('pane1');
    model.edit('unsaved');
    m.retain('tabs', ['/w/a.ts']);
    m.release('pane1', model as never);
    await tick();
    expect(model.disposed).toBe(false);
    expect(m.isDirty(m.workingUri('/w/a.ts'))).toBe(true);
  });

  it('closing the tab (retain without it) disposes the file nobody shows', async () => {
    const model = working('pane1');
    m.retain('tabs', ['/w/a.ts']);
    m.release('pane1', model as never);
    await tick();
    m.retain('tabs', []);
    await tick();
    expect(model.disposed).toBe(true);
  });

  it('releaseRetained drops everything the layout kept', async () => {
    const a = working('p', '/w/a.ts');
    const b = working('p', '/w/b.ts');
    m.retain('tabs', ['/w/a.ts', '/w/b.ts']);
    m.release('p', a as never);
    m.release('p', b as never);
    m.releaseRetained('tabs');
    await tick();
    expect(a.disposed && b.disposed).toBe(true);
  });

  it('two layouts retaining one file: it stays until both let go', async () => {
    const model = working('p');
    m.retain('left', ['/w/a.ts']);
    m.retain('right', ['/w/a.ts']);
    m.release('p', model as never);
    m.releaseRetained('left');
    await tick();
    expect(model.disposed).toBe(false);
    m.releaseRetained('right');
    await tick();
    expect(model.disposed).toBe(true);
  });

  it('holdUntilRetained keeps a model until a layout takes it, then the layout owns it', async () => {
    const model = working('p');
    m.holdUntilRetained(model as never);
    m.release('p', model as never);
    await tick();
    expect(model.disposed).toBe(false);
    m.retain('tabs', ['/w/a.ts']);
    m.releaseRetained('tabs');
    await tick();
    expect(model.disposed).toBe(true);
  });

  it('holdUntilRetained on a model a layout already retains adds no hold', async () => {
    const model = working('p');
    m.retain('tabs', ['/w/a.ts']);
    m.holdUntilRetained(model as never);
    m.release('p', model as never);
    m.releaseRetained('tabs');
    await tick();
    expect(model.disposed).toBe(true);
  });

  it('dispose drops the content listener', async () => {
    const model = working('p');
    expect(model.listenerCount()).toBe(1);
    m.release('p', model as never);
    await tick();
    expect(model.listenerCount()).toBe(0);
  });

  it('every model created over open, switch and close is disposed once nothing holds it', async () => {
    const a = working('pane', '/w/a.ts');
    const head = m.acquireSnapshot('pane', '/w/a.ts', 'HEAD', 'old', 'typescript');
    // switch to b
    m.release('pane', a as never);
    m.release('pane', head);
    const b = working('pane', '/w/b.ts');
    // close
    m.release('pane', b as never);
    await tick();
    expect(fake.FakeModel.all.every((x) => x.disposed)).toBe(true);
  });
});

describe('models: what an acquire does to an open model', () => {
  it('a clean open model takes the disk text', () => {
    const model = working('p', '/w/a.ts', 'v1');
    working('p2', '/w/a.ts', 'v2');
    expect(model.getValue()).toBe('v2');
    expect(m.isDirty(m.workingUri('/w/a.ts'))).toBe(false);
  });

  it('unsaved edits win over the disk', () => {
    const model = working('p', '/w/a.ts', 'v1');
    model.edit('mine');
    working('p2', '/w/a.ts', 'v2');
    expect(model.getValue()).toBe('mine');
    expect(m.isDirty(m.workingUri('/w/a.ts'))).toBe(true);
  });

  it('force (reload from disk) takes the disk text and is clean', () => {
    const model = working('p', '/w/a.ts', 'v1');
    model.edit('mine');
    working('p2', '/w/a.ts', 'v2', true);
    expect(model.getValue()).toBe('v2');
    expect(m.isDirty(m.workingUri('/w/a.ts'))).toBe(false);
  });

  it('force over edits that came back to the disk text ends the undo history: no undo brings them back', async () => {
    fake.real.monaco = textModelMonaco();
    vi.resetModules();
    const real = await import('../models');
    const model = real.acquireWorking('p', '/w/a.ts', 'disk', 'typescript', stamp());
    const type = (text: string) => {
      model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
      model.pushStackElement();
    };
    type('mine');
    type('disk');
    expect(real.isDirty(model.uri.toString())).toBe(true);

    real.acquireWorking('p', '/w/a.ts', 'disk', 'typescript', stamp(2, 4), true);
    expect(real.isDirty(model.uri.toString())).toBe(false);
    expect(real.diskStamp(model)).toEqual(stamp(2, 4));
    expect(model.canUndo()).toBe(false);
    await model.undo();
    expect(model.getValue()).toBe('disk');
    expect(real.isDirty(model.uri.toString())).toBe(false);
  });

  it('a read from before a save that lands after it keeps the saved text and stamp; a newer read is taken', async () => {
    const model = working('p');
    model.edit('mine');
    // The folder watch's read of the file as it was, answered once the save is done.
    await m.saveWorking(model as never, async () => stamp(2, 2));
    m.acquireWorking('watch', '/w/a.ts', 'disk', 'typescript', stamp(1, 1));
    expect(model.getValue()).toBe('mine');
    expect(m.diskStamp(model as never)).toEqual(stamp(2, 2));
    expect(m.isDirty(model.uri.toString())).toBe(false);

    m.acquireWorking('watch', '/w/a.ts', 'written by an agent', 'typescript', stamp(3, 3));
    expect(model.getValue()).toBe('written by an agent');
    expect(m.diskStamp(model as never)).toEqual(stamp(3, 3));
  });

  it('a clean buffer takes a read with an older stamp that no save wrote over, and one in the same second with another size', async () => {
    const model = working('p');
    model.edit('mine');
    await m.saveWorking(model as never, async () => stamp(5, 5));
    // A file moved in keeps the mtime it had (`mv`, `cp -p`, an unzip).
    m.acquireWorking('watch', '/w/a.ts', 'moved in', 'typescript', stamp(2, 8));
    expect(model.getValue()).toBe('moved in');
    expect(m.diskStamp(model as never)).toEqual(stamp(2, 8));
    // A second write within a coarse clock's tick.
    m.acquireWorking('watch', '/w/a.ts', 'written again', 'typescript', stamp(2, 13));
    expect(model.getValue()).toBe('written again');
    // A read taken ends the stamps written over: the file at the first
    // save's stamp again is taken too.
    m.acquireWorking('watch', '/w/a.ts', 'disk', 'typescript', stamp(1, 1));
    expect(model.getValue()).toBe('disk');
  });

  it('sets the language when it changes, plaintext when none', () => {
    const model = working('p');
    m.acquireWorking('p', '/w/a.ts', 'disk', '', stamp());
    expect(model.language).toBe('plaintext');
  });

  it('a snapshot follows a moving revision but is never a working file', () => {
    const listener = { opened: vi.fn(), closed: vi.fn() };
    m.onWorkingModel(listener);
    const s1 = m.acquireSnapshot('p', '/w/a.ts', 'HEAD', 'one', 'typescript');
    const s2 = m.acquireSnapshot('p2', '/w/a.ts', 'HEAD', 'two', 'typescript');
    expect(s2).toBe(s1);
    expect(s1.getValue()).toBe('two');
    expect(listener.opened).not.toHaveBeenCalled();
    expect(m.isDirty(m.snapshotUri('/w/a.ts', 'HEAD'))).toBe(false);
    expect(m.diskStamp(s1)).toBeNull();
  });
});

describe('models: dirty flags', () => {
  it('an edit makes the file dirty and undoing back to the save makes it clean', () => {
    const changes = vi.fn();
    m.subscribeDirty(changes);
    const model = working('p');
    const uri = m.workingUri('/w/a.ts');
    model.edit('x');
    expect(m.isDirty(uri)).toBe(true);
    model.edit('xy');
    model.undo('x');
    model.undo('disk');
    expect(m.isDirty(uri)).toBe(false);
    // Notified per flip, not per edit.
    expect(changes).toHaveBeenCalledTimes(2);
    expect(m.dirtyVersion()).toBe(2);
  });

  it('anyDirtyUnder looks inside the folder only', async () => {
    working('p', '/w/sub/a.ts').edit('x');
    working('p', '/w/subway.ts').edit('x');
    expect(m.anyDirtyUnder('/w/sub/')).toBe(true);
    expect(m.anyDirtyUnder('/w/other')).toBe(false);
    await m.saveWorking(fake.FakeModel.all[0] as never, async () => stamp(2, 2));
    expect(m.anyDirtyUnder('/w/sub')).toBe(false);
  });

  it('disposing a dirty model notifies, a clean one does not', async () => {
    const changes = vi.fn();
    const dirty = working('p', '/w/a.ts');
    const clean = working('p', '/w/b.ts');
    dirty.edit('x');
    m.subscribeDirty(changes);
    m.release('p', clean as never);
    await tick();
    expect(changes).not.toHaveBeenCalled();
    m.release('p', dirty as never);
    await tick();
    expect(changes).toHaveBeenCalledTimes(1);
    expect(m.isDirty(m.workingUri('/w/a.ts'))).toBe(false);
  });

  it('unsubscribing stops the notifications', () => {
    const changes = vi.fn();
    m.subscribeDirty(changes)();
    working('p').edit('x');
    expect(changes).not.toHaveBeenCalled();
  });
});

describe('models: saveWorking', () => {
  it('writes the text as the save begins against the last stamp; edits typed meanwhile stay dirty', async () => {
    const model = working('p');
    model.edit('mine');
    const { write, land } = pendingWrite();
    const saved = m.saveWorking(model as never, write);
    expect(write).toHaveBeenCalledWith('mine', stamp());
    model.edit('more');
    await land(stamp(2, 2));
    expect(await saved).toBe('mine');
    expect(m.isDirty(model.uri.toString())).toBe(true);
    expect(m.diskStamp(model as never)).toEqual(stamp(2, 2));
    // The next save writes the rest.
    expect(await m.saveWorking(model as never, async () => stamp(3, 3))).toBe('more');
    expect(m.isDirty(model.uri.toString())).toBe(false);
  });

  it('writes nothing of a clean file; one that wrote nothing says saveFailed and stays dirty, at the old stamp', async () => {
    const saveFailed = vi.fn();
    buffers.onBuffer({ saving: vi.fn(), saved: vi.fn(), saveFailed, discarded: vi.fn() });
    const model = working('p');
    const write = vi.fn(async () => null);
    expect(await m.saveWorking(model as never, write)).toBeNull();
    expect(write).not.toHaveBeenCalled();

    model.edit('mine');
    expect(await m.saveWorking(model as never, write, stamp(5, 5))).toBeNull();
    expect(write).toHaveBeenCalledWith('mine', stamp(5, 5));
    expect(saveFailed).toHaveBeenCalledTimes(1);
    expect(m.isDirty(model.uri.toString())).toBe(true);
    expect(m.diskStamp(model as never)).toEqual(stamp());
  });
});

describe('models: the working-model feed (language servers)', () => {
  it('reports open and close of working files, and already-open ones on subscribe', async () => {
    const early = working('p', '/w/a.ts');
    const listener = { opened: vi.fn(), closed: vi.fn() };
    const off = m.onWorkingModel(listener);
    expect(listener.opened).toHaveBeenCalledWith(early);
    const b = working('p', '/w/b.ts');
    expect(listener.opened).toHaveBeenCalledWith(b);
    working('p2', '/w/b.ts');
    expect(listener.opened).toHaveBeenCalledTimes(2);
    m.release('p', b as never);
    m.release('p2', b as never);
    await tick();
    expect(listener.closed).toHaveBeenCalledWith(b);
    off();
    working('p', '/w/c.ts');
    expect(listener.opened).toHaveBeenCalledTimes(2);
  });
});

describe('models: a working file as a path in a folder', () => {
  it('names the file inside the folder with forward slashes, and nothing outside it', () => {
    expect(m.workingPathIn('/w', m.workingUri('/w/src/a b.ts'))).toBe('src/a b.ts');
    expect(m.workingPathIn('/w/', m.workingUri('/w/a.ts'))).toBe('a.ts');
    expect(m.workingPathIn('/w', m.workingUri('/w2/a.ts'))).toBeNull();
    expect(m.workingPathIn('/w/src', m.workingUri('/w/a.ts'))).toBeNull();
  });
});

describe("models: the buffer feed (what rides on a file's unsaved edits)", () => {
  const A = 'file:///w/a.ts';
  const follow = () => {
    const listener = { saving: vi.fn(), saved: vi.fn(), saveFailed: vi.fn(), discarded: vi.fn() };
    return { listener, off: buffers.onBuffer(listener) };
  };

  it('a save says saving as it begins and saved once written; a clean load of the file says nothing', async () => {
    const { listener } = follow();
    const model = working('p');
    model.edit('mine');
    const { write, land } = pendingWrite();
    const saved = m.saveWorking(model as never, write);
    expect(listener.saving.mock.calls).toEqual([[A]]);
    expect(listener.saved).not.toHaveBeenCalled();
    await land(stamp(2, 2));
    await saved;
    expect(listener.saved.mock.calls).toEqual([[A]]);
    working('p2', '/w/a.ts', 'written by an agent');
    expect(listener.discarded).not.toHaveBeenCalled();
  });

  it('a save that lands after its file was closed still says saved, after the close said discarded; one that wrote nothing says so', async () => {
    const { listener } = follow();
    const model = working('p');
    model.edit('mine');
    const { write, land } = pendingWrite();
    const saved = m.saveWorking(model as never, write);
    m.release('p', model as never);
    await tick();
    expect(listener.discarded.mock.calls).toEqual([[A]]);
    expect(listener.saved).not.toHaveBeenCalled();

    // The file open again, as the disk has it: the old model's save is not its own.
    const again = working('p', '/w/a.ts', 'disk');
    again.edit('more');
    await land(stamp(2, 2));
    await saved;
    expect(listener.saved.mock.calls).toEqual([[A]]);
    expect(m.isDirty(A)).toBe(true);

    await m.saveWorking(again as never, async () => null);
    expect(listener.saveFailed.mock.calls).toEqual([[A]]);
  });

  it('a file closed while its save is written says discarded, also when undone back to the text on disk', async () => {
    const { listener } = follow();
    const model = working('p');
    model.edit('mine');
    const { write, land } = pendingWrite();
    const saved = m.saveWorking(model as never, write);
    model.undo('disk');
    expect(listener.discarded.mock.calls).toEqual([[A]]);
    m.release('p', model as never);
    await tick();
    expect(listener.discarded.mock.calls).toEqual([[A], [A]]);
    await land(stamp(2, 2));
    await saved;
    expect(listener.saved.mock.calls).toEqual([[A]]);

    // Once written, a clean close says nothing.
    const again = working('p', '/w/a.ts', 'mine');
    m.release('p', again as never);
    await tick();
    expect(listener.discarded).toHaveBeenCalledTimes(2);
  });

  it('one save of a file at a time: one that fails while the next is asked for ends before the next begins, so the next ends as its own', async () => {
    const heard: string[] = [];
    buffers.onBuffer({
      saving: () => void heard.push('saving'),
      saved: () => void heard.push('saved'),
      saveFailed: () => void heard.push('saveFailed'),
      discarded: () => void heard.push('discarded'),
    });
    const model = working('p');
    model.edit('first');
    const one = pendingWrite();
    const first = m.saveWorking(model as never, one.write);
    model.edit('second');
    const two = pendingWrite();
    const second = m.saveWorking(model as never, two.write);
    await one.land(null);
    await first;
    await two.land(stamp(2, 2));
    await second;
    // What rides on the buffer stages once per save: the failure takes back
    // only the first's.
    expect(heard).toEqual(['saving', 'saveFailed', 'saving', 'saved']);
    // The second read the buffer as it began, against the stamp the first left.
    expect(two.write.mock.calls).toEqual([['second', stamp()]]);
    expect(m.isDirty(model.uri.toString())).toBe(false);
  });

  it('unsaved edits given up say discarded: a reload from disk, an undo back to the save, a close', async () => {
    const { listener, off } = follow();
    const model = working('p');
    model.edit('mine');
    working('p', '/w/a.ts', 'disk', true);
    expect(listener.discarded.mock.calls).toEqual([[A]]);

    model.edit('again');
    model.undo('disk');
    expect(listener.discarded).toHaveBeenCalledTimes(2);

    model.edit('closing');
    m.release('p', model as never);
    await tick();
    expect(listener.discarded).toHaveBeenCalledTimes(3);
    expect(listener.saved).not.toHaveBeenCalled();

    off();
    working('p').edit('x');
    working('p', '/w/a.ts', 'disk', true);
    expect(listener.discarded).toHaveBeenCalledTimes(3);
  });
});
