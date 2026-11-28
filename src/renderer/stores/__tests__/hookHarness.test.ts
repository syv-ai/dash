import { describe, expect, it } from 'vitest';
import { fakeReact, renderHook } from './helpers/hookHarness';

const { useState, useEffect, useRef, useMemo } = fakeReact;

describe('hookHarness (the hook runtime the effect tests stand on)', () => {
  it('runs effects after the render, in order, and again only when a dep changes', () => {
    const log: string[] = [];
    const h = renderHook(
      (p: { a: number; b: number }) => {
        log.push('render');
        useEffect(() => {
          log.push(`a=${p.a}`);
          return () => log.push(`~a=${p.a}`);
        }, [p.a]);
        useEffect(() => {
          log.push(`b=${p.b}`);
        }, [p.b]);
      },
      { a: 1, b: 1 },
    );
    h.rerender({ a: 1, b: 2 });
    h.rerender({ a: 2, b: 2 });
    h.unmount();
    expect(log).toEqual(['render', 'a=1', 'b=1', 'render', 'b=2', 'render', '~a=1', 'a=2', '~a=2']);
  });

  it("runs every changed effect's cleanup before any of their creates, as React does", () => {
    const log: string[] = [];
    const h = renderHook(
      (p: { id: string }) => {
        useEffect(() => {
          log.push(`watch ${p.id}`);
          return () => log.push(`unwatch ${p.id}`);
        }, [p.id]);
        useEffect(() => {
          log.push(`list ${p.id}`);
          return () => log.push(`unlist ${p.id}`);
        }, [p.id]);
      },
      { id: 'a' },
    );
    log.length = 0;
    h.rerender({ id: 'b' });
    expect(log).toEqual(['unwatch a', 'unlist a', 'watch b', 'list b']);
  });

  it('an effect without deps runs on every render', () => {
    let runs = 0;
    const h = renderHook(() => useEffect(() => void runs++));
    h.rerender();
    expect(runs).toBe(2);
  });

  it('a setState in an effect re-renders once the effects have run', () => {
    const h = renderHook(() => {
      const [n, setN] = useState(0);
      useEffect(() => setN(5), []);
      return n;
    });
    expect(h.result).toBe(5);
  });

  it('a setState after an await re-renders at once; an equal value does not', async () => {
    let renders = 0;
    let set!: (n: number) => void;
    const h = renderHook(() => {
      renders++;
      const [n, setN] = useState(0);
      set = setN;
      return n;
    });
    await Promise.resolve();
    set(3);
    expect(h.result).toBe(3);
    set(3);
    expect(renders).toBe(2);
  });

  it('refs and memos keep their value across renders', () => {
    const h = renderHook(
      (p: { k: number }) => {
        const ref = useRef({ id: Math.random() });
        const memo = useMemo(() => ({ k: p.k }), [p.k]);
        return { ref: ref.current, memo };
      },
      { k: 1 },
    );
    const first = h.result;
    h.rerender({ k: 1 });
    expect(h.result.ref).toBe(first.ref);
    expect(h.result.memo).toBe(first.memo);
    h.rerender({ k: 2 });
    expect(h.result.memo).not.toBe(first.memo);
  });

  it('a setState after unmount is ignored', () => {
    let set!: (n: number) => void;
    const h = renderHook(() => {
      const [n, setN] = useState(0);
      set = setN;
      return n;
    });
    h.unmount();
    set(1);
    expect(h.result).toBe(0);
  });
});
