import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * A control's tooltip reads its chord from the registry (`useChordKeys`), so a
 * rebinding moves it and each OS shows its own; a key written into a title
 * goes stale on both counts.
 */

const FEATURES = join(__dirname, '../../../features');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** A title or a tooltip's shortcut, up to the line's end, holding a written key. */
const WRITTEN_KEY = /\b(title|shortcut)\s*[=:][^\n]*([⌘⌥⌃]|Ctrl\+)/;

describe('tooltips under features/', () => {
  it('write no chord by hand', () => {
    const found = sources(FEATURES).flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          WRITTEN_KEY.test(line) ? [`${relative(FEATURES, path)}:${i + 1}: ${line.trim()}`] : [],
        ),
    );
    expect(found).toEqual([]);
  });

  it('would catch one', () => {
    expect(WRITTEN_KEY.test(`title="Next thread (⌥F9)"`)).toBe(true);
    expect(WRITTEN_KEY.test(`tooltip={{ title: 'Find', shortcut: ['⌘', 'K'] }}`)).toBe(true);
    expect(WRITTEN_KEY.test(`title={\`Close (Ctrl+W)\`}`)).toBe(true);
    expect(WRITTEN_KEY.test(`title="Previous match (Shift+Enter)"`)).toBe(false);
  });
});
