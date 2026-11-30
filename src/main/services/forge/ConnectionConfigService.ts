import { app } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import type { AdoConnection, AdoTokenKept, AzureDevOpsConfig } from '@shared/types';
import { adoOrganizationKey, normalizeAdoProject, parseAdoRemote } from '@shared/urls';
import { IpcError } from '@main/utils/errors';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import {
  decryptSecret,
  encryptSecret,
  keychainAvailable,
  looksLikeSecretBlob,
  secretsWritable,
} from '@main/utils/keychain';
import type { AdoAccess } from './AzureDevOpsService';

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

/** A project's connection and its PAT, null when Dash can't read it. */
interface Kept {
  connection: AdoConnection;
  pat: string | null;
}

const CONFIG_FILE = 'config.json';

export class ConnectionConfigService {
  /** Connections saved where there is no keychain: kept for this run only, never written. */
  private static readonly session = new Map<string, AzureDevOpsConfig>();

  /** Whether this run may change the saved connections: not a dev run on the
   *  installed app's data (`--real-data`), whose tokens it must leave as they are. */
  static writable(): boolean {
    return secretsWritable();
  }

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
    // A dev run on the installed app's data writes none of its tokens: this
    // build's safeStorage key isn't the installed app's, so a token it wrote
    // would stop decrypting there (D136).
    if (!this.writable()) {
      throw new IpcError(
        "A dev run on the installed app's data can't change its connections. Change them in the installed Dash.",
        'VALIDATION',
      );
    }
    // Atomic: a torn write would read as {} and the next save drop every other project.
    writeFileAtomic(this.getConfigPath(), JSON.stringify(config, null, 2), { mode: 0o600 });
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
    if (keychainAvailable()) {
      this.session.delete(projectId);
      this.writeEntry(projectId, {
        organizationUrl: config.organizationUrl,
        project: config.project,
        encryptedPat: encryptSecret(config.pat),
        patStorage: 'safeStorage',
      });
      return 'keychain';
    }
    this.writeEntry(projectId, null);
    this.session.set(projectId, config);
    return 'session';
  }

  /** The project's connection as kept now. An entry from before `patStorage`
   *  was recorded reads as unreadable: `sweepLegacyEntries` has rewritten
   *  every one it could at boot. */
  private static read(projectId: string): Kept | null {
    const kept = this.session.get(projectId);
    if (kept) {
      const { organizationUrl, project, pat } = kept;
      return { connection: { organizationUrl, project, tokenKept: 'session' }, pat };
    }
    const entry = this.readConfig().ado?.[projectId];
    if (!entry) return null;
    const pat = entry.patStorage ? decryptSecret(entry.encryptedPat) : null;
    return {
      connection: {
        organizationUrl: entry.organizationUrl,
        // Configs saved from a remote before it was decoded hold `AI%20og%20DT`.
        project: normalizeAdoProject(entry.project),
        tokenKept: pat == null ? 'unreadable' : 'keychain',
      },
      pat,
    };
  }

  /** A legacy entry's PAT: a safeStorage blob that decrypts, else the token
   *  itself as base64 (written where there was no keychain), else null. */
  private static legacyPat(encryptedPat: string): string | null {
    if (looksLikeSecretBlob(encryptedPat)) {
      const pat = decryptSecret(encryptedPat);
      if (pat != null) return pat;
    }
    const text = Buffer.from(encryptedPat, 'base64').toString('utf-8');
    return /^[\x20-\x7e]+$/.test(text) ? text : null;
  }

  /**
   * One-time sweep of entries written before `patStorage` was recorded, each
   * kept again as a new save would be: re-encrypted and marked, or moved into
   * memory and off disk without a keychain. One Dash can't read stays, to read
   * as unreadable. Run once after `app` is ready (safeStorage needs it),
   * before any read.
   */
  static sweepLegacyEntries(): void {
    // The installed app sweeps its own entries; this build's key would make them unreadable there.
    if (!this.writable()) return;
    for (const [projectId, entry] of Object.entries(this.readConfig().ado ?? {})) {
      if (entry.patStorage) continue;
      // Per entry, and never fatal: a denied keychain prompt or a full disk
      // leaves the entry as it is, to read as unreadable, and Dash boots.
      try {
        const pat = this.legacyPat(entry.encryptedPat);
        if (pat == null) continue;
        this.keep(projectId, {
          organizationUrl: entry.organizationUrl,
          project: normalizeAdoProject(entry.project),
          pat,
        });
      } catch (err) {
        console.warn(`[ConnectionConfigService] could not sweep ${projectId}'s connection:`, err);
      }
    }
  }

  /** The project's saved connection and where its PAT is kept, without the
   *  PAT (what the renderer may see), or null when it has none. */
  static getAdoConnection(projectId: string): AdoConnection | null {
    return this.read(projectId)?.connection ?? null;
  }

  /**
   * How Dash reaches the project's Azure DevOps, `remote` being its git
   * remote. A PAT saved for the project wins: the person chose it, and Azure
   * DevOps Server, guests and personal-account organizations need one.
   * Without one, the Azure CLI's login, for the organization and project the
   * remote names (`parseAdoRemote`: dev.azure.com and visualstudio.com), so
   * a signed-in person configures nothing. Null when neither applies, and
   * when the saved PAT can't be read: Dash asks for it again rather than
   * switch to az unasked.
   */
  static getAdoAccess(projectId: string, remote: string | null): AdoAccess | null {
    const kept = this.read(projectId);
    if (kept) {
      if (kept.pat == null) return null;
      const { organizationUrl, project } = kept.connection;
      return { organizationUrl, project, auth: { kind: 'pat', pat: kept.pat } };
    }
    const fromRemote = remote ? parseAdoRemote(remote) : null;
    if (!fromRemote) return null;
    return {
      organizationUrl: standInOrigin(fromRemote.organizationUrl),
      project: fromRemote.project,
      auth: { kind: 'az' },
    };
  }

  /** `config`, a blank PAT meaning the project's saved one (the form never
   *  holds it). Refused when there is none Dash can read, or for another
   *  organization: the token goes only to the host it was saved for. */
  static withSavedPat(config: AzureDevOpsConfig, projectId: string): AzureDevOpsConfig {
    if (config.pat) return config;
    const saved = this.read(projectId);
    if (!saved?.pat) throw new IpcError('Enter a personal access token.', 'VALIDATION');
    const org = adoOrganizationKey(config.organizationUrl);
    if (!org || org !== adoOrganizationKey(saved.connection.organizationUrl)) {
      throw new IpcError('Enter a personal access token for this organization.', 'VALIDATION');
    }
    return { ...config, pat: saved.pat };
  }

  /** Saves the project's connection (a blank PAT keeps the saved one); says where its PAT is kept. */
  static saveAdoConfig(
    adoConfig: AzureDevOpsConfig,
    projectId: string,
  ): Exclude<AdoTokenKept, 'unreadable'> {
    const { organizationUrl, project, pat } = this.withSavedPat(adoConfig, projectId);
    return this.keep(projectId, {
      organizationUrl,
      project: normalizeAdoProject(project),
      pat,
    });
  }

  static removeAdoConfig(projectId: string): void {
    this.session.delete(projectId);
    this.writeEntry(projectId, null);
  }
}

/**
 * `organizationUrl` (a dev.azure.com one, from a remote) at the stand-in
 * Azure DevOps `DASH_ADO_ORIGIN` names, in a dev run only: the smoke
 * fixture's, so its signed-in `az` stub's token goes nowhere real. A saved
 * PAT is never redirected.
 */
function standInOrigin(organizationUrl: string): string {
  const origin = process.env.DASH_ADO_ORIGIN;
  if (!origin || app.isPackaged) return organizationUrl;
  return organizationUrl.replace(/^https:\/\/dev\.azure\.com/, origin.replace(/\/+$/, ''));
}
