// @vitest-environment happy-dom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Column, ColumnHandle, Columns } from '../columns';

/*
 * The row in a caller that takes every width it is asked for, as it is: the
 * handles' keys, drags and ARIA values. The widths' rules are the caller's.
 */

const ROW_PX = 1000;
const RAIL = 50;
const LEAST = 200;
const MOST = 400;

const asked = vi.fn<(id: string, what: number | string | boolean) => void>();

function Sidebar({ id, start }: { id: string; start: number }) {
  const [size, setSize] = useState(start);
  return {
    id,
    size,
    minSize: LEAST,
    maxSize: MOST,
    collapsed: size === RAIL,
    collapsedSize: RAIL,
    onSizeChange: (px: number) => {
      asked(id, px);
      setSize(px);
    },
    onSizeCommit: () => asked(id, 'commit'),
    onSizeCancel: () => asked(id, 'cancel'),
    onCollapsedChange: (collapsed: boolean) => asked(id, collapsed),
    onReset: () => asked(id, 'reset'),
  };
}

function Row({ right = true, start = 300 }: { right?: boolean; start?: number }) {
  const before = Sidebar({ id: 'before', start });
  const after = Sidebar({ id: 'after', start });
  return (
    <Columns>
      <Column {...before} />
      <ColumnHandle column="before" />
      <Column id="fill" />
      {right && <ColumnHandle column="after" />}
      {right && <Column {...after} />}
    </Columns>
  );
}

const handle = (id: string) =>
  screen.getAllByRole('separator').find((el) => el.getAttribute('aria-controls') === id)!;
const calls = () => asked.mock.calls.splice(0);
const pointer = (type: string, clientX: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX,
    ...init,
  });

beforeEach(() => {
  asked.mockClear();
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(ROW_PX);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the tracks', () => {
  it('are the widths given, the column with none taking the rest', () => {
    render(<Row />);
    const row = document.querySelector<HTMLElement>('[data-slot=columns]')!;
    expect(row.style.getPropertyValue('--columns')).toBe('300px 0px minmax(0,1fr) 0px 300px');
  });

  it('are found by id, as a resizable panel is', () => {
    render(<Row />);
    for (const id of ['before', 'fill', 'after']) {
      expect(screen.getByTestId(id)).toBe(document.getElementById(id));
    }
  });
});

describe("a handle's value", () => {
  it('is the width of the column it sizes, from its rail to its widest', () => {
    render(<Row />);
    for (const id of ['before', 'after']) {
      const el = handle(id);
      expect(el.getAttribute('aria-orientation')).toBe('vertical');
      expect(['now', 'min', 'max'].map((v) => el.getAttribute(`aria-value${v}`))).toEqual([
        '300',
        String(RAIL),
        String(MOST),
      ]);
    }
  });
});

describe('a drag', () => {
  it.each([
    ['before', 40],
    ['after', -40],
  ])(
    'of the handle of the column %s the one that fills asks for the width under the pointer',
    (id, dx) => {
      render(<Row />);
      fireEvent(handle(id), pointer('pointerdown', 500));
      expect(handle(id).dataset.separator).toBe('active');
      fireEvent(document.body, pointer('pointermove', 500 + dx / 2));
      fireEvent(document.body, pointer('pointerup', 500 + dx));
      expect(calls()).toEqual([
        [id, 320],
        [id, 340],
        [id, 'commit'],
      ]);
      fireEvent(document.body, pointer('pointermove', 700));
      expect(calls()).toEqual([]);
      expect(handle(id).dataset.separator).not.toBe('active');
    },
  );

  it('asks for nothing on a press that moves nothing, and leaves the keyboard where it was', () => {
    render(<Row />);
    const press = pointer('pointerdown', 500);
    fireEvent(handle('before'), press);
    fireEvent(document.body, pointer('pointerup', 500));
    expect(calls()).toEqual([]);
    expect(press.defaultPrevented).toBe(true);
  });

  it('let go outside the page ends at the last width, the later hover asking for none', () => {
    render(<Row />);
    fireEvent(handle('before'), pointer('pointerdown', 500));
    fireEvent(document.body, pointer('pointermove', 510));
    fireEvent(document.body, pointer('pointermove', 700, { buttons: 0 }));
    expect(calls()).toEqual([
      ['before', 310],
      ['before', 'commit'],
    ]);
  });

  it.each([
    ['taken away', () => fireEvent(document.body, pointer('pointercancel', 0))],
    ['whose handle goes', () => cleanup()],
  ])('%s is cancelled', (_, take) => {
    render(<Row />);
    fireEvent(handle('before'), pointer('pointerdown', 500));
    fireEvent(document.body, pointer('pointermove', 510));
    calls();
    take();
    expect(calls()).toEqual([['before', 'cancel']]);
  });

  it('starts on no other button and follows no other pointer', () => {
    render(<Row />);
    fireEvent(handle('before'), pointer('pointerdown', 500, { button: 2 }));
    fireEvent(document.body, pointer('pointermove', 520));
    fireEvent(handle('before'), pointer('pointerdown', 500));
    fireEvent(document.body, pointer('pointermove', 520, { pointerId: 2 }));
    expect(calls()).toEqual([]);
  });
});

describe('keys', () => {
  const press = (id: string, key: string, init = {}) => {
    fireEvent.keyDown(handle(id), { key, ...init });
    return calls().map(([, what]) => what);
  };

  it('an arrow moves the handle its way by a twentieth of the row', () => {
    render(<Row />);
    expect(press('before', 'ArrowRight')).toEqual([350, 'commit']);
    expect(press('before', 'ArrowLeft')).toEqual([300, 'commit']);
    expect(press('after', 'ArrowRight')).toEqual([250, 'commit']);
    expect(press('after', 'ArrowLeft')).toEqual([300, 'commit']);
  });

  it('an arrow takes a column at its least to its rail, and one on its rail to its least', () => {
    render(<Row start={LEAST} />);
    expect(press('before', 'ArrowLeft')).toEqual([RAIL, 'commit']);
    expect(press('before', 'ArrowLeft')).toEqual([]);
    expect(press('before', 'ArrowRight')).toEqual([LEAST, 'commit']);
  });

  it('Home takes the handle as far left as it goes, End as far right', () => {
    render(<Row />);
    expect(press('before', 'Home')).toEqual([RAIL, 'commit']);
    expect(press('before', 'End')).toEqual([MOST, 'commit']);
    expect(press('after', 'Home')).toEqual([MOST, 'commit']);
    expect(press('after', 'End')).toEqual([RAIL, 'commit']);
  });

  it('Enter collapses an open column and opens a collapsed one', () => {
    render(<Row />);
    expect(press('after', 'Enter')).toEqual([true]);
    press('after', 'End');
    expect(press('after', 'Enter')).toEqual([false]);
  });

  it('F6 and ⇧F6 go round the handles', () => {
    render(<Row />);
    handle('before').focus();
    for (const shiftKey of [false, true]) {
      press('before', 'F6', { shiftKey });
      expect(document.activeElement).toBe(handle('after'));
      press('after', 'F6', { shiftKey });
      expect(document.activeElement).toBe(handle('before'));
    }
  });

  it('leaves every other key alone', () => {
    render(<Row />);
    expect(fireEvent.keyDown(handle('before'), { key: 'a' })).toBe(true);
    expect(fireEvent.keyDown(handle('before'), { key: 'ArrowRight' })).toBe(false);
  });
});

it('a double-click asks for the default width', () => {
  render(<Row right={false} />);
  fireEvent.doubleClick(handle('before'));
  expect(calls()).toEqual([['before', 'reset']]);
});
