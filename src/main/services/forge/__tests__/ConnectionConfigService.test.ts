import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsConfig } from '@shared/ado';
import { ConnectionConfigService, type Keychain } from '../ConnectionConfigService';

/** The run's keychain and build, as the test sets them. */
const keychain = { available: true, writable: true, key: 0x5a, packaged: false, userData: '' };

const xor = (bytes: Buffer, key: number) => Buffer.from(bytes.map((b) => b ^ key ^ 0x80));

/* A keychain as safeStorage presents it: a blob under this machine's key,
 * which another key (another build's or machine's keychain) can't open. */
const fakeKeychain: Keychain = {
  available: () => keychain.available,
  writable: () => keychain.writable,
  encrypt: (text) =>
    Buffer.concat([Buffer.from([keychain.key]), xor(Buffer.from(text), keychain.key)]).toString(
      'base64',
    ),
  decrypt: (blob) => {
    const bytes = Buffer.from(blob, 'base64');
    if (!keychain.available || bytes[0] !== keychain.key) return null;
    return xor(bytes.subarray(1), keychain.key).toString();
  },
};

const A: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Proj',
  pat: 'the-secret-pat',
};

/** `config` as the access its saved PAT gives. */
const withPat = ({ organizationUrl, project, pat }: AzureDevOpsConfig) => ({
  organizationUrl,
  project,
  auth: { kind: 'pat', pat },
});

/** The service as a fresh Dash run sees it: its in-memory connections gone. */
const freshRun = () =>
  new ConnectionConfigService({
    configPath: () => path.join(keychain.userData, 'config.json'),
    keychain: fakeKeychain,
    isPackaged: () => keychain.packaged,
  });

/** A's connection as the renderer may see it: never the PAT. */
const shown = (tokenKept: string) => ({
  organizationUrl: A.organizationUrl,
  project: A.project,
  tokenKept,
});

const onDisk = () => fs.readFileSync(path.join(keychain.userData, 'config.json'), 'utf-8');

beforeEach(() => {
  keychain.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-connections-'));
  Object.assign(keychain, { available: true, writable: true, key: 0x5a, packaged: false });
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(keychain.userData, { recursive: true, force: true });
});

describe("a project's Azure DevOps connection", () => {
  it('with a keychain, is saved encrypted and read back across runs', () => {
    const service = freshRun();
    expect(service.saveAdoConfig(A, 'p1')).toBe('keychain');
    expect(onDisk()).not.toContain(A.pat);
    expect(onDisk()).not.toContain(Buffer.from(A.pat).toString('base64'));

    const next = freshRun();
    expect(next.getAdoConnection('p1')).toEqual(shown('keychain'));
    expect(next.getAdoAccess('p1', null)).toEqual(withPat(A));
  });

  it('without a keychain, is kept in memory until Dash quits and never written', () => {
    keychain.available = false;
    const service = freshRun();
    expect(service.saveAdoConfig(A, 'p1')).toBe('session');
    expect(service.getAdoConnection('p1')).toEqual(shown('session'));
    expect(service.getAdoAccess('p1', null)).toEqual(withPat(A));
    expect(fs.existsSync(path.join(keychain.userData, 'config.json'))).toBe(false);

    expect(freshRun().getAdoConnection('p1')).toBeNull();
  });

  it('saved without a keychain, takes the place of the one on disk', () => {
    const service = freshRun();
    service.saveAdoConfig(A, 'p1');
    service.saveAdoConfig({ ...A, organizationUrl: 'https://dev.azure.com/other' }, 'p2');
    keychain.available = false;
    expect(service.saveAdoConfig({ ...A, pat: 'newer' }, 'p1')).toBe('session');

    expect(service.getAdoAccess('p1', null)).toEqual(withPat({ ...A, pat: 'newer' }));
    expect(onDisk()).not.toContain('"p1"');
    expect(onDisk()).toContain('"p2"');
  });

  it("whose token Dash can't decrypt, reads as unreadable, not as none, and stays on disk", () => {
    freshRun().saveAdoConfig(A, 'p1');
    keychain.key = 0x33;

    const service = freshRun();
    expect(service.getAdoConnection('p1')).toEqual(shown('unreadable'));
    expect(service.getAdoAccess('p1', null)).toBeNull();
    expect(onDisk()).toContain('"p1"');

    keychain.available = false;
    expect(service.getAdoConnection('p1')?.tokenKept).toBe('unreadable');
  });

  it('saved or tested with a blank token, uses the saved one for its own organization only', () => {
    const service = freshRun();
    service.saveAdoConfig(A, 'p1');
    const blank = { ...A, organizationUrl: 'https://DEV.azure.com/org/', pat: '' };
    expect(service.withSavedPat(blank, 'p1')).toEqual({ ...blank, pat: A.pat });
    service.saveAdoConfig({ ...A, project: 'Other', pat: '' }, 'p1');
    expect(service.getAdoAccess('p1', null)).toEqual(withPat({ ...A, project: 'Other' }));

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
    expect(service.getAdoAccess('p1', null)?.organizationUrl).toBe(A.organizationUrl);
  });

  it('with no token to use, refuses a blank one', () => {
    const service = freshRun();
    expect(() => service.saveAdoConfig({ ...A, pat: '' }, 'p2')).toThrow(
      expect.objectContaining({ code: 'VALIDATION' }),
    );
    service.saveAdoConfig(A, 'p1');
    keychain.key = 0x33;
    expect(() => service.withSavedPat({ ...A, pat: '' }, 'p1')).toThrow(
      expect.objectContaining({ code: 'VALIDATION' }),
    );
  });

  it('written, leaves its file readable by the user only', () => {
    freshRun().saveAdoConfig(A, 'p1');
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(keychain.userData, 'config.json')).mode & 0o777).toBe(0o600);
    }
  });

  it('removed, is gone from memory and disk', () => {
    const service = freshRun();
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
  it("leaves the installed app's connections as they are: no save or remove", () => {
    // The installed app's file: p1 saved under its own key, p2 a legacy plain entry.
    keychain.key = 0x11;
    freshRun().saveAdoConfig(A, 'p1');
    const config = JSON.parse(onDisk());
    config.ado.p2 = { ...A, encryptedPat: Buffer.from(A.pat).toString('base64') };
    fs.writeFileSync(path.join(keychain.userData, 'config.json'), JSON.stringify(config));
    const installed = onDisk();

    keychain.key = 0x5a;
    const dev = freshRun();
    keychain.writable = false;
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

describe("how Dash reaches a project's Azure DevOps", () => {
  const REMOTE = 'https://org@dev.azure.com/remote-org/Remote%20Proj/_git/repo';
  const viaAz = {
    organizationUrl: 'https://dev.azure.com/remote-org',
    project: 'Remote Proj',
    auth: { kind: 'az' },
  };

  it('without a saved PAT, goes through the Azure CLI, to the organization and project the remote names', () => {
    const service = freshRun();
    expect(service.getAdoAccess('p1', REMOTE)).toEqual(viaAz);
    expect(
      service.getAdoAccess('p1', 'git@ssh.dev.azure.com:v3/remote-org/Remote%20Proj/repo'),
    ).toEqual(viaAz);
  });

  it('with a saved PAT, uses it: the person chose it', () => {
    const service = freshRun();
    service.saveAdoConfig(A, 'p1');
    expect(service.getAdoAccess('p1', REMOTE)).toEqual(withPat(A));
    // Removed, the Azure CLI again.
    service.removeAdoConfig('p1');
    expect(service.getAdoAccess('p1', REMOTE)).toEqual(viaAz);
  });

  it("with a saved PAT Dash can't read, asks for it again rather than switch to the Azure CLI", () => {
    freshRun().saveAdoConfig(A, 'p1');
    keychain.key = 0x33;
    expect(freshRun().getAdoAccess('p1', REMOTE)).toBeNull();
  });

  it('has nothing for a remote the Azure CLI has no token for: Azure DevOps Server, another forge, none', () => {
    const service = freshRun();
    for (const remote of [
      'https://tfs.corp.example/DefaultCollection/Proj/_git/repo',
      'git@github.com:o/r.git',
      null,
    ]) {
      expect(service.getAdoAccess('p1', remote)).toBeNull();
    }
  });

  it('on --real-data, still goes through the Azure CLI and writes nothing', () => {
    const service = freshRun();
    keychain.writable = false;
    expect(service.getAdoAccess('p1', REMOTE)).toEqual(viaAz);
    expect(fs.existsSync(path.join(keychain.userData, 'config.json'))).toBe(false);
  });

  it("sends the Azure CLI's requests to DASH_ADO_ORIGIN in a dev run only, and a saved PAT's never", () => {
    vi.stubEnv('DASH_ADO_ORIGIN', 'http://127.0.0.1:4100/');
    const service = freshRun();
    expect(service.getAdoAccess('p1', REMOTE)?.organizationUrl).toBe(
      'http://127.0.0.1:4100/remote-org',
    );
    keychain.packaged = true;
    expect(service.getAdoAccess('p1', REMOTE)?.organizationUrl).toBe(viaAz.organizationUrl);
    keychain.packaged = false;
    service.saveAdoConfig(A, 'p1');
    expect(service.getAdoAccess('p1', REMOTE)?.organizationUrl).toBe(A.organizationUrl);
  });
});
