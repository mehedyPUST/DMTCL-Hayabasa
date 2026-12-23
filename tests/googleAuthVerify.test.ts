import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  GoogleIdTokenError,
  verifyGoogleFirebaseIdToken,
} from '../src/server/googleAuthVerify.ts';

function generateRsaTestKeyPair() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function signTestJwt(
  payload: Record<string, unknown>,
  privateKeyPem: string,
  header: Record<string, unknown> = { alg: 'RS256', typ: 'JWT', kid: 'kid-1' }
): string {
  const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const signatureB64 = signer.sign(privateKeyPem).toString('base64url');
  return `${headerB64}.${payloadB64}.${signatureB64}`;
}

const TEST_PROJECT = 'amanah-test-project';
const TEST_NOW = 1_800_000_000;

function baseValidPayload(overrides: Record<string, unknown> = {}) {
  return {
    aud: TEST_PROJECT,
    iss: `https://securetoken.google.com/${TEST_PROJECT}`,
    sub: 'google-uid-12345',
    iat: TEST_NOW - 60,
    auth_time: TEST_NOW - 60,
    exp: TEST_NOW + 3600,
    email: 'Member.One@Gmail.com',
    email_verified: true,
    name: 'Member One',
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  };
}

describe('verifyGoogleFirebaseIdToken', () => {
  const keys = generateRsaTestKeyPair();
  const otherKeys = generateRsaTestKeyPair();

  it('verifies a valid RS256 Google Firebase ID token and normalizes gmail address', async () => {
    const token = signTestJwt(baseValidPayload(), keys.privateKey);
    const result = await verifyGoogleFirebaseIdToken(token, {
      projectId: TEST_PROJECT,
      nowSec: TEST_NOW,
      fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
    });

    expect(result).toEqual({
      uid: 'google-uid-12345',
      email: 'member.one@gmail.com',
      name: 'Member One',
    });
  });

  it('rejects tokens signed with a different key (tampered signature)', async () => {
    const token = signTestJwt(baseValidPayload(), otherKeys.privateKey);
    await expect(
      verifyGoogleFirebaseIdToken(token, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
      })
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_GOOGLE_SIGNATURE',
    });
  });

  it('rejects non-Google Firebase sign-in providers', async () => {
    const token = signTestJwt(
      baseValidPayload({ firebase: { sign_in_provider: 'password' } }),
      keys.privateKey
    );
    await expect(
      verifyGoogleFirebaseIdToken(token, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
      })
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNSUPPORTED_AUTH_PROVIDER',
    });
  });

  it('rejects unverified Gmail addresses', async () => {
    const token = signTestJwt(baseValidPayload({ email_verified: false }), keys.privateKey);
    await expect(
      verifyGoogleFirebaseIdToken(token, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
      })
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'GOOGLE_EMAIL_UNVERIFIED',
    });
  });

  it('rejects non-gmail addresses even when verified by Google', async () => {
    const token = signTestJwt(
      baseValidPayload({ email: 'member@company.org' }),
      keys.privateKey
    );
    await expect(
      verifyGoogleFirebaseIdToken(token, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'GMAIL_REQUIRED',
    });
  });

  it('rejects audience mismatch, issuer mismatch, and expired tokens', async () => {
    const badAud = signTestJwt(baseValidPayload({ aud: 'other-project' }), keys.privateKey);
    await expect(
      verifyGoogleFirebaseIdToken(badAud, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
      })
    ).rejects.toMatchObject({ code: 'INVALID_GOOGLE_AUD' });

    const badIss = signTestJwt(
      baseValidPayload({ iss: 'https://securetoken.google.com/other-project' }),
      keys.privateKey
    );
    await expect(
      verifyGoogleFirebaseIdToken(badIss, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
      })
    ).rejects.toMatchObject({ code: 'INVALID_GOOGLE_ISS' });

    const expired = signTestJwt(baseValidPayload({ exp: TEST_NOW - 120 }), keys.privateKey);
    await expect(
      verifyGoogleFirebaseIdToken(expired, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts: async () => ({ 'kid-1': keys.publicKey }),
      })
    ).rejects.toMatchObject({ code: 'GOOGLE_TOKEN_EXPIRED' });
  });

  it('retries cert loading once on unknown kid and rejects if still missing', async () => {
    const fetchCerts = vi.fn(async () => ({ 'other-kid': keys.publicKey }));
    const token = signTestJwt(baseValidPayload(), keys.privateKey);

    await expect(
      verifyGoogleFirebaseIdToken(token, {
        projectId: TEST_PROJECT,
        nowSec: TEST_NOW,
        fetchCerts,
      })
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNKNOWN_GOOGLE_KEY',
    });
    expect(fetchCerts).toHaveBeenCalledTimes(2);
    expect(fetchCerts).toHaveBeenNthCalledWith(1, false);
    expect(fetchCerts).toHaveBeenNthCalledWith(2, true);
  });

  it('uses verifyWithAdmin when provided and does not fall back when revoked', async () => {
    const fetchCerts = vi.fn(async () => ({ 'kid-1': keys.publicKey }));
    const revokedErr = Object.assign(new Error('Token revoked'), {
      code: 'auth/id-token-revoked',
    });

    await expect(
      verifyGoogleFirebaseIdToken('dummy.token.value', {
        projectId: TEST_PROJECT,
        fetchCerts,
        verifyWithAdmin: async () => {
          throw revokedErr;
        },
      })
    ).rejects.toBeInstanceOf(GoogleIdTokenError);
    expect(fetchCerts).not.toHaveBeenCalled();
  });
});
