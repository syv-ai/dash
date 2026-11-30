/**
 * Secrets Dash writes to disk (an Azure DevOps token, a task's env values):
 * encrypted with safeStorage only where the OS keeps the key. Needs `app` ready.
 */
import { safeStorage } from 'electron';
import { realData } from './realData';

/** safeStorage's blob prefixes (Chromium's OSCrypt versions). */
const BLOB_PREFIXES = new Set(['v10', 'v11']);

/** Whether a secret may go to disk encrypted: OS-backed encryption, not Linux's
 *  `basic_text` (Chromium's hardcoded key, obfuscation rather than protection). */
export function keychainAvailable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

/** Whether this run may write secrets: not a dev run on the installed app's
 *  data (`--real-data`), whose keychain isn't this build's (D136), so what it
 *  encrypted would stop decrypting in the installed app. */
export function secretsWritable(): boolean {
  return realData() === 'off';
}

/** `text` as a safeStorage blob, base64. Only where `keychainAvailable()`. */
export function encryptSecret(text: string): string {
  return safeStorage.encryptString(text).toString('base64');
}

/** A blob's text, or null when this build can't decrypt it (another build's
 *  or machine's keychain, D136, or no keychain here). */
export function decryptSecret(blob: string): string | null {
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(blob, 'base64'));
  } catch {
    return null;
  }
}

/** Whether base64 `blob` starts as a safeStorage blob does. */
export function looksLikeSecretBlob(blob: string): boolean {
  return BLOB_PREFIXES.has(Buffer.from(blob, 'base64').subarray(0, 3).toString('latin1'));
}
