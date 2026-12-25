import { caught } from '@shared/caught';
import { trimEnd } from '@shared/trimChars';
import { app } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import type { AdoConnection, AdoTokenKept, AzureDevOpsConfig } from '@shared/ado';
import { adoOrganizationKey, normalizeAdoProject, parseAdoRemote } from '@shared/urls';
import { IpcError } from '@main/utils/errors';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import {
  decryptSecret,
  encryptSecret,
  keychainAvailable,
  secretsWritable,
} from '@main/utils/keychain';
import type { AdoAccess } from './adoApi';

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

/** Where a secret may be kept, and its encryption. */
export interface Keychain {
  /** Whether a secret may go to disk encrypted. */
  available(): boolean;
  /** Whether this run may write secrets at all. */
  writable(): boolean;
  encrypt(text: string): string;
  /** The secret, or null when this build can't decrypt it. */
  decrypt(blob: string): string | null;
}

/** What the service needs outside itself. */
export interface ConnectionConfigServiceDeps {
  /** Where the saved connections live. */
  configPath?: () => string;
  keychain?: Keychain;
  /** Whether this is a packaged build, which never redirects Azure DevOps. */
  isPackaged?: () => boolean;
}

const electronKeychain: Keychain = {
  available: keychainAvailable,
  writable: secretsWritable,
  encrypt: encryptSecret,
  decrypt: decryptSecret,
};

/**
 * The projects' Azure DevOps connections: encrypted in `config.json`, or,
 * without a keychain, in memory for this run.
 *
 * @internal exported for its tests; the app uses `connectionConfigService`.
 */
export class ConnectionConfigService {
  /** Connections saved where there is no keychain: kept for this run only, never written. */
  private readonly session = new Map<string, AzureDevOpsConfig>();

  private readonly configPath: () => string;
  private readonly keychain: Keychain;
  private readonly isPackaged: () => boolean;

  constructor(deps: ConnectionConfigServiceDeps = {}) {
    // Read when used: the app's instance is built as this module loads.
    this.configPath = deps.configPath ?? (() => path.join(app.getPath('userData'), CONFIG_FILE));
    this.keychain = deps.keychain ?? electronKeychain;
    this.isPackaged = deps.isPackaged ?? (() => app.isPackaged);
  }

  /** Whether this run may change the saved connections: not a dev run on the
   *  installed app's data (`--real-data`), whose tokens it must leave as they are. */
  writable(): boolean {
    return this.keychain.writable();
  }

  private readConfig(): StoredConfig {
    try {
      const configPath = this.configPath();
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      }
    } catch (err) {
      // Corrupted config — return empty
      caught('adoConnections.read', err);
    }
    return {};
  }

  private writeConfig(config: StoredConfig): void {
    // A dev run on the installed app's data writes none of its tokens: this
    // build's safeStorage key isn't the installed app's, so a token it wrote
    // would stop decrypting there.
    if (!this.writable()) {
      throw new IpcError(
        "A dev run on the installed app's data can't change its connections. Change them in the installed Dash.",
        'VALIDATION',
      );
    }
    // Atomic: a torn write would read as {} and the next save drop every other project.
    writeFileAtomic(this.configPath(), JSON.stringify(config, null, 2), { mode: 0o600 });
  }

  private writeEntry(projectId: string, entry: StoredAdoEntry | null): void {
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
  private keep(projectId: string, config: AzureDevOpsConfig): Exclude<AdoTokenKept, 'unreadable'> {
    if (this.keychain.available()) {
      this.session.delete(projectId);
      this.writeEntry(projectId, {
        organizationUrl: config.organizationUrl,
        project: config.project,
        encryptedPat: this.keychain.encrypt(config.pat),
        patStorage: 'safeStorage',
      });
      return 'keychain';
    }
    this.writeEntry(projectId, null);
    this.session.set(projectId, config);
    return 'session';
  }

  /** The project's connection as kept now. An entry from before `patStorage`
   *  was recorded reads as unreadable, for the person to connect again. */
  private read(projectId: string): Kept | null {
    const kept = this.session.get(projectId);
    if (kept) {
      const { organizationUrl, project, pat } = kept;
      return { connection: { organizationUrl, project, tokenKept: 'session' }, pat };
    }
    const entry = this.readConfig().ado?.[projectId];
    if (!entry) return null;
    const pat = entry.patStorage ? this.keychain.decrypt(entry.encryptedPat) : null;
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

  /** The project's saved connection and where its PAT is kept, without the
   *  PAT (what the renderer may see), or null when it has none. */
  getAdoConnection(projectId: string): AdoConnection | null {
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
  getAdoAccess(projectId: string, remote: string | null): AdoAccess | null {
    const kept = this.read(projectId);
    if (kept) {
      if (kept.pat == null) return null;
      const { organizationUrl, project } = kept.connection;
      return { organizationUrl, project, auth: { kind: 'pat', pat: kept.pat } };
    }
    const fromRemote = remote ? parseAdoRemote(remote) : null;
    if (!fromRemote) return null;
    return {
      organizationUrl: this.standInOrigin(fromRemote.organizationUrl),
      project: fromRemote.project,
      auth: { kind: 'az' },
    };
  }

  /** `config`, a blank PAT meaning the project's saved one (the form never
   *  holds it). Refused when there is none Dash can read, or for another
   *  organization: the token goes only to the host it was saved for. */
  withSavedPat(config: AzureDevOpsConfig, projectId: string): AzureDevOpsConfig {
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
  saveAdoConfig(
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

  removeAdoConfig(projectId: string): void {
    this.session.delete(projectId);
    this.writeEntry(projectId, null);
  }

  /**
   * `organizationUrl` (a dev.azure.com one, from a remote) at the stand-in
   * Azure DevOps `DASH_ADO_ORIGIN` names, in a dev run only: the smoke
   * fixture's, so its signed-in `az` stub's token goes nowhere real. A saved
   * PAT is never redirected.
   */
  private standInOrigin(organizationUrl: string): string {
    const origin = process.env.DASH_ADO_ORIGIN;
    if (!origin || this.isPackaged()) return organizationUrl;
    return organizationUrl.replace(/^https:\/\/dev\.azure\.com/, trimEnd(origin, '/'));
  }
}

export const connectionConfigService = new ConnectionConfigService();
