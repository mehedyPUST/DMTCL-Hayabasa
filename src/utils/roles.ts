import type { SessionRole, UserRole } from '../types/cooperative.ts';

export const ALL_USER_ROLES: readonly UserRole[] = ['admin', 'member'] as const;

export const ALL_SESSION_ROLES: readonly SessionRole[] = [
  'admin',
  'shura_member',
  'accounts_committee',
  'bank_holder',
  'member',
] as const;

const ROLE_PRIORITY: Record<UserRole, number> = {
  admin: 0,
  member: 1,
};

const SESSION_ROLE_PRIORITY: Record<SessionRole, number> = {
  admin: 0,
  shura_member: 1,
  accounts_committee: 2,
  bank_holder: 3,
  member: 4,
};

export interface CommitteeSeatFlags {
  isShuraMember?: boolean;
  isAccountsMember?: boolean;
  isBankHolderMember?: boolean;
  availableSessionRoles?: unknown;
}

export function isUserRole(value: unknown): value is UserRole {
  return value === 'admin' || value === 'member';
}

export function isSessionRole(value: unknown): value is SessionRole {
  return (
    value === 'admin' ||
    value === 'shura_member' ||
    value === 'accounts_committee' ||
    value === 'bank_holder' ||
    value === 'member'
  );
}

export function sessionRoleToBaseRole(sessionRole: SessionRole): UserRole {
  return sessionRole === 'admin' ? 'admin' : 'member';
}

function coerceLegacyRole(value: unknown): UserRole | null {
  if (isUserRole(value)) return value;
  if (value === 'manager') return 'member';
  return null;
}

export function sanitizeRoleArray(rawRoles: unknown): UserRole[] {
  if (!Array.isArray(rawRoles)) return [];
  const seen = new Set<UserRole>();
  for (const item of rawRoles) {
    const coerced = coerceLegacyRole(item);
    if (coerced) {
      seen.add(coerced);
    }
  }
  return Array.from(seen).sort((a, b) => ROLE_PRIORITY[a] - ROLE_PRIORITY[b]);
}

export function sanitizeSessionRoleArray(rawRoles: unknown): SessionRole[] {
  if (!Array.isArray(rawRoles)) return [];
  const seen = new Set<SessionRole>();
  for (const item of rawRoles) {
    if (isSessionRole(item)) {
      seen.add(item);
    } else if (item === 'manager') {
      seen.add('accounts_committee');
    }
  }
  return Array.from(seen).sort((a, b) => SESSION_ROLE_PRIORITY[a] - SESSION_ROLE_PRIORITY[b]);
}

/**
 * Normalizes a user's assigned roles list while staying backward-compatible
 * with legacy single-role records (including retired `manager` values mapped to `member`).
 */
export function normalizeUserRoles(
  primaryRole: unknown,
  roles?: unknown
): UserRole[] {
  const seen = new Set<UserRole>(sanitizeRoleArray(roles));
  const coercedPrimary = coerceLegacyRole(primaryRole);
  if (coercedPrimary) {
    seen.add(coercedPrimary);
  }
  if (seen.size === 0) {
    return ['member'];
  }
  return Array.from(seen).sort((a, b) => ROLE_PRIORITY[a] - ROLE_PRIORITY[b]);
}

/**
 * Resolves all switchable session roles held by a user across base Admin/Member grants
 * and active CommitteeTerm seats (Shura Member, Accounts Committee, Bank Account Holder).
 */
export function resolveAvailableSessionRoles(
  user:
    | {
        role?: unknown;
        roles?: unknown;
        availableSessionRoles?: unknown;
      }
    | null
    | undefined,
  committeeAccess?: CommitteeSeatFlags | null
): SessionRole[] {
  if (!user) return ['member'];
  const baseRoles = normalizeUserRoles(user.role, user.roles);
  const seen = new Set<SessionRole>();

  if (baseRoles.includes('admin')) {
    seen.add('admin');
  }

  const hasExplicitOverviewRoles = Boolean(
    committeeAccess &&
      'availableSessionRoles' in committeeAccess &&
      Array.isArray(committeeAccess.availableSessionRoles)
  );

  if (hasExplicitOverviewRoles) {
    const overviewRoles = sanitizeSessionRoleArray(committeeAccess?.availableSessionRoles);
    const sourceRoles =
      overviewRoles.length > 0 ? overviewRoles : sanitizeSessionRoleArray(user.availableSessionRoles);
    for (const sr of sourceRoles) {
      if (sr === 'admin' && !baseRoles.includes('admin')) continue;
      if (sr === 'member' && !baseRoles.includes('member')) continue;
      seen.add(sr);
    }
  } else if (committeeAccess) {
    if (committeeAccess.isShuraMember) seen.add('shura_member');
    if (committeeAccess.isAccountsMember) seen.add('accounts_committee');
    if (committeeAccess.isBankHolderMember) seen.add('bank_holder');
  } else {
    for (const sr of sanitizeSessionRoleArray(user.availableSessionRoles)) {
      if (sr === 'admin' && !baseRoles.includes('admin')) continue;
      if (sr === 'member' && !baseRoles.includes('member')) continue;
      seen.add(sr);
    }
  }

  if (baseRoles.includes('member')) {
    seen.add('member');
  }

  if (seen.size === 0) {
    seen.add(baseRoles[0] || 'member');
  }

  return Array.from(seen).sort((a, b) => SESSION_ROLE_PRIORITY[a] - SESSION_ROLE_PRIORITY[b]);
}

/**
 * Resolves the effective session role against the user's granted DB roles.
 * Never allows escalating to a role not present in the user's granted roles.
 */
export function resolveEffectiveSessionRole(
  grantedRoles: readonly UserRole[],
  requestedActiveRole?: unknown,
  fallbackPrimaryRole?: unknown
): UserRole {
  const normalizedGranted = normalizeUserRoles(fallbackPrimaryRole, grantedRoles);
  const coercedRequested = coerceLegacyRole(requestedActiveRole);
  if (coercedRequested && normalizedGranted.includes(coercedRequested)) {
    return coercedRequested;
  }
  const coercedFallback = coerceLegacyRole(fallbackPrimaryRole);
  if (coercedFallback && normalizedGranted.includes(coercedFallback)) {
    return coercedFallback;
  }
  return normalizedGranted[0] || 'member';
}

export function resolveEffectiveActiveSessionRole(
  availableRoles: readonly SessionRole[],
  requestedSessionRole?: unknown,
  fallbackBaseRole?: unknown
): SessionRole {
  const normalizedAvailable = sanitizeSessionRoleArray(availableRoles);
  const list = normalizedAvailable.length > 0 ? normalizedAvailable : (['member'] as SessionRole[]);

  if (isSessionRole(requestedSessionRole) && list.includes(requestedSessionRole)) {
    return requestedSessionRole;
  }
  if (requestedSessionRole === 'manager') {
    if (list.includes('accounts_committee')) return 'accounts_committee';
    if (list.includes('shura_member')) return 'shura_member';
    if (list.includes('member')) return 'member';
  }

  const baseRole = coerceLegacyRole(fallbackBaseRole);
  if (baseRole === 'admin' && list.includes('admin')) {
    return 'admin';
  }
  if (baseRole === 'member') {
    const firstMemberSideRole = list.find((r) => r !== 'admin');
    if (firstMemberSideRole) return firstMemberSideRole;
  }
  return list[0] || 'member';
}

export function userHasRole(
  user: { role?: unknown; roles?: unknown } | null | undefined,
  targetRole: UserRole
): boolean {
  if (!user) return false;
  return normalizeUserRoles(user.role, user.roles).includes(targetRole);
}

/**
 * True only when the user holds solely the `admin` role (no `member` role).
 * Pure-admin governance accounts do not participate in monthly dues, loans, or voting.
 * Dual-role accounts (e.g., `['admin', 'member']`) ARE participating cooperative members.
 */
export function isAdminOnlyUser(
  user: { role?: unknown; roles?: unknown } | null | undefined
): boolean {
  if (!user) return false;
  const roles = normalizeUserRoles(user.role, user.roles);
  return roles.length === 1 && roles[0] === 'admin';
}

export function formatAdminOnlyIdCode(num: number): string {
  return `AD${String(Math.max(1, Math.floor(num))).padStart(2, '0')}`;
}

export function parseAdminOnlyIdNumber(code?: string | null): number | null {
  if (!code) return null;
  const normalized = String(code).trim().replace(/\s+/g, '').toUpperCase();
  const match = normalized.match(/^AD-?(\d+)$/i);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function isAdminOnlyIdCode(code?: string | null): boolean {
  return parseAdminOnlyIdNumber(code) !== null;
}

export interface AdminOnlyIdSets {
  userIds: Set<string>;
  codes: Set<string>;
}

export function buildAdminOnlyIdSets(
  users: ReadonlyArray<{
    id?: string;
    role?: unknown;
    roles?: unknown;
    memberCode?: string | null;
    activationMeta?: { memberCode?: string | null } | null;
  }> = []
): AdminOnlyIdSets {
  const userIds = new Set<string>();
  const codes = new Set<string>();
  for (const u of users) {
    if (!isAdminOnlyUser(u)) continue;
    if (u.id) userIds.add(u.id);
    const candidates = [u.memberCode, u.activationMeta?.memberCode];
    for (const raw of candidates) {
      const normalized = String(raw || '').trim().replace(/\s+/g, '').toUpperCase();
      if (normalized && normalized !== 'PENDING') {
        codes.add(normalized);
      }
    }
  }
  return { userIds, codes };
}

export function redactAdminCodeForViewer(
  code: string | undefined | null,
  userId: string | undefined | null,
  sets: AdminOnlyIdSets,
  viewerIsAdmin: boolean
): string {
  const raw = String(code || '').trim();
  if (!raw || viewerIsAdmin) return raw;
  const normalized = raw.replace(/\s+/g, '').toUpperCase();
  if (userId && sets.userIds.has(userId)) return '';
  if (sets.codes.has(normalized) || isAdminOnlyIdCode(normalized)) return '';
  return raw;
}

export function redactTextAdminCodes(
  text: string | undefined | null,
  sets?: AdminOnlyIdSets
): string {
  if (!text) return '';
  let result = String(text).replace(/\bAD-?\d{2,}\b/gi, '[protected]');
  if (sets && sets.codes.size > 0) {
    for (const code of sets.codes) {
      if (!code || code.length < 3) continue;
      const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '[protected]');
    }
  }
  return result;
}

