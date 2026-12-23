import crypto from 'node:crypto';
import type {
  DigitalAgreementRecord,
  MemberActivationAdminView,
  PublicUser,
  UsedActivationOtpRecord,
  UserRegistrationDetails,
} from '../types/cooperative.ts';
import { formatAdminOnlyIdCode, parseAdminOnlyIdNumber } from '../utils/roles.ts';
import { appendAuditLog, queueEmailNotification } from './cooperativeService.ts';
import { computeSha256Hash, decryptSensitiveObject, encryptSensitiveObject } from './crypto.ts';
import type { StoredUser, DatabaseState } from './database.ts';

export const DIGITAL_AGREEMENT_CHARTER_VERSION =
  'Jiran Constitution Charter (Joint Capital & Housing Fund Group · 2027–2031)';

export function buildDigitalAgreementRecord(params: {
  applicantName: string;
  email: string;
  fundName?: string;
  registrationDetails: UserRegistrationDetails;
  signedAt: string;
  activatedAt?: string;
}): DigitalAgreementRecord {
  const fundLabel = params.fundName?.trim() || 'Jiran Housing Fund';
  const declarationText = `I hereby declare that all personal, address, employment, and nominee information provided in this membership application is true, accurate, and complete. By signing and submitting this application, I execute my official Digital Membership Agreement with ${fundLabel} and agree to abide by the ${DIGITAL_AGREEMENT_CHARTER_VERSION}, monthly savings obligations, and Shariah-compliant interest-free Qard Hasan governance principles.`;

  const canonicalPayload = {
    applicantName: params.applicantName.trim(),
    nameBn: params.registrationDetails.nameBn || undefined,
    email: params.email.trim().toLowerCase(),
    fatherName: params.registrationDetails.fatherName || undefined,
    motherName: params.registrationDetails.motherName || undefined,
    gender: params.registrationDetails.gender || undefined,
    maritalStatus: params.registrationDetails.maritalStatus || undefined,
    spouseName: params.registrationDetails.spouseName || undefined,
    dateOfBirth: params.registrationDetails.dateOfBirth,
    nid: params.registrationDetails.nid,
    mobile: params.registrationDetails.mobile,
    presentAddress: params.registrationDetails.presentAddress,
    permanentAddress: params.registrationDetails.permanentAddress,
    referenceMemberName: params.registrationDetails.referenceMemberName,
    ...(params.registrationDetails.primaryBankInfo
      ? { primaryBankInfo: params.registrationDetails.primaryBankInfo }
      : {}),
    signatureUrl: params.registrationDetails.signatureUrl || undefined,
    nominees: (params.registrationDetails.nominees || []).map((n) => ({
      name: n.name,
      relation: n.relation,
      nidOrBirthReg: n.nidOrBirthReg,
      sharePercentage: n.sharePercentage,
    })),
    charterVersion: DIGITAL_AGREEMENT_CHARTER_VERSION,
    signedAt: params.signedAt,
  };

  const sha256Hash = computeSha256Hash(canonicalPayload);
  const dateCompact = params.signedAt.slice(0, 10).replace(/-/g, '') || '00000000';
  const agreementId = `AGR-${dateCompact}-${sha256Hash.slice(0, 8).toUpperCase()}`;

  return {
    agreementId,
    charterVersion: DIGITAL_AGREEMENT_CHARTER_VERSION,
    signedAt: params.signedAt,
    ...(params.activatedAt ? { activatedAt: params.activatedAt } : {}),
    declarationText,
    sha256Hash,
    storageFormat: 'encrypted_json',
  };
}

const MAX_FAILED_ACTIVATION_ATTEMPTS = 10;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

export function normalizeMemberIdInput(value: string): string {
  return value.trim().replace(/\s+/g, '').toUpperCase();
}

export function normalizeOtpInput(value: string): string {
  return value.replace(/\D/g, '').trim();
}

export function isValidSixDigitOtp(value: string): boolean {
  return /^\d{6}$/.test(value);
}

export const SELF_REG_MEMBER_CODE_MIN = 1;
export const SELF_REG_MEMBER_CODE_MAX = 25;
export const ADMIN_CREATED_MEMBER_CODE_MIN = 50;
export const ADMIN_CREATED_MEMBER_CODE_MAX = 100;

function formatAcMemberCode(num: number): string {
  return `AC${String(num).padStart(3, '0')}`;
}

function parseAcMemberCodeNumber(code: string): number | null {
  const normalized = normalizeMemberIdInput(code);
  const match = normalized.match(/^(?:JIRAN-)?AC-?(\d+)$/i);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function generateRangeScopedJiranMemberId(
  users: StoredUser[],
  params: {
    minNum: number;
    maxNum: number;
    exhaustedErrorCode: string;
    excludeUserId?: string;
    customCode?: string;
  }
): string {
  const excludeId = params.excludeUserId;
  const takenCodes = new Set<string>();
  const occupiedNumsInRange = new Set<number>();
  let maxNumInRange = params.minNum - 1;

  for (const u of users) {
    if (excludeId && u.id === excludeId) continue;
    const candidates = [u.memberCode, u.activationMeta?.memberCode].filter(Boolean) as string[];
    for (const rawCode of candidates) {
      const normalized = normalizeMemberIdInput(rawCode);
      takenCodes.add(normalized);
      const parsed = parseAcMemberCodeNumber(normalized);
      if (parsed !== null && parsed >= params.minNum && parsed <= params.maxNum) {
        occupiedNumsInRange.add(parsed);
        if (parsed > maxNumInRange) {
          maxNumInRange = parsed;
        }
      }
    }
  }

  if (params.customCode && params.customCode.trim()) {
    const normalized = normalizeMemberIdInput(params.customCode);
    if (!/^[A-Z0-9-]{3,32}$/.test(normalized)) {
      throw new Error('INVALID_MEMBER_CODE');
    }
    if (takenCodes.has(normalized)) {
      throw new Error('MEMBER_CODE_IN_USE');
    }
    return normalized;
  }

  // First try strictly sequential numbers above the highest assigned ID in this pool.
  for (let num = maxNumInRange + 1; num <= params.maxNum; num += 1) {
    const candidate = formatAcMemberCode(num);
    if (!occupiedNumsInRange.has(num) && !takenCodes.has(candidate)) {
      return candidate;
    }
  }

  // If the ceiling of the range is reached, fill any unoccupied slot within the pool.
  for (let num = params.minNum; num <= Math.min(maxNumInRange, params.maxNum); num += 1) {
    const candidate = formatAcMemberCode(num);
    if (!occupiedNumsInRange.has(num) && !takenCodes.has(candidate)) {
      return candidate;
    }
  }

  throw new Error(params.exhaustedErrorCode);
}

/**
 * Generates the next unique official Jiran Member ID reserved for self-registration
 * and applicant approval/activation strictly within AC001–AC025.
 */
export function generateNextJiranMemberId(
  users: StoredUser[],
  options?: { excludeUserId?: string; customCode?: string }
): string {
  return generateRangeScopedJiranMemberId(users, {
    minNum: SELF_REG_MEMBER_CODE_MIN,
    maxNum: SELF_REG_MEMBER_CODE_MAX,
    exhaustedErrorCode: 'SELF_REG_MEMBER_CODE_EXHAUSTED',
    excludeUserId: options?.excludeUserId,
    customCode: options?.customCode,
  });
}

/**
 * Generates the next unique Jiran Member ID reserved for accounts created directly
 * by an administrator in the Admin Panel, sequentially within AC050–AC100.
 */
export function generateNextAdminCreatedMemberId(
  users: StoredUser[],
  options?: { excludeUserId?: string }
): string {
  return generateRangeScopedJiranMemberId(users, {
    minNum: ADMIN_CREATED_MEMBER_CODE_MIN,
    maxNum: ADMIN_CREATED_MEMBER_CODE_MAX,
    exhaustedErrorCode: 'ADMIN_MEMBER_CODE_EXHAUSTED',
    excludeUserId: options?.excludeUserId,
  });
}

/**
 * Generates the next unique Admin-Only governance ID (AD01, AD02, AD03, ...).
 * Reuses the lowest unoccupied sequential number when an admin-only account is
 * removed or converted back to a participating member.
 */
export function generateNextAdminOnlyId(
  users: StoredUser[],
  options?: { excludeUserId?: string }
): string {
  const excludeId = options?.excludeUserId;
  const takenCodes = new Set<string>();
  const occupiedNums = new Set<number>();

  for (const u of users) {
    if (excludeId && u.id === excludeId) continue;
    const candidates = [u.memberCode, u.activationMeta?.memberCode].filter(Boolean) as string[];
    for (const rawCode of candidates) {
      const normalized = normalizeMemberIdInput(rawCode);
      takenCodes.add(normalized);
      const parsed = parseAdminOnlyIdNumber(normalized);
      if (parsed !== null) {
        occupiedNums.add(parsed);
      }
    }
  }

  for (let num = 1; num <= 9999; num += 1) {
    const candidate = formatAdminOnlyIdCode(num);
    if (!occupiedNums.has(num) && !takenCodes.has(candidate)) {
      return candidate;
    }
  }

  throw new Error('ADMIN_ONLY_CODE_EXHAUSTED');
}

/**
 * Generates a cryptographically random 6-digit numeric OTP guaranteed never to have been
 * issued or used to activate any other member in the cooperative vault's lifetime.
 */
export function generateUniqueSixDigitOtp(state: DatabaseState): string {
  const usedSet = new Set<string>();

  for (const rec of state.usedActivationOtps || []) {
    if (rec.otp) usedSet.add(rec.otp.trim());
  }

  for (const user of state.users || []) {
    if (user.encryptedActivationOtp) {
      try {
        const decrypted = decryptSensitiveObject<{ otp?: string }>(user.encryptedActivationOtp);
        if (decrypted?.otp) usedSet.add(String(decrypted.otp).trim());
      } catch {
        // ignore unreadable envelope
      }
    }
  }

  for (let attempt = 0; attempt < 200; attempt += 1) {
    // Cryptographically uniform 6-digit code in [100000, 999999]
    const code = String(crypto.randomInt(100000, 1000000));
    if (!usedSet.has(code)) {
      return code;
    }
  }

  // Fallback across full 6-digit zero-padded space if high density ever reached
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    if (!usedSet.has(code)) {
      return code;
    }
  }

  throw new Error('OTP_EXHAUSTED');
}

/**
 * Returns non-secret activation metadata for admin panels.
 * The 6-digit Activation OTP is strictly private to the member's email and
 * is NEVER exposed to administrators.
 */
export function decryptAdminActivationView(user: StoredUser): MemberActivationAdminView | undefined {
  if (!user.activationMeta) return undefined;

  return {
    memberCode: user.activationMeta.memberCode || user.memberCode,
    hasActiveOtp: Boolean(user.encryptedActivationOtp),
    issuedAt: user.activationMeta.issuedAt,
    issuedByName: user.activationMeta.issuedByName,
    emailSent: Boolean(user.activationMeta.emailSent),
    emailSentAt: user.activationMeta.emailSentAt,
    emailError: user.activationMeta.emailError,
    activatedAt: user.activationMeta.activatedAt,
    agreementAcceptedAt: user.activationMeta.agreementAcceptedAt,
    failedAttempts: user.activationMeta.failedAttempts || 0,
  };
}

/**
 * Server-only helper used exclusively by the SMTP email dispatch pipeline when
 * an administrator manually triggers an activation email resend.
 * Must NEVER be serialized into API responses or audit logs.
 */
export function decryptActivationOtpForEmailDelivery(user: StoredUser): string | null {
  if (!user.encryptedActivationOtp) return null;
  try {
    const decrypted = decryptSensitiveObject<{ otp?: string }>(user.encryptedActivationOtp);
    const clean = normalizeOtpInput(String(decrypted?.otp || ''));
    return isValidSixDigitOtp(clean) ? clean : null;
  } catch {
    return null;
  }
}

export function issueMemberActivationInState(
  state: DatabaseState,
  params: {
    targetUserId: string;
    admin: PublicUser;
    customMemberCode?: string;
    nowIso?: string;
    preApprovedAuto?: boolean;
  }
): {
  user: StoredUser;
  otp: string;
  memberCode: string;
  issuedAt: string;
} {
  const user = state.users.find((u) => u.id === params.targetUserId);
  if (!user) {
    throw new Error('USER_NOT_FOUND');
  }
  if (user.status === 'active') {
    throw new Error('USER_ALREADY_ACTIVE');
  }
  if (user.status === 'suspended') {
    throw new Error('USER_SUSPENDED');
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const memberCode = generateNextJiranMemberId(state.users, {
    excludeUserId: user.id,
    customCode: params.customMemberCode,
  });
  const otp = generateUniqueSixDigitOtp(state);

  user.memberCode = memberCode;
  user.status = 'pending_activation';
  user.encryptedActivationOtp = encryptSensitiveObject({ otp });
  user.activationMeta = {
    memberCode,
    issuedAt: nowIso,
    issuedById: params.admin.id,
    issuedByName: params.admin.name,
    emailSent: false,
    failedAttempts: 0,
  };

  state.usedActivationOtps = Array.isArray(state.usedActivationOtps)
    ? state.usedActivationOtps
    : [];
  const otpRecord: UsedActivationOtpRecord = {
    id: `aotp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    otp,
    userId: user.id,
    memberCode,
    issuedAt: nowIso,
  };
  state.usedActivationOtps.unshift(otpRecord);

  const isAuto = Boolean(params.preApprovedAuto);
  queueEmailNotification(state, {
    type: 'signup_activation_issued',
    recipientEmail: user.email,
    recipientName: user.name,
    recipientUserId: user.id,
    subject: isAuto
      ? `Pre-Approved Number Verified — Activation Codes Issued (${memberCode})`
      : `Membership Approved — Activation Codes Issued (${memberCode})`,
    body: isAuto
      ? `Assalamu Alaikum ${user.name}, your mobile number matched our pre-approved cooperative registry, so no manual admin approval was required. Your official Member ID (${memberCode}) and unique 6-digit Activation OTP have been dispatched to ${user.email}. Sign in to complete activation and confirm your final membership agreement.`
      : `Assalamu Alaikum ${user.name}, administrator ${params.admin.name} has reviewed and approved your application. Your official Member ID (${memberCode}) and unique 6-digit Activation OTP have been dispatched to ${user.email}. Sign in to complete activation and confirm your final membership agreement.`,
    relatedId: user.id,
  });

  appendAuditLog(state, {
    actor: params.admin,
    action: isAuto
      ? 'MEMBER_ACTIVATION_AUTO_ISSUED_PREAPPROVED_PHONE'
      : 'MEMBER_ACTIVATION_CODES_ISSUED',
    resourceType: 'auth',
    resourceId: user.id,
    summary: isAuto
      ? `Pre-approved mobile matched for ${user.name}; bypassed manual admin review, assigned Member ID ${memberCode}, and issued a unique 6-digit Activation OTP`
      : `${params.admin.name} reviewed & approved ${user.name}, assigned Member ID ${memberCode}, and issued a unique 6-digit Activation OTP`,
    payload: {
      targetUserId: user.id,
      targetName: user.name,
      targetEmail: user.email,
      assignedMemberCode: memberCode,
      issuedAt: nowIso,
      ...(isAuto ? { preApprovedPhoneBypass: true } : {}),
    },
  });

  return {
    user,
    otp,
    memberCode,
    issuedAt: nowIso,
  };
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export type VerifyActivationResult =
  | {
      ok: true;
      user: StoredUser;
      activatedAt: string;
    }
  | {
      ok: false;
      code:
        | 'USER_NOT_FOUND'
        | 'AGREEMENT_REQUIRED'
        | 'INVALID_INPUT'
        | 'ALREADY_ACTIVATED'
        | 'AWAITING_ADMIN_APPROVAL'
        | 'ACCOUNT_SUSPENDED'
        | 'NO_ACTIVATION_ISSUED'
        | 'TOO_MANY_ATTEMPTS'
        | 'INVALID_ACTIVATION_CODES';
      message: string;
    };

export function verifyMemberActivationInState(
  state: DatabaseState,
  params: {
    userId: string;
    memberCode: string;
    otp: string;
    agreedToTerms: boolean;
    nowIso?: string;
  }
): VerifyActivationResult {
  if (!params.agreedToTerms) {
    return {
      ok: false,
      code: 'AGREEMENT_REQUIRED',
      message:
        'Please confirm the final Jiran membership agreement checkbox before activating your account.',
    };
  }

  const submittedCode = normalizeMemberIdInput(params.memberCode || '');
  const submittedOtp = normalizeOtpInput(params.otp || '');
  if (!submittedCode || !isValidSixDigitOtp(submittedOtp)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Please enter both your Member ID (e.g. AC002) and your 6-digit Activation OTP.',
    };
  }

  const user = state.users.find((u) => u.id === params.userId);
  if (!user) {
    return {
      ok: false,
      code: 'USER_NOT_FOUND',
      message: 'Member account not found.',
    };
  }

  if (user.status === 'active') {
    return {
      ok: false,
      code: 'ALREADY_ACTIVATED',
      message: 'This account is already activated. Please sign in normally.',
    };
  }
  if (user.status === 'pending_approval') {
    return {
      ok: false,
      code: 'AWAITING_ADMIN_APPROVAL',
      message: 'Your application is still awaiting administrator review.',
    };
  }
  if (user.status === 'suspended') {
    return {
      ok: false,
      code: 'ACCOUNT_SUSPENDED',
      message: 'This account is suspended. Please contact an administrator.',
    };
  }

  if (!user.encryptedActivationOtp || !user.activationMeta) {
    return {
      ok: false,
      code: 'NO_ACTIVATION_ISSUED',
      message: 'Activation credentials have not been issued yet. Contact a Jiran administrator.',
    };
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const attempts = user.activationMeta.failedAttempts || 0;
  const lastFailedMs = user.activationMeta.lastFailedAt
    ? Date.parse(user.activationMeta.lastFailedAt)
    : 0;

  if (attempts >= MAX_FAILED_ACTIVATION_ATTEMPTS && nowMs - lastFailedMs < LOCKOUT_WINDOW_MS) {
    const minsLeft = Math.max(1, Math.ceil((LOCKOUT_WINDOW_MS - (nowMs - lastFailedMs)) / 60000));
    return {
      ok: false,
      code: 'TOO_MANY_ATTEMPTS',
      message: `Too many incorrect activation attempts. Please wait ${minsLeft} minute(s) or ask a Jiran administrator to resend your activation email.`,
    };
  }

  let expectedOtp = '';
  try {
    const decrypted = decryptSensitiveObject<{ otp?: string }>(user.encryptedActivationOtp);
    expectedOtp = normalizeOtpInput(String(decrypted?.otp || ''));
  } catch {
    return {
      ok: false,
      code: 'NO_ACTIVATION_ISSUED',
      message: 'Activation code could not be verified. Please contact an administrator to reissue.',
    };
  }

  const expectedCode = normalizeMemberIdInput(user.activationMeta.memberCode || user.memberCode);
  const codeMatches = timingSafeStringEqual(submittedCode, expectedCode);
  const otpMatches = Boolean(expectedOtp) && timingSafeStringEqual(submittedOtp, expectedOtp);

  if (!codeMatches || !otpMatches) {
    user.activationMeta.failedAttempts =
      nowMs - lastFailedMs >= LOCKOUT_WINDOW_MS ? 1 : attempts + 1;
    user.activationMeta.lastFailedAt = nowIso;
    return {
      ok: false,
      code: 'INVALID_ACTIVATION_CODES',
      message:
        'The Member ID or 6-digit Activation OTP does not match. Please double-check your activation email or ask a Jiran administrator to resend it.',
    };
  }

  // Successful verification & final membership agreement acceptance
  user.status = 'active';
  user.memberCode = expectedCode;
  user.activationMeta.activatedAt = nowIso;
  user.activationMeta.agreementAcceptedAt = nowIso;
  user.activationMeta.failedAttempts = 0;
  user.activationMeta.lastFailedAt = undefined;
  // Clear encrypted OTP from user record while keeping it permanently burned in usedActivationOtps
  user.encryptedActivationOtp = undefined;

  // Stamp activation timestamp onto the stored compact Digital Membership Agreement JSON record
  if (user.encryptedRegistrationDetails) {
    try {
      const regDetails = decryptSensitiveObject<UserRegistrationDetails>(
        user.encryptedRegistrationDetails
      );
      const existingAgreement = regDetails.digitalAgreement;
      regDetails.digitalAgreement = existingAgreement
        ? { ...existingAgreement, activatedAt: nowIso }
        : buildDigitalAgreementRecord({
            applicantName: user.name,
            email: user.email,
            fundName: state.fundConfig.fundName,
            registrationDetails: regDetails,
            signedAt: user.joinedAt || nowIso,
            activatedAt: nowIso,
          });
      user.encryptedRegistrationDetails = encryptSensitiveObject(regDetails);
    } catch {
      // Preserve activation success even if legacy registration payload cannot be decrypted
    }
  }

  state.usedActivationOtps = Array.isArray(state.usedActivationOtps)
    ? state.usedActivationOtps
    : [];
  const ledgerEntry = state.usedActivationOtps.find(
    (rec) => rec.otp === expectedOtp && rec.userId === user.id
  );
  if (ledgerEntry) {
    ledgerEntry.activatedAt = nowIso;
  } else {
    state.usedActivationOtps.unshift({
      id: `aotp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      otp: expectedOtp,
      userId: user.id,
      memberCode: expectedCode,
      issuedAt: user.activationMeta.issuedAt,
      activatedAt: nowIso,
    });
  }

  queueEmailNotification(state, {
    type: 'signup_approved',
    recipientEmail: user.email,
    recipientName: user.name,
    recipientUserId: user.id,
    subject: `Welcome to ${state.fundConfig.fundName} — Membership Activated (${expectedCode})`,
    body: `Assalamu Alaikum ${user.name}, your Member ID (${expectedCode}) and 6-digit Activation OTP have been verified and your final cooperative membership agreement is now active. Welcome to ${state.fundConfig.fundName}!`,
    relatedId: user.id,
  });

  const actorSummary: PublicUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    memberCode: expectedCode,
    status: 'active',
    joinedAt: user.joinedAt,
  };

  appendAuditLog(state, {
    actor: actorSummary,
    action: 'MEMBER_ACTIVATION_COMPLETED',
    resourceType: 'auth',
    resourceId: user.id,
    summary: `${user.name} (${expectedCode}) verified Member ID & 6-digit OTP and confirmed final membership agreement to join Jiran`,
    payload: {
      userId: user.id,
      memberCode: expectedCode,
      activatedAt: nowIso,
      agreementAcceptedAt: nowIso,
    },
  });

  return {
    ok: true,
    user,
    activatedAt: nowIso,
  };
}
