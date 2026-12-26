import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDiffEditor, fakeMonaco } from '../../__tests__/helpers/fakeEditor';
import { EditorController, type EditorExtension } from '../EditorController';
import { shownRevision } from '../../types';
import { bufferExtension, saveActionExtension } from '../extensions/buffer';
import { contextClickExtension } from '../extensions/contextClick';
import { cursorBlinkExtension } from '../extensions/cursorBlink';
import { railExtension } from '../extensions/rail';
import { revealRangeExtension } from '../extensions/revealRange';

/*
 * The pane's smaller extensions, each alone on a recording widget (the
 * models, shown lines and blame's hover are pinned in `paneBinding.test.ts`;
 * blame's ref is here).
 */

function bound<C>(extension: EditorExtension<C>, ctx: C) {
  const widget = new FakeDiffEditor();
  const controller = new EditorController<C>([extension]);
  controller.bind(widget.asMonaco, fakeMonaco);
  controller.update(ctx);
  return { widget, controller };
}

describe('a range asked for from outside', () => {
  const range = { startLineNumber: 4, startColumn: 1, endLineNumber: 4, endColumn: 9 };

  it('is centred, selected and focused once the file is on screen, then reported done', () => {
    const onRevealed = vi.fn();
    const ask = { reveal: { range, nonce: 7 }, onRevealed };
    const { widget, controller } = bound(revealRangeExtension(), { ...ask, ready: false });
    expect(widget.modified.calls).toEqual([]);
    controller.update({ ...ask, ready: true });
    expect(widget.modified.calls).toEqual([
      ['revealRangeInCenter', range],
      ['setSelection', range],
      ['focus'],
    ]);
    expect(onRevealed).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('is not revealed again by a later render that still carries it', () => {
    const onRevealed = vi.fn();
    const ask = { reveal: { range, nonce: 7 }, onRevealed, ready: true };
    const { widget, controller } = bound(revealRangeExtension(), ask);
    controller.update({ ...ask });
    expect(widget.modified.calls).toHaveLength(3);
    expect(onRevealed).toHaveBeenCalledTimes(1);
  });
});

describe('the review rail’s geometry', () => {
  it('follows the editor’s box, its content’s height and the diff’s changes', () => {
    const rail = railExtension();
    const { widget } = bound(rail, {});
    expect(rail.geometry.get()).toEqual({ height: 400, contentHeight: 1800, lineChanges: [] });

    widget.modified.scrollHeight = 2000;
    widget.modified.fire('contentSizeChange');
    expect(rail.geometry.get()?.contentHeight).toBe(2000);

    const changes = [{ modifiedStartLineNumber: 3 }];
    widget.lineChanges = changes;
    widget.fire('updateDiff');
    expect(rail.geometry.get()?.lineChanges).toBe(changes);
  });

  it('tells nobody of an event that moved nothing', () => {
    const rail = railExtension();
    const { widget } = bound(rail, {});
    const heard = vi.fn();
    rail.geometry.subscribe(heard);
    widget.modified.fire('layoutChange');
    expect(heard).not.toHaveBeenCalled();
  });

  it('is gone with the widget, and leaves no listener', () => {
    const rail = railExtension();
    const { widget, controller } = bound(rail, {});
    controller.dispose();
    expect(rail.geometry.get()).toBeNull();
    expect(widget.ledger.live).toBe(0);
  });
});

describe('the latest right-click', () => {
  const press = (button: number, lineNumber: number) => ({
    event: { browserEvent: { button, ctrlKey: false } },
    target: { position: { lineNumber } },
  });

  it('is remembered with its side and line, and handed out once', () => {
    const click = contextClickExtension();
    const { widget } = bound(click, {});
    widget.original.fire('mouseDown', press(2, 12));
    expect(click.take()).toEqual({ side: 'original', line: 12 });
    expect(click.take()).toBeNull();
  });

  it('is not a primary press', () => {
    const click = contextClickExtension();
    const { widget } = bound(click, {});
    widget.modified.fire('mouseDown', press(0, 3));
    expect(click.take()).toBeNull();
  });
});

describe('the buffer on screen', () => {
  it('is mirrored through model swaps and edits', () => {
    const buffer = bufferExtension();
    const { widget } = bound(buffer, {});
    let text = 'one';
    const model = { uri: { toString: () => 'file:///w/a.ts' }, getValue: () => text };
    widget.setModel({ original: model, modified: model });
    expect(buffer.text.get()).toBe('one');
    text = 'two';
    widget.modified.fire('changeModelContent');
    expect(buffer.text.get()).toBe('two');
  });
});

describe('⌘S', () => {
  it('runs the save of the pane’s latest render', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { widget, controller } = bound(saveActionExtension(), { onSave: first });
    controller.update({ onSave: latest });
    widget.modified.actions.find((a) => a.id === 'dash.save')?.run();
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
  });
});

describe('shownRevision', () => {
  it('blames the working file (null ref) for a working view', () => {
    expect(shownRevision({ kind: 'working', ref: 'HEAD' })).toBeNull();
    expect(shownRevision({ kind: 'working', ref: 'index' })).toBeNull();
  });

  it('blames at the commit hash for a commit view', () => {
    expect(shownRevision({ kind: 'commit', hash: 'abc1234' })).toBe('abc1234');
  });

  it("blames a PR view at its head, or the working file when it's live", () => {
    const pr = { kind: 'pr', provider: 'github', number: 1, base: 'b', head: 'h' } as const;
    expect(shownRevision(pr)).toBe('h');
    expect(shownRevision({ ...pr, live: true })).toBeNull();
  });
});

describe('the cursor', () => {
  beforeEach(() => vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) }));
  afterEach(() => vi.unstubAllGlobals());

  it("holds still until focused, blinks a while after a focus or the person's own move (not code's), then holds still", () => {
    vi.useFakeTimers();
    try {
      const after = (ms: number, fn: () => void) => {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      };
      const { widget } = bound(cursorBlinkExtension(after), {});
      expect(widget.modified.options).toEqual([{ cursorBlinking: 'solid' }]);
      widget.modified.fire('focusEditorText');
      expect(widget.modified.options.at(-1)).toEqual({ cursorBlinking: 'blink' });
      vi.advanceTimersByTime(9_000);
      widget.modified.fire('changeCursorPosition', { source: 'api' });
      vi.advanceTimersByTime(1_000);
      expect(widget.modified.options.at(-1)).toEqual({ cursorBlinking: 'solid' });
      widget.modified.fire('focusEditorText');
      vi.advanceTimersByTime(9_000);
      widget.modified.fire('changeCursorPosition', { source: 'keyboard' });
      vi.advanceTimersByTime(9_000);
      expect(widget.modified.options.at(-1)).toEqual({ cursorBlinking: 'blink' });
      vi.advanceTimersByTime(1_000);
      expect(widget.modified.options.at(-1)).toEqual({ cursorBlinking: 'solid' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves no listener once the widget goes', () => {
    const { widget, controller } = bound(cursorBlinkExtension(), {});
    controller.dispose();
    expect(widget.modified.listeners('focusEditorText')).toBe(0);
    expect(widget.original.listeners('changeCursorPosition')).toBe(0);
  });
});
