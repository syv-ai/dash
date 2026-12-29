import { app } from 'electron';
import { caught } from '@shared/caught';
import { mainSettingDefaults, type MainSettings } from '@shared/mainSettings';
import { mainSettingSchemas } from '@shared/schemas/mainSettings';
import { changeTaskEnv, databaseService, decodeTaskEnv, sealTaskEnv } from '@main/db';
import { broadcast } from '@main/utils/broadcast';
import { keychainAvailable, secretsWritable } from '@main/utils/keychain';
import { realData } from '@main/utils/realData';

type Key = keyof MainSettings;
type Env = MainSettings['customClaudeEnvVars'];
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
  /** `app_settings` as this run has it. */
  private rows = new Map<string, string>();
  /** The move, where it couldn't be stored: goes with the next change that can. */
  private unstored: Readonly<Record<string, string>> = {};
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
    this.rows = this.db.getAppSettings();
    this.seal();
    this.load();
    if (this.rows.has(ADOPTED)) this.tellAll();
  }

  read(): MainSettings {
    return this.values;
  }

  /** The env vars that are stored, but that this build can't decrypt (another keychain's). */
  unreadableEnvVars(): readonly string[] {
    const vars = this.values.customClaudeEnvVars;
    return Object.keys(vars).filter((name) => vars[name] === null);
  }

  /** Throws, with nothing stored, where one can't be. */
  change(patch: Partial<MainSettings>): void {
    const saved = this.rows.get('customClaudeEnvVars') ?? null;
    this.store(rowsOf(patch, (env) => changeTaskEnv(saved, env)));
    this.values = {
      ...this.values,
      ...patch,
      // One it keeps is what it was, read or not.
      ...(patch.customClaudeEnvVars && { customClaudeEnvVars: this.env() }),
    };
    for (const key of keysOf(patch)) this.tell(key, { isChange: true });
    broadcast('settings:values', this.values);
  }

  /**
   * Take over what a window kept, the first time one is asked, over whatever main
   * has by then: that was set without them. All of it and the mark go in one write,
   * and the window's copies stay as they are, for an older Dash to go on with. Where
   * it can't be stored, or the window can't read it (null), main goes on with what
   * there is, and the next start asks again.
   *
   * Never on the installed app's data in a dev run, whose page is another origin
   * and has none of the person's. Nor is a dev page with none taken as an answer:
   * another port's may have them.
   */
  adopt(raw: Partial<Record<Key, unknown>> | null): MainSettings {
    if (this.isKnown) return this.values;
    if (raw && realData() === 'off') this.takeOver(validOf(raw));
    this.tellAll();
    return this.values;
  }

  private takeOver(kept: Partial<MainSettings>): void {
    const isAnswer = app.isPackaged || Object.keys(kept).length > 0;
    const rows = { ...rowsOf(kept, sealedIfPossible), ...(isAnswer && { [ADOPTED]: 'true' }) };
    try {
      this.store(rows);
    } catch (err) {
      caught('settings.adopt', err, 'they hold for this run, and the next start asks again');
      this.unstored = rows;
      this.hold(rows);
    }
    this.load();
  }

  /**
   * Not in a dev run on the installed app's data: there a change holds for the run.
   * Throws, with nothing held, where it can't be stored.
   */
  private store(rows: Readonly<Record<string, string>>): void {
    if (realData() === 'off') this.db.setAppSettings({ ...this.unstored, ...rows });
    this.unstored = {};
    this.hold(rows);
  }

  private hold(rows: Readonly<Record<string, string>>): void {
    for (const [key, value] of Object.entries(rows)) this.rows.set(key, value);
  }

  private load(): void {
    const stored: Partial<Record<Key, unknown>> = {};
    for (const key of KEYS) {
      const row = this.rows.get(key);
      if (row === undefined || key === 'customClaudeEnvVars') continue;
      try {
        stored[key] = JSON.parse(row);
      } catch (err) {
        caught('settings.parse', err, `${key} is at its default`);
      }
    }
    this.values = {
      ...mainSettingDefaults(process.platform === 'darwin'),
      ...validOf(stored),
      customClaudeEnvVars: this.env(),
    };
  }

  /** The stored env vars, null for each that can't be read. */
  private env(): Env {
    const { env, unreadable } = decodeTaskEnv(this.rows.get('customClaudeEnvVars') ?? null);
    return { ...env, ...Object.fromEntries(unreadable.map((name) => [name, null])) };
  }

  /** Encrypt the env vars that were stored plain, once there is a keychain. */
  private seal(): void {
    const env = this.rows.get('customClaudeEnvVars');
    if (!env || !secretsWritable() || !keychainAvailable()) return;
    try {
      const sealed = sealTaskEnv(env);
      if (sealed !== null) this.store({ customClaudeEnvVars: sealed });
    } catch (err) {
      caught('settings.seal', err, 'the environment variables wait for the keychain');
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
    return changeTaskEnv(null, env);
  } catch (err) {
    caught('settings.seal', err, 'the environment variables wait for the keychain');
    return JSON.stringify(env);
  }
}

export const settingsService = new SettingsService();
