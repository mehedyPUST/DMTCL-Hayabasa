import crypto from 'node:crypto';
import { isStrictGmailAddress } from '../utils/emailValidation.ts';
import {
  getOrCreateFcmAdminApp,
  getPublicFirebaseWebConfig,
  isPushServerConfigured,
} from './pushNotificationService.ts';

const GOOGLE_SECURE_TOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const MAX_ID_TOKEN_LENGTH = 8192;
const CLOCK_SKEW_SECONDS = 30;
const DEFAULT_CERTS_TTL_MS = 60 * 60 * 1000;
const MIN_REFETCH_INTERVAL_MS = 10 * 1000;
const CERTS_FETCH_TIMEOUT_MS = 8 * 1000;

export interface VerifiedGoogleIdentity {
  uid: string;
  email: string;
  name?: string;
}

export class GoogleIdTokenError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 401, code = 'INVALID_GOOGLE_TOKEN') {
    super(message);
    this.name = 'GoogleIdTokenError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface CertCacheState {
  certs: Record<string, string>;
  expiresAtMs: number;
  lastFetchedAtMs: number;
}

let certCache: CertCacheState | null = null;

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_CERTS_TTL_MS;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return DEFAULT_CERTS_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CERTS_TTL_MS;
  return Math.min(seconds * 1000, 24 * 60 * 60 * 1000);
}

async function fetchGoogleSecureTokenCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache) {
    if (!forceRefresh && now < certCache.expiresAtMs) {
      return certCache.certs;
    }
    if (forceRefresh && now - certCache.lastFetchedAtMs < MIN_REFETCH_INTERVAL_MS) {
      return certCache.certs;
    }
  }

  let res: Response;
  try {
    res = await fetch(GOOGLE_SECURE_TOKEN_CERTS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal:
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(CERTS_FETCH_TIMEOUT_MS)
          : undefined,
    });
  } catch (err) {
    console.warn('[GoogleAuth] Failed to fetch Google signing certs:', err);
    throw new GoogleIdTokenError(
      'Unable to reach Google verification service. Please try again.',
      503,
      'GOOGLE_CERTS_UNAVAILABLE'
    );
  }
  if (!res.ok) {
    throw new GoogleIdTokenError(
      'Unable to fetch Google signing certificates. Please try again.',
      503,
      'GOOGLE_CERTS_UNAVAILABLE'
    );
  }
  const data = (await res.json()) as unknown;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new GoogleIdTokenError(
      'Received invalid Google signing certificates.',
      503,
      'GOOGLE_CERTS_INVALID'
    );
  }
  const certs: Record<string, string> = {};
  for (const [kid, pem] of Object.entries(data as Record<string, unknown>)) {
    if (kid && typeof pem === 'string' && pem.includes('BEGIN')) {
      certs[kid] = pem;
    }
  }
  const ttlMs = parseMaxAgeMs(res.headers.get('cache-control'));
  certCache = {
    certs,
    expiresAtMs: now + ttlMs,
    lastFetchedAtMs: now,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const raw = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(raw) as T;
}

interface RawFirebaseIdTokenPayload {
  aud?: unknown;
  iss?: unknown;
  exp?: unknown;
  iat?: unknown;
  auth_time?: unknown;
  sub?: unknown;
  uid?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  firebase?: {
    sign_in_provider?: unknown;
  };
}

function extractAndValidateGoogleClaims(payload: RawFirebaseIdTokenPayload): VerifiedGoogleIdentity {
  const signInProvider = payload.firebase?.sign_in_provider;
  if (signInProvider !== 'google.com') {
    throw new GoogleIdTokenError(
      'Only Google sign-in tokens are accepted for Gmail login.',
      401,
      'UNSUPPORTED_AUTH_PROVIDER'
    );
  }

  const uid =
    typeof payload.sub === 'string'
      ? payload.sub.trim()
      : typeof payload.uid === 'string'
        ? payload.uid.trim()
        : '';
  if (!uid || uid.length > 128) {
    throw new GoogleIdTokenError('Invalid Google account identifier.', 401, 'INVALID_GOOGLE_UID');
  }

  if (payload.email_verified !== true) {
    throw new GoogleIdTokenError(
      'Your Gmail address must be verified by Google before signing in.',
      401,
      'GOOGLE_EMAIL_UNVERIFIED'
    );
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || !isStrictGmailAddress(email)) {
    throw new GoogleIdTokenError(
      'Only verified @gmail.com accounts can be used with Google Sign-In.',
      400,
      'GMAIL_REQUIRED'
    );
  }

  const name =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 120)
      : undefined;

  return { uid, email, name };
}

export interface VerifyGoogleTokenDeps {
  projectId?: string;
  nowSec?: number;
  fetchCerts?: (forceRefresh?: boolean) => Promise<Record<string, string>>;
  verifyWithAdmin?: (idToken: string) => Promise<RawFirebaseIdTokenPayload>;
}

export async function verifyGoogleFirebaseIdToken(
  idToken: string,
  deps: VerifyGoogleTokenDeps = {}
): Promise<VerifiedGoogleIdentity> {
  const cleanToken = typeof idToken === 'string' ? idToken.trim() : '';
  if (!cleanToken) {
    throw new GoogleIdTokenError('Google ID token is required.', 400, 'MISSING_GOOGLE_TOKEN');
  }
  if (cleanToken.length > MAX_ID_TOKEN_LENGTH) {
    throw new GoogleIdTokenError('Google ID token is invalid.', 400, 'INVALID_GOOGLE_TOKEN');
  }

  // Prefer Firebase Admin verification (with revocation check) when service-account credentials are available.
  if (deps.verifyWithAdmin) {
    try {
      const decoded = await deps.verifyWithAdmin(cleanToken);
      return extractAndValidateGoogleClaims(decoded);
    } catch (err) {
      if (err instanceof GoogleIdTokenError) throw err;
      throw mapAdminVerifyError(err);
    }
  }

  if (isPushServerConfigured() && !deps.fetchCerts) {
    let adminApp: ReturnType<typeof getOrCreateFcmAdminApp> = null;
    try {
      adminApp = getOrCreateFcmAdminApp();
    } catch (initErr) {
      console.warn('[GoogleAuth] Firebase Admin app init failed, falling back to Google certs:', initErr);
      adminApp = null;
    }
    if (adminApp) {
      let authMod: typeof import('firebase-admin/auth') | null = null;
      try {
        authMod = await import('firebase-admin/auth');
      } catch (importErr) {
        console.warn('[GoogleAuth] firebase-admin/auth import failed, falling back to Google certs:', importErr);
        authMod = null;
      }
      if (authMod) {
        try {
          const decoded = (await authMod
            .getAuth(adminApp)
            .verifyIdToken(cleanToken, true)) as RawFirebaseIdTokenPayload;
          return extractAndValidateGoogleClaims(decoded);
        } catch (err) {
          if (err instanceof GoogleIdTokenError) throw err;
          const code = (err as { code?: string } | null)?.code || '';
          console.warn('[GoogleAuth] Admin verifyIdToken rejected token:', code || (err instanceof Error ? err.message : 'unknown'));
          throw mapAdminVerifyError(err);
        }
      }
    }
  }

  const projectId = (
    deps.projectId ||
    process.env.FIREBASE_PROJECT_ID ||
    getPublicFirebaseWebConfig()?.projectId ||
    ''
  ).trim();
  if (!projectId) {
    throw new GoogleIdTokenError(
      'Google sign-in is not configured on this server.',
      503,
      'GOOGLE_AUTH_NOT_CONFIGURED'
    );
  }

  const parts = cleanToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new GoogleIdTokenError('Malformed Google ID token.', 401, 'MALFORMED_GOOGLE_TOKEN');
  }
  const [headerB64, payloadB64, signatureB64] = parts;

  let header: { alg?: unknown; kid?: unknown };
  let payload: RawFirebaseIdTokenPayload;
  try {
    header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown }>(headerB64);
    payload = decodeBase64UrlJson<RawFirebaseIdTokenPayload>(payloadB64);
  } catch {
    throw new GoogleIdTokenError('Malformed Google ID token payload.', 401, 'MALFORMED_GOOGLE_TOKEN');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new GoogleIdTokenError('Invalid Google ID token header.', 401, 'INVALID_GOOGLE_HEADER');
  }
  const kid = header.kid.trim();

  const certLoader = deps.fetchCerts || fetchGoogleSecureTokenCerts;
  let certs = await certLoader(false);
  let certPem = certs[kid];
  if (!certPem) {
    certs = await certLoader(true);
    certPem = certs[kid];
  }
  if (!certPem) {
    throw new GoogleIdTokenError(
      'Google ID token signing key could not be verified.',
      401,
      'UNKNOWN_GOOGLE_KEY'
    );
  }

  let signatureValid = false;
  try {
    const signature = Buffer.from(signatureB64, 'base64url');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    signatureValid = verifier.verify(certPem, signature);
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    throw new GoogleIdTokenError('Invalid Google ID token signature.', 401, 'INVALID_GOOGLE_SIGNATURE');
  }

  const nowSec = typeof deps.nowSec === 'number' ? deps.nowSec : Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new GoogleIdTokenError('Google ID token audience mismatch.', 401, 'INVALID_GOOGLE_AUD');
  }
  if (payload.iss !== expectedIssuer) {
    throw new GoogleIdTokenError('Google ID token issuer mismatch.', 401, 'INVALID_GOOGLE_ISS');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec - CLOCK_SKEW_SECONDS) {
    throw new GoogleIdTokenError(
      'Google sign-in session expired. Please try again.',
      401,
      'GOOGLE_TOKEN_EXPIRED'
    );
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + CLOCK_SKEW_SECONDS) {
    throw new GoogleIdTokenError('Invalid Google ID token issue time.', 401, 'INVALID_GOOGLE_IAT');
  }
  if (
    payload.auth_time !== undefined &&
    (typeof payload.auth_time !== 'number' ||
      !Number.isFinite(payload.auth_time) ||
      payload.auth_time > nowSec + CLOCK_SKEW_SECONDS)
  ) {
    throw new GoogleIdTokenError('Invalid Google authentication timestamp.', 401, 'INVALID_GOOGLE_AUTH_TIME');
  }

  return extractAndValidateGoogleClaims(payload);
}

function mapAdminVerifyError(err: unknown): GoogleIdTokenError {
  const code = (err as { code?: string } | null)?.code || '';
  if (code === 'auth/id-token-expired') {
    return new GoogleIdTokenError(
      'Google sign-in session expired. Please try again.',
      401,
      'GOOGLE_TOKEN_EXPIRED'
    );
  }
  if (code === 'auth/id-token-revoked') {
    return new GoogleIdTokenError(
      'Your Google sign-in session was revoked. Please sign in again.',
      401,
      'GOOGLE_TOKEN_REVOKED'
    );
  }
  return new GoogleIdTokenError(
    'Unable to verify your Google sign-in token. Please try again.',
    401,
    'INVALID_GOOGLE_TOKEN'
  );
}
