import crypto from 'node:crypto';
import type { EncryptedEnvelope } from '../types/cooperative.ts';

const KEY_VERSION = 'aes-256-gcm-v1';
let warnedWeakKey = false;

declare global {
  var __amanahEphemeralAesKey: Buffer | undefined;
}

function getEphemeralAesKey(): Buffer {
  if (!globalThis.__amanahEphemeralAesKey) {
    globalThis.__amanahEphemeralAesKey = crypto.randomBytes(32);
  }
  return globalThis.__amanahEphemeralAesKey;
}

function resolveEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  const seed = process.env.JWT_SECRET?.trim();
  if (seed && seed.length >= 16) {
    return crypto.createHash('sha256').update(seed).digest();
  }
  if (!warnedWeakKey && process.env.NODE_ENV === 'production') {
    warnedWeakKey = true;
    console.warn(
      '[SECURITY] ENCRYPTION_KEY (64-hex-char AES-256 key) is not configured in production! Using ephemeral per-process runtime key.'
    );
  }
  return getEphemeralAesKey();
}

export function getEncryptionKeyStatus(): {
  configured: boolean;
  mode: 'custom_aes256' | 'jwt_derived' | 'ephemeral_runtime';
} {
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return { configured: true, mode: 'custom_aes256' };
  }
  const seed = process.env.JWT_SECRET?.trim();
  if (seed && seed.length >= 16) {
    return { configured: true, mode: 'jwt_derived' };
  }
  return { configured: false, mode: 'ephemeral_runtime' };
}

export function encryptSensitiveObject<T extends object>(payload: T): EncryptedEnvelope {
  const key = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    keyVersion: KEY_VERSION,
  };
}

export function decryptSensitiveObject<T>(envelope: EncryptedEnvelope): T {
  const key = resolveEncryptionKey();
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  if (iv.length !== 12) {
    throw new Error('Invalid AES-256-GCM IV length.');
  }
  if (tag.length !== 16) {
    throw new Error('Invalid AES-256-GCM authentication tag length.');
  }
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted) as T;
}

export function computeSha256Hash(data: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export function maskReference(value: string): string {
  const clean = value.trim();
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}
