import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mainSettingDefaults, type MainSettings } from '@shared/mainSettings';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { linkMainSettings } from '../mainSettings';

const toastFailure = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform/toast', () => ({ toast: { failure: toastFailure } }));

const DEFAULTS = mainSettingDefaults(false);

let shown: MainSettings;
let shows: Partial<MainSettings>[];
let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
/** Answers `settings:change`, oldest first. */
let answers: Array<(response: object) => void>;

const link = () =>
  linkMainSettings(
    () => shown,
    (settings) => {
      shows.push(settings);
      shown = { ...shown, ...settings };
    },
  );
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  toastFailure.mockClear();
  shown = DEFAULTS;
  shows = [];
  answers = [];
  api = makeElectronApiMock({
    'settings:change': vi.fn(() => new Promise((resolve) => answers.push(resolve))),
  }) as typeof api;
  installWindow(api);
});
afterEach(() => resetWindow());

describe('a setting main keeps', () => {
  it('shows a change at once, asks main for that one, and stays through main’s word of it', async () => {
    const settings = link();
    settings.change('syncShellEnv', true);
    expect(shown.syncShellEnv).toBe(true);
    expect(api['settings:change']).toHaveBeenCalledExactlyOnceWith({ syncShellEnv: true });
    settings.receive({ ...DEFAULTS, syncShellEnv: true });
    answers[0]!({ success: true });
    await settle();
    expect(shows).toEqual([{ syncShellEnv: true }]);
  });

  it('never goes back to an older value while a newer change is on its way', async () => {
    const settings = link();
    settings.change('commitAttribution', 'a');
    settings.change('commitAttribution', 'ab');
    settings.receive({ ...DEFAULTS, commitAttribution: 'a' });
    answers[0]!({ success: true });
    await settle();
    expect(shown.commitAttribution).toBe('ab');
    settings.receive({ ...DEFAULTS, commitAttribution: 'ab' });
    answers[1]!({ success: true });
    await settle();
    expect(shows).toEqual([{ commitAttribution: 'a' }, { commitAttribution: 'ab' }]);
  });

  it('follows another window’s change, and keeps the reference of what is as it was', () => {
    const settings = link();
    const { links } = shown;
    settings.receive({ ...structuredClone(DEFAULTS), showConversation: true });
    expect(shows).toEqual([{ showConversation: true }]);
    expect(shown.links).toBe(links);
  });

  it('is main’s again, and says so, where main refuses the change', async () => {
    const settings = link();
    settings.change('customClaudeEnvVars', { A: '1' });
    answers[0]!({ success: false, error: 'not here', code: 'VALIDATION' });
    await settle();
    expect(shown.customClaudeEnvVars).toEqual({});
    expect(toastFailure).toHaveBeenCalledWith(
      'The setting was not changed',
      expect.objectContaining({ message: 'not here' }),
    );
  });

  it('asks for nothing where the value is what it was', () => {
    link().change('customClaudeEnvVars', {});
    expect(api['settings:change']).not.toHaveBeenCalled();
  });

  it('is main’s as the page starts, and the default where main can’t say', async () => {
    api['settings:adopt'] = vi.fn(async () => ({
      success: true,
      data: { ...DEFAULTS, showConversation: true },
    }));
    await link().load();
    expect(shown.showConversation).toBe(true);

    shown = DEFAULTS;
    api['settings:adopt'] = vi.fn(async () => ({ success: false, error: 'no', code: 'INTERNAL' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await link().load();
    expect(shown).toBe(DEFAULTS);
  });
});
