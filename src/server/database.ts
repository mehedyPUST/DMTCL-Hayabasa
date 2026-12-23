import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MongoClient, type Db } from 'mongodb';
import type {
  AuditLogEntry,
  CommitteeTerm,
  Saving,
  CoopMeeting,
  CoopNotice,
  DecisionPoll,
  EmailNotification,
  EmailQueueItem,
  EncryptedEnvelope,
  FaqItem,
  FcmDeviceTokenRecord,
  FundConfig,
  HalalProject,
  QardHasanRequest,
  MobileMemberOverviewIconsConfig,
  MonthlyPaymentOrderBatch,
  NotificationPreferences,
  P2pPaymentAssignment,
  PasswordResetRequest,
  PreApprovedPhoneRecord,
  ProfileChangeRequest,
  ThemePreference,
  UsedActivationOtpRecord,
  UserRole,
  UserStatus,
} from '../types/cooperative.ts';
import { isAdminOnlyUser } from '../utils/roles.ts';
import {
  isValidYearMonth,
  normalizeSavingRateReviews,
  normalizeSavingScheduleEntries,
} from '../utils/contributionSchedule.ts';
import { sortFaqItems } from '../utils/faqDefaults.ts';
import { sanitizeMobileMemberOverviewIcons } from '../utils/mobileOverviewTiles.ts';
import { normalizeBdMobile } from '../utils/phoneWhitelist.ts';
import { DEFAULT_PROJECT_START_DATE, isValidIsoDateYmd } from '../utils/projectDates.ts';
import { backfillLegacyQardHasanApplicationIds } from '../utils/loanApplicationId.ts';
import { normalizeUserRoles, resolveEffectiveSessionRole } from '../utils/roles.ts';

export interface StoredRegisteredDevice {
  deviceId: string;
  deviceName: string;
  pinHash: string;
  deviceSecretHash: string;
  failedAttempts: number;
  lockedUntil?: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface StoredMemberActivationMeta {
  memberCode: string;
  issuedAt: string;
  issuedById: string;
  issuedByName: string;
  emailSent: boolean;
  emailSentAt?: string;
  emailError?: string;
  activatedAt?: string;
  agreementAcceptedAt?: string;
  failedAttempts?: number;
  lastFailedAt?: string;
}

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  googleUid?: string;
  authProvider?: 'password' | 'google' | 'both';
  role: UserRole;
  roles?: UserRole[];
  memberCode: string;
  status: UserStatus;
  joinedAt: string;
  phoneMasked?: string;
  photoUrl?: string;
  totpEnabled?: boolean;
  encryptedTotpSecret?: EncryptedEnvelope;
  registeredDevices?: StoredRegisteredDevice[];
  tokenVersion?: number;
  notificationPreferences?: NotificationPreferences;
  mobileOverviewIcons?: MobileMemberOverviewIconsConfig | null;
  themePreference?: ThemePreference;
  encryptedRegistrationDetails?: EncryptedEnvelope;
  encryptedActivationOtp?: EncryptedEnvelope;
  activationMeta?: StoredMemberActivationMeta;
  passwordResetOtp?: StoredPasswordResetOtp;
  deleteMemberOtp?: StoredAdminDeleteMemberOtp;
  mustChangePassword?: boolean;
}

export interface StoredPasswordResetOtp {
  otpHash: string;
  salt: string;
  issuedAt: string;
  expiresAt: string;
  failedAttempts: number;
  lastFailedAt?: string;
}

export interface StoredAdminDeleteMemberOtp {
  targetUserId: string;
  otpHash: string;
  salt: string;
  issuedAt: string;
  expiresAt: string;
  failedAttempts: number;
  lastFailedAt?: string;
}

export interface RevokedTokenRecord {
  id: string;
  userId?: string;
  revokedAt: string;
  expiresAt: string;
}

export interface DatabaseState {
  users: StoredUser[];
  fundConfig: FundConfig;
  savings: Saving[];
  qardHasans: QardHasanRequest[];
  halalProjects: HalalProject[];
  emailNotifications: EmailNotification[];
  auditLogs: AuditLogEntry[];
  decisionPolls?: DecisionPoll[];
  meetings?: CoopMeeting[];
  notices?: CoopNotice[];
  profileChangeRequests?: ProfileChangeRequest[];
  passwordResetRequests?: PasswordResetRequest[];
  emailQueue?: EmailQueueItem[];
  faqs?: FaqItem[];
  preApprovedPhones?: PreApprovedPhoneRecord[];
  usedActivationOtps?: UsedActivationOtpRecord[];
  revokedTokens?: RevokedTokenRecord[];
  fcmTokens?: FcmDeviceTokenRecord[];
  committeeTerms?: CommitteeTerm[];
  p2pAssignments?: P2pPaymentAssignment[];
  monthlyPaymentOrderBatches?: MonthlyPaymentOrderBatch[];
}

/** Centralized MongoDB collection registry (physical collection names preserved for backwards compatibility). */
export const DATABASE_COLLECTIONS = {
  users: 'users',
  fundConfig: 'fundConfig',
  savings: 'savings',
  qardHasans: 'qardHasans',
  halalProjects: 'halalProjects',
  notifications: 'emailNotifications',
  auditLogs: 'auditLogs',
  decisionPolls: 'decisionPolls',
  meetings: 'meetings',
  notices: 'notices',
  profileChangeRequests: 'profileChangeRequests',
  passwordResetRequests: 'passwordResetRequests',
  emailQueue: 'emailQueue',
  faqs: 'faqs',
  preApprovedPhones: 'preApprovedPhones',
  usedActivationOtps: 'usedActivationOtps',
  revokedTokens: 'revokedTokens',
  pushDeviceTokens: 'fcmTokens',
  committeeTerms: 'committeeTerms',
  p2pAssignments: 'p2pAssignments',
  monthlyPaymentOrderBatches: 'monthlyPaymentOrderBatches',
} as const;

export const DEFAULT_FUND_CONFIG_ID = 'default-config';

const LOCAL_DATABASE_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'jiran-data')
  : path.resolve(/* turbopackIgnore: true */ process.cwd(), 'data');
const LOCAL_DATABASE_FILE = path.join(/* turbopackIgnore: true */ LOCAL_DATABASE_DIR, 'jiran-database.json');
const LEGACY_LOCAL_DATABASE_FILE = path.join(/* turbopackIgnore: true */ LOCAL_DATABASE_DIR, 'jiran-coop-vault.json');

export type StorageEngine = 'mongodb_atlas' | 'encrypted_local_vault';

export type StorageReason =
  | 'connected'
  | 'missing_uri'
  | 'placeholder_uri'
  | 'invalid_uri_scheme'
  | 'connection_failed';

export interface StorageDiagnostic {
  storageEngine: StorageEngine;
  storageReason: StorageReason;
  connectionErrorCode: string | null;
}

interface TimedCacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface UserBootstrapSummary {
  hasMembers: boolean;
  activeMembersCount: number;
  activeReferences: Array<{ name: string; memberCode: string }>;
}

interface DatabaseRuntimeState {
  databaseClient: MongoClient | null;
  database: Db | null;
  storageEngine: StorageEngine;
  storageReason: StorageReason;
  connectionErrorCode: string | null;
  initialized: boolean;
  lastConnectionAttemptAt: number;
  initPromise: Promise<StorageEngine> | null;
  cachedLocalDatabaseState: DatabaseState | null;
  localDatabaseMtimeMs: number | null;
  databaseWriteQueue: Promise<void>;
  databaseStateCache: DatabaseState | null;
  databaseStateCacheExpiresAt: number;
  databaseLoadPromise: Promise<DatabaseState> | null;
  userCache: Map<string, TimedCacheEntry<StoredUser | null>>;
  fundConfigCache: TimedCacheEntry<FundConfig> | null;
  faqsCache: TimedCacheEntry<FaqItem[]> | null;
  preApprovedPhonesCache: TimedCacheEntry<PreApprovedPhoneRecord[]> | null;
  noticesCache: TimedCacheEntry<CoopNotice[]> | null;
  bootstrapSummaryCache: TimedCacheEntry<UserBootstrapSummary> | null;
  revokedTokenIds: Map<string, number>;
  revokedTokenIndexesReady: boolean;
  notificationsCommitHook:
    | ((addedNotifications: EmailNotification[], nextState: DatabaseState) => Promise<void>)
    | null;
}

const IS_SERVERLESS =
  process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATABASE_RETRY_COOLDOWN_MS = 15_000;
const DATABASE_WRITE_RETRY_COOLDOWN_MS = 1_500;
const DATABASE_STATE_CACHE_TTL_MS = IS_SERVERLESS ? 3_000 : 5_000;
const PUBLIC_SLICE_CACHE_TTL_MS = IS_SERVERLESS ? 10_000 : 15_000;
const SCHEMA_INIT_VERSION = 3;

const globalForDatabase = globalThis as typeof globalThis & {
  __jiranDatabaseRuntime?: DatabaseRuntimeState;
};

const runtime: DatabaseRuntimeState =
  globalForDatabase.__jiranDatabaseRuntime ??
  (globalForDatabase.__jiranDatabaseRuntime = {
    databaseClient: null,
    database: null,
    storageEngine: 'encrypted_local_vault',
    storageReason: 'missing_uri',
    connectionErrorCode: null,
    initialized: false,
    lastConnectionAttemptAt: 0,
    initPromise: null,
    cachedLocalDatabaseState: null,
    localDatabaseMtimeMs: null,
    databaseWriteQueue: Promise.resolve(),
    databaseStateCache: null,
    databaseStateCacheExpiresAt: 0,
    databaseLoadPromise: null,
    userCache: new Map(),
    fundConfigCache: null,
    faqsCache: null,
    preApprovedPhonesCache: null,
    noticesCache: null,
    bootstrapSummaryCache: null,
    revokedTokenIds: new Map(),
    revokedTokenIndexesReady: false,
    notificationsCommitHook: null,
  });

export function registerNotificationCommitHook(
  hook: ((addedNotifications: EmailNotification[], nextState: DatabaseState) => Promise<void>) | null
): void {
  runtime.notificationsCommitHook = hook;
}

// Ensure fields exist if runtime survived hot reload from an older shape
if (!runtime.userCache) runtime.userCache = new Map();
if (!runtime.revokedTokenIds) runtime.revokedTokenIds = new Map();
if (runtime.localDatabaseMtimeMs === undefined) runtime.localDatabaseMtimeMs = null;

function invalidateReadCaches(): void {
  runtime.databaseStateCache = null;
  runtime.databaseStateCacheExpiresAt = 0;
  runtime.userCache.clear();
  runtime.fundConfigCache = null;
  runtime.faqsCache = null;
  runtime.preApprovedPhonesCache = null;
  runtime.noticesCache = null;
  runtime.bootstrapSummaryCache = null;
}

function hydrateReadCachesFromState(state: DatabaseState): void {
  const now = Date.now();
  runtime.databaseStateCache = structuredClone(state);
  runtime.databaseStateCacheExpiresAt = now + DATABASE_STATE_CACHE_TTL_MS;
  runtime.userCache.clear();
  runtime.fundConfigCache = {
    value: structuredClone(state.fundConfig),
    expiresAt: now + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  runtime.faqsCache = {
    value: sortFaqItems(Array.isArray(state.faqs) ? structuredClone(state.faqs) : []),
    expiresAt: now + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  runtime.preApprovedPhonesCache = {
    value: Array.isArray(state.preApprovedPhones)
      ? structuredClone(state.preApprovedPhones)
      : [],
    expiresAt: now + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  runtime.noticesCache = {
    value: structuredClone(state.notices || []),
    expiresAt: now + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  const activeUsers = state.users.filter((u) => u.status === 'active' && !isAdminOnlyUser(u));
  runtime.bootstrapSummaryCache = {
    value: {
      hasMembers: state.users.length > 0,
      activeMembersCount: activeUsers.length,
      activeReferences: activeUsers.map((u) => ({ name: u.name, memberCode: u.memberCode })),
    },
    expiresAt: now + PUBLIC_SLICE_CACHE_TTL_MS,
  };
}

export function parseMongoConnectionUri(rawUri: string | undefined): {
  uri: string | null;
  reason: Exclude<StorageReason, 'connected' | 'connection_failed'> | null;
} {
  if (!rawUri) {
    return { uri: null, reason: 'missing_uri' };
  }
  let cleaned = rawUri.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) {
    return { uri: null, reason: 'missing_uri' };
  }
  if (/<(username|password|db_password|cluster)>/i.test(cleaned)) {
    return { uri: null, reason: 'placeholder_uri' };
  }
  if (!/^mongodb(\+srv)?:\/\//i.test(cleaned)) {
    return { uri: null, reason: 'invalid_uri_scheme' };
  }
  return { uri: cleaned, reason: null };
}

function extractSafeErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return 'UNKNOWN_ERROR';
  const e = err as { name?: unknown; code?: unknown; codeName?: unknown };
  const codeName = typeof e.codeName === 'string' && e.codeName.trim() ? e.codeName.trim() : null;
  const code =
    typeof e.code === 'string' || typeof e.code === 'number' ? String(e.code).trim() : null;
  const name = typeof e.name === 'string' && e.name.trim() ? e.name.trim() : null;
  if (name && codeName) return `${name}:${codeName}`;
  if (name && code) return `${name}:${code}`;
  return name || codeName || code || 'CONNECTION_ERROR';
}

/** Empty cooperative vault — no demo users, loans, or sample content.
 *  Fund defaults are starting values only; admins change them in Site Settings.
 *  The first registered account becomes the bootstrap admin (see /auth/register). */
export function createEmptyDatabaseState(): DatabaseState {
  const now = new Date().toISOString();
  const fundConfig: FundConfig = {
    id: DEFAULT_FUND_CONFIG_ID,
    fundName: 'Jiran — Joint Capital & Housing Fund Group',
    currency: 'BDT',
    monthlySavingAmount: 10000,
    maxQardHasanAmount: 100000,
    maxInstallmentMonths: 10,
    voteThresholdNumerator: 3,
    voteThresholdDenominator: 4,
    projectStartDate: '2027-01-01',
    maturityDate: '2031-12-31',
    maxMembersCap: 18,
    membershipIntakeDeadline: '2027-07-31',
    qardHasanSavingsCapPct: 75,
    monthlyDueDay: 5,
    registrationFeeAmount: 0,
    monthlyReportAutoEmail: true,
    constitutionPdfUrl: '/assets/aistudio/Housing_Fund_Group_3821a742.pdf',
    constitutionPdfName: 'Jiran-Housing-Fund-Constitution.pdf',
    halalInvestmentThesis:
      'Jiran Housing Fund (Jan 2027 – Dec 2031): Jointly purchase land in Dhaka and build a Shariah-compliant, interest-free community housing society with 75% General Council approval and share-based flat allocation.',
    updatedAt: now,
    updatedBy: 'System',
  };

  return {
    users: [],
    fundConfig,
    savings: [],
    qardHasans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
    decisionPolls: [],
    meetings: [],
    notices: [],
    profileChangeRequests: [],
    passwordResetRequests: [],
    emailQueue: [],
    faqs: [],
    preApprovedPhones: [],
    usedActivationOtps: [],
    revokedTokens: [],
    fcmTokens: [],
    committeeTerms: [],
    p2pAssignments: [],
    monthlyPaymentOrderBatches: [],
  };
}

/** Drop records whose owner user no longer exists (structure hygiene only). */
function purgeOrphanRecords(state: DatabaseState): { state: DatabaseState; changed: boolean } {
  let changed = false;
  const realUserIds = new Set((state.users || []).map((u) => u.id));

  const beforeSavings = (state.savings || []).length;
  state.savings = (state.savings || []).filter((c) => realUserIds.has(c.userId));
  if (state.savings.length !== beforeSavings) changed = true;

  const beforeQardHasans = (state.qardHasans || []).length;
  state.qardHasans = (state.qardHasans || []).filter((l) => realUserIds.has(l.borrowerId));
  if (state.qardHasans.length !== beforeQardHasans) changed = true;

  const beforeNotifs = (state.emailNotifications || []).length;
  state.emailNotifications = (state.emailNotifications || []).filter(
    (n) => !n.recipientUserId || realUserIds.has(n.recipientUserId)
  );
  if (state.emailNotifications.length !== beforeNotifs) changed = true;

  const beforeTokens = (state.fcmTokens || []).length;
  state.fcmTokens = (state.fcmTokens || []).filter(
    (t) => t && typeof t.token === 'string' && t.token.trim().length > 0 && realUserIds.has(t.userId)
  );
  if (state.fcmTokens.length !== beforeTokens) changed = true;

  const beforeP2p = (state.p2pAssignments || []).length;
  state.p2pAssignments = (state.p2pAssignments || []).filter(
    (a) => realUserIds.has(a.payerUserId) && realUserIds.has(a.recipientUserId)
  );
  if (state.p2pAssignments.length !== beforeP2p) changed = true;

  return { state, changed };
}

export function normalizeDatabaseState(state: DatabaseState): DatabaseState {
  purgeOrphanRecords(state);
  state.users = (state.users || []).map((u) => {
    const normalizedRoles = normalizeUserRoles(u.role, u.roles);
    const normalizedPrimary = resolveEffectiveSessionRole(normalizedRoles, u.role, u.role);
    if (
      normalizedPrimary === u.role &&
      Array.isArray(u.roles) &&
      JSON.stringify(u.roles) === JSON.stringify(normalizedRoles)
    ) {
      return u;
    }
    return {
      ...u,
      role: normalizedPrimary,
      roles: normalizedRoles,
    };
  });
  state.emailNotifications = Array.isArray(state.emailNotifications)
    ? state.emailNotifications
    : [];
  state.decisionPolls = Array.isArray(state.decisionPolls)
    ? state.decisionPolls
    : [];
  state.meetings = Array.isArray(state.meetings)
    ? state.meetings
        .filter((raw): raw is CoopMeeting => Boolean(raw && typeof raw === 'object'))
        .map((m) => {
          const toIso = (val: unknown): string | undefined => {
            if (val instanceof Date && Number.isFinite(val.getTime())) return val.toISOString();
            if (typeof val === 'string' && val.trim()) return val.trim();
            return undefined;
          };
          const rawStatus =
            typeof m.status === 'string' ? m.status.trim().toLowerCase() : 'scheduled';
          const normalizedStatus: CoopMeeting['status'] =
            rawStatus === 'completed' || rawStatus === 'cancelled' ? rawStatus : 'scheduled';
          const scheduledFor = toIso(m.scheduledFor) || toIso(m.createdAt) || new Date().toISOString();
          const createdAt = toIso(m.createdAt) || scheduledFor;
          const completedAt = toIso(m.completedAt);
          const minutesRecordedAt = toIso(m.minutesRecordedAt);
          const reminder30SentAt = toIso(m.reminder30SentAt);
          const reminder30ForScheduledFor = toIso(m.reminder30ForScheduledFor);
          const normalizedMinutesEntries = Array.isArray(m.minutesEntries)
            ? m.minutesEntries
                .filter((entry) => Boolean(entry && typeof entry === 'object'))
                .map((entry) => ({
                  ...entry,
                  id: String(entry.id || `min-${Date.now()}`),
                  authorId: String(entry.authorId || ''),
                  authorName: String(entry.authorName || 'Member'),
                  minutes: String(entry.minutes || ''),
                  recordedAt: toIso(entry.recordedAt) || createdAt,
                  ...(toIso(entry.updatedAt) ? { updatedAt: toIso(entry.updatedAt) } : {}),
                }))
            : [];
          const platformLink =
            typeof m.platformLink === 'string' && m.platformLink.trim()
              ? m.platformLink.trim()
              : undefined;
          const locationOrLink =
            typeof m.locationOrLink === 'string' && m.locationOrLink.trim()
              ? m.locationOrLink.trim()
              : platformLink || '';
          const normalizedRescheduleRequests = Array.isArray(m.rescheduleRequests)
            ? m.rescheduleRequests
                .filter((reqItem) => Boolean(reqItem && typeof reqItem === 'object'))
                .map((reqItem) => {
                  const rs = String(reqItem.status || 'pending').trim().toLowerCase();
                  const status: import('../types/cooperative.ts').MeetingRescheduleRequestStatus =
                    rs === 'rescheduled' || rs === 'declined' ? rs : 'pending';
                  const resolvedAt = toIso(reqItem.resolvedAt);
                  const newScheduledFor = toIso(reqItem.newScheduledFor);
                  return {
                    id: String(reqItem.id || `rsch-${Date.now()}`),
                    meetingId: String(reqItem.meetingId || m.id || ''),
                    requesterId: String(reqItem.requesterId || ''),
                    requesterName: String(reqItem.requesterName || 'Member'),
                    requesterCode: String(reqItem.requesterCode || ''),
                    reason: String(reqItem.reason || ''),
                    originalScheduledFor: toIso(reqItem.originalScheduledFor) || scheduledFor,
                    status,
                    requestedAt: toIso(reqItem.requestedAt) || createdAt,
                    ...(resolvedAt ? { resolvedAt } : {}),
                    ...(reqItem.resolvedById ? { resolvedById: String(reqItem.resolvedById) } : {}),
                    ...(reqItem.resolvedByName ? { resolvedByName: String(reqItem.resolvedByName) } : {}),
                    ...(reqItem.resolutionNote ? { resolutionNote: String(reqItem.resolutionNote) } : {}),
                    ...(newScheduledFor ? { newScheduledFor } : {}),
                  };
                })
            : [];
          return {
            ...m,
            id: String(m.id || `mtg-${Date.now()}`),
            title: String(m.title || 'Untitled Meeting'),
            agenda: typeof m.agenda === 'string' ? m.agenda : '',
            scheduledFor,
            createdAt,
            ...(completedAt ? { completedAt } : {}),
            ...(minutesRecordedAt ? { minutesRecordedAt } : {}),
            ...(reminder30SentAt ? { reminder30SentAt } : {}),
            ...(reminder30ForScheduledFor ? { reminder30ForScheduledFor } : {}),
            locationOrLink,
            ...(platformLink ? { platformLink } : {}),
            status: normalizedStatus,
            createdById: String(m.createdById || ''),
            createdByName: String(m.createdByName || 'Governance'),
            rsvps: Array.isArray(m.rsvps) ? m.rsvps : [],
            rescheduleRequests: normalizedRescheduleRequests,
            minutesEntries: normalizedMinutesEntries,
            attendedMemberIds: Array.isArray(m.attendedMemberIds) ? m.attendedMemberIds : [],
            ...(Array.isArray(m.audienceMemberIds) ? { audienceMemberIds: m.audienceMemberIds } : {}),
          };
        })
    : [];
  state.notices = Array.isArray(state.notices)
    ? state.notices
    : [];
  state.profileChangeRequests = Array.isArray(state.profileChangeRequests)
    ? state.profileChangeRequests
    : [];
  state.passwordResetRequests = Array.isArray(state.passwordResetRequests)
    ? state.passwordResetRequests
    : [];
  state.emailQueue = Array.isArray(state.emailQueue)
    ? state.emailQueue
    : [];
  state.usedActivationOtps = Array.isArray(state.usedActivationOtps)
    ? state.usedActivationOtps
    : [];
  state.fcmTokens = Array.isArray(state.fcmTokens) ? state.fcmTokens : [];
  state.committeeTerms = Array.isArray(state.committeeTerms)
    ? state.committeeTerms.map((term) => {
        const bankHolders = Array.isArray(term.bankHolderMembers) ? term.bankHolderMembers : [];
        const rawSmsId =
          typeof term.smsReceiverMemberId === 'string' && term.smsReceiverMemberId.trim()
            ? term.smsReceiverMemberId.trim()
            : bankHolders.find((m) => m.isSmsReceiver)?.memberId;
        const resolvedSmsId =
          rawSmsId && bankHolders.some((m) => m.memberId === rawSmsId) ? rawSmsId : undefined;
        return {
          ...term,
          shuraMembers: Array.isArray(term.shuraMembers) ? term.shuraMembers : [],
          accountsMembers: Array.isArray(term.accountsMembers) ? term.accountsMembers : [],
          bankHolderMembers: bankHolders.map((seat) => {
            if (resolvedSmsId && seat.memberId === resolvedSmsId) {
              return { ...seat, isSmsReceiver: true };
            }
            if ('isSmsReceiver' in seat) {
              const rest = { ...seat };
              delete rest.isSmsReceiver;
              return rest;
            }
            return seat;
          }),
          ...(resolvedSmsId ? { smsReceiverMemberId: resolvedSmsId } : { smsReceiverMemberId: undefined }),
        };
      })
    : [];
  state.p2pAssignments = Array.isArray(state.p2pAssignments) ? state.p2pAssignments : [];
  state.monthlyPaymentOrderBatches = Array.isArray(state.monthlyPaymentOrderBatches)
    ? state.monthlyPaymentOrderBatches
    : [];
  const nowMs = Date.now();
  state.revokedTokens = Array.isArray(state.revokedTokens)
    ? state.revokedTokens.filter((entry) => {
        if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) return false;
        const expMs = Date.parse(entry.expiresAt);
        return Number.isFinite(expMs) && expMs > nowMs;
      })
    : [];
  state.faqs = Array.isArray(state.faqs) ? sortFaqItems(state.faqs) : [];
  if (!Array.isArray(state.preApprovedPhones)) {
    state.preApprovedPhones = [];
  } else {
    const seenPhones = new Set<string>();
    const cleanPhones: PreApprovedPhoneRecord[] = [];
    for (const item of state.preApprovedPhones) {
      if (!item) continue;
      const canonical = normalizeBdMobile(item.phone);
      if (!canonical || seenPhones.has(canonical)) continue;
      seenPhones.add(canonical);
      cleanPhones.push({
        ...item,
        id: item.id || `prephone-${canonical}`,
        phone: canonical,
        addedByName: item.addedByName || 'Administrator',
        addedAt: item.addedAt || new Date().toISOString(),
      });
    }
    state.preApprovedPhones = cleanPhones;
  }
  if (state.fundConfig) {
    if ('guarantorThresholdAmount' in state.fundConfig) {
      delete (state.fundConfig as unknown as Record<string, unknown>).guarantorThresholdAmount;
    }
    if ('requiredGuarantorsCount' in state.fundConfig) {
      delete (state.fundConfig as unknown as Record<string, unknown>).requiredGuarantorsCount;
    }
    if ('managerCycleMonths' in state.fundConfig) {
      delete (state.fundConfig as unknown as Record<string, unknown>).managerCycleMonths;
    }
    if ('managerCycleStartDate' in state.fundConfig) {
      delete (state.fundConfig as unknown as Record<string, unknown>).managerCycleStartDate;
    }
    if (!isValidIsoDateYmd(state.fundConfig.projectStartDate)) {
      state.fundConfig.projectStartDate = DEFAULT_PROJECT_START_DATE;
    }
    if (state.fundConfig.monthlyReportAutoEmail === undefined) {
      state.fundConfig.monthlyReportAutoEmail = true;
    }
    if (state.fundConfig.qardHasanSavingsCapPct === undefined) {
      state.fundConfig.qardHasanSavingsCapPct = 75;
    }
    if (state.fundConfig.monthlyDueDay === undefined) {
      state.fundConfig.monthlyDueDay = 5;
    }
    if (!state.fundConfig.maxQardHasanAmount || state.fundConfig.maxQardHasanAmount <= 0) {
      state.fundConfig.maxQardHasanAmount = 100000;
    }
    if ('maxQardHasansPerYear' in state.fundConfig) {
      delete (state.fundConfig as unknown as Record<string, unknown>).maxQardHasansPerYear;
    }
    if (state.fundConfig.monthlySavingSchedule !== undefined) {
      const normalizedSchedule = normalizeSavingScheduleEntries(
        state.fundConfig.monthlySavingSchedule
      );
      if (normalizedSchedule.length > 0) {
        state.fundConfig.monthlySavingSchedule = normalizedSchedule;
      } else {
        delete state.fundConfig.monthlySavingSchedule;
      }
    }
    if (
      state.fundConfig.monthlySavingEffectiveMonth !== undefined &&
      !isValidYearMonth(state.fundConfig.monthlySavingEffectiveMonth)
    ) {
      delete state.fundConfig.monthlySavingEffectiveMonth;
    }
    if (state.fundConfig.savingReviewIntervalMonths !== undefined) {
      const interval = Number(state.fundConfig.savingReviewIntervalMonths);
      if (Number.isInteger(interval) && interval >= 1 && interval <= 24) {
        state.fundConfig.savingReviewIntervalMonths = interval;
      } else {
        delete state.fundConfig.savingReviewIntervalMonths;
      }
    }
    if (state.fundConfig.savingRateReviews !== undefined) {
      const normalizedReviews = normalizeSavingRateReviews(
        state.fundConfig.savingRateReviews
      );
      if (normalizedReviews.length > 0) {
        state.fundConfig.savingRateReviews = normalizedReviews;
      } else {
        delete state.fundConfig.savingRateReviews;
      }
    }
    if (
      state.fundConfig.lastSavingRateReviewMonth !== undefined &&
      !isValidYearMonth(state.fundConfig.lastSavingRateReviewMonth)
    ) {
      delete state.fundConfig.lastSavingRateReviewMonth;
    }
    if (
      state.fundConfig.lastSavingRateReviewOutcome !== undefined &&
      state.fundConfig.lastSavingRateReviewOutcome !== 'kept' &&
      state.fundConfig.lastSavingRateReviewOutcome !== 'changed'
    ) {
      delete state.fundConfig.lastSavingRateReviewOutcome;
    }
    if (state.fundConfig.mobileMemberOverviewIcons !== undefined) {
      const cleanIcons = sanitizeMobileMemberOverviewIcons(
        state.fundConfig.mobileMemberOverviewIcons,
        { allowManagerTiles: false }
      );
      if (cleanIcons) {
        state.fundConfig.mobileMemberOverviewIcons = cleanIcons;
      } else {
        delete state.fundConfig.mobileMemberOverviewIcons;
      }
    }
  }
  state.qardHasans = backfillLegacyQardHasanApplicationIds(
    Array.isArray(state.qardHasans) ? state.qardHasans : [],
    state.users,
    state.fundConfig?.projectStartDate
  ).map((qardHasan) => {
    const rawQardHasan = qardHasan as unknown as Record<string, unknown>;
    if (rawQardHasan.status === 'pending_guarantor' || 'guarantors' in rawQardHasan) {
      const cleaned = { ...qardHasan };
      if ((cleaned.status as string) === 'pending_guarantor') {
        cleaned.status = 'pending_shura_review';
      }
      delete (cleaned as unknown as Record<string, unknown>).guarantors;
      return cleaned;
    }
    return qardHasan;
  });
  const activeVoters = Math.max(1, state.users.filter((u) => u.status === 'active').length);
  const reqApprovals = Math.max(
    1,
    Math.ceil(
      (activeVoters * (state.fundConfig.voteThresholdNumerator || 3)) /
        (state.fundConfig.voteThresholdDenominator || 4)
    )
  );

  state.halalProjects = (state.halalProjects || []).map((proj) => {
    const votes = Array.isArray(proj.votes) ? proj.votes : [];
    const yesCount = votes.filter((v) => v.decision === 'yes').length;
    const noCount = votes.filter((v) => v.decision === 'no').length;
    const totalEligibleVoters = proj.totalEligibleVoters || activeVoters;
    const requiredApprovals = proj.requiredApprovals || reqApprovals;
    let votingStatus = proj.votingStatus;
    if (!votingStatus) {
      if (yesCount >= requiredApprovals || proj.status === 'vetted') {
        votingStatus = 'approved';
      } else if (noCount > totalEligibleVoters - requiredApprovals) {
        votingStatus = 'rejected';
      } else {
        votingStatus = 'open';
      }
    }
    return {
      ...proj,
      votes,
      totalEligibleVoters,
      requiredApprovals,
      votingStatus,
    };
  });
  return state;
}

function isDatabaseConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  const name = typeof e.name === 'string' ? e.name : '';
  const msg = typeof e.message === 'string' ? e.message : '';
  if (
    name === 'MongoNetworkError' ||
    name === 'MongoNetworkTimeoutError' ||
    name === 'MongoServerSelectionError' ||
    name === 'MongoTopologyClosedError' ||
    name === 'MongoNotConnectedError' ||
    name === 'MongoWaitQueueTimeoutError'
  ) {
    return true;
  }
  return /topology\s+is\s+closed|not\s+connected|ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|server\s+selection\s+timed\s+out/i.test(
    msg
  );
}

async function resetDatabaseConnection(err?: unknown): Promise<void> {
  const client = runtime.databaseClient;
  runtime.databaseClient = null;
  runtime.database = null;
  runtime.lastConnectionAttemptAt = 0;
  runtime.revokedTokenIndexesReady = false;
  invalidateReadCaches();
  if (err) {
    runtime.storageEngine = 'encrypted_local_vault';
    runtime.storageReason = 'connection_failed';
    runtime.connectionErrorCode = extractSafeErrorCode(err);
  }
  if (client) {
    await client.close().catch(() => undefined);
  }
}

function readLocalDatabase(): DatabaseState {
  if (!fs.existsSync(LOCAL_DATABASE_DIR)) {
    fs.mkdirSync(LOCAL_DATABASE_DIR, { recursive: true });
  }
  if (!fs.existsSync(LOCAL_DATABASE_FILE) && fs.existsSync(LEGACY_LOCAL_DATABASE_FILE)) {
    try {
      fs.renameSync(LEGACY_LOCAL_DATABASE_FILE, LOCAL_DATABASE_FILE);
    } catch {
      fs.copyFileSync(LEGACY_LOCAL_DATABASE_FILE, LOCAL_DATABASE_FILE);
    }
  }
  if (!fs.existsSync(LOCAL_DATABASE_FILE)) {
    const empty = createEmptyDatabaseState();
    fs.writeFileSync(LOCAL_DATABASE_FILE, JSON.stringify(empty, null, 2), 'utf8');
    runtime.cachedLocalDatabaseState = empty;
    try {
      runtime.localDatabaseMtimeMs = fs.statSync(LOCAL_DATABASE_FILE).mtimeMs;
    } catch {
      runtime.localDatabaseMtimeMs = null;
    }
    return structuredClone(empty);
  }

  let currentMtimeMs: number | null = null;
  try {
    currentMtimeMs = fs.statSync(LOCAL_DATABASE_FILE).mtimeMs;
  } catch {
    currentMtimeMs = null;
  }

  if (
    runtime.cachedLocalDatabaseState &&
    currentMtimeMs !== null &&
    runtime.localDatabaseMtimeMs === currentMtimeMs
  ) {
    return structuredClone(runtime.cachedLocalDatabaseState);
  }

  const raw = fs.readFileSync(LOCAL_DATABASE_FILE, 'utf8');
  const parsed = JSON.parse(raw) as DatabaseState;
  const { changed } = purgeOrphanRecords(parsed);
  runtime.cachedLocalDatabaseState = normalizeDatabaseState(parsed);
  if (changed) {
    fs.writeFileSync(LOCAL_DATABASE_FILE, JSON.stringify(runtime.cachedLocalDatabaseState), 'utf8');
    try {
      currentMtimeMs = fs.statSync(LOCAL_DATABASE_FILE).mtimeMs;
    } catch {
      currentMtimeMs = null;
    }
  }
  runtime.localDatabaseMtimeMs = currentMtimeMs;
  return structuredClone(runtime.cachedLocalDatabaseState);
}

function writeLocalDatabase(state: DatabaseState): void {
  runtime.cachedLocalDatabaseState = structuredClone(state);
  if (!fs.existsSync(LOCAL_DATABASE_DIR)) {
    fs.mkdirSync(LOCAL_DATABASE_DIR, { recursive: true });
  }
  fs.writeFileSync(LOCAL_DATABASE_FILE, JSON.stringify(state), 'utf8');
  try {
    runtime.localDatabaseMtimeMs = fs.statSync(LOCAL_DATABASE_FILE).mtimeMs;
  } catch {
    runtime.localDatabaseMtimeMs = null;
  }
}

export async function initializeDatabase(options?: {
  forceRetry?: boolean;
  forWrite?: boolean;
}): Promise<StorageEngine> {
  if (runtime.database && runtime.storageEngine === 'mongodb_atlas') {
    return runtime.storageEngine;
  }

  const parsedUri = parseMongoConnectionUri(process.env.MONGODB_URI);

  if (runtime.initialized && !options?.forceRetry) {
    if (!parsedUri.uri) {
      runtime.storageReason = parsedUri.reason ?? 'missing_uri';
      return runtime.storageEngine;
    }
    const cooldown = options?.forWrite
      ? DATABASE_WRITE_RETRY_COOLDOWN_MS
      : DATABASE_RETRY_COOLDOWN_MS;
    // Allow automatic recovery from transient Atlas cold-start / network timeouts
    if (Date.now() - runtime.lastConnectionAttemptAt < cooldown) {
      return runtime.storageEngine;
    }
  }

  if (runtime.initPromise) {
    return runtime.initPromise;
  }

  const runInit = async (): Promise<StorageEngine> => {
    const dbName = (process.env.MONGODB_DB_NAME || '').trim() || 'jiran_coop';

    if (parsedUri.uri) {
      runtime.lastConnectionAttemptAt = Date.now();
      let pendingClient: MongoClient | null = null;
      try {
        pendingClient = new MongoClient(parsedUri.uri, {
          serverSelectionTimeoutMS: 10_000,
          connectTimeoutMS: 10_000,
          socketTimeoutMS: 20_000,
          maxPoolSize: IS_SERVERLESS ? 5 : 10,
          minPoolSize: IS_SERVERLESS ? 0 : 1,
          maxIdleTimeMS: 60_000,
        });
        await pendingClient.connect();
        pendingClient.on('topologyClosed', () => {
          if (runtime.databaseClient === pendingClient) {
            runtime.databaseClient = null;
            runtime.database = null;
            runtime.revokedTokenIndexesReady = false;
            runtime.storageEngine = 'encrypted_local_vault';
            runtime.storageReason = 'connection_failed';
            runtime.connectionErrorCode = 'MongoTopologyClosedError';
            invalidateReadCaches();
          }
        });
        const primaryDatabase = pendingClient.db(dbName);
        runtime.databaseClient = pendingClient;
        runtime.database = primaryDatabase;
        runtime.storageEngine = 'mongodb_atlas';
        runtime.storageReason = 'connected';
        runtime.connectionErrorCode = null;
        invalidateReadCaches();

        const existingConfig = await primaryDatabase
          .collection<FundConfig & { schemaInitVersion?: number }>(DATABASE_COLLECTIONS.fundConfig)
          .findOne({
            id: DEFAULT_FUND_CONFIG_ID,
          });
        if (!existingConfig) {
          const empty = createEmptyDatabaseState();
          await primaryDatabase.collection(DATABASE_COLLECTIONS.fundConfig).insertOne(empty.fundConfig);
        }

        // Run one-time index creation once per database
        // rather than repeating MongoDB round-trips on every serverless cold start.
        if (existingConfig?.schemaInitVersion !== SCHEMA_INIT_VERSION) {
          // No demo users or sample content are inserted. First signup becomes admin.
          await Promise.allSettled([
            primaryDatabase.collection(DATABASE_COLLECTIONS.users).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.users).createIndex({ email: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.savings).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.savings).createIndex({ userId: 1, billingMonth: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.qardHasans).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.qardHasans).createIndex({ borrowerId: 1, status: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.halalProjects).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.notifications).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.notifications).createIndex({ recipientUserId: 1, createdAt: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.auditLogs).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.auditLogs).createIndex({ timestamp: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.decisionPolls).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.decisionPolls).createIndex({ createdAt: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.meetings).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.meetings).createIndex({ scheduledFor: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.notices).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.notices).createIndex({ createdAt: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.profileChangeRequests).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.profileChangeRequests).createIndex({ requestedAt: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.passwordResetRequests).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.passwordResetRequests).createIndex({ requestedAt: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.emailQueue).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.emailQueue).createIndex({ status: 1, nextAttemptAt: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.emailQueue).createIndex({ createdAt: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.faqs).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.faqs).createIndex({ sortOrder: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.preApprovedPhones).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.preApprovedPhones).createIndex({ phone: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.usedActivationOtps).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.usedActivationOtps).createIndex({ otp: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.pushDeviceTokens).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.pushDeviceTokens).createIndex({ userId: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.pushDeviceTokens).createIndex({ token: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.committeeTerms).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.committeeTerms).createIndex({ status: 1, termNumber: -1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.p2pAssignments).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.p2pAssignments).createIndex({ payerUserId: 1, status: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.p2pAssignments).createIndex({ targetQardHasanId: 1, status: 1 }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.monthlyPaymentOrderBatches).createIndex({ id: 1 }, { unique: true }),
            primaryDatabase.collection(DATABASE_COLLECTIONS.monthlyPaymentOrderBatches).createIndex({ month: 1 }, { unique: true }),
          ]);

          await primaryDatabase
            .collection(DATABASE_COLLECTIONS.fundConfig)
            .updateOne({ id: DEFAULT_FUND_CONFIG_ID }, { $set: { schemaInitVersion: SCHEMA_INIT_VERSION } })
            .catch(() => undefined);
        }

        runtime.initialized = true;
        return runtime.storageEngine;
      } catch (err) {
        const safeCode = extractSafeErrorCode(err);
        console.warn(
          `[DB] MongoDB Atlas connection failed (${safeCode}); falling back to encrypted local vault (will retry automatically):`,
          err instanceof Error ? err.message : safeCode
        );
        if (pendingClient) {
          await pendingClient.close().catch(() => undefined);
        }
        runtime.databaseClient = null;
        runtime.database = null;
        runtime.storageEngine = 'encrypted_local_vault';
        runtime.storageReason = 'connection_failed';
        runtime.connectionErrorCode = safeCode;
        if (!IS_SERVERLESS) {
          readLocalDatabase();
        }
        runtime.initialized = true;
        return runtime.storageEngine;
      }
    }

    runtime.databaseClient = null;
    runtime.database = null;
    runtime.storageEngine = 'encrypted_local_vault';
    runtime.storageReason = parsedUri.reason ?? 'missing_uri';
    runtime.connectionErrorCode = null;
    readLocalDatabase();
    runtime.initialized = true;
    return runtime.storageEngine;
  };

  runtime.initPromise = runInit().finally(() => {
    runtime.initPromise = null;
  });
  return runtime.initPromise;
}

async function executeWithDatabaseRecovery<T>(
  operation: (database: Db) => Promise<T>,
  options?: { forWrite?: boolean }
): Promise<{ usedPrimaryDatabase: true; value: T } | { usedPrimaryDatabase: false }> {
  await initializeDatabase({ forWrite: options?.forWrite });
  const parsedUri = parseMongoConnectionUri(process.env.MONGODB_URI);

  if (!runtime.database && parsedUri.uri && (options?.forWrite || IS_SERVERLESS)) {
    await initializeDatabase({ forceRetry: true, forWrite: options?.forWrite });
  }

  let database = runtime.database;
  if (!database) {
    if (parsedUri.uri && (options?.forWrite || IS_SERVERLESS)) {
      throw new Error(
        `MongoDB Atlas is configured but currently unreachable (${runtime.connectionErrorCode || runtime.storageReason}). Refusing ephemeral fallback to prevent unsynced data.`
      );
    }
    return { usedPrimaryDatabase: false };
  }

  try {
    const value = await operation(database);
    return { usedPrimaryDatabase: true, value };
  } catch (err) {
    if (!isDatabaseConnectionError(err)) {
      throw err;
    }
    console.warn(
      `[DB] MongoDB operation failed with connection error (${extractSafeErrorCode(err)}); reconnecting and retrying once.`
    );
    await resetDatabaseConnection(err);
    await initializeDatabase({ forceRetry: true, forWrite: options?.forWrite });
    database = runtime.database;
    if (!database) {
      throw new Error(
        `MongoDB Atlas connection lost and reconnect failed (${runtime.connectionErrorCode || 'connection_failed'}).`
      );
    }
    const retriedValue = await operation(database);
    return { usedPrimaryDatabase: true, value: retriedValue };
  }
}

export function getStorageEngine(): StorageEngine {
  return runtime.storageEngine;
}

export function getStorageDiagnostic(): StorageDiagnostic {
  return {
    storageEngine: runtime.storageEngine,
    storageReason: runtime.storageReason,
    connectionErrorCode: runtime.connectionErrorCode,
  };
}

async function fetchDatabaseStateFromMongo(database: Db): Promise<DatabaseState> {
  const [
    users,
    configDoc,
    savings,
    qardHasans,
    halalProjects,
    emailNotifications,
    auditLogs,
    decisionPolls,
    meetings,
    notices,
    profileChangeRequests,
    passwordResetRequests,
    emailQueue,
    faqs,
    preApprovedPhones,
    usedActivationOtps,
    fcmTokens,
    committeeTerms,
    p2pAssignments,
    monthlyPaymentOrderBatches,
  ] = await Promise.all([
    database.collection<StoredUser>(DATABASE_COLLECTIONS.users).find({}, { projection: { _id: 0 } }).toArray(),
    database.collection<FundConfig>(DATABASE_COLLECTIONS.fundConfig).findOne({ id: DEFAULT_FUND_CONFIG_ID }, { projection: { _id: 0 } }),
    database.collection<Saving>(DATABASE_COLLECTIONS.savings).find({}, { projection: { _id: 0 } }).sort({ submittedAt: -1 }).toArray(),
    database.collection<QardHasanRequest>(DATABASE_COLLECTIONS.qardHasans).find({}, { projection: { _id: 0 } }).sort({ requestedAt: -1 }).toArray(),
    database.collection<HalalProject>(DATABASE_COLLECTIONS.halalProjects).find({}, { projection: { _id: 0 } }).toArray(),
    database.collection<EmailNotification>(DATABASE_COLLECTIONS.notifications).find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray(),
    database.collection<AuditLogEntry>(DATABASE_COLLECTIONS.auditLogs).find({}, { projection: { _id: 0 } }).sort({ timestamp: -1 }).toArray(),
    database.collection<DecisionPoll>(DATABASE_COLLECTIONS.decisionPolls).find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray(),
    database.collection<CoopMeeting>(DATABASE_COLLECTIONS.meetings).find({}, { projection: { _id: 0 } }).sort({ scheduledFor: 1 }).toArray(),
    database.collection<CoopNotice>(DATABASE_COLLECTIONS.notices).find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray(),
    database.collection<ProfileChangeRequest>(DATABASE_COLLECTIONS.profileChangeRequests).find({}, { projection: { _id: 0 } }).sort({ requestedAt: -1 }).toArray(),
    database.collection<PasswordResetRequest>(DATABASE_COLLECTIONS.passwordResetRequests).find({}, { projection: { _id: 0 } }).sort({ requestedAt: -1 }).toArray(),
    database.collection<EmailQueueItem>(DATABASE_COLLECTIONS.emailQueue).find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray(),
    database.collection<FaqItem>(DATABASE_COLLECTIONS.faqs).find({}, { projection: { _id: 0 } }).sort({ sortOrder: 1, createdAt: 1 }).toArray(),
    database.collection<PreApprovedPhoneRecord>(DATABASE_COLLECTIONS.preApprovedPhones).find({}, { projection: { _id: 0 } }).sort({ addedAt: -1 }).toArray(),
    database.collection<UsedActivationOtpRecord>(DATABASE_COLLECTIONS.usedActivationOtps).find({}, { projection: { _id: 0 } }).toArray(),
    database.collection<FcmDeviceTokenRecord>(DATABASE_COLLECTIONS.pushDeviceTokens).find({}, { projection: { _id: 0 } }).toArray(),
    database.collection<CommitteeTerm>(DATABASE_COLLECTIONS.committeeTerms).find({}, { projection: { _id: 0 } }).sort({ termNumber: -1, createdAt: -1 }).toArray(),
    database.collection<P2pPaymentAssignment>(DATABASE_COLLECTIONS.p2pAssignments).find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray(),
    database.collection<MonthlyPaymentOrderBatch>(DATABASE_COLLECTIONS.monthlyPaymentOrderBatches).find({}, { projection: { _id: 0 } }).sort({ month: -1 }).toArray(),
  ]);

  return normalizeDatabaseState({
    users,
    fundConfig: configDoc || createEmptyDatabaseState().fundConfig,
    savings,
    qardHasans,
    halalProjects,
    emailNotifications,
    auditLogs,
    decisionPolls,
    meetings,
    notices,
    profileChangeRequests,
    passwordResetRequests,
    emailQueue,
    faqs,
    preApprovedPhones,
    usedActivationOtps,
    fcmTokens,
    committeeTerms,
    p2pAssignments,
    monthlyPaymentOrderBatches,
  });
}

async function loadDatabaseStateRaw(options?: { bypassCache?: boolean }): Promise<DatabaseState> {
  const bypass = Boolean(options?.bypassCache);
  if (!bypass && runtime.databaseStateCache && Date.now() < runtime.databaseStateCacheExpiresAt) {
    return runtime.databaseStateCache;
  }
  if (!bypass && runtime.databaseLoadPromise) {
    return runtime.databaseLoadPromise;
  }

  const loadPromise = (async () => {
    const res = await executeWithDatabaseRecovery((database) => fetchDatabaseStateFromMongo(database));
    if (res.usedPrimaryDatabase) {
      hydrateReadCachesFromState(res.value);
      return res.value;
    }
    return readLocalDatabase();
  })().finally(() => {
    if (runtime.databaseLoadPromise === loadPromise) {
      runtime.databaseLoadPromise = null;
    }
  });

  if (!bypass) {
    runtime.databaseLoadPromise = loadPromise;
  }
  return loadPromise;
}

export async function loadDatabaseState(options?: { bypassCache?: boolean }): Promise<DatabaseState> {
  const fresh = await loadDatabaseStateRaw(options);
  return structuredClone(fresh);
}

/** Lightweight single-collection auth lookup so middleware does not load all 17 collections. */
export async function findActiveUserByIds(ids: string[]): Promise<StoredUser | null> {
  if (ids.length === 0) return null;

  const now = Date.now();
  if (runtime.databaseStateCache && now < runtime.databaseStateCacheExpiresAt) {
    for (const id of ids) {
      const found = runtime.databaseStateCache.users.find((u) => u.id === id && u.status === 'active');
      if (found) return structuredClone(found);
    }
    return null;
  }

  // Check per-user short-TTL cache before hitting MongoDB
  let allCached = true;
  for (const id of ids) {
    const cached = runtime.userCache.get(id);
    if (!cached || now >= cached.expiresAt) {
      allCached = false;
      break;
    }
    if (cached.value && cached.value.status === 'active') {
      return structuredClone(cached.value);
    }
  }
  if (allCached) return null;

  const res = await executeWithDatabaseRecovery((database) =>
    database
      .collection<StoredUser>(DATABASE_COLLECTIONS.users)
      .find({ id: { $in: ids }, status: 'active' }, { projection: { _id: 0 } })
      .toArray()
  );

  if (!res.usedPrimaryDatabase) {
    const state = readLocalDatabase();
    for (const id of ids) {
      const found = state.users.find((u) => u.id === id && u.status === 'active');
      if (found) return found;
    }
    return null;
  }

  const byId = new Map(res.value.map((u) => [u.id, u]));
  const expiresAt = Date.now() + DATABASE_STATE_CACHE_TTL_MS;
  for (const id of ids) {
    runtime.userCache.set(id, { value: byId.get(id) ?? null, expiresAt });
  }
  for (const id of ids) {
    const found = byId.get(id);
    if (found) return structuredClone(found);
  }
  return null;
}

/** Lightweight single-collection loader for fundConfig / constitution metadata. */
export async function loadFundConfigOnly(): Promise<FundConfig> {
  const now = Date.now();
  if (runtime.fundConfigCache && now < runtime.fundConfigCache.expiresAt) {
    return structuredClone(runtime.fundConfigCache.value);
  }
  const res = await executeWithDatabaseRecovery((database) =>
    database.collection<FundConfig>(DATABASE_COLLECTIONS.fundConfig).findOne({ id: DEFAULT_FUND_CONFIG_ID }, { projection: { _id: 0 } })
  );
  if (!res.usedPrimaryDatabase) {
    return readLocalDatabase().fundConfig;
  }
  const cfg = res.value || createEmptyDatabaseState().fundConfig;
  if (!runtime.fundConfigCache || now >= runtime.fundConfigCache.expiresAt) {
    runtime.fundConfigCache = {
      value: structuredClone(cfg),
      expiresAt: Date.now() + PUBLIC_SLICE_CACHE_TTL_MS,
    };
  }
  return structuredClone(cfg);
}

/** Lightweight single-collection loader for FAQs. */
export async function loadFaqsOnly(): Promise<FaqItem[]> {
  const now = Date.now();
  if (runtime.faqsCache && now < runtime.faqsCache.expiresAt) {
    return structuredClone(runtime.faqsCache.value);
  }
  const res = await executeWithDatabaseRecovery((database) =>
    database
      .collection<FaqItem>(DATABASE_COLLECTIONS.faqs)
      .find({}, { projection: { _id: 0 } })
      .sort({ sortOrder: 1, createdAt: 1 })
      .toArray()
  );
  if (!res.usedPrimaryDatabase) {
    const state = readLocalDatabase();
    return sortFaqItems(Array.isArray(state.faqs) ? state.faqs : []);
  }
  const sorted = sortFaqItems(res.value);
  runtime.faqsCache = {
    value: structuredClone(sorted),
    expiresAt: Date.now() + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  return structuredClone(sorted);
}

/** Lightweight single-collection loader for pre-approved mobile whitelist. */
export async function loadPreApprovedPhonesOnly(): Promise<PreApprovedPhoneRecord[]> {
  const now = Date.now();
  if (runtime.preApprovedPhonesCache && now < runtime.preApprovedPhonesCache.expiresAt) {
    return structuredClone(runtime.preApprovedPhonesCache.value);
  }
  const res = await executeWithDatabaseRecovery((database) =>
    database
      .collection<PreApprovedPhoneRecord>(DATABASE_COLLECTIONS.preApprovedPhones)
      .find({}, { projection: { _id: 0 } })
      .sort({ addedAt: -1 })
      .toArray()
  );
  if (!res.usedPrimaryDatabase) {
    return readLocalDatabase().preApprovedPhones || [];
  }
  runtime.preApprovedPhonesCache = {
    value: structuredClone(res.value),
    expiresAt: Date.now() + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  return structuredClone(res.value);
}

/** Lightweight single-collection loader for cooperative notices. */
export async function loadNoticesOnly(): Promise<CoopNotice[]> {
  const now = Date.now();
  if (runtime.noticesCache && now < runtime.noticesCache.expiresAt) {
    return structuredClone(runtime.noticesCache.value);
  }
  const res = await executeWithDatabaseRecovery((database) =>
    database
      .collection<CoopNotice>(DATABASE_COLLECTIONS.notices)
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .toArray()
  );
  if (!res.usedPrimaryDatabase) {
    return readLocalDatabase().notices || [];
  }
  runtime.noticesCache = {
    value: structuredClone(res.value),
    expiresAt: Date.now() + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  return structuredClone(res.value);
}

/** Lightweight single-collection loader for login/signup bootstrap & reference lists. */
export async function loadUserBootstrapSummary(): Promise<UserBootstrapSummary> {
  const now = Date.now();
  if (runtime.bootstrapSummaryCache && now < runtime.bootstrapSummaryCache.expiresAt) {
    return structuredClone(runtime.bootstrapSummaryCache.value);
  }
  const res = await executeWithDatabaseRecovery((database) =>
    database
      .collection<Pick<StoredUser, 'name' | 'memberCode' | 'status' | 'role' | 'roles'>>(
        DATABASE_COLLECTIONS.users
      )
      .find({}, { projection: { _id: 0, name: 1, memberCode: 1, status: 1, role: 1, roles: 1 } })
      .toArray()
  );
  if (!res.usedPrimaryDatabase) {
    const state = readLocalDatabase();
    const active = state.users.filter((u) => u.status === 'active' && !isAdminOnlyUser(u));
    return {
      hasMembers: state.users.length > 0,
      activeMembersCount: active.length,
      activeReferences: active.map((u) => ({ name: u.name, memberCode: u.memberCode })),
    };
  }
  const active = res.value.filter((u) => u.status === 'active' && !isAdminOnlyUser(u));
  const summary: UserBootstrapSummary = {
    hasMembers: res.value.length > 0,
    activeMembersCount: active.length,
    activeReferences: active.map((u) => ({ name: u.name, memberCode: u.memberCode })),
  };
  runtime.bootstrapSummaryCache = {
    value: structuredClone(summary),
    expiresAt: Date.now() + PUBLIC_SLICE_CACHE_TTL_MS,
  };
  return structuredClone(summary);
}

function areJsonValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }
  const isArrA = Array.isArray(a);
  if (isArrA !== Array.isArray(b)) return false;
  if (isArrA) {
    const arrA = a as unknown[];
    const arrB = b as unknown[];
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i += 1) {
      if (!areJsonValuesEqual(arrA[i], arrB[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!areJsonValuesEqual(objA[key], objB[key])) return false;
  }
  return true;
}

async function syncCollectionById<T extends { id: string }>(
  targetDatabase: Db,
  collectionName: string,
  prevItems: T[],
  nextItems: T[]
): Promise<void> {
  if (prevItems.length === 0 && nextItems.length === 0) return;
  const collection = targetDatabase.collection<T>(collectionName);
  const prevMap = new Map<string, T>();
  for (let i = 0; i < prevItems.length; i += 1) {
    prevMap.set(prevItems[i].id, prevItems[i]);
  }
  const nextIds = new Set<string>();
  const changedOrNew: T[] = [];
  for (let i = 0; i < nextItems.length; i += 1) {
    const item = nextItems[i];
    nextIds.add(item.id);
    const prev = prevMap.get(item.id);
    if (!prev || !areJsonValuesEqual(prev, item)) {
      changedOrNew.push(item);
    }
  }

  const removedIds: string[] = [];
  for (let i = 0; i < prevItems.length; i += 1) {
    const id = prevItems[i].id;
    if (!nextIds.has(id)) removedIds.push(id);
  }

  if (removedIds.length > 0) {
    await collection.deleteMany({ id: { $in: removedIds } } as never);
  }
  if (changedOrNew.length > 0) {
    await collection.bulkWrite(
      changedOrNew.map((doc) => ({
        replaceOne: {
          filter: { id: doc.id } as never,
          replacement: doc,
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }
}

async function persistDatabaseCollectionsToMongo(
  database: Db,
  current: DatabaseState,
  next: DatabaseState
): Promise<void> {
  const configChanged = !areJsonValuesEqual(current.fundConfig, next.fundConfig);
  await Promise.all([
    syncCollectionById(database, DATABASE_COLLECTIONS.users, current.users, next.users),
    configChanged
      ? database
          .collection(DATABASE_COLLECTIONS.fundConfig)
          .replaceOne(
            { id: DEFAULT_FUND_CONFIG_ID },
            { ...next.fundConfig, schemaInitVersion: SCHEMA_INIT_VERSION },
            { upsert: true }
          )
      : Promise.resolve(),
    syncCollectionById(database, DATABASE_COLLECTIONS.savings, current.savings, next.savings),
    syncCollectionById(database, DATABASE_COLLECTIONS.qardHasans, current.qardHasans, next.qardHasans),
    syncCollectionById(database, DATABASE_COLLECTIONS.halalProjects, current.halalProjects, next.halalProjects),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.notifications,
      current.emailNotifications,
      next.emailNotifications
    ),
    syncCollectionById(database, DATABASE_COLLECTIONS.auditLogs, current.auditLogs, next.auditLogs),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.decisionPolls,
      current.decisionPolls || [],
      next.decisionPolls || []
    ),
    syncCollectionById(database, DATABASE_COLLECTIONS.meetings, current.meetings || [], next.meetings || []),
    syncCollectionById(database, DATABASE_COLLECTIONS.notices, current.notices || [], next.notices || []),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.profileChangeRequests,
      current.profileChangeRequests || [],
      next.profileChangeRequests || []
    ),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.passwordResetRequests,
      current.passwordResetRequests || [],
      next.passwordResetRequests || []
    ),
    syncCollectionById(database, DATABASE_COLLECTIONS.emailQueue, current.emailQueue || [], next.emailQueue || []),
    syncCollectionById(database, DATABASE_COLLECTIONS.faqs, current.faqs || [], next.faqs || []),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.preApprovedPhones,
      current.preApprovedPhones || [],
      next.preApprovedPhones || []
    ),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.usedActivationOtps,
      current.usedActivationOtps || [],
      next.usedActivationOtps || []
    ),
    syncCollectionById(database, DATABASE_COLLECTIONS.pushDeviceTokens, current.fcmTokens || [], next.fcmTokens || []),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.committeeTerms,
      current.committeeTerms || [],
      next.committeeTerms || []
    ),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.p2pAssignments,
      current.p2pAssignments || [],
      next.p2pAssignments || []
    ),
    syncCollectionById(
      database,
      DATABASE_COLLECTIONS.monthlyPaymentOrderBatches,
      current.monthlyPaymentOrderBatches || [],
      next.monthlyPaymentOrderBatches || []
    ),
  ]);
}

export async function updateDatabaseState(
  mutator: (state: DatabaseState) => DatabaseState | Promise<DatabaseState>
): Promise<DatabaseState> {
  let addedNotifications: EmailNotification[] = [];
  const run = async (): Promise<DatabaseState> => {
    let current = await loadDatabaseStateRaw({ bypassCache: true });
    let next = await mutator(structuredClone(current));

    const parsedUri = parseMongoConnectionUri(process.env.MONGODB_URI);
    if (!runtime.database && parsedUri.uri) {
      await initializeDatabase({ forceRetry: true, forWrite: true });
    }

    if (runtime.database) {
      try {
        await persistDatabaseCollectionsToMongo(runtime.database, current, next);
      } catch (err) {
        if (!isDatabaseConnectionError(err)) {
          throw err;
        }
        console.warn(
          `[DB] MongoDB write failed with connection error (${extractSafeErrorCode(err)}); reconnecting and re-applying mutation once.`
        );
        await resetDatabaseConnection(err);
        await initializeDatabase({ forceRetry: true, forWrite: true });
        if (!runtime.database) {
          throw new Error(
            `MongoDB Atlas connection lost during save (${runtime.connectionErrorCode || 'connection_failed'}).`
          );
        }
        current = await fetchDatabaseStateFromMongo(runtime.database);
        next = await mutator(structuredClone(current));
        await persistDatabaseCollectionsToMongo(runtime.database, current, next);
      }
      hydrateReadCachesFromState(next);
    } else if (parsedUri.uri) {
      throw new Error(
        `MongoDB Atlas is configured but unavailable (${runtime.connectionErrorCode || runtime.storageReason}). Changes were not saved locally to avoid desynchronization.`
      );
    } else {
      invalidateReadCaches();
      writeLocalDatabase(next);
    }

    if (runtime.notificationsCommitHook && (next.fcmTokens?.length || 0) > 0) {
      const prevNotifIds = new Set((current.emailNotifications || []).map((n) => n.id));
      addedNotifications = (next.emailNotifications || []).filter(
        (n) => !prevNotifIds.has(n.id)
      );
    }

    return next;
  };

  const result = runtime.databaseWriteQueue.then(run, run);
  runtime.databaseWriteQueue = result.then(
    () => undefined,
    () => undefined
  );
  const next = await result;

  if (runtime.notificationsCommitHook && addedNotifications.length > 0) {
    let hookTimeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        runtime.notificationsCommitHook(addedNotifications, structuredClone(next)),
        new Promise<void>((resolve) => {
          hookTimeoutId = setTimeout(resolve, 2500);
        }),
      ]);
    } catch (err) {
      console.warn('[FCM] Post-commit notification push hook failed:', err);
    } finally {
      if (hookTimeoutId !== undefined) {
        clearTimeout(hookTimeoutId);
      }
    }
  }

  return next;
}

function pruneInMemoryRevokedTokens(nowMs: number): void {
  for (const [id, expMs] of runtime.revokedTokenIds.entries()) {
    if (!Number.isFinite(expMs) || expMs <= nowMs) {
      runtime.revokedTokenIds.delete(id);
    }
  }
}

async function ensureRevokedTokenIndexes(database: Db): Promise<void> {
  if (runtime.revokedTokenIndexesReady) return;
  runtime.revokedTokenIndexesReady = true;
  await Promise.allSettled([
    database.collection(DATABASE_COLLECTIONS.revokedTokens).createIndex({ id: 1 }, { unique: true }),
    database.collection(DATABASE_COLLECTIONS.revokedTokens).createIndex({ expiresAt: 1 }),
  ]);
}

/** Persist revoked JWT identifiers so signed-out sessions cannot be replayed across instances. */
export async function revokeSessionTokens(
  entries: Array<{ id: string; userId?: string; expiresAt: string }>
): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  pruneInMemoryRevokedTokens(nowMs);

  const normalized: RevokedTokenRecord[] = [];
  const seen = new Set<string>();
  for (const raw of entries) {
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || seen.has(id)) continue;
    const expMs = Date.parse(raw.expiresAt);
    const validExpMs =
      Number.isFinite(expMs) && expMs > nowMs ? expMs : nowMs + 7 * 24 * 60 * 60 * 1000;
    seen.add(id);
    runtime.revokedTokenIds.set(id, validExpMs);
    normalized.push({
      id,
      ...(raw.userId ? { userId: raw.userId } : {}),
      revokedAt: nowIso,
      expiresAt: new Date(validExpMs).toISOString(),
    });
  }

  if (normalized.length === 0) return;

  await initializeDatabase();
  const database = runtime.database;
  if (database) {
    await ensureRevokedTokenIndexes(database);
    const col = database.collection<RevokedTokenRecord>(DATABASE_COLLECTIONS.revokedTokens);
    await col.bulkWrite(
      normalized.map((doc) => ({
        replaceOne: {
          filter: { id: doc.id },
          replacement: doc,
          upsert: true,
        },
      })),
      { ordered: false }
    );
    // Best-effort cleanup of already-expired revocation tombstones
    void col.deleteMany({ expiresAt: { $lt: nowIso } }).catch(() => undefined);
    return;
  }

  // Local encrypted vault mode: serialize write onto databaseWriteQueue so it never races with updateDatabaseState
  const persistLocal = async (): Promise<void> => {
    const state = readLocalDatabase();
    const byId = new Map<string, RevokedTokenRecord>();
    for (const existing of state.revokedTokens || []) {
      const expMs = Date.parse(existing.expiresAt);
      if (existing.id && Number.isFinite(expMs) && expMs > nowMs) {
        byId.set(existing.id, existing);
      }
    }
    for (const item of normalized) {
      byId.set(item.id, item);
    }
    state.revokedTokens = Array.from(byId.values());
    writeLocalDatabase(state);
  };

  const queued = runtime.databaseWriteQueue.then(persistLocal, persistLocal);
  runtime.databaseWriteQueue = queued.then(
    () => undefined,
    () => undefined
  );
  await queued;
}

/** Check which of the given token IDs have been revoked (checks memory + persistent store). */
export async function findRevokedTokenIds(tokenIds: string[]): Promise<Set<string>> {
  const revoked = new Set<string>();
  if (tokenIds.length === 0) return revoked;

  const nowMs = Date.now();
  pruneInMemoryRevokedTokens(nowMs);

  const unchecked: string[] = [];
  for (const rawId of tokenIds) {
    const id = rawId.trim();
    if (!id) continue;
    const memExp = runtime.revokedTokenIds.get(id);
    if (memExp !== undefined && memExp > nowMs) {
      revoked.add(id);
    } else if (!unchecked.includes(id)) {
      unchecked.push(id);
    }
  }

  if (unchecked.length === 0) return revoked;

  try {
    await initializeDatabase();
    const database = runtime.database;
    if (database) {
      const docs = await database
        .collection<RevokedTokenRecord>(DATABASE_COLLECTIONS.revokedTokens)
        .find({ id: { $in: unchecked } }, { projection: { _id: 0, id: 1, expiresAt: 1 } })
        .toArray();
      for (const doc of docs) {
        const expMs = Date.parse(doc.expiresAt);
        if (doc.id && Number.isFinite(expMs) && expMs > nowMs) {
          runtime.revokedTokenIds.set(doc.id, expMs);
          revoked.add(doc.id);
        }
      }
      return revoked;
    }

    const state = readLocalDatabase();
    const uncheckedSet = new Set(unchecked);
    for (const entry of state.revokedTokens || []) {
      if (!entry.id || !uncheckedSet.has(entry.id)) continue;
      const expMs = Date.parse(entry.expiresAt);
      if (Number.isFinite(expMs) && expMs > nowMs) {
        runtime.revokedTokenIds.set(entry.id, expMs);
        revoked.add(entry.id);
      }
    }
  } catch (err) {
    console.warn('[Auth] Revocation lookup error (falling back to in-memory revocation set):', err);
  }

  return revoked;
}

