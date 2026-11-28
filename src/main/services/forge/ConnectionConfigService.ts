import { app, safeStorage } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import type { AzureDevOpsConfig } from '@shared/types';
import { normalizeAdoProject } from '@shared/urls';

interface StoredAdoEntry {
  organizationUrl: string;
  project: string;
  encryptedPat: string;
}

interface StoredConfig {
  /** Keyed by project: a project's connection is only its own. */
  ado?: Record<string, StoredAdoEntry>;
}

const CONFIG_FILE = 'config.json';

export class ConnectionConfigService {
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

  private static decryptPat(encryptedPat: string): string {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(encryptedPat, 'base64'));
    }
    return Buffer.from(encryptedPat, 'base64').toString('utf-8');
  }

  private static encryptPat(pat: string): string {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.encryptString(pat).toString('base64');
    }
    return Buffer.from(pat, 'utf-8').toString('base64');
  }

  /** The project's own ADO config, or null when it has none. */
  static getAdoConfig(projectId: string): AzureDevOpsConfig | null {
    const entry = this.readConfig().ado?.[projectId];
    if (!entry) return null;

    try {
      return {
        organizationUrl: entry.organizationUrl,
        // Configs saved from a remote before it was decoded hold `AI%20og%20DT`.
        project: normalizeAdoProject(entry.project),
        pat: this.decryptPat(entry.encryptedPat),
      };
    } catch {
      return null;
    }
  }

  static saveAdoConfig(adoConfig: AzureDevOpsConfig, projectId: string): void {
    const config = this.readConfig();
    if (!config.ado) config.ado = {};

    config.ado[projectId] = {
      organizationUrl: adoConfig.organizationUrl,
      project: normalizeAdoProject(adoConfig.project),
      encryptedPat: this.encryptPat(adoConfig.pat),
    };

    this.writeConfig(config);
  }

  static removeAdoConfig(projectId: string): void {
    const config = this.readConfig();
    if (!config.ado) return;

    delete config.ado[projectId];

    // Clean up empty ado object
    if (Object.keys(config.ado).length === 0) {
      delete config.ado;
    }

    this.writeConfig(config);
  }

  /** Check presence of ADO config without decrypting the PAT */
  static isAdoConfigured(projectId: string): boolean {
    return this.readConfig().ado?.[projectId] != null;
  }
}
