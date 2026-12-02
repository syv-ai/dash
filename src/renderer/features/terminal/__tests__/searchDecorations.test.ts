import { describe, expect, it } from 'vitest';
import { contrast, searchDecorations } from '../searchDecorations';
import { resolveTheme } from '../engine/terminalThemes';

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
const FOCUS = '#3b82f6';

describe('searchDecorations', () => {
  it.each([
    ['default', true],
    ['default', false],
    ['solarized-light', true],
    ['solarized-dark', false],
    ['github-dark', false],
  ] as const)('marks matches in %s (app dark: %s) above its selection, on its own ground', (id, dark) => {
    const theme = resolveTheme(id, dark);
    const d = searchDecorations(theme, FOCUS);
    const bg = rgb(theme.background!);
    const match = contrast(rgb(d.matchBackground!), bg);
    expect(match).toBeGreaterThanOrEqual(1.7);
    expect(match).toBeGreaterThanOrEqual(contrast(rgb(theme.selectionBackground!), bg));
    // The text on a match loses no more contrast than the match gains.
    const fg = rgb(theme.foreground!);
    expect(contrast(rgb(d.matchBackground!), fg)).toBeGreaterThan(contrast(bg, fg) / match - 0.05);
    expect(d.matchBackground).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("follows the terminal's theme, not the app's: Solarized light in a dark app stays light", () => {
    const d = searchDecorations(resolveTheme('solarized-light', true), FOCUS);
    expect(contrast(rgb(d.matchBackground!), [0, 0, 0])).toBeGreaterThan(8);
  });

  it('rings the current match in the focus colour', () => {
    const d = searchDecorations(resolveTheme('default', true), FOCUS);
    expect(d.activeMatchBorder).toBe(FOCUS);
    expect(d.activeMatchColorOverviewRuler).toBe(FOCUS);
  });

  it('lays a translucent selection over the background before measuring it', () => {
    const d = searchDecorations(
      { background: '#000000', foreground: '#ffffff', selectionBackground: '#ffffff80' },
      FOCUS,
    );
    expect(d.matchBackground).toBe('#808080');
  });
});
