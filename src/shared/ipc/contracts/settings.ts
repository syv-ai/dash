import { z } from 'zod';
import type { MainSettings, WindowLook } from '../../mainSettings';
import { mainSettingSchemas } from '../../schemas/mainSettings';
import { invoke, returns, send, type DomainContract } from './define';

export const settingsContract = {
  /** Change settings main keeps (`MainSettings`); every window hears of it (`settings:values`). */
  'settings:change': invoke([z.object(mainSettingSchemas).partial()], returns<void>()),
  /**
   * What this window kept of them before main did, taken over the first time (a
   * value that isn't one is left out), null where it can't read them; answers main's.
   */
  'settings:adopt': invoke(
    [z.object({ kept: z.custom<Partial<MainSettings>>((v) => typeof v === 'object').nullable() })],
    returns<MainSettings>(),
  ),
  /** How this window looks, as that changes. */
  'settings:push': send([
    z
      .object({ isDark: z.boolean(), themeSource: z.enum(['system', 'light', 'dark']) })
      .partial() satisfies z.ZodType<Partial<WindowLook>>,
  ]),
} satisfies DomainContract<'settings'>;
