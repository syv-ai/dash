import { useState } from 'react';
import { storage, type StorageKey } from '@renderer/platform';

/** An on/off preference stored as 'on' | 'off'; `fallback` when nothing is stored. */
function flag(name: string, fallback: boolean): StorageKey<boolean> {
  return {
    name,
    decode: (raw) => (fallback ? raw !== 'off' : raw === 'on'),
    encode: (on) => (on ? 'on' : 'off'),
  };
}

export const WORD_WRAP = flag('diffEditor.wordWrap', false);
/** Inline git blame defaults ON; only an explicit 'off' disables it. */
export const BLAME = flag('diffEditor.blame', true);
export const SIDE_BY_SIDE = flag('diffEditor.sideBySide', false);
/** Markdown files open rendered. */
export const RENDERED_MARKDOWN = flag('diffEditor.renderedMarkdown', false);

/** A stored on/off preference as a pane holds it: read once, written as it is set. */
export function useStoredFlag(key: StorageKey<boolean>): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => storage.get(key));
  return [
    on,
    (next) => {
      setOn(next);
      storage.set(key, next);
    },
  ];
}
