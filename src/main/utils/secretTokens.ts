import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { writeFileAtomic } from './atomicWrite';

/** Tokens as HMACs of one secret kept in a file: nothing per token is stored, and each stays valid across restarts. */

/** Write `content` to `file` (0600, atomic), creating its directory. */
export function writePrivateFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, content, { mode: 0o600 });
}

/** The secret in `file`, made if there is none. */
export function loadOrCreateSecret(file: string): Buffer {
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(existing)) return Buffer.from(existing, 'hex');
  } catch (err) {
    // Absent: create below.
    caught('secretTokens.read', err);
  }
  const fresh = crypto.randomBytes(32);
  writePrivateFile(file, fresh.toString('hex'));
  return fresh;
}

/** The token for `label`: hex HMAC-SHA256 under the secret. */
export const mintToken = (secret: Buffer, label: string): string =>
  crypto.createHmac('sha256', secret).update(label).digest('hex');

/** Constant-time check that `token` was minted for `label`. */
export function isTokenFor(secret: Buffer, label: string, token: string): boolean {
  const expected = Buffer.from(mintToken(secret, label), 'utf8');
  const given = Buffer.from(token, 'utf8');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
