import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { type Response, Router } from 'express';
import QRCode from 'qrcode';
import type {
  AccountsCommitteeDecision,
  AccountsDisbursementRecord,
  AiRewriteContext,
  AiRewriteTone,
  CentralAccountConfig,
  CommitteeKey,
  Saving,
  FundSourceAllocationBreakdown,
  FundSourceKey,
  SettlementChannel,
  SavingRateReviewDecision,
  SavingRateReviewRecord,
  CoopMeeting,
  CoopNotice,
  DecisionPoll,
  MeetingAudience,
  MeetingMinutesEntry,
  PollAudience,
  PollBallotMode,
  EmailTemplateCollection,
  FaqCategory,
  FaqItem,
  FundConfig,
  HalalProject,
  InstallmentItem,
  InstallmentSubmissionEntry,
  QardHasanRequest,
  QardHasanUrgencyLevel,
  QardHasanVote,
  MaritalStatus,
  MediaSyncReport,
  MemberGender,
  MemberPrimaryBankInfo,
  MemberSocialMedia,
  MobileMemberOverviewIconsConfig,
  MonthlyPaymentOrderBatch,
  NoticePriority,
  NotificationPreferences,
  P2pAssigneePaymentDetails,
  P2pAssigneeResponseStatus,
  P2pAssignmentPaymentType,
  P2pPaymentAssignment,
  PreApprovedPhoneRecord,
  ProfileChangePayload,
  ProfileChangeRequest,
  ProfitDistributionAllocation,
  ProfitDistributionRecord,
  PublicUser,
  RegisteredDeviceSummary,
  SessionRole,
  ShuraCommitteeReviewEntry,
  StructuredBdAddress,
  UploadDocumentCategory,
  UserRegistrationDetails,
  UserRole,
  UserStatus,
} from '../../types/cooperative.ts';
import { extractBdDistrict, formatBdAddress } from '../../utils/bangladeshLocations.ts';
import { sanitizeCentralAccountConfig } from '../../utils/centralAccount.ts';
import {
  applyMonthlySavingRateChange,
  computeSavingRateReviewStatus,
  isValidYearMonth,
  normalizeSavingRateReviews,
  normalizeSavingScheduleEntries,
  resolveSavingReviewIntervalMonths,
  resolveMonthlySavingTarget,
  shiftYearMonth,
} from '../../utils/contributionSchedule.ts';
import {
  buildContentDispositionHeader,
  buildSemanticDownloadFileName,
} from '../../utils/fileNames.ts';
import {
  computeInstallmentDueDate,
  formatBillingMonth,
  getDhakaCurrentYearMonth,
  getDhakaTodayYmd,
  round2,
} from '../../utils/format.ts';
import {
  isStrictGmailAddress,
  isValidEmailSyntax,
  normalizeEmail,
  validateOptionalSecondaryEmail,
} from '../../utils/emailValidation.ts';
import { containsBanglaScript, isValidBanglaName } from '../../utils/inputLanguage.ts';
import { sanitizeMobileMemberOverviewIcons } from '../../utils/mobileOverviewTiles.ts';
import {
  buildLegacyMinutesSummaryFromEntries,
  canUserFinalizeMeetingMinutes,
  canUserViewMeeting,
  canUserWriteMeetingMinutes,
  getAllowedMeetingAudiences,
  getDefaultMeetingAudience,
  isMeetingAudienceAllowed,
} from '../../utils/meetings.ts';
import { buildMonthlyPaymentOrdersReport } from '../../utils/monthlyPaymentOrders.ts';
import { validateStrongPassword } from '../../utils/passwordStrength.ts';
import {
  type P2pAllocationRequestItem,
  allocateSavingAmountFifo,
  allocateInstallmentAmountFifo,
  computeMemberP2pDuesSummary,
  computeTargetQardHasanP2pFundingSummary,
  getInstallmentPendingAmount,
  getInstallmentRemainingDueBeforeP2p,
  getMemberOpenP2pAssignedByInstallment,
  getMemberOpenP2pAssignedByMonth,
  resolveRelevantBillingMonth,
  validateP2pAssignmentAllocations,
} from '../../utils/p2pDues.ts';
import { normalizeBdMobile, parseMultipleBdMobiles } from '../../utils/phoneWhitelist.ts';
import {
  isSavingOnOrAfterProjectStart,
  resolveProjectStartDate,
} from '../../utils/projectDates.ts';
import {
  buildAdminOnlyIdSets,
  formatAdminOnlyIdCode,
  isAdminOnlyIdCode,
  isAdminOnlyUser,
  isSessionRole,
  isUserRole,
  normalizeUserRoles,
  parseAdminOnlyIdNumber,
  redactAdminCodeForViewer,
  redactTextAdminCodes,
  resolveAvailableSessionRoles,
  resolveEffectiveActiveSessionRole,
  resolveEffectiveSessionRole,
  sanitizeRoleArray,
  sessionRoleToBaseRole,
  userHasRole,
} from '../../utils/roles.ts';
import {
  buildDigitalAgreementRecord,
  decryptActivationOtpForEmailDelivery,
  decryptAdminActivationView,
  generateNextAdminCreatedMemberId,
  generateNextAdminOnlyId,
  generateNextJiranMemberId,
  issueMemberActivationInState,
  normalizeMemberIdInput,
  verifyMemberActivationInState,
} from '../activationService.ts';
import {
  type AuthenticatedRequest,
  clearAuthCookie,
  DEFAULT_NOTIFICATION_PREFERENCES,
  enforceCsrfProtection,
  requireAuth,
  requireRole,
  resolveOptionalAuthUser,
  revokeRequestSessions,
  sanitizeUser,
  setAuthCookie,
  signActivationChallengeToken,
  signAuthToken,
  verifyActivationChallengeToken,
} from '../auth.ts';
import {
  appendAuditLog,
  applyOverdueChecksToState,
  archiveAndRenewCommitteeTermInState,
  buildCommitteesOverview,
  buildDashboardOverview,
  buildGoogleSheetsBlueprint,
  buildMemberPublicProfile,
  buildMemberSummaries,
  buildMonthlySheetData,
  canUserViewPoll,
  canUserVoteOnPoll,
  computeRequiredApprovals,
  createCommitteeTermInState,
  escapeCsvCell,
  evaluateQardHasanEligibility,
  updateCommitteeTermInState,
  extractGoogleSpreadsheetId,
  extractPreviousProfileValues,
  extractUserCanonicalMobile,
  filterNotificationsForViewer,
  hydrateSavingForViewer,
  hydrateDecisionPollForViewer,
  hydrateHalalProjectForViewer,
  hydrateQardHasanForViewer,
  hydrateProfileChangeRequestsForViewer,
  isCanonicalMobileAlreadyRegistered,
  isSafeUploadedUrl,
  queueEmailNotification,
  removeCommitteeMemberInState,
  resolvePreApprovedPhonesWithJoinStatus,
  shouldNotifyMemberForPoll,
  validateAndNormalizeNominees,
  verifyDigitalAgreementByToken,
} from '../cooperativeService.ts';
import {
  computeSha256Hash,
  decryptSensitiveObject,
  encryptSensitiveObject,
  getEncryptionKeyStatus,
  maskReference,
} from '../crypto.ts';
import {
  getStorageDiagnostic,
  loadFaqsOnly,
  loadFundConfigOnly,
  loadNoticesOnly,
  loadPreApprovedPhonesOnly,
  loadUserBootstrapSummary,
  loadDatabaseState,
  registerNotificationCommitHook,
  type StoredUser,
  type DatabaseState,
  updateDatabaseState,
} from '../database.ts';
import {
  buildApplicantSignatureRecord,
  buildSignedQardHasanApplicationJson,
  canUserViewQardHasanDossier,
  computeQardHasanPriorityScore,
  computeSeparatedFundPools,
  countShuraApprovalsInRound,
  evaluateMonthlyCollectionPriorityPlan,
  extractApplicantProfileForDossier,
  generateUniqueQardHasanApplicationId,
  getEffectiveMemberCommitteeAccess,
  getMemberCommitteeAccess,
  getShuraRequiredSignatures,
  normalizeFundingBreakdown,
  normalizeUrgencyLevel,
  sanitizeSignedQardHasanDocumentForViewer,
  type SecretAuthMethod,
  SHURA_REQUIRED_SIGNATURES,
  verifyMemberSecretCredential,
} from '../loanWorkflowService.ts';
import {
  EMAIL_BRAND_TAG,
  buildEmailTemplatePreview,
  getSmtpAuthCooldownStatus,
  getSmtpStatusSummary,
  isSmtpConfigured,
  sendEmail,
  sendMemberActivationCodesEmail,
  sendMemberCodeUpdatedEmail,
  sendMembershipActivatedConfirmationEmail,
  sendMonthlyPdfSummaryEmail,
  sendAdminDeleteMemberOtpEmail,
  sendPasswordResetOtpEmail,
  sendRegistrationApprovedEmail,
  sendRegistrationPendingAdminEmail,
  sendTempPasswordEmail,
  sendTransactionSummaryEmail,
  type TransactionEmailSummaryInput,
} from '../emailService.ts';
import {
  computeEmailQueueStats,
  processDueEmailQueue,
  retryAllFailedEmailQueueItems,
  retryEmailQueueItemNow,
  sanitizeQueueItemForMonitor,
} from '../emailQueueService.ts';
import { sortFaqItems } from '../../utils/faqDefaults.ts';
import { verifyPaymentReceiptImage } from '../receiptVerificationService.ts';
import {
  getGroqModel,
  isGroqConfigured,
  rewriteCooperativeText,
} from '../textRewriteService.ts';
import { createRateLimiter } from '../rateLimit.ts';
import {
  IDENTITY_DOC_CATEGORIES,
  checkImageKitHealth,
  createImageKitClientUploadAuth,
  deleteImageKitFile,
  deleteImageKitFilesBatch,
  getImageKitConfig,
  getImageKitEnvDiagnostics,
  isImageKitUrl,
  listImageKitFilesInFolder,
  uploadToImageKit,
  validateAndDecodeUpload,
} from '../mediaStorageService.ts';
import {
  generateMonthlyFundSummaryPdfBuffer,
  getPreviousMonthKey,
  isMonthlyPdfScheduleDue,
} from '../monthlyReportService.ts';
import {
  broadcastRealtimeEvent,
  registerSseClient,
} from '../realtimeService.ts';
import { buildOtpAuthUri, generateTotpSecret, verifyTotpCode } from '../totp.ts';
import {
  isValidFourDigitPin,
  registerDeviceOnUser,
  revokeDeviceOnUser,
  verifyRegisteredDevicePinLogin,
} from '../deviceAuthService.ts';
import { DEFAULT_PROJECT_START_DATE, isValidIsoDateYmd } from '../../utils/projectDates.ts';
import {
  isValidEmailTemplateKey,
  mergeEmailTemplateCollections,
} from '../../utils/emailTemplates.ts';
import { normalizeSafeHttpUrl, stripCrlf } from '../../utils/safeUrl.ts';
import {
  dispatchPushForNewNotifications,
  getFirebaseVapidPublicKey,
  getPublicFirebaseWebConfig,
  isPushServerConfigured,
  removeFcmDeviceTokenInState,
  sanitizeFcmPlatform,
  sendTestPushToUser,
  upsertFcmDeviceTokenInState,
} from '../pushNotificationService.ts';
import {
  GoogleIdTokenError,
  verifyGoogleFirebaseIdToken,
} from '../googleAuthVerify.ts';
import {
  applyMeetingRemindersToState,
  getMeetingAudienceLabel,
  isMeetingDueFor30MinReminder,
  resolveMeetingRecipients,
} from '../meetingReminderService.ts';

export {
  DEFAULT_NOTIFICATION_PREFERENCES,
  DEFAULT_PROJECT_START_DATE,
  GoogleIdTokenError,
  IDENTITY_DOC_CATEGORIES,
  QRCode,
  Router,
  SHURA_REQUIRED_SIGNATURES,
  getShuraRequiredSignatures,
  allocateSavingAmountFifo,
  allocateInstallmentAmountFifo,
  appendAuditLog,
  applyMeetingRemindersToState,
  applyMonthlySavingRateChange,
  applyOverdueChecksToState,
  archiveAndRenewCommitteeTermInState,
  bcrypt,
  broadcastRealtimeEvent,
  buildApplicantSignatureRecord,
  buildCommitteesOverview,
  buildContentDispositionHeader,
  buildDashboardOverview,
  buildDigitalAgreementRecord,
  buildEmailTemplatePreview,
  buildGoogleSheetsBlueprint,
  buildLegacyMinutesSummaryFromEntries,
  buildMemberPublicProfile,
  buildMemberSummaries,
  buildMonthlyPaymentOrdersReport,
  buildMonthlySheetData,
  buildOtpAuthUri,
  buildSemanticDownloadFileName,
  buildSignedQardHasanApplicationJson,
  canUserFinalizeMeetingMinutes,
  canUserViewQardHasanDossier,
  canUserViewMeeting,
  canUserViewPoll,
  canUserVoteOnPoll,
  canUserWriteMeetingMinutes,
  checkImageKitHealth,
  clearAuthCookie,
  computeSavingRateReviewStatus,
  computeEmailQueueStats,
  computeInstallmentDueDate,
  computeQardHasanPriorityScore,
  computeMemberP2pDuesSummary,
  computeRequiredApprovals,
  computeSeparatedFundPools,
  computeSha256Hash,
  computeTargetQardHasanP2pFundingSummary,
  containsBanglaScript,
  countShuraApprovalsInRound,
  createCommitteeTermInState,
  createImageKitClientUploadAuth,
  createRateLimiter,
  crypto,
  decryptActivationOtpForEmailDelivery,
  decryptAdminActivationView,
  decryptSensitiveObject,
  deleteImageKitFile,
  deleteImageKitFilesBatch,
  dispatchPushForNewNotifications,
  encryptSensitiveObject,
  enforceCsrfProtection,
  escapeCsvCell,
  evaluateQardHasanEligibility,
  evaluateMonthlyCollectionPriorityPlan,
  extractApplicantProfileForDossier,
  extractBdDistrict,
  extractGoogleSpreadsheetId,
  extractPreviousProfileValues,
  extractUserCanonicalMobile,
  filterNotificationsForViewer,
  formatBdAddress,
  formatBillingMonth,
  buildAdminOnlyIdSets,
  formatAdminOnlyIdCode,
  fs,
  generateMonthlyFundSummaryPdfBuffer,
  generateNextAdminCreatedMemberId,
  generateNextAdminOnlyId,
  generateNextJiranMemberId,
  generateTotpSecret,
  generateUniqueQardHasanApplicationId,
  getAllowedMeetingAudiences,
  getDefaultMeetingAudience,
  getDhakaCurrentYearMonth,
  getDhakaTodayYmd,
  getEffectiveMemberCommitteeAccess,
  getEncryptionKeyStatus,
  getFirebaseVapidPublicKey,
  getGroqModel,
  getImageKitConfig,
  getImageKitEnvDiagnostics,
  getInstallmentPendingAmount,
  getInstallmentRemainingDueBeforeP2p,
  getMeetingAudienceLabel,
  getMemberCommitteeAccess,
  getMemberOpenP2pAssignedByInstallment,
  getMemberOpenP2pAssignedByMonth,
  getPreviousMonthKey,
  getPublicFirebaseWebConfig,
  getSmtpAuthCooldownStatus,
  getSmtpStatusSummary,
  getStorageDiagnostic,
  hydrateSavingForViewer,
  hydrateDecisionPollForViewer,
  hydrateHalalProjectForViewer,
  hydrateQardHasanForViewer,
  hydrateProfileChangeRequestsForViewer,
  isAdminOnlyIdCode,
  isAdminOnlyUser,
  isCanonicalMobileAlreadyRegistered,
  isSavingOnOrAfterProjectStart,
  isGroqConfigured,
  isImageKitUrl,
  isMeetingAudienceAllowed,
  isMeetingDueFor30MinReminder,
  isMonthlyPdfScheduleDue,
  parseAdminOnlyIdNumber,
  redactAdminCodeForViewer,
  redactTextAdminCodes,
  isPushServerConfigured,
  isSafeUploadedUrl,
  isSessionRole,
  isSmtpConfigured,
  isStrictGmailAddress,
  isUserRole,
  isValidBanglaName,
  isValidEmailSyntax,
  isValidEmailTemplateKey,
  isValidFourDigitPin,
  isValidIsoDateYmd,
  isValidYearMonth,
  issueMemberActivationInState,
  listImageKitFilesInFolder,
  loadDatabaseState,
  loadFaqsOnly,
  loadFundConfigOnly,
  loadNoticesOnly,
  loadPreApprovedPhonesOnly,
  loadUserBootstrapSummary,
  maskReference,
  mergeEmailTemplateCollections,
  normalizeBdMobile,
  normalizeSavingRateReviews,
  normalizeSavingScheduleEntries,
  normalizeEmail,
  normalizeFundingBreakdown,
  normalizeMemberIdInput,
  normalizeSafeHttpUrl,
  normalizeUrgencyLevel,
  normalizeUserRoles,
  os,
  parseMultipleBdMobiles,
  path,
  processDueEmailQueue,
  queueEmailNotification,
  registerDeviceOnUser,
  registerNotificationCommitHook,
  registerSseClient,
  removeCommitteeMemberInState,
  removeFcmDeviceTokenInState,
  requireAuth,
  requireRole,
  resolveAvailableSessionRoles,
  resolveSavingReviewIntervalMonths,
  resolveEffectiveActiveSessionRole,
  resolveEffectiveSessionRole,
  resolveMeetingRecipients,
  resolveMonthlySavingTarget,
  resolveOptionalAuthUser,
  resolvePreApprovedPhonesWithJoinStatus,
  resolveProjectStartDate,
  resolveRelevantBillingMonth,
  retryAllFailedEmailQueueItems,
  retryEmailQueueItemNow,
  revokeDeviceOnUser,
  revokeRequestSessions,
  rewriteCooperativeText,
  round2,
  sanitizeCentralAccountConfig,
  sanitizeFcmPlatform,
  sanitizeMobileMemberOverviewIcons,
  sanitizeQueueItemForMonitor,
  sanitizeRoleArray,
  sanitizeSignedQardHasanDocumentForViewer,
  sanitizeUser,
  EMAIL_BRAND_TAG,
  sendEmail,
  sendMemberActivationCodesEmail,
  sendMemberCodeUpdatedEmail,
  sendMembershipActivatedConfirmationEmail,
  sendMonthlyPdfSummaryEmail,
  sendAdminDeleteMemberOtpEmail,
  sendPasswordResetOtpEmail,
  sendRegistrationApprovedEmail,
  sendRegistrationPendingAdminEmail,
  sendTempPasswordEmail,
  sendTestPushToUser,
  sendTransactionSummaryEmail,
  sessionRoleToBaseRole,
  setAuthCookie,
  shiftYearMonth,
  shouldNotifyMemberForPoll,
  signActivationChallengeToken,
  signAuthToken,
  sortFaqItems,
  stripCrlf,
  updateCommitteeTermInState,
  updateDatabaseState,
  uploadToImageKit,
  upsertFcmDeviceTokenInState,
  userHasRole,
  validateAndDecodeUpload,
  validateAndNormalizeNominees,
  validateOptionalSecondaryEmail,
  validateP2pAssignmentAllocations,
  validateStrongPassword,
  verifyActivationChallengeToken,
  verifyDigitalAgreementByToken,
  verifyGoogleFirebaseIdToken,
  verifyMemberActivationInState,
  verifyMemberSecretCredential,
  verifyPaymentReceiptImage,
  verifyRegisteredDevicePinLogin,
  verifyTotpCode,
};

export type {
  AccountsCommitteeDecision,
  AccountsDisbursementRecord,
  AiRewriteContext,
  AiRewriteTone,
  AuthenticatedRequest,
  CentralAccountConfig,
  CommitteeKey,
  Saving,
  SavingRateReviewDecision,
  SavingRateReviewRecord,
  CoopMeeting,
  CoopNotice,
  DatabaseState,
  DecisionPoll,
  EmailTemplateCollection,
  FaqCategory,
  FaqItem,
  FundConfig,
  FundSourceAllocationBreakdown,
  FundSourceKey,
  HalalProject,
  InstallmentItem,
  InstallmentSubmissionEntry,
  QardHasanRequest,
  QardHasanUrgencyLevel,
  QardHasanVote,
  MaritalStatus,
  MediaSyncReport,
  MeetingAudience,
  MeetingMinutesEntry,
  MemberGender,
  MemberPrimaryBankInfo,
  MemberSocialMedia,
  MobileMemberOverviewIconsConfig,
  MonthlyPaymentOrderBatch,
  NoticePriority,
  NotificationPreferences,
  P2pAllocationRequestItem,
  P2pAssigneePaymentDetails,
  P2pAssigneeResponseStatus,
  P2pAssignmentPaymentType,
  P2pPaymentAssignment,
  PollAudience,
  PollBallotMode,
  PreApprovedPhoneRecord,
  ProfileChangePayload,
  ProfileChangeRequest,
  ProfitDistributionAllocation,
  ProfitDistributionRecord,
  PublicUser,
  RegisteredDeviceSummary,
  Response,
  SecretAuthMethod,
  SessionRole,
  SettlementChannel,
  ShuraCommitteeReviewEntry,
  StoredUser,
  StructuredBdAddress,
  TransactionEmailSummaryInput,
  UploadDocumentCategory,
  UserRegistrationDetails,
  UserRole,
  UserStatus,
};

export function dispatchTransactionEmails(items: TransactionEmailSummaryInput[]): void {
  if (items.length === 0) return;
  void loadDatabaseState()
    .then((state) => {
      const templateOverrides = state.fundConfig?.emailTemplates;
      return Promise.allSettled(
        items.map((item) => sendTransactionSummaryEmail(item, templateOverrides))
      );
    })
    .catch((err) => {
      console.warn('[EmailService] Background transaction summary dispatch error:', err);
    });
}

export function extractGoogleBearerToken(req: AuthenticatedRequest): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

export function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function nextQardHasanId(qardHasans: QardHasanRequest[], year = getDhakaCurrentYearMonth().year): string {
  // Use qh- prefix so sequential IDs never collide with old demo seed ids (loan-2026-00x).
  const prefix = `qh-${year}-`;
  const legacyPrefix = `qard-hasan-${year}-`;
  const existingIds = new Set(qardHasans.map((l) => l.id));
  let maxNum = qardHasans.reduce((max, l) => {
    let seq = 0;
    if (l.id.startsWith(prefix)) seq = Number(l.id.slice(prefix.length));
    else if (l.id.startsWith(legacyPrefix)) seq = Number(l.id.slice(legacyPrefix.length));
    return Number.isFinite(seq) && seq > max ? seq : max;
  }, 0);
  let candidate = `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
  while (existingIds.has(candidate)) {
    maxNum += 1;
    candidate = `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
  }
  return candidate;
}

export function sanitizeUserWithSessionRoles(
  state: DatabaseState,
  user: StoredUser,
  options?: {
    activeBaseRole?: UserRole;
    activeSessionRole?: SessionRole;
    sessionRoleLocked?: boolean;
  }
): PublicUser {
  const rawAccess = getMemberCommitteeAccess(state, user.id);
  const availableSessionRoles = resolveAvailableSessionRoles(user, rawAccess);
  const fallbackBaseRole = options?.activeBaseRole || user.role;
  const resolvedSessionRole = resolveEffectiveActiveSessionRole(
    availableSessionRoles,
    options?.activeSessionRole,
    fallbackBaseRole
  );
  const effectiveBaseRole =
    options?.activeSessionRole || options?.sessionRoleLocked
      ? sessionRoleToBaseRole(resolvedSessionRole)
      : resolveEffectiveSessionRole(
          normalizeUserRoles(user.role, user.roles),
          fallbackBaseRole,
          user.role
        );
  return sanitizeUser(user, effectiveBaseRole, {
    activeSessionRole: resolvedSessionRole,
    availableSessionRoles,
    sessionRoleLocked: Boolean(options?.sessionRoleLocked),
  });
}

export function hasAccountsCommitteeAccess(
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'>
): boolean {
  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  if (access.accountsMembers.length > 0) {
    return access.isAccountsMember;
  }
  return viewer.role === 'admin';
}

export function hasCentralDepositVerifierAccess(
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'>
): boolean {
  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  if (access.hasDesignatedSmsReceiver) {
    return access.isSmsReceiver;
  }
  return hasAccountsCommitteeAccess(state, viewer);
}

export function resolveCentralDepositReviewers(state: DatabaseState): StoredUser[] {
  const access = getMemberCommitteeAccess(state, '');
  if (access.hasDesignatedSmsReceiver && access.smsReceiverSeat) {
    const smsReceiver = state.users.find(
      (u) => u.id === access.smsReceiverSeat!.memberId && u.status === 'active'
    );
    if (smsReceiver) {
      return [smsReceiver];
    }
  }
  const accountsUsers = access.accountsMembers
    .map((seat) => state.users.find((u) => u.id === seat.memberId && u.status === 'active'))
    .filter((u): u is StoredUser => Boolean(u));
  if (accountsUsers.length > 0) {
    return accountsUsers;
  }
  return state.users.filter((u) => userHasRole(u, 'admin') && u.status === 'active');
}

export function hasGovernanceCommitteeAccess(
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'>
): boolean {
  if (viewer.role === 'admin') return true;
  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  return access.isAccountsMember || access.isShuraMember;
}

export async function requireGovernanceAccess(
  req: AuthenticatedRequest,
  res: Response,
  next: () => void
): Promise<void> {
  const viewer = req.authUser;
  if (!viewer) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (viewer.role === 'admin') {
    next();
    return;
  }
  try {
    const state = await loadDatabaseState();
    if (hasGovernanceCommitteeAccess(state, viewer)) {
      next();
      return;
    }
    res.status(403).json({
      error:
        'Only seated Accounts/Shura Committee members or administrators can perform this governance action.',
    });
  } catch (err) {
    console.error('Governance access check error:', err);
    res.status(500).json({ error: 'Failed to verify governance committee access.' });
  }
}

export function hasShuraCommitteeAccess(
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'>
): boolean {
  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  return access.isShuraMember;
}

export async function requireShuraAccess(
  req: AuthenticatedRequest,
  res: Response,
  next: () => void
): Promise<void> {
  const viewer = req.authUser;
  if (!viewer) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  try {
    const state = await loadDatabaseState();
    if (hasShuraCommitteeAccess(state, viewer)) {
      next();
      return;
    }
    res.status(403).json({
      error: 'Only seated Shura Committee members can create decision polls.',
    });
  } catch (err) {
    console.error('Shura access check error:', err);
    res.status(500).json({ error: 'Failed to verify Shura Committee access.' });
  }
}

export function resolveQardHasanPayoutInfo(
  state: DatabaseState,
  qardHasan: QardHasanRequest
): {
  payoutChannel: 'bank' | 'mfs';
  provider: string;
  disbursementAccount: string;
  accountMasked: string;
} {
  let payoutChannel: 'bank' | 'mfs' = 'bank';
  let provider = '';
  let disbursementAccount = '';
  try {
    const dec = decryptSensitiveObject<{
      channel?: 'bank' | 'mfs';
      provider?: string;
      disbursementAccount?: string;
    }>(qardHasan.encryptedSensitiveNotes);
    payoutChannel = dec.channel === 'mfs' ? 'mfs' : 'bank';
    provider = String(dec.provider || '').trim();
    disbursementAccount = String(dec.disbursementAccount || '').trim();
  } catch {
    provider = '';
  }
  const borrowerUser = state.users.find((u) => u.id === qardHasan.borrowerId);
  let fallbackBank = '';
  let fallbackAccount = '';
  if (!disbursementAccount && borrowerUser?.encryptedRegistrationDetails) {
    try {
      const reg = decryptSensitiveObject<UserRegistrationDetails>(
        borrowerUser.encryptedRegistrationDetails
      );
      fallbackBank = reg.primaryBankInfo?.bankName || '';
      fallbackAccount = reg.primaryBankInfo?.accountNo || reg.mobile || '';
    } catch {
      // ignore
    }
  }
  const finalAccount = disbursementAccount || fallbackAccount;
  return {
    payoutChannel,
    provider: provider || fallbackBank || 'Personal Bank / MFS',
    disbursementAccount: finalAccount,
    accountMasked: finalAccount ? maskReference(finalAccount) : '',
  };
}

export function hydrateP2pAssignmentForViewer(
  assignment: P2pPaymentAssignment,
  viewer: { id: string; role: UserRole },
  state: DatabaseState
): P2pPaymentAssignment {
  const viewerIsAdmin = viewer.role === 'admin';
  const adminSets = viewerIsAdmin ? null : buildAdminOnlyIdSets(state.users);
  const assignerIsHiddenAdmin =
    !viewerIsAdmin &&
    Boolean(
      (assignment.assignedById && adminSets!.userIds.has(assignment.assignedById)) ||
        (assignment.assignedByCode && isAdminOnlyIdCode(assignment.assignedByCode))
    );
  const redactedAssignedBy = assignerIsHiddenAdmin
    ? {
        assignedById: 'admin',
        assignedByName: 'Administration',
        assignedByCode: '',
      }
    : {
        assignedByCode: viewerIsAdmin
          ? assignment.assignedByCode
          : redactAdminCodeForViewer(
              assignment.assignedByCode,
              assignment.assignedById,
              adminSets!,
              false
            ),
      };
  const canViewFull =
    assignment.payerUserId === viewer.id ||
    assignment.recipientUserId === viewer.id ||
    hasGovernanceCommitteeAccess(state, viewer);
  if (!canViewFull) {
    return {
      ...assignment,
      ...redactedAssignedBy,
      recipientAccountFull: undefined,
      assigneePaymentDetails: undefined,
    };
  }
  const targetQardHasan = state.qardHasans.find((l) => l.id === assignment.targetQardHasanId);
  const payout = targetQardHasan ? resolveQardHasanPayoutInfo(state, targetQardHasan) : null;
  return {
    ...assignment,
    ...redactedAssignedBy,
    recipientProvider: assignment.recipientProvider || payout?.provider,
    recipientChannel: assignment.recipientChannel || payout?.payoutChannel,
    recipientAccountMasked: assignment.recipientAccountMasked || payout?.accountMasked,
    recipientAccountFull: payout?.disbursementAccount || undefined,
  };
}

export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'auth',
  message: 'Too many authentication attempts. Please wait a few minutes and try again.',
});

export const roleSwitchRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 120,
  keyPrefix: 'role-switch',
  message: 'Too many role switch attempts. Please wait a moment and try again.',
});

export const passwordResetRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 6,
  keyPrefix: 'pwd-reset-req',
  message: 'Too many password reset requests. Please wait a few minutes and try again.',
});

export const passwordResetVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'pwd-reset-verify',
  message: 'Too many OTP verification attempts. Please wait a few minutes and try again.',
});

export const adminPasswordResetLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'admin-pwd-reset',
  message: 'Too many admin password reset actions. Please wait a few minutes and try again.',
});

export const adminDeleteOtpRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 8,
  keyPrefix: 'admin-del-otp-req',
  message: 'Too many verification code requests. Please wait a few minutes and try again.',
});

export const adminDeleteVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  keyPrefix: 'admin-del-otp-verify',
  message: 'Too many account removal verification attempts. Please wait a few minutes and try again.',
});

export const uploadRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'upload',
  message: 'Upload limit temporarily reached. Please wait a moment before uploading again.',
});

export const geminiRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 25,
  keyPrefix: 'gemini',
  message: 'AI receipt verification rate limit reached. Please wait a minute before scanning again.',
});

export const groqAiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'groq-ai',
  message: 'AI assistant rate limit reached. Please wait a few seconds before trying again.',
});

export const publicVerifyRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 60,
  keyPrefix: 'public-verify',
  message: 'Too many agreement verification requests. Please wait a minute and try again.',
});

export async function assertStepUpTotp(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  const viewer = req.authUser;
  if (!viewer) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  const state = await loadDatabaseState();
  const dbUser = state.users.find((u) => u.id === viewer.id);
  if (!dbUser || !dbUser.totpEnabled || !dbUser.encryptedTotpSecret) {
    return true;
  }

  const headerCode = req.headers['x-totp-code'];
  const code = String(
    (Array.isArray(headerCode) ? headerCode[0] : headerCode) || req.body?.totpCode || ''
  ).trim();
  if (!code) {
    res.status(403).json({
      error: 'Two-factor authentication code required for this privileged action.',
      code: 'TOTP_REQUIRED',
    });
    return false;
  }

  try {
    const { secret } = decryptSensitiveObject<{ secret: string }>(dbUser.encryptedTotpSecret);
    if (!verifyTotpCode(secret, code)) {
      res.status(403).json({
        error: 'Invalid or expired two-factor authentication code.',
        code: 'TOTP_REQUIRED',
      });
      return false;
    }
    return true;
  } catch {
    res.status(403).json({
      error: 'Unable to verify two-factor authentication secret.',
      code: 'TOTP_REQUIRED',
    });
    return false;
  }
}

let lastCleanOverdueCheckAtMs = 0;
const OVERDUE_CHECK_COOLDOWN_MS = 60_000;

function hasPendingOverdueInstallments(state: DatabaseState, referenceDate = new Date()): boolean {
  const todayYmd = getDhakaTodayYmd(referenceDate);
  for (let i = 0; i < state.qardHasans.length; i += 1) {
    const qardHasan = state.qardHasans[i];
    if (qardHasan.status !== 'active') continue;
    for (let j = 0; j < qardHasan.installments.length; j += 1) {
      const inst = qardHasan.installments[j];
      if (inst.status === 'scheduled' && inst.dueDate < todayYmd) {
        return true;
      }
    }
  }
  return false;
}

export async function loadAndSyncOverdueState(): Promise<DatabaseState> {
  const state = await loadDatabaseState();
  const now = Date.now();
  if (now - lastCleanOverdueCheckAtMs < OVERDUE_CHECK_COOLDOWN_MS) {
    return state;
  }
  try {
    if (!hasPendingOverdueInstallments(state)) {
      lastCleanOverdueCheckAtMs = now;
      return state;
    }

    let newlyOverdue: Array<{ qardHasanId: string; borrowerId: string; installmentNumber: number }> = [];
    const updated = await updateDatabaseState((draft) => {
      const res = applyOverdueChecksToState(draft);
      newlyOverdue = res.newlyOverdue;
      return draft;
    });
    lastCleanOverdueCheckAtMs = Date.now();

    if (newlyOverdue.length > 0) {
      broadcastRealtimeEvent('repayment:overdue', { count: newlyOverdue.length });
      broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_repayment_notice' });
    }
    return updated;
  } catch (err) {
    console.error('Overdue installment sync skipped due to error:', err);
    return state;
  }
}

export async function syncOverdueInstallments(): Promise<number> {
  const state = await loadDatabaseState();
  if (!hasPendingOverdueInstallments(state)) {
    lastCleanOverdueCheckAtMs = Date.now();
    return 0;
  }

  let newlyOverdue: Array<{ qardHasanId: string; borrowerId: string; installmentNumber: number }> = [];
  await updateDatabaseState((draft) => {
    const res = applyOverdueChecksToState(draft);
    newlyOverdue = res.newlyOverdue;
    return draft;
  });
  lastCleanOverdueCheckAtMs = Date.now();

  if (newlyOverdue.length > 0) {
    broadcastRealtimeEvent('repayment:overdue', { count: newlyOverdue.length });
    broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_repayment_notice' });
  }
  return newlyOverdue.length;
}

let meetingReminderSweepInFlight: Promise<{ meetingsNotified: number; notificationCount: number }> | null = null;
let lastMeetingReminderCheckMs = 0;

export async function runMeetingReminderSweep(
  nowMs = Date.now()
): Promise<{ meetingsNotified: number; notificationCount: number }> {
  if (meetingReminderSweepInFlight) {
    return meetingReminderSweepInFlight;
  }

  const run = async () => {
    const state = await loadDatabaseState();
    const hasDue = (state.meetings || []).some((m) => isMeetingDueFor30MinReminder(m, nowMs));
    if (!hasDue) {
      return { meetingsNotified: 0, notificationCount: 0 };
    }

    let sweepResult = { meetingsNotified: 0, notificationCount: 0, emails: [] as ReturnType<typeof applyMeetingRemindersToState>['emails'] };
    await updateDatabaseState((draft) => {
      sweepResult = applyMeetingRemindersToState(draft, nowMs);
      return draft;
    });

    if (sweepResult.meetingsNotified > 0) {
      broadcastRealtimeEvent('meeting:updated', {
        reminder30SentCount: sweepResult.meetingsNotified,
      });
      if (sweepResult.notificationCount > 0) {
        broadcastRealtimeEvent('notification:created', {
          type: 'meeting_scheduled',
          reminder30: true,
        });
      }
      if (sweepResult.emails.length > 0) {
        void Promise.allSettled(
          sweepResult.emails.map((email) =>
            sendEmail({
              to: email.to,
              subject: email.subject,
              text: email.text,
              html: email.html,
              category: 'general',
            })
          )
        ).catch((err) => {
          console.warn('[MeetingReminder] Background email dispatch error:', err);
        });
      }
    }

    return {
      meetingsNotified: sweepResult.meetingsNotified,
      notificationCount: sweepResult.notificationCount,
    };
  };

  meetingReminderSweepInFlight = run().finally(() => {
    meetingReminderSweepInFlight = null;
  });
  return meetingReminderSweepInFlight;
}

export function maybeTriggerMeetingReminderSweep(loadedState?: { meetings?: CoopMeeting[] }): void {
  const now = Date.now();
  if (now - lastMeetingReminderCheckMs < 30 * 1000) return;
  if (
    loadedState &&
    !(loadedState.meetings || []).some((m) => isMeetingDueFor30MinReminder(m, now))
  ) {
    lastMeetingReminderCheckMs = now;
    return;
  }
  lastMeetingReminderCheckMs = now;
  void runMeetingReminderSweep(now).catch((err) => {
    console.warn('[MeetingReminder] Non-blocking sweep failed:', err);
  });
}
