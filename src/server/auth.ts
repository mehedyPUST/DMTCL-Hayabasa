import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { PublicUser, SessionRole, UserRole } from '../types/cooperative.ts';
import { sanitizeMobileMemberOverviewIcons } from '../utils/mobileOverviewTiles.ts';
import {
  isSessionRole,
  isUserRole,
  normalizeUserRoles,
  resolveEffectiveSessionRole,
  sanitizeSessionRoleArray,
  sessionRoleToBaseRole,
} from '../utils/roles.ts';
import {
  findActiveUserByIds,
  findRevokedTokenIds,
  revokeSessionTokens,
  type StoredUser,
} from './database.ts';
import { sanitizeRegisteredDevices } from './deviceAuthService.ts';

export const SESSION_COOKIE_NAME = 'amanah_session';

let warnedJwtSecret = false;

declare global {
  var __amanahEphemeralJwtSecret: string | undefined;
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (secret && secret.length >= 16) return secret;
  if (!warnedJwtSecret && process.env.NODE_ENV === 'production') {
    warnedJwtSecret = true;
    console.warn(
      '[SECURITY] JWT_SECRET is missing or shorter than 16 characters in production! Using derived fallback secret.'
    );
  }
  if (secret) return secret;
  const derivedSeed = [
    process.env.ENCRYPTION_KEY?.trim(),
    process.env.MONGODB_URI?.trim(),
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim(),
    process.env.FIREBASE_PRIVATE_KEY?.trim(),
    process.env.IMAGEKIT_PRIVATE_KEY?.trim(),
    process.env.SMTP_PASS?.trim(),
  ]
    .filter(Boolean)
    .join('|');
  if (derivedSeed) {
    return crypto
      .createHmac('sha256', 'amanah-coop-jwt-fallback-v1')
      .update(derivedSeed)
      .digest('hex');
  }
  if (!globalThis.__amanahEphemeralJwtSecret) {
    globalThis.__amanahEphemeralJwtSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__amanahEphemeralJwtSecret;
}

export interface AuthenticatedRequest extends Request {
  authUser?: PublicUser;
}

export const DEFAULT_NOTIFICATION_PREFERENCES = {
  inAppAlerts: true,
  emailBallots: true,
  emailRepayments: true,
  soundEnabled: false,
  pushAlerts: true,
};

export interface SanitizeUserOptions {
  activeSessionRole?: SessionRole;
  availableSessionRoles?: SessionRole[];
  sessionRoleLocked?: boolean;
}

export function sanitizeUser(
  user: StoredUser,
  activeRole?: UserRole,
  options?: SanitizeUserOptions
): PublicUser {
  const grantedRoles = normalizeUserRoles(user.role, user.roles);
  const derivedBaseRole = options?.activeSessionRole
    ? sessionRoleToBaseRole(options.activeSessionRole)
    : activeRole;
  const effectiveRole = resolveEffectiveSessionRole(grantedRoles, derivedBaseRole, user.role);
  const safeSessionRole = options?.activeSessionRole
    ? options.activeSessionRole === 'admin' && effectiveRole !== 'admin'
      ? 'member'
      : options.activeSessionRole
    : undefined;
  const availableSessionRoles =
    options?.availableSessionRoles && options.availableSessionRoles.length > 0
      ? sanitizeSessionRoleArray(options.availableSessionRoles)
      : undefined;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: effectiveRole,
    roles: grantedRoles,
    ...(safeSessionRole ? { activeSessionRole: safeSessionRole } : {}),
    ...(availableSessionRoles && availableSessionRoles.length > 0 ? { availableSessionRoles } : {}),
    ...(options?.sessionRoleLocked ? { sessionRoleLocked: true } : {}),
    memberCode: user.memberCode,
    status: user.status,
    joinedAt: user.joinedAt,
    phoneMasked: user.phoneMasked,
    photoUrl: user.photoUrl,
    authProvider: 'password',
    totpEnabled: Boolean(user.totpEnabled && user.encryptedTotpSecret),
    registeredDevices: sanitizeRegisteredDevices(user.registeredDevices),
    notificationPreferences: {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      ...(user.notificationPreferences || {}),
    },
    ...(user.mobileOverviewIcons
      ? {
          mobileOverviewIcons: sanitizeMobileMemberOverviewIcons(user.mobileOverviewIcons, {
            allowManagerTiles:
              effectiveRole === 'admin' ||
              safeSessionRole === 'shura_member' ||
              safeSessionRole === 'accounts_committee' ||
              safeSessionRole === 'bank_holder',
            allowAdminTiles: effectiveRole === 'admin',
          }),
        }
      : {}),
    ...(user.themePreference === 'light' ||
    user.themePreference === 'dark' ||
    user.themePreference === 'classic'
      ? { themePreference: user.themePreference }
      : {}),
    ...(user.mustChangePassword ? { mustChangePassword: true } : {}),
  };
}

export function computeTokenRevocationId(token: string, decodedJti?: string): string {
  const cleanJti = typeof decodedJti === 'string' ? decodedJti.trim() : '';
  if (cleanJti) return `jti:${cleanJti}`;
  const digest = crypto.createHash('sha256').update(token.trim()).digest('hex').slice(0, 40);
  return `sha:${digest}`;
}

export function signAuthToken(
  user: StoredUser,
  activeRole?: UserRole,
  sessionRole?: SessionRole
): string {
  const grantedRoles = normalizeUserRoles(user.role, user.roles);
  const derivedBaseRole = sessionRole ? sessionRoleToBaseRole(sessionRole) : activeRole;
  const effectiveRole = resolveEffectiveSessionRole(grantedRoles, derivedBaseRole, user.role);
  const safeSessionRole =
    sessionRole && isSessionRole(sessionRole)
      ? sessionRole === 'admin' && effectiveRole !== 'admin'
        ? 'member'
        : sessionRole
      : undefined;
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: effectiveRole,
      activeRole: effectiveRole,
      ...(safeSessionRole ? { sessionRole: safeSessionRole } : {}),
      tv: user.tokenVersion ?? 0,
    },
    getJwtSecret(),
    { expiresIn: '7d', jwtid: crypto.randomUUID() }
  );
}

export function signActivationChallengeToken(user: StoredUser): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      purpose: 'member_activation',
    },
    getJwtSecret(),
    { expiresIn: '30m' }
  );
}

export function verifyActivationChallengeToken(
  token: string
): { sub: string; email: string } | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as {
      sub?: string;
      email?: string;
      purpose?: string;
    };
    if (!decoded?.sub || !decoded?.email || decoded.purpose !== 'member_activation') {
      return null;
    }
    return { sub: decoded.sub, email: decoded.email };
  } catch {
    return null;
  }
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const protoValues = Array.isArray(forwardedProto)
    ? forwardedProto.join(',')
    : String(forwardedProto || '');
  if (
    protoValues
      .split(',')
      .some((part) => part.trim().toLowerCase() === 'https')
  ) {
    return true;
  }
  if (String(req.headers['x-forwarded-ssl'] || '').trim().toLowerCase() === 'on') {
    return true;
  }
  const origin = String(req.headers.origin || '');
  const referer = String(req.headers.referer || '');
  return origin.startsWith('https://') || referer.startsWith('https://');
}

function parseRawCookieHeaderValues(cookieHeader: string | undefined, name: string): string[] {
  if (!cookieHeader) return [];
  const results: string[] = [];
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== name) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawVal) continue;
    try {
      const decoded = decodeURIComponent(rawVal).trim();
      if (decoded) results.push(decoded);
    } catch {
      results.push(rawVal);
    }
  }
  return results;
}

export function extractSessionTokenCandidates(req: Request): string[] {
  const candidates: string[] = [];
  const pushUnique = (val: unknown) => {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && !candidates.includes(trimmed)) {
        candidates.push(trimmed);
      }
    }
  };

  // Prefer the explicit client-managed session header when present so a fresh login
  // cannot be shadowed by a stale/unpartitioned browser cookie in cross-site iframes.
  const headerRaw = req.headers?.['x-amanah-session'];
  const headerToken = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
  pushUnique(headerToken);

  pushUnique(req.cookies?.[SESSION_COOKIE_NAME]);
  for (const rawCookieVal of parseRawCookieHeaderValues(req.headers?.cookie, SESSION_COOKIE_NAME)) {
    pushUnique(rawCookieVal);
  }

  // Allow query token fallback strictly for GET SSE EventSource and direct browser file downloads
  // that cannot attach custom headers when third-party iframe cookies are blocked.
  if (
    (req.method || 'GET').toUpperCase() === 'GET' &&
    (req.path === '/events' || req.path.startsWith('/reports/'))
  ) {
    pushUnique(req.query?.sessionToken);
  }

  return candidates;
}

export function extractSessionToken(req: Request): string | null {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }

  const headerRaw = req.headers['x-amanah-session'];
  const headerToken = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }

  // Allow query token fallback strictly for GET SSE EventSource and direct browser file downloads
  // that cannot attach custom headers when third-party iframe cookies are blocked.
  if (
    (req.method || 'GET').toUpperCase() === 'GET' &&
    (req.path === '/events' || req.path.startsWith('/reports/'))
  ) {
    const queryToken = req.query?.sessionToken;
    if (typeof queryToken === 'string' && queryToken.trim()) {
      return queryToken.trim();
    }
  }

  return null;
}

export function setAuthCookie(req: Request, res: Response, token: string): void {
  const isHttps = isHttpsRequest(req);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    ...(isHttps ? { partitioned: true } : {}),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);
  // Primary variant matching setAuthCookie (kept first for predictable Set-Cookie ordering)
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    ...(isHttps ? { partitioned: true } : {}),
    path: '/',
    maxAge: 0,
  });

  // Also expire alternate cookie-jar attribute variants (unpartitioned, SameSite=Lax, non-Secure)
  // so legacy or cross-partition amanah_session cookies can never survive sign-out.
  if (isHttps) {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
      maxAge: 0,
    });
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
  } else {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
      maxAge: 0,
    });
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
      maxAge: 0,
    });
  }
}

interface VerifiedSessionCandidate {
  sub: string;
  tokenId: string;
  expiresAt: string;
  tokenVersion: number;
  activeRole?: UserRole;
  sessionRole?: SessionRole;
}

function decodeValidSessionCandidates(candidates: string[]): VerifiedSessionCandidate[] {
  const secret = getJwtSecret();
  const decodedList: VerifiedSessionCandidate[] = [];
  const seenTokenIds = new Set<string>();
  for (const rawToken of candidates) {
    const token = rawToken.trim();
    if (!token) continue;
    try {
      const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as {
        sub?: string;
        jti?: string;
        exp?: number;
        purpose?: string;
        role?: string;
        activeRole?: string;
        sessionRole?: string;
        tv?: number;
      };
      // Reject non-session challenge tokens (e.g., member activation challenge JWT)
      if (!decoded?.sub || decoded.purpose) continue;
      const tokenId = computeTokenRevocationId(token, decoded.jti);
      if (seenTokenIds.has(tokenId)) continue;
      seenTokenIds.add(tokenId);
      const expiresAt =
        typeof decoded.exp === 'number' && Number.isFinite(decoded.exp)
          ? new Date(decoded.exp * 1000).toISOString()
          : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const sessionRole = isSessionRole(decoded.sessionRole) ? decoded.sessionRole : undefined;
      const claimRole = sessionRole
        ? sessionRoleToBaseRole(sessionRole)
        : isUserRole(decoded.activeRole)
          ? decoded.activeRole
          : isUserRole(decoded.role)
            ? decoded.role
            : undefined;
      const tokenVersion =
        typeof decoded.tv === 'number' && Number.isInteger(decoded.tv) && decoded.tv >= 0
          ? decoded.tv
          : 0;
      decodedList.push({
        sub: decoded.sub,
        tokenId,
        expiresAt,
        tokenVersion,
        activeRole: claimRole,
        sessionRole,
      });
    } catch {
      // Try next candidate token (e.g., valid X-Amanah-Session after stale cookie)
    }
  }
  return decodedList;
}

async function verifyCandidateJwtSessions(
  candidates: string[]
): Promise<VerifiedSessionCandidate[]> {
  const decodedList = decodeValidSessionCandidates(candidates);
  if (decodedList.length === 0) return [];

  const revokedIds = await findRevokedTokenIds(decodedList.map((item) => item.tokenId));
  return decodedList.filter((item) => !revokedIds.has(item.tokenId));
}

/** Revoke all valid session tokens presented on a logout request (cookies, header, and optional body). */
export async function revokeRequestSessions(
  req: Request,
  extraTokens: string[] = []
): Promise<number> {
  const candidates = [...extractSessionTokenCandidates(req)];
  for (const extra of extraTokens) {
    if (typeof extra === 'string' && extra.trim() && !candidates.includes(extra.trim())) {
      candidates.push(extra.trim());
    }
  }
  const queryToken = req.query?.sessionToken;
  if (typeof queryToken === 'string' && queryToken.trim() && !candidates.includes(queryToken.trim())) {
    candidates.push(queryToken.trim());
  }

  const decodedList = decodeValidSessionCandidates(candidates);
  if (decodedList.length === 0) return 0;

  await revokeSessionTokens(
    decodedList.map((item) => ({
      id: item.tokenId,
      userId: item.sub,
      expiresAt: item.expiresAt,
    }))
  );
  return decodedList.length;
}

function findMatchingSessionForUser(
  validSessions: VerifiedSessionCandidate[],
  user: StoredUser
): VerifiedSessionCandidate | undefined {
  const currentVersion = user.tokenVersion ?? 0;
  return validSessions.find(
    (s) => s.sub === user.id && s.tokenVersion === currentVersion
  );
}

export async function verifySessionTokensToUser(
  tokens: Array<string | undefined | null>
): Promise<PublicUser | null> {
  const cleanTokens = tokens
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map((t) => t.trim());
  if (cleanTokens.length === 0) return null;
  const validSessions = await verifyCandidateJwtSessions(cleanTokens);
  if (validSessions.length === 0) return null;
  const validSubs = Array.from(new Set(validSessions.map((s) => s.sub)));
  try {
    const user = await findActiveUserByIds(validSubs);
    if (!user) return null;
    const matchedSession = findMatchingSessionForUser(validSessions, user);
    if (!matchedSession) return null;
    return sanitizeUser(
      user,
      matchedSession.activeRole,
      matchedSession.sessionRole
        ? { activeSessionRole: matchedSession.sessionRole, sessionRoleLocked: true }
        : undefined
    );
  } catch {
    return null;
  }
}

export async function verifySessionTokenToUser(
  token: string | undefined | null
): Promise<PublicUser | null> {
  return verifySessionTokensToUser([token]);
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const candidates = extractSessionTokenCandidates(req);
  if (candidates.length === 0) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const validSessions = await verifyCandidateJwtSessions(candidates);
  if (validSessions.length === 0) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const validSubs = Array.from(new Set(validSessions.map((s) => s.sub)));

  let user: StoredUser | null;
  try {
    user = await findActiveUserByIds(validSubs);
  } catch (err) {
    console.error('[Auth] User lookup error during session verification:', err);
    res.status(503).json({ error: 'Authentication service temporarily unavailable.' });
    return;
  }

  if (!user) {
    res.status(401).json({ error: 'Account is inactive or not found.' });
    return;
  }

  const matchedSession = findMatchingSessionForUser(validSessions, user);
  if (!matchedSession) {
    res.status(401).json({
      error: 'Session invalidated after a recent password or security update. Please sign in again.',
    });
    return;
  }
  req.authUser = sanitizeUser(
    user,
    matchedSession.activeRole,
    matchedSession.sessionRole
      ? { activeSessionRole: matchedSession.sessionRole, sessionRoleLocked: true }
      : undefined
  );

  if (user.mustChangePassword) {
    const requestPath = String(req.originalUrl || req.path || '').split('?')[0];
    const allowedWhileForced =
      requestPath === '/api/auth/me' ||
      requestPath === '/api/auth/logout' ||
      requestPath === '/api/profile/password' ||
      requestPath === '/auth/me' ||
      requestPath === '/auth/logout' ||
      requestPath === '/profile/password';
    if (!allowedWhileForced) {
      res.status(403).json({
        error: 'Please set a new personal password before continuing.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
      return;
    }
  }
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: `Access denied. Requires one of: ${allowedRoles.join(', ')}.`,
      });
      return;
    }
    next();
  };
}

export async function resolveOptionalAuthUser(
  req: AuthenticatedRequest
): Promise<PublicUser | null> {
  if (req.authUser) return req.authUser;
  try {
    const candidates = extractSessionTokenCandidates(req);
    if (candidates.length === 0) return null;
    const validSessions = await verifyCandidateJwtSessions(candidates);
    if (validSessions.length === 0) return null;
    const validSubs = Array.from(new Set(validSessions.map((s) => s.sub)));
    const user = await findActiveUserByIds(validSubs);
    if (!user) return null;
    const matchedSession = findMatchingSessionForUser(validSessions, user);
    if (!matchedSession) return null;
    const sanitized = sanitizeUser(
      user,
      matchedSession.activeRole,
      matchedSession.sessionRole
        ? { activeSessionRole: matchedSession.sessionRole, sessionRoleLocked: true }
        : undefined
    );
    req.authUser = sanitized;
    return sanitized;
  } catch {
    return null;
  }
}

export function validateSameOriginRequest(req: Request): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const originHeader = typeof req.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  const refererHeader =
    typeof req.headers?.referer === 'string' ? req.headers.referer.trim() : '';

  if (originHeader.toLowerCase() === 'null') {
    return false;
  }

  // Browser custom session headers cannot be forged across origins without CORS preflight approval.
  const customSessionHeader = req.headers?.['x-amanah-session'];
  const hasExplicitSessionHeader =
    typeof customSessionHeader === 'string'
      ? customSessionHeader.trim().length > 0
      : Array.isArray(customSessionHeader) && Boolean(customSessionHeader[0]?.trim());
  if (hasExplicitSessionHeader) {
    return true;
  }

  const candidateSource = originHeader || refererHeader;
  if (!candidateSource) {
    return true;
  }

  let sourceHost = '';
  try {
    sourceHost = new URL(candidateSource).host.toLowerCase();
  } catch {
    return false;
  }
  if (!sourceHost) return false;

  const allowedHosts = new Set<string>();
  const addHost = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    for (const part of raw.split(',')) {
      const clean = part.trim().toLowerCase();
      if (clean) allowedHosts.add(clean);
    }
  };
  addHost(req.headers?.['x-forwarded-host']);
  addHost(req.headers?.host);
  for (const envUrl of [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_URL,
  ]) {
    if (!envUrl) continue;
    const trimmed = envUrl.trim();
    if (!trimmed) continue;
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      allowedHosts.add(new URL(normalized).host.toLowerCase());
    } catch {
      // ignore malformed URL
    }
  }

  if (allowedHosts.size === 0) {
    return true;
  }
  return allowedHosts.has(sourceHost);
}

export function enforceCsrfProtection(req: Request, res: Response, next: NextFunction): void {
  if (!validateSameOriginRequest(req)) {
    res.status(403).json({ error: 'Cross-site request origin rejected.' });
    return;
  }
  next();
}
