import { app } from 'electron';
import { caught } from '@shared/caught';
import { mainSettingDefaults, type MainSettings } from '@shared/mainSettings';
import { mainSettingSchemas } from '@shared/schemas/mainSettings';
import { databaseService, decodeTaskEnv, encodeTaskEnv, sealTaskEnv } from '@main/db';
import { broadcast } from '@main/utils/broadcast';
import { IpcError } from '@main/utils/errors';
import { keychainAvailable, secretsWritable } from '@main/utils/keychain';
import { realData } from '@main/utils/realData';

type Key = keyof MainSettings;
const KEYS = Object.keys(mainSettingSchemas) as Key[];

/** The row that says the settings windows kept before main did are in: from then on main's own count. */
const ADOPTED = 'adoptedFromWindow';

/** Hears each setting: all of them once they are known, then each that changes. `isChange`: the person set it now. */
export type SettingsListener = <K extends Key>(
  key: K,
  value: MainSettings[K],
  how: { isChange: boolean },
) => void;

/**
 * The settings main acts on, in `app_settings`: a row per setting the person set,
 * as JSON, the env vars' values sealed as a task's are. The rest are at their
 * defaults (`mainSettingDefaults`).
 *
 * Until 0.51 windows kept them. So on the first start since, main doesn't know them
 * until the first window has handed over what it kept (`adopt`), and until then tells
 * nobody anything: each reader stays as closed as it starts.
 */
export class SettingsService {
  private values = mainSettingDefaults(process.platform === 'darwin');
  private unreadable: string[] = [];
  private isKnown = false;
  private listener: SettingsListener = () => {};
  private onKnown: () => void = () => {};

  constructor(
    private readonly db: Pick<
      typeof databaseService,
      'getAppSettings' | 'setAppSettings'
    > = databaseService,
  ) {}

  /** After the database is open. `onKnown`: once `listener` has first heard them all, for what goes by several. */
  start(listener: SettingsListener, onKnown: () => void = () => {}): void {
    this.listener = listener;
    this.onKnown = onKnown;
    this.load();
    if (this.db.getAppSettings().has(ADOPTED)) this.tellAll();
  }

  read(): MainSettings {
    return this.values;
  }

  /** The env vars that are stored, but that this build can't decrypt (another keychain's). */
  unreadableEnvVars(): readonly string[] {
    return this.unreadable;
  }

  /** Throws, with nothing stored, where one can't be. */
  change(patch: Partial<MainSettings>): void {
    if (patch.customClaudeEnvVars && !secretsWritable()) {
      throw new IpcError(
        "A dev run on the installed app's data can't change environment variables. Change them in the installed Dash.",
        'VALIDATION',
      );
    }
    this.db.setAppSettings(rowsOf(patch, encodeTaskEnv));
    if (patch.customClaudeEnvVars) this.unreadable = [];
    this.values = { ...this.values, ...patch };
    for (const key of keysOf(patch)) this.tell(key, { isChange: true });
    broadcast('settings:values', this.values);
  }

  /**
   * Take over what a window kept, the first time one is asked, over whatever main
   * has by then: that was set without them. All of it and the mark go in one write,
   * and the window's copies stay as they are, for an older Dash to go on with.
   *
   * Never on the installed app's data in a dev run, whose page is another origin
   * and has none of the person's. Nor is a dev page with none taken as an answer:
   * another port's may have them.
   */
  adopt(raw: Partial<Record<Key, unknown>>): MainSettings {
    if (realData() === 'off' && !this.db.getAppSettings().has(ADOPTED)) {
      const kept = validOf(raw);
      const isAnswer = app.isPackaged || Object.keys(kept).length > 0;
      this.db.setAppSettings({
        ...rowsOf(kept, sealedIfPossible),
        ...(isAnswer && { [ADOPTED]: 'true' }),
      });
      this.load();
    }
    if (!this.isKnown) this.tellAll();
    return this.values;
  }

  private load(): void {
    const rows = this.db.getAppSettings();
    const { customClaudeEnvVars: env, ...plain } = Object.fromEntries(rows);
    const stored: Partial<Record<Key, unknown>> = {};
    for (const key of KEYS) {
      if (plain[key] === undefined) continue;
      try {
        stored[key] = JSON.parse(plain[key]);
      } catch (err) {
        caught('settings.parse', err, `${key} is at its default`);
      }
    }
    const decoded = decodeTaskEnv(this.sealed(env));
    this.unreadable = decoded.unreadable;
    this.values = {
      ...mainSettingDefaults(process.platform === 'darwin'),
      ...validOf(stored),
      customClaudeEnvVars: decoded.env,
    };
  }

  /** The stored env, its plain values encrypted, and stored so, once there is a keychain. */
  private sealed(env: string | undefined): string | null {
    if (!env || !secretsWritable() || !keychainAvailable()) return env ?? null;
    try {
      const next = sealTaskEnv(env);
      if (next !== null) this.db.setAppSettings({ customClaudeEnvVars: next });
      return next ?? env;
    } catch (err) {
      caught('settings.seal', err, 'the environment variables wait for the keychain');
      return env;
    }
  }

  private tellAll(): void {
    this.isKnown = true;
    for (const key of KEYS) this.tell(key, { isChange: false });
    this.onKnown();
  }

  private tell(key: Key, how: { isChange: boolean }): void {
    try {
      this.listener(key, this.values[key], how);
    } catch (err) {
      caught('settings.apply', err, `${key} was not applied`);
    }
  }
}

const keysOf = (patch: object): Key[] => KEYS.filter((key) => key in patch);

/** Those that are what their setting takes; one that isn't drops only itself. */
function validOf(raw: Partial<Record<Key, unknown>>): Partial<MainSettings> {
  const valid: Partial<Record<Key, unknown>> = {};
  for (const key of keysOf(raw)) {
    const parsed = mainSettingSchemas[key].safeParse(raw[key]);
    if (parsed.success) valid[key] = parsed.data;
    else caught('settings.validate', parsed.error, `${key} was left out`);
  }
  return valid as Partial<MainSettings>;
}

type Env = MainSettings['customClaudeEnvVars'];

function rowsOf(
  { customClaudeEnvVars: env, ...plain }: Partial<MainSettings>,
  encodeEnv: (env: Env) => string | null,
): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(plain).map(([key, v]) => [key, JSON.stringify(v)])),
    ...(env && { customClaudeEnvVars: encodeEnv(env) ?? '{}' }),
  };
}

/** Sealed, or as plain as the window had them where the keychain refuses: the next start seals them. */
function sealedIfPossible(env: Env): string | null {
  try {
    return encodeTaskEnv(env);
  } catch (err) {
    caught('settings.seal', err, 'the environment variables wait for the keychain');
    return JSON.stringify(env);
  }
}

export const settingsService = new SettingsService();
