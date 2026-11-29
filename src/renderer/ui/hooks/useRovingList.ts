import type * as React from 'react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { tabStopKey, treeKey } from '@renderer/lib';

/**
 * A flat list's roving focus, `lib/treeNav`'s model as `Tree` uses it: one
 * Tab stop (the item last focused while it is shown, else the selected one,
 * else the first), the arrow keys and Home/End move the focus along the
 * items. An item takes `ref(key)`, `data-key={key}`, a tabIndex of 0 when it
 * is `tabStop` (else -1) and calls `focused(key)` on focus; the list takes
 * `onKeyDown`. If the focused item goes (its row removed under it), the focus
 * would fall to the page, where the arrows reach nothing: it moves to the
 * Tab stop instead.
 */
export function useRovingList(keys: readonly string[], selectedIndex: number) {
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const nodes = useMemo(() => keys.map((key) => ({ key, depth: 0, focusable: true })), [keys]);
  const tabStop = tabStopKey(nodes, focusKey, selectedIndex);

  useLayoutEffect(() => {
    if (focusKey === null || keys.includes(focusKey)) return;
    if (document.activeElement !== document.body || !tabStop) return;
    els.current.get(tabStop)?.focus();
  }, [keys, focusKey, tabStop]);

  return {
    tabStop,
    ref: (key: string) => (el: HTMLElement | null) => {
      if (el) els.current.set(key, el);
      else els.current.delete(key);
    },
    focused: (key: string) => setFocusKey(key),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const index = keys.indexOf((e.target as HTMLElement).dataset.key ?? '');
      const action = index < 0 ? null : treeKey(nodes, index, e.key);
      if (!action || !('focus' in action)) return;
      e.preventDefault();
      els.current.get(keys[action.focus]!)?.focus();
    },
  };
}
