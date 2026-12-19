import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealData } from '../realData';

const fake = vi.hoisted(() => ({
  available: true,
  backend: 'gnome_libsecret',
  realData: 'off' as RealData,
}));

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => fake.available,
    getSelectedStorageBackend: () => fake.backend,
    decryptString: () => {
      throw new Error(
        'Error while decrypting the ciphertext provided to safeStorage.decryptString.',
      );
    },
  },
}));
vi.mock('../realData', () => ({ realData: () => fake.realData }));

import { decryptSecret, keychainAvailable, secretsWritable } from '../keychain';

const realPlatform = process.platform;
const onPlatform = (platform: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value: platform });

beforeEach(() => {
  Object.assign(fake, { available: true, backend: 'gnome_libsecret', realData: 'off' });
});

afterEach(() => {
  onPlatform(realPlatform);
});

describe('keychainAvailable', () => {
  it('is the OS-backed encryption, never where safeStorage has none', () => {
    onPlatform('linux');
    expect(keychainAvailable()).toBe(true);
    fake.available = false;
    expect(keychainAvailable()).toBe(false);
  });

  it("counts Linux's basic_text backend as no keychain", () => {
    onPlatform('linux');
    fake.backend = 'basic_text';
    expect(keychainAvailable()).toBe(false);
  });
});

describe('secretsWritable', () => {
  it("is off on a dev run on the installed app's data (--real-data)", () => {
    expect(secretsWritable()).toBe(true);
    fake.realData = 'on';
    expect(secretsWritable()).toBe(false);
  });
});

describe('decryptSecret', () => {
  it("is null for a blob this build's keychain can't open", () => {
    expect(decryptSecret('AAAA')).toBeNull();
    fake.available = false;
    expect(decryptSecret('AAAA')).toBeNull();
  });
});
