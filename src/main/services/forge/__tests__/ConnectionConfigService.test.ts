import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsConfig } from '@shared/types';

/* A keychain as safeStorage presents it: a `v10` blob under this machine's
 * key, which another key (another build's or machine's keychain) can't open. */
const keychain = vi.hoisted(() => ({
  available: true,
  backend: 'gnome_libsecret',
  key: 0x5a,
  userData: '',
}));

vi.mock('electron', () => {
  const xor = (bytes: Buffer, key: number) => Buffer.from(bytes.map((b) => b ^ key ^ 0x80));
  return {
    app: { getPath: () => keychain.userData },
    safeStorage: {
      isEncryptionAvailable: () => keychain.available,
      getSelectedStorageBackend: () => keychain.backend,
      encryptString: (text: string) =>
        Buffer.concat([
          Buffer.from('v10'),
          Buffer.from([keychain.key]),
          xor(Buffer.from(text), keychain.key),
        ]),
      decryptString: (blob: Buffer) => {
        if (blob.subarray(0, 3).toString() !== 'v10' || blob[3] !== keychain.key) {
          throw new Error(
            'Error while decrypting the ciphertext provided to safeStorage.decryptString.',
          );
        }
        return xor(blob.subarray(4), keychain.key).toString();
      },
    },
  };
});

const A: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Proj',
  pat: 'the-secret-pat',
};

/** The service as a fresh Dash run sees it: its in-memory connections gone. */
async function freshRun() {
  vi.resetModules();
  return (await import('../ConnectionConfigService')).ConnectionConfigService;
}

/** A's connection as the renderer may see it: never the PAT. */
const shown = (tokenKept: string) => ({
  organizationUrl: A.organizationUrl,
  project: A.project,
  tokenKept,
});

const onDisk = () => fs.readFileSync(path.join(keychain.userData, 'config.json'), 'utf-8');

const realPlatform = process.platform;
const onPlatform = (platform: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value: platform });

beforeEach(() => {
  keychain.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-connections-'));
  Object.assign(keychain, { available: true, backend: 'gnome_libsecret', key: 0x5a });
});

afterEach(() => {
  onPlatform(realPlatform);
  fs.rmSync(keychain.userData, { recursive: true, force: true });
});

describe("a project's Azure DevOps connection", () => {
  it('with a keychain, is saved encrypted and read back across runs', async () => {
    const service = await freshRun();
    expect(service.saveAdoConfig(A, 'p1')).toBe('keychain');
    expect(onDisk()).not.toContain(A.pat);
    expect(onDisk()).not.toContain(Buffer.from(A.pat).toString('base64'));

    const next = await freshRun();
    expect(next.getAdoConnection('p1')).toEqual(shown('keychain'));
    expect(next.getAdoConfig('p1')).toEqual(A);
    expect(next.isAdoConfigured('p1')).toBe(true);
  });

  it('without a keychain, is kept in memory until Dash quits and never written', async () => {
    keychain.available = false;
    const service = await freshRun();
    expect(service.saveAdoConfig(A, 'p1')).toBe('session');
    expect(service.getAdoConnection('p1')).toEqual(shown('session'));
    expect(service.getAdoConfig('p1')).toEqual(A);
    expect(fs.existsSync(path.join(keychain.userData, 'config.json'))).toBe(false);

    expect((await freshRun()).getAdoConnection('p1')).toBeNull();
  });

  it("counts Linux's basic_text backend as no keychain", async () => {
    onPlatform('linux');
    keychain.backend = 'basic_text';
    const service = await freshRun();
    expect(service.saveAdoConfig(A, 'p1')).toBe('session');
    expect(fs.existsSync(path.join(keychain.userData, 'config.json'))).toBe(false);
  });

  it('saved without a keychain, takes the place of the one on disk', async () => {
    const service = await freshRun();
    service.saveAdoConfig(A, 'p1');
    service.saveAdoConfig({ ...A, organizationUrl: 'https://dev.azure.com/other' }, 'p2');
    keychain.available = false;
    expect(service.saveAdoConfig({ ...A, pat: 'newer' }, 'p1')).toBe('session');

    expect(service.getAdoConfig('p1')).toEqual({ ...A, pat: 'newer' });
    expect(onDisk()).not.toContain('"p1"');
    expect(onDisk()).toContain('"p2"');
  });

  it("whose token Dash can't decrypt, reads as unreadable, not as none, and stays on disk", async () => {
    (await freshRun()).saveAdoConfig(A, 'p1');
    keychain.key = 0x33;

    const service = await freshRun();
    expect(service.getAdoConnection('p1')).toEqual(shown('unreadable'));
    expect(service.getAdoConfig('p1')).toBeNull();
    expect(service.isAdoConfigured('p1')).toBe(false);
    expect(onDisk()).toContain('"p1"');

    keychain.available = false;
    expect(service.getAdoConnection('p1')?.tokenKept).toBe('unreadable');
  });

  it('saved or tested with a blank token, uses the saved one for its own organization only', async () => {
    const service = await freshRun();
    service.saveAdoConfig(A, 'p1');
    const blank = { ...A, organizationUrl: 'https://DEV.azure.com/org/', pat: '' };
    expect(service.withSavedPat(blank, 'p1')).toEqual({ ...blank, pat: A.pat });
    service.saveAdoConfig({ ...A, project: 'Other', pat: '' }, 'p1');
    expect(service.getAdoConfig('p1')).toEqual({ ...A, project: 'Other' });

    // Another organization, or another host, never gets the saved token.
    for (const organizationUrl of [
      'https://dev.azure.com/moved',
      'https://attacker.example/org',
      'http://dev.azure.com/org',
    ]) {
      const elsewhere = { ...A, organizationUrl, pat: '' };
      expect(() => service.withSavedPat(elsewhere, 'p1')).toThrow(
        expect.objectContaining({
          code: 'VALIDATION',
          message: 'Enter a personal access token for this organization.',
        }),
      );
      expect(() => service.saveAdoConfig(elsewhere, 'p1')).toThrow(
        expect.objectContaining({ code: 'VALIDATION' }),
      );
    }
    expect(service.getAdoConfig('p1')?.organizationUrl).toBe(A.organizationUrl);
  });

  it('with no token to use, refuses a blank one', async () => {
    const service = await freshRun();
    expect(() => service.saveAdoConfig({ ...A, pat: '' }, 'p2')).toThrow(
      expect.objectContaining({ code: 'VALIDATION' }),
    );
    service.saveAdoConfig(A, 'p1');
    keychain.key = 0x33;
    expect(() => service.withSavedPat({ ...A, pat: '' }, 'p1')).toThrow(
      expect.objectContaining({ code: 'VALIDATION' }),
    );
  });

  it('written, leaves its file readable by the user only', async () => {
    (await freshRun()).saveAdoConfig(A, 'p1');
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(keychain.userData, 'config.json')).mode & 0o777).toBe(0o600);
    }
  });

  it('removed, is gone from memory and disk', async () => {
    const service = await freshRun();
    service.saveAdoConfig(A, 'p1');
    keychain.available = false;
    service.saveAdoConfig(A, 'p2');

    service.removeAdoConfig('p1');
    service.removeAdoConfig('p2');
    expect(service.getAdoConnection('p1')).toBeNull();
    expect(service.getAdoConnection('p2')).toBeNull();
    expect(onDisk()).not.toContain('"ado"');
  });
});

describe("on a dev run on the installed app's data (--real-data)", () => {
  it("leaves the installed app's connections as they are: no sweep, save or remove", async () => {
    // The installed app's file: p1 saved under its own key, p2 a legacy plain entry.
    keychain.key = 0x11;
    (await freshRun()).saveAdoConfig(A, 'p1');
    const config = JSON.parse(onDisk());
    config.ado.p2 = { ...A, encryptedPat: Buffer.from(A.pat).toString('base64') };
    fs.writeFileSync(path.join(keychain.userData, 'config.json'), JSON.stringify(config));
    const installed = onDisk();

    keychain.key = 0x5a;
    const dev = await freshRun();
    // The fresh run's own module instance, as entry.ts sets it.
    (await import('@main/utils/realData')).setRealData('on');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    dev.sweepLegacyEntries();
    // Skipped, not refused entry by entry.
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();

    expect(dev.writable()).toBe(false);
    expect(dev.getAdoConnection('p1')).toEqual(shown('unreadable'));
    expect(() => dev.saveAdoConfig(A, 'p1')).toThrow(/installed Dash/);
    expect(() => dev.removeAdoConfig('p2')).toThrow(/installed Dash/);
    keychain.available = false;
    expect(() => dev.saveAdoConfig(A, 'p1')).toThrow(/installed Dash/);
    expect(dev.getAdoConnection('p1')).toEqual(shown('unreadable'));
    expect(onDisk()).toBe(installed);
  });
});
