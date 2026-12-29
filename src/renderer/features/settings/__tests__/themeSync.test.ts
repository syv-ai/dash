import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useSettings } from '@renderer/state/settings';

const registry = vi.hoisted(() => ({
  setAllTerminalThemes: vi.fn(),
  setAllTerminalFonts: vi.fn(),
}));
vi.mock('@renderer/features/terminal/browser', () => ({ sessionRegistry: registry }));
vi.mock('@renderer/features/terminal', () => ({
  resolveTerminalFontValue: (id: string) => `font:${id}`,
}));

const { syncTheme } = await import('../themeSync');

let classes: Set<string>;
let props: Record<string, string>;
let pushSettings: ReturnType<typeof vi.fn>;
let media: { matches: boolean; listeners: Set<() => void> };
const initial = useSettings.getState();

beforeEach(() => {
  useSettings.setState(initial, true);
  registry.setAllTerminalThemes.mockClear();
  registry.setAllTerminalFonts.mockClear();
  classes = new Set();
  props = {};
  pushSettings = vi.fn();
  media = { matches: false, listeners: new Set() };
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)),
      },
      style: { setProperty: (name: string, value: string) => void (props[name] = value) },
    },
  });
  vi.stubGlobal('window', {
    electronAPI: withChannels({ 'settings:push': pushSettings }),
    matchMedia: () => ({
      get matches() {
        return media.matches;
      },
      addEventListener: (_: string, l: () => void) => media.listeners.add(l),
      removeEventListener: (_: string, l: () => void) => media.listeners.delete(l),
    }),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('syncTheme', () => {
  it('shows the stored look at once', () => {
    useSettings.getState().setTheme('dark');
    const stop = syncTheme();
    expect([...classes]).toEqual(['dark']);
    expect(pushSettings.mock.calls).toEqual([[{ isDark: true }], [{ themeSource: 'dark' }]]);
    expect(props['--terminal-font']).toBe(`font:${useSettings.getState().terminalFontFamily}`);
    stop();
  });

  it('theme change sets the html class and tells the terminal registry', () => {
    useSettings.getState().setTheme('light');
    const stop = syncTheme();
    useSettings.getState().setTheme('dark');
    expect([...classes]).toEqual(['dark']);
    expect(registry.setAllTerminalThemes).toHaveBeenLastCalledWith(
      useSettings.getState().terminalTheme,
      true,
    );
    expect(pushSettings.mock.calls.slice(-2)).toEqual([
      [{ isDark: true }],
      [{ themeSource: 'dark' }],
    ]);
    stop();
  });

  it('under System it follows the OS live', () => {
    useSettings.getState().setTheme('system');
    const stop = syncTheme();
    expect(classes.has('light')).toBe(true);
    media.matches = true;
    for (const l of media.listeners) l();
    expect(classes.has('dark')).toBe(true);
    stop();
    expect(media.listeners.size).toBe(0);
  });

  it('a font change reaches every terminal; an unrelated setting changes nothing', () => {
    const stop = syncTheme();
    const themes = registry.setAllTerminalThemes.mock.calls.length;
    useSettings.getState().setTerminalFontFamily('menlo');
    expect(registry.setAllTerminalFonts).toHaveBeenLastCalledWith('font:menlo');
    useSettings.getState().setShowTaskTokens(false);
    expect(registry.setAllTerminalThemes).toHaveBeenCalledTimes(themes);
    stop();
  });

  it('pushes isDark to main only when it changes', () => {
    useSettings.getState().setTheme('light');
    const stop = syncTheme();
    useSettings.getState().setTerminalTheme('dracula');
    useSettings.getState().setTheme('light');
    const darkPushed = () =>
      pushSettings.mock.calls.flatMap(([look]) => ('isDark' in look ? [look.isDark] : []));
    expect(darkPushed()).toEqual([false]);
    useSettings.getState().setTheme('dark');
    expect(darkPushed()).toEqual([false, true]);
    stop();
  });

  it('teardown stops following', () => {
    useSettings.getState().setTheme('light');
    syncTheme()();
    useSettings.getState().setTheme('dark');
    expect(classes.has('dark')).toBe(false);
  });
});
