import { app, safeStorage } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import type { AdoConnection, AdoTokenKept, AzureDevOpsConfig } from '@shared/types';
import { normalizeAdoProject } from '@shared/urls';

interface StoredAdoEntry {
  organizationUrl: string;
  project: string;
  encryptedPat: string;
  /** How `encryptedPat` was written; absent on entries from before it was recorded. */
  patStorage?: 'safeStorage';
}

interface StoredConfig {
  /** Keyed by project: a project's connection is only its own. */
  ado?: Record<string, StoredAdoEntry>;
}

const CONFIG_FILE = 'config.json';

/** A legacy entry's PAT as base64 of the token itself: printable ASCII, which a
 *  safeStorage blob (a `v10`/`v11` prefix, then ciphertext) never is. */
const PLAIN_PAT = /^[\x21-\x7e]+$/;

export class ConnectionConfigService {
  /** Connections saved where there is no keychain: kept for this run only, never written. */
  private static readonly session = new Map<string, AzureDevOpsConfig>();

  private static getConfigPath(): string {
    return path.join(app.getPath('userData'), CONFIG_FILE);
  }

  private static readConfig(): StoredConfig {
    try {
      const configPath = this.getConfigPath();
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      }
    } catch {
      // Corrupted config — return empty
    }
    return {};
  }

  private static writeConfig(config: StoredConfig): void {
    const configPath = this.getConfigPath();
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
  }

  /** Whether a PAT may go to disk: OS-backed encryption, not Linux's
   *  `basic_text` (Chromium's hardcoded key, obfuscation rather than protection). */
  private static keychainAvailable(): boolean {
    if (!safeStorage.isEncryptionAvailable()) return false;
    return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
  }

  /** The entry's PAT, or null when this build can't decrypt it (another
   *  build's or machine's keychain, D136, or no keychain here). */
  private static decryptPat(encryptedPat: string): string | null {
    if (!safeStorage.isEncryptionAvailable()) return null;
    try {
      return safeStorage.decryptString(Buffer.from(encryptedPat, 'base64'));
    } catch {
      return null;
    }
  }

  private static writeEntry(projectId: string, entry: StoredAdoEntry | null): void {
    const config = this.readConfig();
    if (entry) {
      config.ado = { ...config.ado, [projectId]: entry };
    } else if (config.ado?.[projectId]) {
      delete config.ado[projectId];
      if (Object.keys(config.ado).length === 0) delete config.ado;
    } else {
      return;
    }
    this.writeConfig(config);
  }

  /** Keeps `config` where this machine can: encrypted on disk, or in memory
   *  for this run (and off disk) without a keychain. */
  private static keep(
    projectId: string,
    config: AzureDevOpsConfig,
  ): Exclude<AdoTokenKept, 'unreadable'> {
    if (this.keychainAvailable()) {
      this.session.delete(projectId);
      this.writeEntry(projectId, {
        organizationUrl: config.organizationUrl,
        project: config.project,
        encryptedPat: safeStorage.encryptString(config.pat).toString('base64'),
        patStorage: 'safeStorage',
      });
      return 'keychain';
    }
    this.session.set(projectId, config);
    this.writeEntry(projectId, null);
    return 'session';
  }

  /** One-time sweep of an entry written before `patStorage` was recorded: its
   *  PAT was plain base64 (no keychain then) or a safeStorage blob. Either is
   *  kept again as a new save would be: marked, or moved into memory. */
  private static adoptLegacy(projectId: string, entry: StoredAdoEntry): AdoConnection {
    const base = {
      organizationUrl: entry.organizationUrl,
      project: normalizeAdoProject(entry.project),
    };
    const plain = Buffer.from(entry.encryptedPat, 'base64').toString('utf-8');
    const pat = PLAIN_PAT.test(plain) ? plain : this.decryptPat(entry.encryptedPat);
    if (pat == null) return { ...base, pat: '', tokenKept: 'unreadable' };
    const config = { ...base, pat };
    return { ...config, tokenKept: this.keep(projectId, config) };
  }

  /** The project's saved connection and where its PAT is kept, or null when it has none. */
  static getAdoConnection(projectId: string): AdoConnection | null {
    const kept = this.session.get(projectId);
    if (kept) return { ...kept, tokenKept: 'session' };

    const entry = this.readConfig().ado?.[projectId];
    if (!entry) return null;
    if (!entry.patStorage) return this.adoptLegacy(projectId, entry);

    const base = {
      organizationUrl: entry.organizationUrl,
      // Configs saved from a remote before it was decoded hold `AI%20og%20DT`.
      project: normalizeAdoProject(entry.project),
    };
    const pat = this.decryptPat(entry.encryptedPat);
    return pat == null
      ? { ...base, pat: '', tokenKept: 'unreadable' }
      : { ...base, pat, tokenKept: 'keychain' };
  }

  /** The project's ADO config, or null when it has none Dash can use (none
   *  saved, or a PAT it can't read). */
  static getAdoConfig(projectId: string): AzureDevOpsConfig | null {
    const connection = this.getAdoConnection(projectId);
    if (!connection || connection.tokenKept === 'unreadable') return null;
    const { organizationUrl, project, pat } = connection;
    return { organizationUrl, project, pat };
  }

  /** Saves the project's connection; says where its PAT is kept. */
  static saveAdoConfig(
    adoConfig: AzureDevOpsConfig,
    projectId: string,
  ): Exclude<AdoTokenKept, 'unreadable'> {
    return this.keep(projectId, {
      organizationUrl: adoConfig.organizationUrl,
      project: normalizeAdoProject(adoConfig.project),
      pat: adoConfig.pat,
    });
  }

  static removeAdoConfig(projectId: string): void {
    this.session.delete(projectId);
    this.writeEntry(projectId, null);
  }

  /** Whether the project has a connection Dash can use. */
  static isAdoConfigured(projectId: string): boolean {
    return this.getAdoConfig(projectId) != null;
  }
}
