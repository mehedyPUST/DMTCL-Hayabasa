import type { Router } from 'express';
import {
  DEFAULT_PROJECT_START_DATE,
  adminDeleteOtpRequestLimiter,
  adminDeleteVerifyLimiter,
  adminPasswordResetLimiter,
  appendAuditLog,
  applyMonthlySavingRateChange,
  archiveAndRenewCommitteeTermInState,
  assertStepUpTotp,
  bcrypt,
  broadcastRealtimeEvent,
  buildCommitteesOverview,
  buildEmailTemplatePreview,
  buildMemberPublicProfile,
  buildMemberSummaries,
  checkImageKitHealth,
  computeSavingRateReviewStatus,
  computeEmailQueueStats,
  createCommitteeTermInState,
  crypto,
  decryptActivationOtpForEmailDelivery,
  decryptAdminActivationView,
  decryptSensitiveObject,
  deleteImageKitFilesBatch,
  encryptSensitiveObject,
  extractBdDistrict,
  extractUserCanonicalMobile,
  formatBillingMonth,
  buildAdminOnlyIdSets,
  fs,
  generateNextAdminCreatedMemberId,
  generateNextAdminOnlyId,
  generateNextJiranMemberId,
  getDhakaCurrentYearMonth,
  getEncryptionKeyStatus,
  getFirebaseVapidPublicKey,
  getGroqModel,
  getImageKitConfig,
  getImageKitEnvDiagnostics,
  getMemberCommitteeAccess,
  getSmtpStatusSummary,
  getStorageDiagnostic,
  isAdminOnlyIdCode,
  isAdminOnlyUser,
  isGroqConfigured,
  isImageKitUrl,
  isPushServerConfigured,
  isSmtpConfigured,
  isUserRole,
  isValidEmailSyntax,
  isValidEmailTemplateKey,
  isValidIsoDateYmd,
  isValidYearMonth,
  issueMemberActivationInState,
  listImageKitFilesInFolder,
  loadDatabaseState,
  loadFundConfigOnly,
  maskReference,
  mergeEmailTemplateCollections,
  normalizeBdMobile,
  normalizeSavingRateReviews,
  normalizeSavingScheduleEntries,
  normalizeEmail,
  normalizeMemberIdInput,
  normalizeUserRoles,
  parseMultipleBdMobiles,
  path,
  processDueEmailQueue,
  queueEmailNotification,
  redactAdminCodeForViewer,
  removeCommitteeMemberInState,
  requireAuth,
  requireGovernanceAccess,
  requireRole,
  resolveAvailableSessionRoles,
  resolveSavingReviewIntervalMonths,
  resolveMonthlySavingTarget,
  resolvePreApprovedPhonesWithJoinStatus,
  retryAllFailedEmailQueueItems,
  retryEmailQueueItemNow,
  round2,
  sanitizeCentralAccountConfig,
  sanitizeMobileMemberOverviewIcons,
  sanitizeQueueItemForMonitor,
  sanitizeRoleArray,
  sendAdminDeleteMemberOtpEmail,
  sendEmail,
  sendMemberActivationCodesEmail,
  sendMemberCodeUpdatedEmail,
  sendRegistrationApprovedEmail,
  sendTempPasswordEmail,
  setAuthCookie,
  shiftYearMonth,
  signAuthToken,
  stripCrlf,
  updateCommitteeTermInState,
  updateDatabaseState,
  uploadRateLimiter,
  uploadToImageKit,
  validateAndDecodeUpload,
  validateOptionalSecondaryEmail,
  type AuthenticatedRequest,
  type CentralAccountConfig,
  type CommitteeKey,
  type SavingRateReviewDecision,
  type SavingRateReviewRecord,
  type EmailTemplateCollection,
  type FundConfig,
  type MediaSyncReport,
  type MobileMemberOverviewIconsConfig,
  type PreApprovedPhoneRecord,
  type StoredUser,
  type UploadDocumentCategory,
  type UserRegistrationDetails,
  type UserRole,
  type UserStatus,
} from './shared.ts';
import {
  UPLOADS_DIR,
  ALLOWED_LOCAL_UPLOAD_TYPES,
  normalizeMediaUrlKey,
  collectRegistrationMediaUrls,
  collectProfileChangeMediaUrls,
  collectVaultMediaUrls,
  summarizeVaultMediaUrls,
  cleanupOrphanedMediaAssets,
} from './mediaHelpers.ts';

export function registerAdminGovernanceRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 6. Admin Governance, RBAC, Fund Settings, Audit Logs & Automated Reports
// ---------------------------------------------------------------------------

apiRouter.get('/members/active', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewerIsAdmin = req.authUser?.role === 'admin';
    const summaries = buildMemberSummaries(state, true, viewerIsAdmin);
    const activeMembers = summaries
      .filter((m) => m.status === 'active')
      .map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        role: m.role,
        roles: m.roles,
        memberCode: m.memberCode,
        status: m.status,
        joinedAt: m.joinedAt,
        photoUrl: m.registrationDetails?.photoUrl || m.photoUrl,
        mobile: m.registrationDetails?.mobile || m.phoneMasked || 'Not provided',
        occupation: m.registrationDetails?.occupation || undefined,
        companyOrganization: m.registrationDetails?.companyOrganization || undefined,
        presentDistrict: extractBdDistrict(
          m.registrationDetails?.presentAddressDetails,
          m.registrationDetails?.presentAddress
        ),
        totalSaved: m.totalSaved,
        approvedSavingsCount: m.approvedSavingsCount,
        monthlyTarget: resolveMonthlySavingTarget(state.fundConfig),
      }))
      .sort((a, b) => {
        if (!a.memberCode && !b.memberCode) return a.name.localeCompare(b.name);
        if (!a.memberCode) return 1;
        if (!b.memberCode) return -1;
        return a.memberCode.localeCompare(b.memberCode);
      });

    res.json({ members: activeMembers });
  } catch (err) {
    console.error('Active members directory error:', err);
    res.status(500).json({ error: 'Failed to load active members directory.' });
  }
});

apiRouter.get('/members/:id/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const memberId = String(req.params.id || '').trim();
    if (!memberId) {
      res.status(400).json({ error: 'Member ID is required.' });
      return;
    }

    const state = await loadDatabaseState();
    const profile = buildMemberPublicProfile(state, memberId, req.authUser!);
    if (!profile) {
      res.status(404).json({ error: 'Verified member profile not found.' });
      return;
    }

    res.json({ profile });
  } catch (err) {
    console.error('Member public profile error:', err);
    res.status(500).json({ error: 'Failed to load member profile.' });
  }
});

apiRouter.get('/members/:id/kyc', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const memberId = String(req.params.id || '').trim();
    if (!memberId) {
      res.status(400).json({ error: 'Member ID is required.' });
      return;
    }

    const state = await loadDatabaseState();
    const target = state.users.find((u) => u.id === memberId);
    const viewerIsAdmin = req.authUser?.role === 'admin';
    if (
      !target ||
      (!viewerIsAdmin && (target.status !== 'active' || isAdminOnlyUser(target)))
    ) {
      res.status(404).json({ error: 'Verified member KYC record not found.' });
      return;
    }

    let registrationDetails: UserRegistrationDetails | null = null;
    if (target.encryptedRegistrationDetails) {
      try {
        registrationDetails = decryptSensitiveObject<UserRegistrationDetails>(
          target.encryptedRegistrationDetails
        );
      } catch {
        registrationDetails = null;
      }
    }

    const adminSets = viewerIsAdmin ? null : buildAdminOnlyIdSets(state.users);
    const safeMemberCode = viewerIsAdmin
      ? target.memberCode
      : redactAdminCodeForViewer(target.memberCode, target.id, adminSets!, false);

    res.json({
      kyc: {
        memberId: target.id,
        applicantName: target.name,
        email: target.email,
        memberCode: safeMemberCode,
        status: target.status,
        submittedAt: target.joinedAt,
        fundName: 'Jiran Housing Fund',
        registrationDetails,
      },
    });
  } catch (err) {
    console.error('Member KYC preview error:', err);
    res.status(500).json({ error: 'Failed to load member KYC dossier.' });
  }
});

apiRouter.get('/committees', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewerIsAdmin = req.authUser?.role === 'admin';
    const committees = buildCommitteesOverview(state, new Date(), viewerIsAdmin);
    res.json({ committees });
  } catch (err) {
    console.error('Committees overview error:', err);
    res.status(500).json({ error: 'Failed to load organizational committees.' });
  }
});

apiRouter.post(
  '/admin/committees',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = (req.body || {}) as {
        title?: string;
        startDate?: string;
        endDate?: string;
        endDateMode?: 'auto' | 'custom';
        notes?: string;
        shuraMemberIds?: string[];
        accountsMemberIds?: string[];
        bankHolderMemberIds?: string[];
        smsReceiverMemberId?: string | null;
        smsReceiverMemberIds?: unknown;
        archivePrevious?: boolean;
      };
      const viewer = req.authUser!;
      let createdId = '';

      const nextState = await updateDatabaseState((draft) => {
        const created = createCommitteeTermInState(draft, viewer, body);
        createdId = created.id;
        return draft;
      });

      broadcastRealtimeEvent('committee:updated', { termId: createdId, action: 'created' });
      broadcastRealtimeEvent('audit:updated', { action: 'COMMITTEE_TERM_CREATED' });
      res.status(201).json({ committees: buildCommitteesOverview(nextState) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create committee term.';
      const status =
        /already exists/i.test(message)
          ? 409
          : /limit|duplicate|general member|format|earlier|invalid|active account|sms receiver|bank account holder|1 person|only 1|end date mode|custom end date|filled|effective period/i.test(
                message
              )
            ? 400
            : 500;
      res.status(status).json({ error: message });
    }
  }
);

apiRouter.patch(
  '/admin/committees/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '');
      const body = (req.body || {}) as {
        title?: string;
        startDate?: string;
        endDate?: string;
        endDateMode?: 'auto' | 'custom';
        notes?: string;
        shuraMemberIds?: string[];
        accountsMemberIds?: string[];
        bankHolderMemberIds?: string[];
        smsReceiverMemberId?: string | null;
        smsReceiverMemberIds?: unknown;
      };
      const viewer = req.authUser!;

      const nextState = await updateDatabaseState((draft) => {
        updateCommitteeTermInState(draft, viewer, id, body);
        return draft;
      });

      broadcastRealtimeEvent('committee:updated', { termId: id, action: 'updated' });
      broadcastRealtimeEvent('audit:updated', { action: 'COMMITTEE_TERM_UPDATED' });
      res.json({ committees: buildCommitteesOverview(nextState) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update committee term.';
      const status = /not found/i.test(message)
        ? 404
        : /archived|limit|duplicate|general member|format|earlier|invalid|active account|sms receiver|bank account holder|1 person|only 1|end date mode|custom end date|filled|effective period/i.test(
              message
            )
          ? 400
          : 500;
      res.status(status).json({ error: message });
    }
  }
);

apiRouter.delete(
  '/admin/committees/:id/:committeeKey/members/:memberId',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '');
      const rawKey = String(req.params.committeeKey || '').trim();
      const memberId = String(req.params.memberId || '').trim();
      const validKeys: CommitteeKey[] = ['shura', 'accounts', 'bank_holders'];
      if (!validKeys.includes(rawKey as CommitteeKey)) {
        res.status(400).json({ error: 'Invalid committee key.' });
        return;
      }
      const committeeKey = rawKey as CommitteeKey;
      const viewer = req.authUser!;

      const nextState = await updateDatabaseState((draft) => {
        removeCommitteeMemberInState(draft, viewer, id, committeeKey, memberId);
        return draft;
      });

      broadcastRealtimeEvent('committee:updated', {
        termId: id,
        committeeKey,
        removedMemberId: memberId,
        action: 'member_removed',
      });
      broadcastRealtimeEvent('audit:updated', { action: 'COMMITTEE_MEMBER_REMOVED' });
      res.json({ committees: buildCommitteesOverview(nextState) });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to remove member from committee.';
      const status = /not found|not currently assigned/i.test(message)
        ? 404
        : /archived|invalid/i.test(message)
          ? 400
          : 500;
      res.status(status).json({ error: message });
    }
  }
);

apiRouter.post(
  '/admin/committees/:id/renew',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '');
      const body = (req.body || {}) as {
        title?: string;
        startDate?: string;
        endDate?: string;
        endDateMode?: 'auto' | 'custom';
        notes?: string;
        shuraMemberIds?: string[];
        accountsMemberIds?: string[];
        bankHolderMemberIds?: string[];
        smsReceiverMemberId?: string | null;
        smsReceiverMemberIds?: unknown;
      };
      const viewer = req.authUser!;
      let newTermId = '';

      const nextState = await updateDatabaseState((draft) => {
        const result = archiveAndRenewCommitteeTermInState(draft, viewer, id, body);
        newTermId = result.newTerm.id;
        return draft;
      });

      broadcastRealtimeEvent('committee:updated', {
        archivedTermId: id,
        newTermId,
        action: 'renewed',
      });
      broadcastRealtimeEvent('audit:updated', { action: 'COMMITTEE_TERM_RENEWED' });
      res.status(201).json({ committees: buildCommitteesOverview(nextState) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to renew 1-year committee.';
      const status = /not found/i.test(message)
        ? 404
        : /active|limit|duplicate|general member|format|earlier|invalid|active account|sms receiver|bank account holder|1 person|only 1|end date mode|custom end date|filled|effective period/i.test(
              message
            )
          ? 400
          : 500;
      res.status(status).json({ error: message });
    }
  }
);

apiRouter.get(
  '/admin/registrations/pending',
  requireAuth,
  requireRole(['admin']),
  async (_req: AuthenticatedRequest, res) => {
    try {
      const state = await loadDatabaseState();
      const registrations = buildMemberSummaries(state, true)
        .filter((m) => m.status === 'pending_approval' || m.status === 'pending_activation')
        .sort((a, b) => {
          if (a.status !== b.status) {
            return a.status === 'pending_approval' ? -1 : 1;
          }
          return new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime();
        });
      let suggestedNextMemberCode: string | undefined;
      try {
        suggestedNextMemberCode = generateNextJiranMemberId(state.users);
      } catch {
        suggestedNextMemberCode = undefined;
      }
      res.json({ registrations, suggestedNextMemberCode });
    } catch (err) {
      console.error('Pending registrations load error:', err);
      res.status(500).json({ error: 'Failed to load pending user registrations.' });
    }
  }
);

apiRouter.post(
  '/admin/members/:id/issue-activation',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const id = String(req.params.id || '');
      const customMemberCode =
        typeof req.body?.memberCode === 'string' && req.body.memberCode.trim()
          ? req.body.memberCode.trim()
          : undefined;
      const viewer = req.authUser!;

      let issuedInfo: {
        email: string;
        name: string;
        memberCode: string;
        otp: string;
        issuedAt: string;
      } | null = null;

      let nextState = await updateDatabaseState((draft) => {
        const issued = issueMemberActivationInState(draft, {
          targetUserId: id,
          admin: viewer,
          customMemberCode,
        });
        for (const entry of draft.preApprovedPhones || []) {
          if (entry.joinedUserId === issued.user.id) {
            entry.joinedMemberCode = issued.memberCode;
            entry.joinedMemberName = issued.user.name;
          }
        }
        issuedInfo = {
          email: issued.user.email,
          name: issued.user.name,
          memberCode: issued.memberCode,
          otp: issued.otp,
          issuedAt: issued.issuedAt,
        };
        return draft;
      });

      if (!issuedInfo) {
        res.status(404).json({ error: 'Applicant account not found.' });
        return;
      }

      const info = issuedInfo as {
        email: string;
        name: string;
        memberCode: string;
        otp: string;
        issuedAt: string;
      };

      let emailSent = false;
      let emailReason: string | undefined;
      try {
        const emailRes = await Promise.race([
          sendMemberActivationCodesEmail({
            to: info.email,
            memberName: info.name,
            memberCode: info.memberCode,
            otp: info.otp,
            adminName: viewer.name,
            fundName: nextState.fundConfig.fundName,
            templateOverrides: nextState.fundConfig.emailTemplates,
          }),
          new Promise<{ sent: false; reason: string }>((resolve) =>
            setTimeout(() => resolve({ sent: false, reason: 'SMTP_TIMEOUT' }), 6000)
          ),
        ]);
        emailSent = emailRes.sent;
        emailReason = emailRes.reason;
      } catch (emailErr) {
        emailSent = false;
        emailReason = emailErr instanceof Error ? emailErr.message : 'SMTP delivery failed';
        console.warn('[EmailService] Activation codes email failed safely:', emailReason);
      }

      nextState = await updateDatabaseState((draft) => {
        const target = draft.users.find((u) => u.id === id);
        if (target?.activationMeta) {
          target.activationMeta.emailSent = emailSent;
          target.activationMeta.emailSentAt = emailSent ? new Date().toISOString() : undefined;
          target.activationMeta.emailError = emailSent ? undefined : emailReason;
        }
        return draft;
      });

      const allMembers = buildMemberSummaries(nextState, true);
      const registrations = allMembers
        .filter((m) => m.status === 'pending_approval' || m.status === 'pending_activation')
        .sort((a, b) => {
          if (a.status !== b.status) {
            return a.status === 'pending_approval' ? -1 : 1;
          }
          return new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime();
        });

      broadcastRealtimeEvent('members:updated', { userId: id });
      broadcastRealtimeEvent('notification:created', { type: 'signup_activation_issued' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'MEMBER_ACTIVATION_CODES_ISSUED',
        resourceType: 'auth',
        resourceId: id,
      });

      let suggestedNextMemberCode: string | undefined;
      try {
        suggestedNextMemberCode = generateNextJiranMemberId(nextState.users);
      } catch {
        suggestedNextMemberCode = undefined;
      }

      res.json({
        members: allMembers,
        registrations,
        suggestedNextMemberCode,
        memberCode: info.memberCode,
        issuedAt: info.issuedAt,
        emailSent,
        emailReason,
      });
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === 'USER_NOT_FOUND') {
          res.status(404).json({ error: 'Applicant account not found.' });
          return;
        }
        if (err.message === 'USER_ALREADY_ACTIVE') {
          res.status(400).json({ error: 'This member account is already active.' });
          return;
        }
        if (err.message === 'USER_SUSPENDED') {
          res.status(400).json({ error: 'Cannot issue activation codes for a suspended account.' });
          return;
        }
        if (err.message === 'INVALID_MEMBER_CODE') {
          res.status(400).json({
            error: 'Invalid Member ID format. Use letters, numbers, and hyphens (e.g. AC001, AC002).',
          });
          return;
        }
        if (err.message === 'MEMBER_CODE_IN_USE') {
          res.status(409).json({
            error: 'That Member ID is already assigned to another member. Choose a unique Member ID.',
          });
          return;
        }
        if (err.message === 'SELF_REG_MEMBER_CODE_EXHAUSTED') {
          res.status(409).json({
            error:
              'All self-registration Member IDs (AC001–AC025) are already allocated. Specify a custom Member ID to issue activation.',
          });
          return;
        }
      }
      console.error('Issue member activation error:', err);
      res.status(500).json({ error: 'Failed to generate activation codes.' });
    }
  }
);

apiRouter.post(
  '/admin/members/:id/resend-activation-email',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '');
      const viewer = req.authUser!;
      const state = await loadDatabaseState();
      const target = state.users.find((u) => u.id === id);

      if (!target) {
        res.status(404).json({ error: 'Member account not found.' });
        return;
      }
      if (target.status !== 'pending_activation') {
        res.status(400).json({
          error: 'Activation emails can only be resent for accounts awaiting activation.',
        });
        return;
      }

      const creds = decryptAdminActivationView(target);
      const serverOtp = decryptActivationOtpForEmailDelivery(target);
      if (!creds || !serverOtp) {
        res.status(400).json({
          error: 'No active 6-digit OTP is stored for this member. Re-issue activation codes instead.',
        });
        return;
      }

      let emailSent = false;
      let emailReason: string | undefined;
      try {
        const emailRes = await Promise.race([
          sendMemberActivationCodesEmail({
            to: target.email,
            memberName: target.name,
            memberCode: creds.memberCode,
            otp: serverOtp,
            adminName: viewer.name,
            fundName: state.fundConfig.fundName,
            templateOverrides: state.fundConfig.emailTemplates,
          }),
          new Promise<{ sent: false; reason: string }>((resolve) =>
            setTimeout(() => resolve({ sent: false, reason: 'SMTP_TIMEOUT' }), 6000)
          ),
        ]);
        emailSent = emailRes.sent;
        emailReason = emailRes.reason;
      } catch (emailErr) {
        emailSent = false;
        emailReason = emailErr instanceof Error ? emailErr.message : 'SMTP delivery failed';
      }

      const nextState = await updateDatabaseState((draft) => {
        const userInDraft = draft.users.find((u) => u.id === id);
        if (userInDraft?.activationMeta) {
          userInDraft.activationMeta.emailSent = emailSent;
          userInDraft.activationMeta.emailSentAt = emailSent
            ? new Date().toISOString()
            : userInDraft.activationMeta.emailSentAt;
          userInDraft.activationMeta.emailError = emailSent ? undefined : emailReason;
        }
        appendAuditLog(draft, {
          actor: viewer,
          action: 'MEMBER_ACTIVATION_EMAIL_RESENT',
          resourceType: 'auth',
          resourceId: id,
          summary: `${viewer.name} resent Member ID (${creds.memberCode}) & activation OTP email to ${target.name} (${emailSent ? 'sent' : emailReason || 'failed'})`,
          payload: {
            targetUserId: id,
            memberCode: creds.memberCode,
            emailSent,
            emailReason,
          },
        });
        return draft;
      });

      const allMembers = buildMemberSummaries(nextState, true);
      const registrations = allMembers
        .filter((m) => m.status === 'pending_approval' || m.status === 'pending_activation')
        .sort((a, b) => {
          if (a.status !== b.status) {
            return a.status === 'pending_approval' ? -1 : 1;
          }
          return new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime();
        });

      broadcastRealtimeEvent('members:updated', { userId: id });
      broadcastRealtimeEvent('audit:updated', {
        action: 'MEMBER_ACTIVATION_EMAIL_RESENT',
        resourceType: 'auth',
        resourceId: id,
      });

      res.json({
        emailSent,
        emailReason,
        memberCode: creds.memberCode,
        members: allMembers,
        registrations,
      });
    } catch (err) {
      console.error('Resend activation email error:', err);
      res.status(500).json({ error: 'Failed to resend activation email.' });
    }
  }
);

apiRouter.get(
  ['/admin/pre-approved-phones', '/admin/preapproved-phones'],
  requireAuth,
  requireRole(['admin']),
  async (_req: AuthenticatedRequest, res) => {
    try {
      const state = await loadDatabaseState();
      const phones = resolvePreApprovedPhonesWithJoinStatus(
        state.preApprovedPhones,
        state.users
      );
      res.json({ phones });
    } catch (err) {
      console.error('List pre-approved phones error:', err);
      res.status(500).json({ error: 'Failed to load pre-approved phone numbers.' });
    }
  }
);

apiRouter.post(
  ['/admin/pre-approved-phones', '/admin/preapproved-phones'],
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const rawInput =
        typeof req.body?.phones === 'string'
          ? req.body.phones
          : typeof req.body?.phone === 'string'
            ? req.body.phone
            : '';
      const label =
        typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : '';

      const { valid, invalid } = parseMultipleBdMobiles(rawInput);
      if (valid.length === 0) {
        res.status(400).json({
          error:
            invalid.length > 0
              ? `Invalid Bangladeshi mobile number format: ${invalid.slice(0, 3).join(', ')}. Expected 11 digits (01XXXXXXXXX).`
              : 'Enter a valid 11-digit Bangladeshi mobile number (01XXXXXXXXX).',
        });
        return;
      }

      const added: string[] = [];
      const duplicates: string[] = [];

      const nextState = await updateDatabaseState((draft) => {
        draft.preApprovedPhones = Array.isArray(draft.preApprovedPhones)
          ? draft.preApprovedPhones
          : [];
        const existingSet = new Set(
          draft.preApprovedPhones.map((item) => normalizeBdMobile(item.phone) || item.phone)
        );
        const existingUserByMobile = new Map<string, StoredUser>();
        for (const u of draft.users || []) {
          const m = extractUserCanonicalMobile(u);
          if (m && !existingUserByMobile.has(m)) {
            existingUserByMobile.set(m, u);
          }
        }
        const nowIso = new Date().toISOString();
        const newRecords: PreApprovedPhoneRecord[] = [];

        for (const phone of valid) {
          if (existingSet.has(phone)) {
            duplicates.push(phone);
            continue;
          }
          existingSet.add(phone);
          added.push(phone);
          const alreadyJoinedUser = existingUserByMobile.get(phone);
          newRecords.push({
            id: `prephone-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            phone,
            ...(label ? { label } : {}),
            addedById: viewer.id,
            addedByName: viewer.name,
            addedAt: nowIso,
            ...(alreadyJoinedUser
              ? {
                  joinedUserId: alreadyJoinedUser.id,
                  joinedMemberName: alreadyJoinedUser.name,
                  joinedMemberCode: alreadyJoinedUser.memberCode,
                  joinedAt: alreadyJoinedUser.joinedAt,
                }
              : {}),
          });
        }

        if (newRecords.length > 0) {
          draft.preApprovedPhones = [...newRecords, ...draft.preApprovedPhones];
          appendAuditLog(draft, {
            actor: viewer,
            action: 'PREAPPROVED_PHONES_ADDED',
            resourceType: 'auth',
            resourceId: newRecords.map((r) => r.id).join(','),
            summary: `${viewer.name} added ${newRecords.length} pre-approved mobile number(s) for automatic OTP issuance`,
            payload: {
              added,
              duplicates,
              invalid,
              ...(label ? { label } : {}),
            },
          });
        }
        return draft;
      });

      if (added.length > 0) {
        broadcastRealtimeEvent('preapproved-phones:updated', { added });
        broadcastRealtimeEvent('audit:updated', {
          action: 'PREAPPROVED_PHONES_ADDED',
          resourceType: 'auth',
        });
      }

      res.status(added.length > 0 ? 201 : 200).json({
        phones: resolvePreApprovedPhonesWithJoinStatus(
          nextState.preApprovedPhones,
          nextState.users
        ),
        added,
        duplicates,
        invalid,
      });
    } catch (err) {
      console.error('Add pre-approved phone error:', err);
      res.status(500).json({ error: 'Failed to add pre-approved phone number(s).' });
    }
  }
);

apiRouter.delete(
  ['/admin/pre-approved-phones/:id', '/admin/preapproved-phones/:id'],
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({ error: 'Phone record ID is required.' });
        return;
      }

      let removedRecord: PreApprovedPhoneRecord | null = null;
      const nextState = await updateDatabaseState((draft) => {
        draft.preApprovedPhones = Array.isArray(draft.preApprovedPhones)
          ? draft.preApprovedPhones
          : [];
        const index = draft.preApprovedPhones.findIndex((item) => item.id === id);
        if (index === -1) {
          throw new Error('PREAPPROVED_PHONE_NOT_FOUND');
        }
        removedRecord = draft.preApprovedPhones[index];
        draft.preApprovedPhones.splice(index, 1);

        appendAuditLog(draft, {
          actor: viewer,
          action: 'PREAPPROVED_PHONE_REMOVED',
          resourceType: 'auth',
          resourceId: removedRecord.id,
          summary: `${viewer.name} removed pre-approved mobile number ${removedRecord.phone}`,
          payload: {
            id: removedRecord.id,
            phone: removedRecord.phone,
            label: removedRecord.label,
          },
        });
        return draft;
      });

      broadcastRealtimeEvent('preapproved-phones:updated', { removedId: id });
      broadcastRealtimeEvent('audit:updated', {
        action: 'PREAPPROVED_PHONE_REMOVED',
        resourceType: 'auth',
        resourceId: id,
      });

      res.json({
        ok: true,
        id,
        phones: resolvePreApprovedPhonesWithJoinStatus(
          nextState.preApprovedPhones,
          nextState.users
        ),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'PREAPPROVED_PHONE_NOT_FOUND') {
        res.status(404).json({ error: 'Pre-approved phone entry not found.' });
        return;
      }
      console.error('Remove pre-approved phone error:', err);
      res.status(500).json({ error: 'Failed to remove pre-approved phone number.' });
    }
  }
);

apiRouter.get(
  '/admin/members',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const state = await loadDatabaseState();
      const includeDetails = req.authUser?.role === 'admin';
      res.json({ members: buildMemberSummaries(state, includeDetails) });
    } catch (err) {
      console.error('Members error:', err);
      res.status(500).json({ error: 'Failed to load members.' });
    }
  }
);

apiRouter.post(
  '/admin/members',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const name = String(req.body?.name || '').trim();
      const email = normalizeEmail(req.body?.email);
      const hasSecondaryEmail = req.body?.secondaryEmail !== undefined;
      const rawSecondaryEmail = req.body?.secondaryEmail;
      const password = String(req.body?.password || '');
      const hasRolesArray = req.body?.roles !== undefined;
      const requestedRoles = sanitizeRoleArray(req.body?.roles);
      if (hasRolesArray && requestedRoles.length === 0) {
        res.status(400).json({ error: 'Select at least one cooperative role for this user.' });
        return;
      }
      const fallbackRole = (isUserRole(req.body?.role) ? req.body.role : 'member') as UserRole;
      const assignedRoles =
        requestedRoles.length > 0 ? requestedRoles : normalizeUserRoles(fallbackRole);
      const role = assignedRoles.includes(fallbackRole) ? fallbackRole : assignedRoles[0];
      const status = (
        ['active', 'pending_approval', 'pending_activation', 'suspended'].includes(
          String(req.body?.status)
        )
          ? req.body.status
          : 'active'
      ) as UserStatus;

      const mobile = String(req.body?.mobile || '').trim();
      const occupation = String(req.body?.occupation || '').trim();
      const companyOrganization = String(req.body?.companyOrganization || '').trim();
      const presentAddress = String(req.body?.presentAddress || '').trim();
      const permanentAddress = String(req.body?.permanentAddress || '').trim();
      const nid = String(req.body?.nid || '').trim();
      const dateOfBirth = String(req.body?.dateOfBirth || '').trim();

      if (!name || name.length < 2) {
        res.status(400).json({ error: 'Full name is required (at least 2 characters).' });
        return;
      }
      if (!isValidEmailSyntax(email)) {
        res.status(400).json({ error: 'A valid email address is required.' });
        return;
      }
      const secondaryCheck = validateOptionalSecondaryEmail(rawSecondaryEmail, email);
      if (hasSecondaryEmail && !secondaryCheck.valid) {
        res.status(400).json({
          error:
            secondaryCheck.reason === 'same_as_primary'
              ? 'Secondary Email must be different from Primary Email.'
              : 'Please provide a valid Secondary Email address.',
        });
        return;
      }
      const secondaryEmail = secondaryCheck.normalized;
      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }

      const hasDetails = Boolean(
        secondaryEmail || mobile || occupation || companyOrganization || presentAddress || permanentAddress || nid || dateOfBirth
      );
      const regDetails: UserRegistrationDetails | undefined = hasDetails
        ? {
            dateOfBirth: dateOfBirth || '',
            referenceMemberName: viewer.name,
            ...(secondaryEmail ? { secondaryEmail } : {}),
            mobile: mobile || '',
            occupation: occupation || '',
            companyOrganization: companyOrganization || '',
            nid: nid || '',
            presentAddress: presentAddress || '',
            permanentAddress: permanentAddress || '',
            photoUrl: '',
          }
        : undefined;

      const passwordHash = bcrypt.hashSync(password, 10);
      let newUser!: StoredUser;

      const isNewAdminOnly = isAdminOnlyUser({ role, roles: assignedRoles });
      const nextState = await updateDatabaseState((draft) => {
        if (draft.users.some((u) => u.email.toLowerCase() === email)) {
          throw new Error('EMAIL_IN_USE');
        }

        const assignedMemberCode = isNewAdminOnly
          ? generateNextAdminOnlyId(draft.users)
          : generateNextAdminCreatedMemberId(draft.users);

        newUser = {
          id: `usr-${role === 'admin' ? 'adm' : 'mem'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name,
          email,
          passwordHash,
          role,
          roles: assignedRoles,
          memberCode: assignedMemberCode,
          status,
          joinedAt: new Date().toISOString(),
          phoneMasked: mobile ? maskReference(mobile) : undefined,
          encryptedRegistrationDetails: regDetails ? encryptSensitiveObject(regDetails) : undefined,
        };

        draft.users.push(newUser);
        if (status === 'active') {
          queueEmailNotification(draft, {
            type: 'signup_approved',
            recipientEmail: newUser.email,
            recipientName: newUser.name,
            recipientUserId: newUser.id,
            subject: `Welcome to ${draft.fundConfig.fundName} — Account Provisioned`,
            body: `Assalamu Alaikum ${newUser.name}, administrator ${viewer.name} created your cooperative account (${newUser.memberCode}) with role(s): "${assignedRoles.join(', ')}". You can sign in immediately.`,
            relatedId: newUser.id,
          });
        }
        appendAuditLog(draft, {
          actor: viewer,
          action: 'MEMBER_CREATED_BY_ADMIN',
          resourceType: 'auth',
          resourceId: newUser.id,
          summary: `${viewer.name} created user ${newUser.name} (${newUser.memberCode}, roles: ${assignedRoles.join(', ')}, status: ${status})`,
          payload: {
            targetUserId: newUser.id,
            memberCode: newUser.memberCode,
            email: newUser.email,
            role,
            roles: assignedRoles,
            status,
          },
        });
        return draft;
      });

      broadcastRealtimeEvent('members:updated', { userId: newUser.id });
      broadcastRealtimeEvent('audit:updated', {
        action: 'MEMBER_CREATED_BY_ADMIN',
        resourceType: 'auth',
        resourceId: newUser.id,
      });
      res.status(201).json({
        members: buildMemberSummaries(nextState, true),
        createdMemberCode: newUser.memberCode,
        createdUser: {
          id: newUser.id,
          memberCode: newUser.memberCode,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_IN_USE') {
        res.status(409).json({ error: 'A user with this email already exists.' });
        return;
      }
      if (err instanceof Error && err.message === 'ADMIN_MEMBER_CODE_EXHAUSTED') {
        res.status(409).json({
          error: 'All admin-created Member IDs (AC050–AC100) are already allocated.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ADMIN_ONLY_CODE_EXHAUSTED') {
        res.status(409).json({
          error: 'All Admin-Only IDs (AD01–AD9999) are already allocated.',
        });
        return;
      }
      console.error('Admin create member error:', err);
      res.status(500).json({ error: 'Failed to create user account.' });
    }
  }
);

apiRouter.patch(
  '/admin/members/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const { id } = req.params;
      const role = req.body?.role as UserRole | undefined;
      const hasRolesArray = req.body?.roles !== undefined;
      const parsedRoles = hasRolesArray ? sanitizeRoleArray(req.body.roles) : undefined;
      const status = req.body?.status as UserStatus | undefined;
      const name = req.body?.name !== undefined ? String(req.body.name).trim() : undefined;
      const hasMemberCode = req.body?.memberCode !== undefined;
      const normalizedMemberCode = hasMemberCode
        ? normalizeMemberIdInput(String(req.body.memberCode || ''))
        : undefined;
      const email =
        req.body?.email !== undefined ? normalizeEmail(req.body.email) : undefined;
      const hasSecondaryEmail = req.body?.secondaryEmail !== undefined;
      const rawSecondaryEmail = hasSecondaryEmail ? req.body.secondaryEmail : undefined;
      const newPassword =
        req.body?.password !== undefined ? String(req.body.password) : undefined;
      const mobile = req.body?.mobile !== undefined ? String(req.body.mobile).trim() : undefined;
      const occupation =
        req.body?.occupation !== undefined ? String(req.body.occupation).trim() : undefined;
      const companyOrganization =
        req.body?.companyOrganization !== undefined
          ? String(req.body.companyOrganization).trim()
          : undefined;
      const presentAddress =
        req.body?.presentAddress !== undefined
          ? String(req.body.presentAddress).trim()
          : undefined;
      const permanentAddress =
        req.body?.permanentAddress !== undefined
          ? String(req.body.permanentAddress).trim()
          : undefined;
      const viewer = req.authUser!;

      if (hasRolesArray && (!parsedRoles || parsedRoles.length === 0)) {
        res.status(400).json({ error: 'Select at least one cooperative role for this user.' });
        return;
      }

      if (id === viewer.id && status && status !== 'active') {
        res.status(400).json({ error: 'Administrators cannot suspend or lock their own account.' });
        return;
      }
      if (
        id === viewer.id &&
        ((parsedRoles && !parsedRoles.includes('admin')) ||
          (!parsedRoles && role && isUserRole(role) && role !== 'admin' && isAdminOnlyUser(viewer)))
      ) {
        res.status(400).json({
          error: 'Administrators cannot remove their own Administrator role.',
        });
        return;
      }

      if (name !== undefined && name.length < 2) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }
      if (
        normalizedMemberCode !== undefined &&
        (!/^[A-Z0-9-]{3,32}$/.test(normalizedMemberCode) || normalizedMemberCode === 'PENDING')
      ) {
        res.status(400).json({
          error:
            'Invalid Member Account ID. Use 3–32 letters, numbers, or hyphens (e.g. AC002), and not PENDING.',
        });
        return;
      }
      if (email !== undefined && !isValidEmailSyntax(email)) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (hasSecondaryEmail) {
        const preCheck = validateOptionalSecondaryEmail(rawSecondaryEmail, email || '');
        if (!preCheck.valid && preCheck.reason !== 'same_as_primary') {
          res.status(400).json({ error: 'Please provide a valid Secondary Email address.' });
          return;
        }
      }
      if (newPassword !== undefined && newPassword.length > 0 && newPassword.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }

      let found = false;
      let approvedNow = false;
      let approvedTarget: { email: string; name: string; memberCode: string } | null = null;
      let memberCodeChangedMeta: {
        email: string;
        name: string;
        previousCode: string;
        newCode: string;
        releasedCode?: string;
        convertedToAdminOnly?: boolean;
        convertedFromAdminOnly?: boolean;
      } | null = null;
      let preApprovedPhoneSynced = false;
      let rotatedSelfSessionToken: string | undefined;
      const nextState = await updateDatabaseState((draft) => {
        const user = draft.users.find((u) => u.id === id);
        if (!user) return draft;
        found = true;

        const prevName = user.name;
        const prevEmail = user.email;
        const prevMemberCode = user.memberCode;
        const prevStatus = user.status;
        const prevRole = user.role;
        const prevRoles = normalizeUserRoles(user.role, user.roles);
        const changes: Record<string, { from: unknown; to: unknown }> = {};

        const targetPrimaryEmail = email || user.email.toLowerCase();
        const secondaryCheck = hasSecondaryEmail
          ? validateOptionalSecondaryEmail(rawSecondaryEmail, targetPrimaryEmail)
          : null;
        if (secondaryCheck && !secondaryCheck.valid) {
          throw new Error('INVALID_SECONDARY_EMAIL');
        }

        let shouldInvalidateSessions = false;

        // Compute target roles before resolving Member/Admin ID transitions so that
        // switching between participating member and admin-only updates the ID pool atomically.
        let targetRoles = prevRoles;
        let targetPrimaryRole = prevRole;
        if (parsedRoles && parsedRoles.length > 0) {
          targetPrimaryRole =
            role && parsedRoles.includes(role)
              ? role
              : parsedRoles.includes(user.role)
                ? user.role
                : parsedRoles[0];
          targetRoles = parsedRoles;
        } else if (role && isUserRole(role)) {
          targetRoles =
            prevRoles.length > 1
              ? normalizeUserRoles(role, [...prevRoles, role])
              : [role];
          targetPrimaryRole = role;
        }

        const wasAdminOnly = isAdminOnlyUser({ role: prevRole, roles: prevRoles });
        const willBeAdminOnly = isAdminOnlyUser({ role: targetPrimaryRole, roles: targetRoles });
        const transitioningToAdminOnly = !wasAdminOnly && willBeAdminOnly;
        const transitioningFromAdminOnly = wasAdminOnly && !willBeAdminOnly;

        if (transitioningToAdminOnly) {
          const hasOpenLoan = (draft.qardHasans || []).some(
            (l) =>
              l.borrowerId === id &&
              [
                'pending_manager_review',
                'pending_shura_review',
                'pending_vote',
                'pending_accounts_decision',
                'approved_pending_disbursement',
                'deferred_next_month',
                'active',
              ].includes(l.status)
          );
          if (hasOpenLoan) {
            throw new Error('CANNOT_CONVERT_ACTIVE_LOAN');
          }
          const hasPendingP2p = (draft.p2pAssignments || []).some(
            (a) =>
              (a.payerUserId === id || a.recipientUserId === id) &&
              ['pending', 'accepted', 'submitted', 'reassignment_requested'].includes(a.status)
          );
          if (hasPendingP2p) {
            throw new Error('CANNOT_CONVERT_PENDING_P2P');
          }
          const hasPendingSaving = (draft.savings || []).some(
            (s) =>
              s.userId === id &&
              (s.status === 'pending' || s.status === 'awaiting_recipient_ack')
          );
          if (hasPendingSaving) {
            throw new Error('CANNOT_CONVERT_PENDING_SAVING');
          }
          const activeTerm = (draft.committeeTerms || []).find((term) => term.status === 'active');
          const hasActiveCommitteeSeat = Boolean(
            activeTerm &&
              [
                ...(activeTerm.shuraMembers || []),
                ...(activeTerm.accountsMembers || []),
                ...(activeTerm.bankHolderMembers || []),
              ].some((seat) => seat.memberId === id)
          );
          if (hasActiveCommitteeSeat) {
            throw new Error('CANNOT_CONVERT_ACTIVE_COMMITTEE_SEAT');
          }
        }

        const prevCodeNorm = normalizeMemberIdInput(prevMemberCode || '');
        let finalMemberCodeToApply: string | undefined;
        let isConvertingToAdminOnlyId = false;
        let isConvertingFromAdminOnlyId = false;

        if (transitioningToAdminOnly) {
          isConvertingToAdminOnlyId = true;
          if (
            normalizedMemberCode !== undefined &&
            normalizedMemberCode !== prevCodeNorm &&
            isAdminOnlyIdCode(normalizedMemberCode)
          ) {
            finalMemberCodeToApply = normalizedMemberCode;
          } else {
            finalMemberCodeToApply = generateNextAdminOnlyId(draft.users, {
              excludeUserId: user.id,
            });
          }
        } else if (transitioningFromAdminOnly) {
          isConvertingFromAdminOnlyId = true;
          if (
            normalizedMemberCode !== undefined &&
            normalizedMemberCode !== prevCodeNorm &&
            !isAdminOnlyIdCode(normalizedMemberCode)
          ) {
            finalMemberCodeToApply = normalizedMemberCode;
          } else {
            finalMemberCodeToApply = generateNextAdminCreatedMemberId(draft.users, {
              excludeUserId: user.id,
            });
          }
        } else if (
          normalizedMemberCode !== undefined &&
          normalizedMemberCode !== prevCodeNorm
        ) {
          if (willBeAdminOnly && !isAdminOnlyIdCode(normalizedMemberCode)) {
            throw new Error('ADMIN_ONLY_CODE_FORMAT_INVALID');
          }
          finalMemberCodeToApply = normalizedMemberCode;
        }

        if (
          finalMemberCodeToApply !== undefined &&
          finalMemberCodeToApply !== prevCodeNorm
        ) {
          const codeInUse = draft.users.some((u) => {
            if (u.id === id) return false;
            const candidates = [u.memberCode, u.activationMeta?.memberCode].filter(
              Boolean
            ) as string[];
            return candidates.some((c) => normalizeMemberIdInput(c) === finalMemberCodeToApply);
          });
          if (codeInUse) {
            throw new Error('MEMBER_CODE_IN_USE');
          }
          changes.memberCode = { from: prevMemberCode, to: finalMemberCodeToApply };
          if (isConvertingToAdminOnlyId || isConvertingFromAdminOnlyId) {
            changes.releasedMemberCode = { from: prevMemberCode, to: null };
          }
          user.memberCode = finalMemberCodeToApply;
          if (user.activationMeta) {
            // Updating activationMeta.memberCode ensures the released ID returns immediately to its pool.
            user.activationMeta.memberCode = finalMemberCodeToApply;
          }
          if (!isConvertingToAdminOnlyId) {
            for (const rec of draft.usedActivationOtps || []) {
              if (rec.userId === id) {
                rec.memberCode = finalMemberCodeToApply;
              }
            }
            for (const saving of draft.savings || []) {
              if (saving.userId === id) {
                saving.memberCode = finalMemberCodeToApply;
              }
              if (saving.p2pRecipientUserId === id) {
                saving.p2pRecipientCode = finalMemberCodeToApply;
              }
            }
            for (const qardHasan of draft.qardHasans || []) {
              if (qardHasan.borrowerId === id) {
                qardHasan.borrowerCode = finalMemberCodeToApply;
              }
              if (qardHasan.applicantSignature?.signedById === id) {
                qardHasan.applicantSignature.signedByCode = finalMemberCodeToApply;
              }
              for (const assigned of qardHasan.shuraAssignedMembers || []) {
                if (assigned.memberId === id) {
                  assigned.memberCode = finalMemberCodeToApply;
                }
              }
              for (const review of qardHasan.shuraReviews || []) {
                if (review.memberId === id) {
                  review.memberCode = finalMemberCodeToApply;
                }
              }
              for (const hist of qardHasan.shuraReviewHistory || []) {
                if (hist.memberId === id) {
                  hist.memberCode = finalMemberCodeToApply;
                }
              }
              if (qardHasan.shuraDeclineSummary?.declinedById === id) {
                qardHasan.shuraDeclineSummary.declinedByCode = finalMemberCodeToApply;
              }
              if (qardHasan.accountsDecision?.decidedById === id) {
                qardHasan.accountsDecision.decidedByCode = finalMemberCodeToApply;
              }
              if (qardHasan.accountsDisbursement?.disbursedById === id) {
                qardHasan.accountsDisbursement.disbursedByCode = finalMemberCodeToApply;
              }
              for (const inst of qardHasan.installments || []) {
                if (inst.p2pRecipientUserId === id) {
                  inst.p2pRecipientCode = finalMemberCodeToApply;
                }
                for (const sub of inst.partialSubmissions || []) {
                  if (sub.p2pRecipientUserId === id) {
                    sub.p2pRecipientCode = finalMemberCodeToApply;
                  }
                }
              }
            }
            for (const proj of draft.halalProjects || []) {
              for (const dist of proj.distributions || []) {
                for (const alloc of dist.allocations || []) {
                  if (alloc.userId === id) {
                    alloc.memberCode = finalMemberCodeToApply;
                  }
                }
              }
            }
            for (const meeting of draft.meetings || []) {
              for (const rsvp of meeting.rsvps || []) {
                if (rsvp.memberId === id) {
                  rsvp.memberCode = finalMemberCodeToApply;
                }
              }
            }
            for (const notice of draft.notices || []) {
              if (notice.authorId === id) {
                notice.authorCode = finalMemberCodeToApply;
              }
            }
            for (const term of draft.committeeTerms || []) {
              for (const seat of term.shuraMembers || []) {
                if (seat.memberId === id) seat.memberCode = finalMemberCodeToApply;
              }
              for (const seat of term.accountsMembers || []) {
                if (seat.memberId === id) seat.memberCode = finalMemberCodeToApply;
              }
              for (const seat of term.bankHolderMembers || []) {
                if (seat.memberId === id) seat.memberCode = finalMemberCodeToApply;
              }
            }
            for (const assignment of draft.p2pAssignments || []) {
              if (assignment.payerUserId === id) {
                assignment.payerCode = finalMemberCodeToApply;
              }
              if (assignment.recipientUserId === id) {
                assignment.recipientCode = finalMemberCodeToApply;
              }
              if (assignment.assignedById === id) {
                assignment.assignedByCode = finalMemberCodeToApply;
              }
            }
          }
          for (const reqItem of draft.profileChangeRequests || []) {
            if (reqItem.userId === id) {
              reqItem.memberCode = finalMemberCodeToApply;
            }
          }
          for (const resetReq of draft.passwordResetRequests || []) {
            if (resetReq.userId === id) {
              resetReq.memberCode = finalMemberCodeToApply;
            }
          }
          for (const phoneEntry of draft.preApprovedPhones || []) {
            if (phoneEntry.joinedUserId === id) {
              phoneEntry.joinedMemberCode = finalMemberCodeToApply;
              preApprovedPhoneSynced = true;
            }
          }
          memberCodeChangedMeta = {
            email: email || user.email,
            name: name || user.name,
            previousCode: prevMemberCode,
            newCode: finalMemberCodeToApply,
            ...(isConvertingToAdminOnlyId || isConvertingFromAdminOnlyId
              ? { releasedCode: prevMemberCode }
              : {}),
            ...(isConvertingToAdminOnlyId ? { convertedToAdminOnly: true } : {}),
            ...(isConvertingFromAdminOnlyId ? { convertedFromAdminOnly: true } : {}),
          };
        }
        if (email && email !== user.email.toLowerCase()) {
          if (draft.users.some((u) => u.id !== id && u.email.toLowerCase() === email)) {
            throw new Error('EMAIL_IN_USE');
          }
          changes.email = { from: prevEmail, to: email };
          user.email = email;
          shouldInvalidateSessions = true;
        }
        if (name && name !== prevName) {
          changes.name = { from: prevName, to: name };
          user.name = name;
          for (const phoneEntry of draft.preApprovedPhones || []) {
            if (phoneEntry.joinedUserId === id) {
              phoneEntry.joinedMemberName = name;
              preApprovedPhoneSynced = true;
            }
          }
        }
        if (newPassword && newPassword.length >= 6) {
          user.passwordHash = bcrypt.hashSync(newPassword, 10);
          user.authProvider =
            user.authProvider === 'google' || user.authProvider === 'both' ? 'both' : 'password';
          delete user.passwordResetOtp;
          changes.password = { from: '[redacted]', to: '[updated]' };
          shouldInvalidateSessions = true;
        }

        if (JSON.stringify(targetRoles) !== JSON.stringify(prevRoles)) {
          changes.roles = { from: prevRoles, to: targetRoles };
          if (prevRoles.some((r) => !targetRoles.includes(r))) {
            shouldInvalidateSessions = true;
          }
        }
        if (targetPrimaryRole !== prevRole) {
          changes.role = { from: prevRole, to: targetPrimaryRole };
        }
        user.roles = targetRoles;
        user.role = targetPrimaryRole;
        if (
          status &&
          ['pending_approval', 'pending_activation', 'active', 'suspended'].includes(status) &&
          status !== prevStatus
        ) {
          changes.status = { from: prevStatus, to: status };
          user.status = status;
          if (status !== 'active') {
            shouldInvalidateSessions = true;
          }
        }
        if (shouldInvalidateSessions) {
          user.tokenVersion = (user.tokenVersion ?? 0) + 1;
          if (user.id === viewer.id && user.status === 'active') {
            const updatedGrantedRoles = normalizeUserRoles(user.role, user.roles);
            const nextSelfBaseRole = updatedGrantedRoles.includes(viewer.role)
              ? viewer.role
              : user.role;
            const selfAccess = getMemberCommitteeAccess(draft, user.id);
            const selfAvailableRoles = resolveAvailableSessionRoles(user, selfAccess);
            const nextSelfSessionRole =
              viewer.activeSessionRole && selfAvailableRoles.includes(viewer.activeSessionRole)
                ? viewer.activeSessionRole
                : undefined;
            rotatedSelfSessionToken = signAuthToken(user, nextSelfBaseRole, nextSelfSessionRole);
          }
        }

        if (
          hasSecondaryEmail ||
          mobile !== undefined ||
          occupation !== undefined ||
          companyOrganization !== undefined ||
          presentAddress !== undefined ||
          permanentAddress !== undefined
        ) {
          let details: UserRegistrationDetails = {
            dateOfBirth: '',
            referenceMemberName: viewer.name,
            mobile: '',
            occupation: '',
            companyOrganization: '',
            nid: '',
            presentAddress: '',
            permanentAddress: '',
            photoUrl: user.photoUrl || '',
          };
          if (user.encryptedRegistrationDetails) {
            try {
              details = decryptSensitiveObject<UserRegistrationDetails>(
                user.encryptedRegistrationDetails
              );
            } catch {
              // ignore corrupted envelope
            }
          }
          if (hasSecondaryEmail) {
            const nextSecondary = secondaryCheck?.normalized;
            if ((nextSecondary || '') !== (details.secondaryEmail || '')) {
              changes.secondaryEmail = {
                from: details.secondaryEmail || '',
                to: nextSecondary || '',
              };
              details.secondaryEmail = nextSecondary;
            }
          }
          if (mobile !== undefined && mobile !== details.mobile) {
            changes.mobile = {
              from: maskReference(details.mobile || ''),
              to: maskReference(mobile),
            };
            details.mobile = mobile;
            user.phoneMasked = mobile ? maskReference(mobile) : undefined;
          }
          if (occupation !== undefined && occupation !== details.occupation) {
            changes.occupation = { from: details.occupation, to: occupation };
            details.occupation = occupation;
          }
          if (
            companyOrganization !== undefined &&
            companyOrganization !== details.companyOrganization
          ) {
            changes.companyOrganization = {
              from: details.companyOrganization,
              to: companyOrganization,
            };
            details.companyOrganization = companyOrganization;
          }
          if (presentAddress !== undefined && presentAddress !== details.presentAddress) {
            changes.presentAddress = { from: '[updated]', to: presentAddress };
            details.presentAddress = presentAddress;
          }
          if (permanentAddress !== undefined && permanentAddress !== details.permanentAddress) {
            changes.permanentAddress = { from: '[updated]', to: permanentAddress };
            details.permanentAddress = permanentAddress;
          }
          user.encryptedRegistrationDetails = encryptSensitiveObject(details);
        }

        if (memberCodeChangedMeta) {
          memberCodeChangedMeta = {
            ...memberCodeChangedMeta,
            email: user.email,
            name: user.name,
          };
          queueEmailNotification(draft, {
            type: 'member_code_updated',
            recipientEmail: user.email,
            recipientName: user.name,
            recipientUserId: user.id,
            subject: `Member Account ID Updated: ${memberCodeChangedMeta.previousCode} → ${memberCodeChangedMeta.newCode}`,
            body: `Assalamu Alaikum ${user.name}, administrator ${viewer.name} updated your official cooperative Member Account ID from ${memberCodeChangedMeta.previousCode} to ${memberCodeChangedMeta.newCode}. Please use ${memberCodeChangedMeta.newCode} going forward for your member records and account verification.`,
            relatedId: user.id,
          });
        }

        if (prevStatus === 'pending_approval' && user.status === 'active') {
          approvedNow = true;
          approvedTarget = { email: user.email, name: user.name, memberCode: user.memberCode };
          queueEmailNotification(draft, {
            type: 'signup_approved',
            recipientEmail: user.email,
            recipientName: user.name,
            recipientUserId: user.id,
            subject: `Welcome to ${draft.fundConfig.fundName} — Account Approved`,
            body: `Assalamu Alaikum ${user.name}, your cooperative membership (${user.memberCode}) has been approved by administrator ${viewer.name}. You may now sign in to submit monthly savings and participate in governance voting.`,
            relatedId: user.id,
          });
        }

        const memberAuditAction = approvedNow
          ? 'MEMBER_SIGNUP_APPROVED'
          : prevStatus !== 'suspended' && user.status === 'suspended'
            ? 'MEMBER_SUSPENDED'
            : prevStatus === 'suspended' && user.status === 'active'
              ? 'MEMBER_REACTIVATED'
              : 'MEMBER_RBAC_UPDATED';

        appendAuditLog(draft, {
          actor: viewer,
          action: memberAuditAction,
          resourceType: 'auth',
          resourceId: user.id,
          summary: `${viewer.name} updated ${user.name} (${user.memberCode}) -> roles: ${normalizeUserRoles(user.role, user.roles).join(', ')}, status: ${user.status}`,
          payload: {
            targetUserId: user.id,
            targetMemberCode: user.memberCode,
            targetName: user.name,
            previousRole: prevRole,
            role: user.role,
            roles: normalizeUserRoles(user.role, user.roles),
            previousStatus: prevStatus,
            status: user.status,
            ...(Object.keys(changes).length > 0 ? { changes } : {}),
          },
        });

        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      let emailSent = false;
      let emailReason: string | undefined;
      if (approvedNow && approvedTarget) {
        try {
          const targetInfo = approvedTarget as {
            email: string;
            name: string;
            memberCode: string;
          };
          const emailRes = await Promise.race([
            sendRegistrationApprovedEmail({
              to: targetInfo.email,
              memberName: targetInfo.name,
              memberCode: targetInfo.memberCode,
              adminName: viewer.name,
              fundName: nextState.fundConfig.fundName,
              templateOverrides: nextState.fundConfig.emailTemplates,
            }),
            new Promise<{ sent: false; reason: string }>((resolve) =>
              setTimeout(() => resolve({ sent: false, reason: 'SMTP_TIMEOUT' }), 6000)
            ),
          ]);
          emailSent = emailRes.sent;
          emailReason = emailRes.reason;
        } catch (emailErr) {
          emailSent = false;
          emailReason =
            emailErr instanceof Error ? emailErr.message : 'SMTP delivery failed';
          console.warn('[EmailService] Registration approval email failed safely:', emailReason);
        }
      }

      let memberCodeEmailSent = false;
      let memberCodeEmailReason: string | undefined;
      const changedIdMeta = memberCodeChangedMeta as {
        email: string;
        name: string;
        previousCode: string;
        newCode: string;
        releasedCode?: string;
        convertedToAdminOnly?: boolean;
        convertedFromAdminOnly?: boolean;
      } | null;
      if (changedIdMeta) {
        try {
          const idEmailRes = await Promise.race([
            sendMemberCodeUpdatedEmail({
              to: changedIdMeta.email,
              memberName: changedIdMeta.name,
              previousMemberCode: changedIdMeta.previousCode,
              newMemberCode: changedIdMeta.newCode,
              adminName: viewer.name,
              fundName: nextState.fundConfig.fundName,
            }),
            new Promise<{ sent: false; reason: string }>((resolve) =>
              setTimeout(() => resolve({ sent: false, reason: 'SMTP_TIMEOUT' }), 6000)
            ),
          ]);
          memberCodeEmailSent = idEmailRes.sent;
          memberCodeEmailReason = idEmailRes.reason;
        } catch (idEmailErr) {
          memberCodeEmailSent = false;
          memberCodeEmailReason =
            idEmailErr instanceof Error ? idEmailErr.message : 'SMTP delivery failed';
          console.warn('[EmailService] Member code updated email failed safely:', memberCodeEmailReason);
        }
      }

      broadcastRealtimeEvent('members:updated', { userId: id });
      if (preApprovedPhoneSynced) {
        broadcastRealtimeEvent('preapproved-phones:updated', { userId: id });
      }
      if (approvedNow) {
        broadcastRealtimeEvent('notification:created', { type: 'signup_approved' });
      }
      if (changedIdMeta) {
        broadcastRealtimeEvent('notification:created', {
          type: 'member_code_updated',
          userId: id,
        });
      }
      broadcastRealtimeEvent('audit:updated', {
        action: approvedNow ? 'MEMBER_SIGNUP_APPROVED' : 'MEMBER_RBAC_UPDATED',
        resourceType: 'auth',
        resourceId: id,
      });
      if (rotatedSelfSessionToken) {
        setAuthCookie(req, res, rotatedSelfSessionToken);
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      }
      res.json({
        members: buildMemberSummaries(nextState, true),
        approvedNow,
        emailSent,
        emailReason,
        ...(rotatedSelfSessionToken ? { sessionToken: rotatedSelfSessionToken } : {}),
        ...(changedIdMeta
          ? {
              memberCodeChanged: true,
              previousMemberCode: changedIdMeta.previousCode,
              assignedMemberCode: changedIdMeta.newCode,
              ...(changedIdMeta.releasedCode ? { releasedMemberCode: changedIdMeta.releasedCode } : {}),
              ...(changedIdMeta.convertedToAdminOnly ? { convertedToAdminOnly: true } : {}),
              ...(changedIdMeta.convertedFromAdminOnly ? { convertedFromAdminOnly: true } : {}),
              memberCodeEmailSent,
              memberCodeEmailReason,
            }
          : {}),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'INVALID_SECONDARY_EMAIL') {
        res.status(400).json({ error: 'Secondary Email must be valid and different from Primary Email.' });
        return;
      }
      if (err instanceof Error && err.message === 'EMAIL_IN_USE') {
        res.status(409).json({ error: 'Another user account already uses that email address.' });
        return;
      }
      if (err instanceof Error && err.message === 'MEMBER_CODE_IN_USE') {
        res.status(409).json({
          error: 'That Member Account ID is already assigned to another member. Choose a unique ID.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ADMIN_ONLY_CODE_FORMAT_INVALID') {
        res.status(400).json({
          error: 'Admin-Only accounts must use an AD sequence ID (e.g. AD01, AD02).',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ADMIN_ONLY_CODE_EXHAUSTED') {
        res.status(409).json({
          error: 'All Admin-Only IDs (AD01–AD9999) are already allocated.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ADMIN_MEMBER_CODE_EXHAUSTED') {
        res.status(409).json({
          error: 'All admin-created Member IDs (AC050–AC100) are already allocated.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_CONVERT_ACTIVE_LOAN') {
        res.status(409).json({
          error:
            'Cannot convert this member to Admin-Only while they have an active or pending Qard Hasan loan. Resolve or close the loan first.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_CONVERT_PENDING_P2P') {
        res.status(409).json({
          error:
            'Cannot convert this member to Admin-Only while they have pending P2P payment assignments. Complete or reassign them first.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_CONVERT_PENDING_SAVING') {
        res.status(409).json({
          error:
            'Cannot convert this member to Admin-Only while they have pending savings submissions. Review them first.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_CONVERT_ACTIVE_COMMITTEE_SEAT') {
        res.status(409).json({
          error:
            'Cannot convert this member to Admin-Only while they hold a seat in the active committee term. Remove their committee seat first.',
        });
        return;
      }
      console.error('Update member error:', err);
      res.status(500).json({ error: 'Failed to update member.' });
    }
  }
);

const DELETE_MEMBER_OTP_EXPIRES_MINUTES = 10;
const DELETE_MEMBER_OTP_COOLDOWN_SECONDS = 45;
const DELETE_MEMBER_OTP_MAX_ATTEMPTS = 5;

function hashDeleteMemberOtp(otp: string, salt: string): string {
  return crypto.scryptSync(otp, salt, 32).toString('hex');
}

function verifyDeleteMemberOtpHash(otp: string, salt: string, expectedHashHex: string): boolean {
  if (!salt || !expectedHashHex) return false;
  const actualBuf = Buffer.from(hashDeleteMemberOtp(otp, salt), 'hex');
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function maskAdminEmail(email: string): string {
  const [local, domain] = String(email || '').trim().split('@');
  if (!local || !domain) return '***';
  if (local.length <= 2) return `${local[0] || '*'}*@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(Math.max(local.length - 3, 2), 6))}${local.slice(-1)}@${domain}`;
}

apiRouter.post(
  '/admin/members/:id/delete-otp',
  requireAuth,
  requireRole(['admin']),
  adminDeleteOtpRequestLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '');
      const viewer = req.authUser!;
      if (id === viewer.id) {
        res.status(400).json({ error: 'Administrators cannot delete their own active account.' });
        return;
      }

      if (!isSmtpConfigured()) {
        res.status(503).json({
          error:
            'Email delivery (SMTP) is not configured on the server. Configure SMTP before removing user accounts.',
          code: 'SMTP_NOT_CONFIGURED',
        });
        return;
      }

      let failure: { status: number; error: string; code: string } | null = null;
      let dispatch: {
        adminEmail: string;
        adminName: string;
        targetName: string;
        targetMemberCode: string;
        targetEmail: string;
        otp: string;
        fundName: string;
      } | null = null;

      await updateDatabaseState((draft) => {
        const target = draft.users.find((u) => u.id === id);
        if (!target) {
          failure = {
            status: 404,
            error: 'User account not found.',
            code: 'NOT_FOUND',
          };
          return draft;
        }

        const hasActiveQardHasan = draft.qardHasans.some(
          (l) =>
            l.borrowerId === target.id &&
            (l.status === 'active' || l.status === 'approved_pending_disbursement')
        );
        if (hasActiveQardHasan) {
          failure = {
            status: 400,
            error:
              'Cannot delete a user who has an active or disbursement-approved Qard Hasan loan. Suspend the account instead.',
            code: 'USER_HAS_ACTIVE_QARD_HASAN',
          };
          return draft;
        }

        const adminRecord = draft.users.find((u) => u.id === viewer.id);
        if (!adminRecord || !adminRecord.email || !isValidEmailSyntax(adminRecord.email)) {
          failure = {
            status: 400,
            error: 'Your administrator account does not have a valid registered email address.',
            code: 'ADMIN_EMAIL_MISSING',
          };
          return draft;
        }

        const nowMs = Date.now();
        const existing = adminRecord.deleteMemberOtp;
        if (existing?.issuedAt) {
          const issuedMs = Date.parse(existing.issuedAt);
          const elapsedSec = Math.floor((nowMs - issuedMs) / 1000);
          if (
            Number.isFinite(issuedMs) &&
            existing.targetUserId === id &&
            elapsedSec >= 0 &&
            elapsedSec < DELETE_MEMBER_OTP_COOLDOWN_SECONDS
          ) {
            const waitSec = DELETE_MEMBER_OTP_COOLDOWN_SECONDS - elapsedSec;
            failure = {
              status: 429,
              error: `Please wait ${waitSec} seconds before requesting another verification code.`,
              code: 'OTP_COOLDOWN',
            };
            return draft;
          }
        }

        const otp = String(crypto.randomInt(100000, 1000000));
        const salt = crypto.randomBytes(16).toString('hex');
        adminRecord.deleteMemberOtp = {
          targetUserId: target.id,
          otpHash: hashDeleteMemberOtp(otp, salt),
          salt,
          issuedAt: new Date(nowMs).toISOString(),
          expiresAt: new Date(nowMs + DELETE_MEMBER_OTP_EXPIRES_MINUTES * 60 * 1000).toISOString(),
          failedAttempts: 0,
        };

        dispatch = {
          adminEmail: adminRecord.email,
          adminName: adminRecord.name,
          targetName: target.name,
          targetMemberCode: target.memberCode,
          targetEmail: target.email,
          otp,
          fundName: draft.fundConfig.fundName,
        };
        return draft;
      });

      if (failure || !dispatch) {
        const errInfo = (failure ?? {
          status: 404,
          error: 'User account not found.',
          code: 'NOT_FOUND',
        }) as { status: number; error: string; code: string };
        res.status(errInfo.status).json({ error: errInfo.error, code: errInfo.code });
        return;
      }

      const sendPayload = dispatch as {
        adminEmail: string;
        adminName: string;
        targetName: string;
        targetMemberCode: string;
        targetEmail: string;
        otp: string;
        fundName: string;
      };
      const emailResult = await sendAdminDeleteMemberOtpEmail({
        to: sendPayload.adminEmail,
        adminName: sendPayload.adminName,
        targetName: sendPayload.targetName,
        targetMemberCode: sendPayload.targetMemberCode,
        targetEmail: sendPayload.targetEmail,
        otp: sendPayload.otp,
        expiresMinutes: DELETE_MEMBER_OTP_EXPIRES_MINUTES,
        fundName: sendPayload.fundName,
      });

      if (!emailResult.sent) {
        await updateDatabaseState((draft) => {
          const adminRecord = draft.users.find((u) => u.id === viewer.id);
          if (adminRecord?.deleteMemberOtp?.targetUserId === id) {
            delete adminRecord.deleteMemberOtp;
          }
          return draft;
        });
        console.warn('[AdminDeleteMemberOTP] Email dispatch failed:', emailResult.reason);
        res.status(502).json({
          error:
            'Could not deliver the verification code to your email. Please check SMTP settings and try again.',
          code: 'OTP_EMAIL_FAILED',
        });
        return;
      }

      await updateDatabaseState((draft) => {
        appendAuditLog(draft, {
          actor: viewer,
          action: 'MEMBER_DELETE_OTP_SENT',
          resourceType: 'auth',
          resourceId: id,
          summary: `${viewer.name} requested an email OTP to remove user ${sendPayload.targetName} (${sendPayload.targetMemberCode})`,
          payload: {
            targetUserId: id,
            targetEmail: sendPayload.targetEmail,
            adminEmail: maskAdminEmail(sendPayload.adminEmail),
            expiresMinutes: DELETE_MEMBER_OTP_EXPIRES_MINUTES,
          },
        });
        return draft;
      });
      broadcastRealtimeEvent('audit:updated', {
        action: 'MEMBER_DELETE_OTP_SENT',
        resourceType: 'auth',
        resourceId: id,
      });

      res.json({
        ok: true,
        maskedEmail: maskAdminEmail(sendPayload.adminEmail),
        expiresMinutes: DELETE_MEMBER_OTP_EXPIRES_MINUTES,
        cooldownSeconds: DELETE_MEMBER_OTP_COOLDOWN_SECONDS,
      });
    } catch (err) {
      console.error('Send delete member OTP error:', err);
      res.status(500).json({ error: 'Failed to send verification code.' });
    }
  }
);

apiRouter.delete(
  '/admin/members/:id',
  requireAuth,
  requireRole(['admin']),
  adminDeleteVerifyLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const id = String(req.params.id || '');
      const viewer = req.authUser!;
      if (id === viewer.id) {
        res.status(400).json({ error: 'Administrators cannot delete their own active account.' });
        return;
      }

      const headerOtp = req.headers['x-delete-member-otp'];
      const emailOtp = String(
        (Array.isArray(headerOtp) ? headerOtp[0] : headerOtp) || req.body?.emailOtp || ''
      ).trim();

      if (!/^\d{6}$/.test(emailOtp)) {
        res.status(403).json({
          error:
            'Please verify your identity with the 6-digit code sent to your administrator email before removing a user.',
          code: 'EMAIL_OTP_REQUIRED',
        });
        return;
      }

      let removedName = '';
      let wasPending = false;
      let clearedPreApproved = false;
      let otpFailure: { status: number; error: string; code: string } | null = null;
      let auditOtpFailure = false;
      const removedMediaUrls: string[] = [];

      const nextState = await updateDatabaseState((draft) => {
        const idx = draft.users.findIndex((u) => u.id === id);
        if (idx === -1) return draft;
        const target = draft.users[idx];

        const hasActiveQardHasan = draft.qardHasans.some(
          (l) =>
            l.borrowerId === target.id &&
            (l.status === 'active' || l.status === 'approved_pending_disbursement')
        );
        if (hasActiveQardHasan) {
          throw new Error('USER_HAS_ACTIVE_QARD_HASAN');
        }

        const adminRecord = draft.users.find((u) => u.id === viewer.id);
        const challenge = adminRecord?.deleteMemberOtp;
        if (!adminRecord || !challenge || challenge.targetUserId !== target.id) {
          otpFailure = {
            status: 403,
            error:
              'No active verification code found for removing this user. Please request a new code sent to your email.',
            code: 'EMAIL_OTP_REQUIRED',
          };
          return draft;
        }

        const expiresMs = Date.parse(challenge.expiresAt);
        if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
          delete adminRecord.deleteMemberOtp;
          otpFailure = {
            status: 403,
            error: 'This verification code has expired. Please request a new code.',
            code: 'EMAIL_OTP_EXPIRED',
          };
          auditOtpFailure = true;
          return draft;
        }

        if (challenge.failedAttempts >= DELETE_MEMBER_OTP_MAX_ATTEMPTS) {
          delete adminRecord.deleteMemberOtp;
          otpFailure = {
            status: 403,
            error: 'Too many invalid attempts. Please request a new verification code.',
            code: 'EMAIL_OTP_LOCKED',
          };
          auditOtpFailure = true;
          return draft;
        }

        const matches = verifyDeleteMemberOtpHash(emailOtp, challenge.salt, challenge.otpHash);
        if (!matches) {
          challenge.failedAttempts += 1;
          challenge.lastFailedAt = new Date().toISOString();
          const remaining = Math.max(0, DELETE_MEMBER_OTP_MAX_ATTEMPTS - challenge.failedAttempts);
          if (remaining === 0) {
            delete adminRecord.deleteMemberOtp;
            otpFailure = {
              status: 403,
              error: 'Too many invalid attempts. Please request a new verification code.',
              code: 'EMAIL_OTP_LOCKED',
            };
          } else {
            otpFailure = {
              status: 403,
              error: `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
              code: 'EMAIL_OTP_INVALID',
            };
          }
          auditOtpFailure = true;
          appendAuditLog(draft, {
            actor: viewer,
            action: 'MEMBER_DELETE_OTP_FAILED',
            resourceType: 'auth',
            resourceId: id,
            summary: `${viewer.name} entered an invalid email OTP while attempting to remove ${target.name} (${target.memberCode})`,
            payload: { targetUserId: id, remainingAttempts: remaining },
          });
          return draft;
        }

        // Single-use consumption inside the same atomic state update as user deletion
        delete adminRecord.deleteMemberOtp;

        if (target.encryptedRegistrationDetails) {
          try {
            const reg = decryptSensitiveObject<UserRegistrationDetails>(
              target.encryptedRegistrationDetails
            );
            removedMediaUrls.push(...collectRegistrationMediaUrls(reg, target.photoUrl));
          } catch {
            if (target.photoUrl) removedMediaUrls.push(target.photoUrl);
          }
        } else if (target.photoUrl) {
          removedMediaUrls.push(target.photoUrl);
        }

        if (Array.isArray(draft.profileChangeRequests)) {
          for (const reqItem of draft.profileChangeRequests) {
            if (reqItem.userId === target.id) {
              removedMediaUrls.push(...collectProfileChangeMediaUrls(reqItem.requestedChanges));
            }
          }
          draft.profileChangeRequests = draft.profileChangeRequests.filter(
            (r) => r.userId !== target.id
          );
        }

        for (const phoneEntry of draft.preApprovedPhones || []) {
          if (phoneEntry.joinedUserId === target.id) {
            delete phoneEntry.joinedUserId;
            delete phoneEntry.joinedMemberName;
            delete phoneEntry.joinedMemberCode;
            delete phoneEntry.joinedAt;
            clearedPreApproved = true;
          }
        }

        wasPending = target.status === 'pending_approval' || target.status === 'pending_activation';
        removedName = `${target.name} (${target.memberCode})`;
        draft.users.splice(idx, 1);
        appendAuditLog(draft, {
          actor: viewer,
          action: wasPending ? 'MEMBER_SIGNUP_REJECTED' : 'MEMBER_REMOVED_BY_ADMIN',
          resourceType: 'auth',
          resourceId: id,
          summary: wasPending
            ? `${viewer.name} declined pending registration for ${removedName} (verified via email OTP)`
            : `${viewer.name} removed user account ${removedName} (verified via email OTP)`,
          payload: { targetUserId: id, email: target.email, emailOtpVerified: true },
        });
        return draft;
      });

      if (otpFailure) {
        const failure = otpFailure as { status: number; error: string; code: string };
        if (auditOtpFailure) {
          broadcastRealtimeEvent('audit:updated', {
            action: 'MEMBER_DELETE_OTP_FAILED',
            resourceType: 'auth',
            resourceId: id,
          });
        }
        res.status(failure.status).json({ error: failure.error, code: failure.code });
        return;
      }

      if (!removedName) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      if (removedMediaUrls.length > 0) {
        void cleanupOrphanedMediaAssets(
          removedMediaUrls.map((url) => ({ url })),
          nextState
        );
      }

      broadcastRealtimeEvent('members:updated', { userId: id });
      if (clearedPreApproved) {
        broadcastRealtimeEvent('preapproved-phones:updated', { clearedUserId: id });
      }
      broadcastRealtimeEvent('audit:updated', {
        action: wasPending ? 'MEMBER_SIGNUP_REJECTED' : 'MEMBER_REMOVED_BY_ADMIN',
        resourceType: 'auth',
        resourceId: id,
      });
      res.json({ members: buildMemberSummaries(nextState, true) });
    } catch (err) {
      if (err instanceof Error && err.message === 'USER_HAS_ACTIVE_QARD_HASAN') {
        res.status(400).json({
          error:
            'Cannot delete a user who has an active or disbursement-approved Qard Hasan loan. Suspend the account instead.',
        });
        return;
      }
      console.error('Delete member error:', err);
      res.status(500).json({ error: 'Failed to remove user account.' });
    }
  }
);

apiRouter.get(
  '/admin/password-reset-requests',
  requireAuth,
  requireRole(['admin']),
  async (_req, res) => {
    try {
      const state = await loadDatabaseState();
      const requests = (state.passwordResetRequests || []).slice().sort((a, b) =>
        b.requestedAt.localeCompare(a.requestedAt)
      );
      res.json({ requests, smtpConfigured: isSmtpConfigured() });
    } catch (err) {
      console.error('Load password reset requests error:', err);
      res.status(500).json({ error: 'Failed to load password reset requests.' });
    }
  }
);

apiRouter.patch(
  '/admin/password-reset-requests/:id/decline',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const { id } = req.params;
      const resolutionNote = String(req.body?.note || '').trim().slice(0, 300);
      let found = false;

      const nextState = await updateDatabaseState((draft) => {
        draft.passwordResetRequests = Array.isArray(draft.passwordResetRequests)
          ? draft.passwordResetRequests
          : [];
        const target = draft.passwordResetRequests.find((r) => r.id === id);
        if (!target) return draft;
        found = true;
        target.status = 'declined';
        target.resolvedAt = new Date().toISOString();
        target.resolvedById = viewer.id;
        target.resolvedByName = viewer.name;
        if (resolutionNote) target.resolutionNote = resolutionNote;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'PASSWORD_RESET_DECLINED',
          resourceType: 'auth',
          resourceId: target.userId,
          summary: `${viewer.name} declined password reset request for ${target.memberName} (${target.memberCode})`,
          payload: { requestId: target.id, note: resolutionNote || undefined },
        });
        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Password reset request not found.' });
        return;
      }

      broadcastRealtimeEvent('members:updated', {});
      broadcastRealtimeEvent('audit:updated', { action: 'PASSWORD_RESET_DECLINED' });
      res.json({ requests: nextState.passwordResetRequests || [] });
    } catch (err) {
      console.error('Decline password reset error:', err);
      res.status(500).json({ error: 'Failed to decline password reset request.' });
    }
  }
);

const ADMIN_TEMP_PW_EMAIL_TIMEOUT_MS = 6_000;

function generateStrongTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%*?';
  const all = upper + lower + digits + symbols;
  const pick = (charset: string) => charset[crypto.randomInt(0, charset.length)];
  const chars = [
    pick(upper),
    pick(lower),
    pick(digits),
    pick(symbols),
    pick(all),
    pick(all),
    pick(all),
    pick(all),
  ];
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return `Jrn-${chars.join('')}`;
}

apiRouter.post(
  '/admin/members/:id/reset-password',
  requireAuth,
  requireRole(['admin']),
  adminPasswordResetLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      if (!(await assertStepUpTotp(req, res))) return;
      const viewer = req.authUser!;
      const targetId = String(req.params.id || '');
      const customTemp = String(req.body?.tempPassword || '').trim();
      if (customTemp && customTemp.length < 6) {
        res.status(400).json({ error: 'Temporary password must be at least 6 characters.' });
        return;
      }
      if (customTemp && Buffer.byteLength(customTemp, 'utf8') > 72) {
        res.status(400).json({ error: 'Temporary password must be 72 characters or fewer.' });
        return;
      }

      const generatedTemp = customTemp || generateStrongTempPassword();
      const hashed = await bcrypt.hash(generatedTemp, 10);

      let targetUser: StoredUser | null = null;
      let fundName = 'Jiran Housing Fund';
      let emailTemplates: EmailTemplateCollection | undefined;
      let resolvedRequestIds: string[] = [];
      let createdNotificationId = '';

      const committedState = await updateDatabaseState((draft) => {
        draft.passwordResetRequests = Array.isArray(draft.passwordResetRequests)
          ? draft.passwordResetRequests
          : [];
        fundName = draft.fundConfig.fundName;
        emailTemplates = draft.fundConfig.emailTemplates;
        const user = draft.users.find((u) => u.id === targetId);
        if (!user) return draft;
        targetUser = user;
        user.passwordHash = hashed;
        user.authProvider =
          user.authProvider === 'google' || user.authProvider === 'both' ? 'both' : 'password';
        user.tokenVersion = (user.tokenVersion ?? 0) + 1;
        user.mustChangePassword = true;
        delete user.passwordResetOtp;

        const now = new Date().toISOString();
        resolvedRequestIds = [];
        draft.passwordResetRequests.forEach((r) => {
          if (r.userId === user.id && r.status === 'pending') {
            r.status = 'completed';
            r.resolvedAt = now;
            r.resolvedById = viewer.id;
            r.resolvedByName = viewer.name;
            r.emailSent = false;
            resolvedRequestIds.push(r.id);
          }
        });

        const notif = queueEmailNotification(draft, {
          type: 'cooperative_notice',
          recipientEmail: user.email,
          recipientName: user.name,
          recipientUserId: user.id,
          subject: `Temporary Password Issued (${user.memberCode})`,
          body: `Administrator ${viewer.name} reset your password and issued a temporary password. Please check your email or contact administration if you have not received it.`,
          relatedId: user.id,
        });
        createdNotificationId = notif.id;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'ADMIN_TEMP_PASSWORD_RESET',
          resourceType: 'auth',
          resourceId: user.id,
          summary: `${viewer.name} reset password for ${user.name} (${user.memberCode}) — temporary credential issued`,
          payload: {
            targetUserId: user.id,
            email: user.email,
            resolvedRequestCount: resolvedRequestIds.length,
          },
        });
        return draft;
      });

      if (!targetUser) {
        res.status(404).json({ error: 'Member account not found.' });
        return;
      }

      const resolvedUser = targetUser as StoredUser;
      let emailTimeoutId: ReturnType<typeof setTimeout> | undefined;
      let emailResult: { sent: boolean; messageId?: string; reason?: string };
      try {
        emailResult = await Promise.race([
          sendTempPasswordEmail({
            to: resolvedUser.email,
            memberName: resolvedUser.name,
            memberCode: resolvedUser.memberCode,
            tempPassword: generatedTemp,
            adminName: viewer.name,
            fundName,
            templateOverrides: emailTemplates,
          }),
          new Promise<{ sent: boolean; reason: string }>((resolve) => {
            emailTimeoutId = setTimeout(
              () => resolve({ sent: false, reason: 'SMTP_TIMEOUT' }),
              ADMIN_TEMP_PW_EMAIL_TIMEOUT_MS
            );
          }),
        ]);
      } catch (err) {
        emailResult = {
          sent: false,
          reason: err instanceof Error ? err.message : 'SMTP_SEND_FAILED',
        };
      } finally {
        if (emailTimeoutId) clearTimeout(emailTimeoutId);
      }

      const responseRequests = (committedState.passwordResetRequests || []).map((r) =>
        resolvedRequestIds.includes(r.id) ? { ...r, emailSent: emailResult.sent } : r
      );

      if (emailResult.sent && (resolvedRequestIds.length > 0 || createdNotificationId)) {
        const idsToMarkSent = new Set(resolvedRequestIds);
        void updateDatabaseState((draft) => {
          if (Array.isArray(draft.passwordResetRequests) && idsToMarkSent.size > 0) {
            draft.passwordResetRequests.forEach((r) => {
              if (idsToMarkSent.has(r.id)) {
                r.emailSent = true;
              }
            });
          }
          if (createdNotificationId) {
            const existingNotif = (draft.emailNotifications || []).find(
              (n) => n.id === createdNotificationId
            );
            if (existingNotif) {
              existingNotif.body = `Administrator ${viewer.name} issued a temporary password for your account and dispatched it via email to ${resolvedUser.email}.`;
            }
          }
          return draft;
        }).catch((err) => {
          console.warn('Background password reset delivery status update failed:', err);
        });
      }

      broadcastRealtimeEvent('members:updated', { userId: resolvedUser.id });
      broadcastRealtimeEvent('notification:created', { type: 'cooperative_notice' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'ADMIN_TEMP_PASSWORD_RESET',
        resourceType: 'auth',
        resourceId: resolvedUser.id,
      });

      res.json({
        ok: true,
        emailSent: emailResult.sent,
        emailProvider: 'smtp',
        emailReason: emailResult.reason,
        emailError: emailResult.reason,
        recipientEmail: resolvedUser.email,
        memberName: resolvedUser.name,
        memberCode: resolvedUser.memberCode,
        tempPassword: emailResult.sent ? undefined : generatedTemp,
        requests: responseRequests,
      });
    } catch (err) {
      console.error('Admin temp password reset error:', err);
      res.status(500).json({ error: 'Failed to reset member password.' });
    }
  }
);

apiRouter.patch(
  ['/admin/fund-config', '/admin/config'],
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const viewer = req.authUser!;
      const body = req.body as Partial<
        Omit<FundConfig, 'mobileMemberOverviewIcons' | 'centralAccount'>
      > & {
        mobileMemberOverviewIcons?: MobileMemberOverviewIconsConfig | null;
        centralAccount?: CentralAccountConfig | null;
        monthlySavingNote?: string;
      };

      const hasCentralAccountField = Object.prototype.hasOwnProperty.call(
        body,
        'centralAccount'
      );
      let validatedCentralAccount: CentralAccountConfig | null | undefined;
      if (hasCentralAccountField) {
        if (body.centralAccount !== null && typeof body.centralAccount !== 'object') {
          res.status(400).json({ error: 'Invalid central account configuration.' });
          return;
        }
        validatedCentralAccount = sanitizeCentralAccountConfig(body.centralAccount);
      }

      const hasMobileMemberIconsField = Object.prototype.hasOwnProperty.call(
        body,
        'mobileMemberOverviewIcons'
      );
      let validatedMobileMemberIcons: MobileMemberOverviewIconsConfig | null | undefined;
      if (hasMobileMemberIconsField) {
        if (body.mobileMemberOverviewIcons === null) {
          validatedMobileMemberIcons = null;
        } else {
          const cleanMemberIcons = sanitizeMobileMemberOverviewIcons(
            body.mobileMemberOverviewIcons,
            { allowManagerTiles: false }
          );
          if (!cleanMemberIcons) {
            res
              .status(400)
              .json({ error: 'Invalid mobile member overview icon configuration.' });
            return;
          }
          validatedMobileMemberIcons = cleanMemberIcons;
        }
      }

      const monthlySavingAmount = Number(body.monthlySavingAmount);
      const maxQardHasanAmount = Number(body.maxQardHasanAmount);
      const maxInstallmentMonths = Number(body.maxInstallmentMonths);
      const voteThresholdNumerator = Number(body.voteThresholdNumerator);
      const voteThresholdDenominator = Number(body.voteThresholdDenominator);

      const hasCommitteeSeatLimitsField = Object.prototype.hasOwnProperty.call(
        body,
        'committeeSeatLimits'
      );
      let validatedCommitteeSeatLimits:
        | { shura: number; accounts: number; bank_holders: number }
        | undefined;
      if (hasCommitteeSeatLimitsField && body.committeeSeatLimits !== undefined) {
        if (!body.committeeSeatLimits || typeof body.committeeSeatLimits !== 'object') {
          res.status(400).json({ error: 'Invalid committee seat limits configuration.' });
          return;
        }
        const rawLimits = body.committeeSeatLimits as Record<string, unknown>;
        const parseSeatLimit = (key: 'shura' | 'accounts' | 'bank_holders', label: string) => {
          const v = Number(rawLimits[key]);
          if (!Number.isInteger(v) || v < 1 || v > 50) {
            throw new Error(`INVALID_SEAT_LIMIT:${label} seat limit must be an integer between 1 and 50.`);
          }
          return v;
        };
        try {
          validatedCommitteeSeatLimits = {
            shura: parseSeatLimit('shura', 'Shura Committee'),
            accounts: parseSeatLimit('accounts', 'Accounts Committee'),
            bank_holders: parseSeatLimit('bank_holders', 'Bank Account Holders'),
          };
        } catch (seatErr) {
          const msg = seatErr instanceof Error ? seatErr.message : 'Invalid committee seat limit.';
          res.status(400).json({ error: msg.replace(/^INVALID_SEAT_LIMIT:/, '') });
          return;
        }
      }

      if (
        body.monthlySavingAmount !== undefined &&
        (!Number.isFinite(monthlySavingAmount) || monthlySavingAmount <= 0)
      ) {
        res.status(400).json({ error: 'Monthly savings amount must be greater than zero.' });
        return;
      }
      if (
        body.monthlySavingEffectiveMonth !== undefined &&
        body.monthlySavingEffectiveMonth !== '' &&
        !isValidYearMonth(body.monthlySavingEffectiveMonth)
      ) {
        res.status(400).json({
          error: 'Monthly savings effective month must be a valid YYYY-MM month.',
        });
        return;
      }
      if (body.monthlySavingSchedule !== undefined) {
        if (!Array.isArray(body.monthlySavingSchedule)) {
          res.status(400).json({
            error: 'Monthly savings schedule must be an array.',
          });
          return;
        }
        for (const entry of body.monthlySavingSchedule) {
          const entryAmt = Number(entry?.amount);
          if (
            !entry ||
            !isValidYearMonth(entry.effectiveFromMonth) ||
            !Number.isFinite(entryAmt) ||
            entryAmt <= 0
          ) {
            res.status(400).json({
              error: 'Each monthly savings schedule entry must include a valid YYYY-MM month and positive amount.',
            });
            return;
          }
        }
      }
      if (body.savingReviewIntervalMonths !== undefined) {
        const interval = Number(body.savingReviewIntervalMonths);
        if (!Number.isInteger(interval) || interval < 1 || interval > 24) {
          res.status(400).json({
            error: 'Savings review interval must be an integer between 1 and 24 months.',
          });
          return;
        }
      }
      if (
        body.maxQardHasanAmount !== undefined &&
        (!Number.isFinite(maxQardHasanAmount) || maxQardHasanAmount <= 0)
      ) {
        res.status(400).json({ error: 'Maximum loan amount must be greater than zero.' });
        return;
      }
      if (
        body.maxInstallmentMonths !== undefined &&
        (!Number.isInteger(maxInstallmentMonths) ||
          maxInstallmentMonths < 1 ||
          maxInstallmentMonths > 36)
      ) {
        res
          .status(400)
          .json({ error: 'Maximum installment months must be an integer between 1 and 36.' });
        return;
      }
      if (
        body.currency !== undefined &&
        !['BDT', 'USD', 'MYR', 'GBP'].includes(body.currency)
      ) {
        res.status(400).json({ error: 'Unsupported currency code.' });
        return;
      }
      if (body.projectStartDate !== undefined && !isValidIsoDateYmd(body.projectStartDate)) {
        res.status(400).json({ error: 'Project start date must be a valid YYYY-MM-DD date.' });
        return;
      }
      if (body.maturityDate !== undefined && !isValidIsoDateYmd(body.maturityDate)) {
        res.status(400).json({ error: 'Maturity date must be a valid YYYY-MM-DD date.' });
        return;
      }
      if (body.projectStartDate !== undefined || body.maturityDate !== undefined) {
        const currentCfg = await loadFundConfigOnly();
        const nextProjectStart = body.projectStartDate ?? (currentCfg.projectStartDate || DEFAULT_PROJECT_START_DATE);
        const nextMaturity = body.maturityDate ?? currentCfg.maturityDate;
        if (isValidIsoDateYmd(nextProjectStart) && isValidIsoDateYmd(nextMaturity) && nextProjectStart > nextMaturity) {
          res.status(400).json({
            error: 'Project start date cannot be later than the Halal maturity date.',
          });
          return;
        }
      }
      if (body.membershipIntakeDeadline !== undefined) {
        const parsedIntake = Date.parse(`${body.membershipIntakeDeadline}T00:00:00Z`);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(body.membershipIntakeDeadline) ||
          Number.isNaN(parsedIntake)
        ) {
          res
            .status(400)
            .json({ error: 'Membership intake deadline must be a valid YYYY-MM-DD date.' });
          return;
        }
      }
      if (
        body.voteThresholdNumerator !== undefined &&
        (!Number.isInteger(voteThresholdNumerator) ||
          voteThresholdNumerator < 1 ||
          voteThresholdNumerator > 10)
      ) {
        res
          .status(400)
          .json({ error: 'Vote quorum numerator must be an integer between 1 and 10.' });
        return;
      }
      if (
        body.voteThresholdDenominator !== undefined &&
        (!Number.isInteger(voteThresholdDenominator) ||
          voteThresholdDenominator < 1 ||
          voteThresholdDenominator > 10)
      ) {
        res
          .status(400)
          .json({ error: 'Vote quorum denominator must be an integer between 1 and 10.' });
        return;
      }
      if (
        body.voteThresholdNumerator !== undefined ||
        body.voteThresholdDenominator !== undefined
      ) {
        const currentCfg = await loadFundConfigOnly();
        const effectiveNumerator =
          body.voteThresholdNumerator !== undefined
            ? voteThresholdNumerator
            : currentCfg.voteThresholdNumerator;
        const effectiveDenominator =
          body.voteThresholdDenominator !== undefined
            ? voteThresholdDenominator
            : currentCfg.voteThresholdDenominator;
        if (effectiveNumerator > effectiveDenominator) {
          res
            .status(400)
            .json({ error: 'Vote quorum numerator cannot exceed the denominator.' });
          return;
        }
      }

      const nextState = await updateDatabaseState((draft) => {
        const cfg = draft.fundConfig;
        const changes: Record<string, { from: unknown; to: unknown }> = {};

        if (typeof body.fundName === 'string' && body.fundName.trim()) {
          const nextName = body.fundName.trim();
          if (nextName !== cfg.fundName) {
            changes.fundName = { from: cfg.fundName, to: nextName };
            cfg.fundName = nextName;
          }
        }
        if (body.currency && body.currency !== cfg.currency) {
          changes.currency = { from: cfg.currency, to: body.currency };
          cfg.currency = body.currency;
        }
        const currentMonthYm = getDhakaCurrentYearMonth().monthKey;
        const prevSchedule = normalizeSavingScheduleEntries(cfg.monthlySavingSchedule);
        const prevEffectiveRate = resolveMonthlySavingTarget(cfg, currentMonthYm);
        const prevEffectiveMonth = cfg.monthlySavingEffectiveMonth;

        if (Array.isArray(body.monthlySavingSchedule)) {
          const incomingSchedule = normalizeSavingScheduleEntries(
            body.monthlySavingSchedule
          );
          if (JSON.stringify(prevSchedule) !== JSON.stringify(incomingSchedule)) {
            changes.monthlySavingSchedule = {
              from: prevSchedule,
              to: incomingSchedule,
            };
          }
          if (incomingSchedule.length > 0) {
            cfg.monthlySavingSchedule = incomingSchedule;
          } else {
            delete cfg.monthlySavingSchedule;
          }
        }

        if (body.monthlySavingAmount !== undefined) {
          const requestedEffectiveMonth = isValidYearMonth(body.monthlySavingEffectiveMonth)
            ? body.monthlySavingEffectiveMonth.trim()
            : currentMonthYm;
          const targetBeforeForRequestedMonth = resolveMonthlySavingTarget(
            cfg,
            requestedEffectiveMonth
          );
          const hasExplicitEffectiveMonth = isValidYearMonth(
            body.monthlySavingEffectiveMonth
          );
          const rateChanged =
            monthlySavingAmount !== targetBeforeForRequestedMonth ||
            monthlySavingAmount !== cfg.monthlySavingAmount ||
            (hasExplicitEffectiveMonth &&
              requestedEffectiveMonth !== cfg.monthlySavingEffectiveMonth &&
              monthlySavingAmount !== targetBeforeForRequestedMonth);

          if (rateChanged || (hasExplicitEffectiveMonth && prevSchedule.length === 0 && monthlySavingAmount !== cfg.monthlySavingAmount)) {
            const projectStartYm = (
              isValidIsoDateYmd(body.projectStartDate)
                ? body.projectStartDate
                : cfg.projectStartDate || DEFAULT_PROJECT_START_DATE
            ).slice(0, 7);
            const earliestSavingYm = draft.savings
              .map((c) => c.billingMonth)
              .filter((ym) => isValidYearMonth(ym) && ym >= projectStartYm)
              .sort((a, b) => a.localeCompare(b))[0];
            const applied = applyMonthlySavingRateChange(cfg, {
              amount: monthlySavingAmount,
              effectiveFromMonth: requestedEffectiveMonth,
              actorName: viewer.name,
              earliestAnchorMonth: earliestSavingYm,
              note:
                typeof body.monthlySavingNote === 'string'
                  ? body.monthlySavingNote
                  : undefined,
            });
            cfg.monthlySavingSchedule = applied.schedule;
            cfg.monthlySavingEffectiveMonth = applied.effectiveFromMonth;
            cfg.monthlySavingAmount = applied.activeAmount;
            changes.monthlySavingAmount = {
              from: prevEffectiveRate,
              to: applied.activeAmount,
            };
            changes.monthlySavingEffectiveMonth = {
              from: prevEffectiveMonth,
              to: applied.effectiveFromMonth,
            };
            changes.monthlySavingSchedule = {
              from: prevSchedule,
              to: applied.schedule,
            };
          } else if (Array.isArray(body.monthlySavingSchedule)) {
            const resolvedActive = resolveMonthlySavingTarget(cfg, currentMonthYm);
            if (resolvedActive !== cfg.monthlySavingAmount) {
              changes.monthlySavingAmount = {
                from: cfg.monthlySavingAmount,
                to: resolvedActive,
              };
              cfg.monthlySavingAmount = resolvedActive;
            }
          }
        } else if (Array.isArray(body.monthlySavingSchedule)) {
          const resolvedActive = resolveMonthlySavingTarget(cfg, currentMonthYm);
          if (resolvedActive !== cfg.monthlySavingAmount) {
            changes.monthlySavingAmount = {
              from: cfg.monthlySavingAmount,
              to: resolvedActive,
            };
            cfg.monthlySavingAmount = resolvedActive;
          }
        }
        if (body.savingReviewIntervalMonths !== undefined) {
          const nextInterval = Number(body.savingReviewIntervalMonths);
          const prevInterval = resolveSavingReviewIntervalMonths(cfg);
          if (nextInterval !== prevInterval) {
            changes.savingReviewIntervalMonths = {
              from: prevInterval,
              to: nextInterval,
            };
          }
          cfg.savingReviewIntervalMonths = nextInterval;
        }
        if (body.maxQardHasanAmount !== undefined && maxQardHasanAmount !== cfg.maxQardHasanAmount) {
          changes.maxQardHasanAmount = { from: cfg.maxQardHasanAmount, to: maxQardHasanAmount };
          cfg.maxQardHasanAmount = maxQardHasanAmount;
        }
        if (
          body.maxInstallmentMonths !== undefined &&
          maxInstallmentMonths !== cfg.maxInstallmentMonths
        ) {
          changes.maxInstallmentMonths = {
            from: cfg.maxInstallmentMonths,
            to: maxInstallmentMonths,
          };
          cfg.maxInstallmentMonths = maxInstallmentMonths;
        }
        if (
          body.projectStartDate !== undefined &&
          body.projectStartDate !== cfg.projectStartDate
        ) {
          changes.projectStartDate = {
            from: cfg.projectStartDate ?? DEFAULT_PROJECT_START_DATE,
            to: body.projectStartDate,
          };
          cfg.projectStartDate = body.projectStartDate;
        }
        if (body.maturityDate !== undefined && body.maturityDate !== cfg.maturityDate) {
          changes.maturityDate = { from: cfg.maturityDate, to: body.maturityDate };
          cfg.maturityDate = body.maturityDate;
        }
        if (typeof body.halalInvestmentThesis === 'string' && body.halalInvestmentThesis.trim()) {
          const nextThesis = body.halalInvestmentThesis.trim();
          if (nextThesis !== cfg.halalInvestmentThesis) {
            changes.halalInvestmentThesis = {
              from: cfg.halalInvestmentThesis,
              to: nextThesis,
            };
            cfg.halalInvestmentThesis = nextThesis;
          }
        }
        if (typeof body.autoSyncSheet === 'boolean' && body.autoSyncSheet !== cfg.autoSyncSheet) {
          changes.autoSyncSheet = { from: Boolean(cfg.autoSyncSheet), to: body.autoSyncSheet };
          cfg.autoSyncSheet = body.autoSyncSheet;
        }
        if (
          body.maxMembersCap !== undefined &&
          Number.isInteger(Number(body.maxMembersCap)) &&
          Number(body.maxMembersCap) >= 1 &&
          Number(body.maxMembersCap) <= 500
        ) {
          const nextVal = Number(body.maxMembersCap);
          if (nextVal !== cfg.maxMembersCap) {
            changes.maxMembersCap = { from: cfg.maxMembersCap ?? 20, to: nextVal };
            cfg.maxMembersCap = nextVal;
          }
        }
        if (validatedCommitteeSeatLimits) {
          const activeTerm = (draft.committeeTerms || []).find((t) => t.status === 'active');
          if (activeTerm) {
            const currentShura = activeTerm.shuraMembers?.length || 0;
            const currentAccounts = activeTerm.accountsMembers?.length || 0;
            const currentBankHolders = activeTerm.bankHolderMembers?.length || 0;
            if (validatedCommitteeSeatLimits.shura < currentShura) {
              throw new Error(
                `COMMITTEE_BELOW_ASSIGNED:Cannot reduce Shura Committee seats to ${validatedCommitteeSeatLimits.shura} because ${currentShura} members are currently assigned. Remove extra members first.`
              );
            }
            if (validatedCommitteeSeatLimits.accounts < currentAccounts) {
              throw new Error(
                `COMMITTEE_BELOW_ASSIGNED:Cannot reduce Accounts Committee seats to ${validatedCommitteeSeatLimits.accounts} because ${currentAccounts} members are currently assigned. Remove extra members first.`
              );
            }
            if (validatedCommitteeSeatLimits.bank_holders < currentBankHolders) {
              throw new Error(
                `COMMITTEE_BELOW_ASSIGNED:Cannot reduce Bank Account Holders seats to ${validatedCommitteeSeatLimits.bank_holders} because ${currentBankHolders} members are currently assigned. Remove extra members first.`
              );
            }
          }
          const prevLimits = cfg.committeeSeatLimits ?? {
            shura: 5,
            accounts: 4,
            bank_holders: 3,
          };
          if (
            prevLimits.shura !== validatedCommitteeSeatLimits.shura ||
            prevLimits.accounts !== validatedCommitteeSeatLimits.accounts ||
            prevLimits.bank_holders !== validatedCommitteeSeatLimits.bank_holders
          ) {
            changes.committeeSeatLimits = {
              from: prevLimits,
              to: validatedCommitteeSeatLimits,
            };
          }
          cfg.committeeSeatLimits = validatedCommitteeSeatLimits;
        }
        if (
          body.qardHasanSavingsCapPct !== undefined &&
          Number.isFinite(Number(body.qardHasanSavingsCapPct)) &&
          Number(body.qardHasanSavingsCapPct) >= 0 &&
          Number(body.qardHasanSavingsCapPct) <= 100
        ) {
          const nextVal = Number(body.qardHasanSavingsCapPct);
          if (nextVal !== cfg.qardHasanSavingsCapPct) {
            changes.qardHasanSavingsCapPct = { from: cfg.qardHasanSavingsCapPct ?? 75, to: nextVal };
            cfg.qardHasanSavingsCapPct = nextVal;
          }
        }
        if (
          body.monthlyDueDay !== undefined &&
          Number.isInteger(Number(body.monthlyDueDay)) &&
          Number(body.monthlyDueDay) >= 1 &&
          Number(body.monthlyDueDay) <= 28
        ) {
          const nextVal = Number(body.monthlyDueDay);
          if (nextVal !== cfg.monthlyDueDay) {
            changes.monthlyDueDay = { from: cfg.monthlyDueDay ?? 10, to: nextVal };
            cfg.monthlyDueDay = nextVal;
          }
        }
        if (
          body.registrationFeeAmount !== undefined &&
          Number.isFinite(Number(body.registrationFeeAmount)) &&
          Number(body.registrationFeeAmount) >= 0
        ) {
          const nextVal = Number(body.registrationFeeAmount);
          if (nextVal !== cfg.registrationFeeAmount) {
            changes.registrationFeeAmount = { from: cfg.registrationFeeAmount ?? 200, to: nextVal };
            cfg.registrationFeeAmount = nextVal;
          }
        }
        if (typeof body.membershipIntakeDeadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.membershipIntakeDeadline)) {
          if (body.membershipIntakeDeadline !== cfg.membershipIntakeDeadline) {
            changes.membershipIntakeDeadline = {
              from: cfg.membershipIntakeDeadline ?? '2027-07-31',
              to: body.membershipIntakeDeadline,
            };
            cfg.membershipIntakeDeadline = body.membershipIntakeDeadline;
          }
        }
        if (
          body.voteThresholdNumerator !== undefined ||
          body.voteThresholdDenominator !== undefined
        ) {
          const resolvedNum =
            body.voteThresholdNumerator !== undefined
              ? voteThresholdNumerator
              : cfg.voteThresholdNumerator;
          const resolvedDen =
            body.voteThresholdDenominator !== undefined
              ? voteThresholdDenominator
              : cfg.voteThresholdDenominator;
          if (resolvedNum <= resolvedDen) {
            if (resolvedNum !== cfg.voteThresholdNumerator) {
              changes.voteThresholdNumerator = {
                from: cfg.voteThresholdNumerator,
                to: resolvedNum,
              };
              cfg.voteThresholdNumerator = resolvedNum;
            }
            if (resolvedDen !== cfg.voteThresholdDenominator) {
              changes.voteThresholdDenominator = {
                from: cfg.voteThresholdDenominator,
                to: resolvedDen,
              };
              cfg.voteThresholdDenominator = resolvedDen;
            }
          }
        }
        if (typeof body.googleSheetId === 'string') {
          const trimmedId = body.googleSheetId.trim();
          if ((trimmedId || undefined) !== cfg.googleSheetId) {
            changes.googleSheetId = { from: cfg.googleSheetId || null, to: trimmedId || null };
          }
          cfg.googleSheetId = trimmedId || undefined;
          if (!trimmedId) {
            cfg.googleSheetUrl = undefined;
            cfg.googleSheetTitle = undefined;
          }
        }
        if (typeof body.monthlyReportAutoEmail === 'boolean') {
          if (body.monthlyReportAutoEmail !== (cfg.monthlyReportAutoEmail ?? true)) {
            changes.monthlyReportAutoEmail = {
              from: cfg.monthlyReportAutoEmail ?? true,
              to: body.monthlyReportAutoEmail,
            };
          }
          cfg.monthlyReportAutoEmail = body.monthlyReportAutoEmail;
        }
        if (body.emailTemplates !== undefined) {
          const prevJson = JSON.stringify(cfg.emailTemplates || {});
          const mergedTemplates = mergeEmailTemplateCollections(
            cfg.emailTemplates,
            body.emailTemplates
          );
          const nextJson = JSON.stringify(mergedTemplates || {});
          if (prevJson !== nextJson) {
            changes.emailTemplates = {
              from: Object.keys(cfg.emailTemplates || {}),
              to: Object.keys(mergedTemplates || {}),
            };
          }
          cfg.emailTemplates = mergedTemplates;
        }
        if (hasMobileMemberIconsField) {
          const prevJson = JSON.stringify(cfg.mobileMemberOverviewIcons || null);
          const nextJson = JSON.stringify(validatedMobileMemberIcons || null);
          if (prevJson !== nextJson) {
            changes.mobileMemberOverviewIcons = {
              from: cfg.mobileMemberOverviewIcons || null,
              to: validatedMobileMemberIcons || null,
            };
          }
          if (validatedMobileMemberIcons === null) {
            delete cfg.mobileMemberOverviewIcons;
          } else if (validatedMobileMemberIcons) {
            cfg.mobileMemberOverviewIcons = validatedMobileMemberIcons;
          }
        }
        if (hasCentralAccountField) {
          const prevCentral = cfg.centralAccount || null;
          const nextCentral = validatedCentralAccount || null;
          if (JSON.stringify(prevCentral) !== JSON.stringify(nextCentral)) {
            changes.centralAccount = { from: prevCentral, to: nextCentral };
          }
          if (nextCentral === null) {
            delete cfg.centralAccount;
          } else {
            cfg.centralAccount = nextCentral;
          }
        }
        cfg.updatedAt = new Date().toISOString();
        cfg.updatedBy = viewer.name;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'FUND_POLICY_UPDATED',
          resourceType: 'config',
          resourceId: cfg.id,
          summary: `${viewer.name} updated cooperative policy (start ${cfg.projectStartDate ?? DEFAULT_PROJECT_START_DATE}, maturity ${cfg.maturityDate}, quorum ${cfg.voteThresholdNumerator}/${cfg.voteThresholdDenominator})`,
          payload: {
            projectStartDate: cfg.projectStartDate ?? DEFAULT_PROJECT_START_DATE,
            maturityDate: cfg.maturityDate,
            voteThresholdNumerator: cfg.voteThresholdNumerator,
            voteThresholdDenominator: cfg.voteThresholdDenominator,
            monthlySavingAmount: cfg.monthlySavingAmount,
            monthlySavingEffectiveMonth: cfg.monthlySavingEffectiveMonth,
            monthlySavingSchedule: cfg.monthlySavingSchedule,
            maxQardHasanAmount: cfg.maxQardHasanAmount,
            currency: cfg.currency,
            autoSyncSheet: cfg.autoSyncSheet,
            ...(Object.keys(changes).length > 0 ? { changes } : {}),
          },
        });

        return draft;
      });

      broadcastRealtimeEvent('config:updated', {
        projectStartDate: nextState.fundConfig.projectStartDate,
        maturityDate: nextState.fundConfig.maturityDate,
      });
      if (validatedCommitteeSeatLimits) {
        broadcastRealtimeEvent('committee:updated', {
          seatLimits: nextState.fundConfig.committeeSeatLimits,
        });
      }
      broadcastRealtimeEvent('audit:updated', {
        action: 'FUND_POLICY_UPDATED',
        resourceType: 'config',
        resourceId: nextState.fundConfig.id,
      });
      res.json({ config: nextState.fundConfig });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('COMMITTEE_BELOW_ASSIGNED:')) {
        res.status(400).json({ error: err.message.replace(/^COMMITTEE_BELOW_ASSIGNED:/, '') });
        return;
      }
      console.error('Update config error:', err);
      res.status(500).json({ error: 'Failed to update fund configuration.' });
    }
  }
);

apiRouter.post(
  '/admin/saving-review',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const viewer = req.authUser!;
      const body = (req.body || {}) as {
        decision?: unknown;
        cycleMonth?: unknown;
        newAmount?: unknown;
        effectiveFromMonth?: unknown;
        note?: unknown;
        notifyMembers?: unknown;
      };

      const rawDecision = String(body.decision || '').trim();
      if (rawDecision !== 'kept' && rawDecision !== 'changed') {
        res.status(400).json({ error: 'Decision must be either "kept" or "changed".' });
        return;
      }
      const decision: SavingRateReviewDecision = rawDecision;

      if (body.cycleMonth !== undefined && body.cycleMonth !== '' && !isValidYearMonth(body.cycleMonth)) {
        res.status(400).json({ error: 'Review cycle month must use YYYY-MM format.' });
        return;
      }
      if (
        body.effectiveFromMonth !== undefined &&
        body.effectiveFromMonth !== '' &&
        !isValidYearMonth(body.effectiveFromMonth)
      ) {
        res.status(400).json({ error: 'Effective month must use YYYY-MM format.' });
        return;
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const currentMonthYm = getDhakaCurrentYearMonth(now).monthKey;
      const cleanNote =
        typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : undefined;
      const notifyMembers = Boolean(body.notifyMembers);

      const currentCfg = await loadFundConfigOnly();
      const reviewStatus = computeSavingRateReviewStatus(currentCfg, now);
      const cycleMonth = isValidYearMonth(body.cycleMonth)
        ? body.cycleMonth.trim()
        : reviewStatus.activeCycleMonth;
      const effectiveFromMonth = isValidYearMonth(body.effectiveFromMonth)
        ? body.effectiveFromMonth.trim()
        : currentMonthYm;

      const previousAmount = resolveMonthlySavingTarget(currentCfg, currentMonthYm, now);
      let validatedNewAmount = previousAmount;

      if (decision === 'changed') {
        const parsedAmount = round2(Number(body.newAmount));
        if (!Number.isFinite(parsedAmount) || parsedAmount < 100 || parsedAmount > 10_000_000) {
          res.status(400).json({
            error: 'New monthly savings amount must be between 100 and 10,000,000.',
          });
          return;
        }
        const baselineAtEffective = resolveMonthlySavingTarget(
          currentCfg,
          effectiveFromMonth,
          now
        );
        if (parsedAmount === baselineAtEffective) {
          res.status(400).json({
            error:
              'New rate matches the existing rate for that month. Choose "Keep Unchanged" or enter a different amount.',
          });
          return;
        }
        validatedNewAmount = parsedAmount;
      }

      let recordedReview: SavingRateReviewRecord | null = null;

      const nextState = await updateDatabaseState((draft) => {
        const cfg = draft.fundConfig;
        const intervalMonths = resolveSavingReviewIntervalMonths(cfg);
        const periodStartMonth = shiftYearMonth(cycleMonth, -(intervalMonths - 1));
        const periodEndMonth = cycleMonth;
        const prevRateForMonth = resolveMonthlySavingTarget(cfg, currentMonthYm, now);

        if (decision === 'changed') {
          const projectStartYm = (cfg.projectStartDate || DEFAULT_PROJECT_START_DATE).slice(0, 7);
          const earliestSavingYm = draft.savings
            .map((c) => c.billingMonth)
            .filter((ym) => isValidYearMonth(ym) && ym >= projectStartYm)
            .sort((a, b) => a.localeCompare(b))[0];
          const applied = applyMonthlySavingRateChange(cfg, {
            amount: validatedNewAmount,
            effectiveFromMonth,
            actorName: viewer.name,
            earliestAnchorMonth: earliestSavingYm,
            referenceDate: now,
            note: cleanNote || `${intervalMonths}-month savings rate review`,
          });
          cfg.monthlySavingSchedule = applied.schedule;
          cfg.monthlySavingEffectiveMonth = applied.effectiveFromMonth;
          cfg.monthlySavingAmount = applied.activeAmount;
        }

        const reviewEntry: SavingRateReviewRecord = {
          id: `rate-rev-${cycleMonth}-${Date.now()}`,
          cycleMonth,
          periodStartMonth,
          periodEndMonth,
          decision,
          previousAmount: prevRateForMonth,
          newAmount: decision === 'kept' ? prevRateForMonth : validatedNewAmount,
          effectiveFromMonth: decision === 'kept' ? cycleMonth : effectiveFromMonth,
          reviewedAt: nowIso,
          reviewedById: viewer.id,
          reviewedByName: viewer.name,
          ...(cleanNote ? { note: cleanNote } : {}),
        };

        const existingReviews = normalizeSavingRateReviews(cfg.savingRateReviews).filter(
          (r) => r.cycleMonth !== cycleMonth
        );
        cfg.savingRateReviews = normalizeSavingRateReviews([
          ...existingReviews,
          reviewEntry,
        ]);
        cfg.lastSavingRateReviewAt = nowIso;
        cfg.lastSavingRateReviewMonth = cycleMonth;
        cfg.lastSavingRateReviewOutcome = decision;
        cfg.updatedAt = nowIso;
        cfg.updatedBy = viewer.name;
        recordedReview = reviewEntry;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'SAVING_RATE_REVIEWED',
          resourceType: 'config',
          resourceId: cfg.id,
          summary:
            decision === 'kept'
              ? `${viewer.name} completed ${intervalMonths}-month contribution review (${cycleMonth}): kept monthly rate unchanged at ${prevRateForMonth} ${cfg.currency}`
              : `${viewer.name} completed ${intervalMonths}-month contribution review (${cycleMonth}): updated monthly rate from ${prevRateForMonth} to ${validatedNewAmount} ${cfg.currency} effective ${effectiveFromMonth}`,
          payload: {
            review: reviewEntry,
            intervalMonths,
            notifyMembers,
          },
        });

        if (notifyMembers) {
          const cycleLabel = formatBillingMonth(cycleMonth);
          const effLabel = formatBillingMonth(effectiveFromMonth);
          const subject =
            decision === 'kept'
              ? `${intervalMonths}-Month Contribution Review (${cycleLabel}): Rate Unchanged`
              : `${intervalMonths}-Month Contribution Review (${cycleLabel}): Rate Updated from ${effLabel}`;
          const body =
            decision === 'kept'
              ? `Assalamu Alaikum, following the ${intervalMonths}-month contribution review for ${cycleLabel}, the monthly savings rate remains unchanged at ${prevRateForMonth} ${cfg.currency}.${cleanNote ? ` Note: ${cleanNote}` : ''}`
              : `Assalamu Alaikum, following the ${intervalMonths}-month contribution review for ${cycleLabel}, the monthly savings target has been updated from ${prevRateForMonth} to ${validatedNewAmount} ${cfg.currency} starting ${effLabel}. Months before ${effLabel} remain unchanged at their prior rate.${cleanNote ? ` Note: ${cleanNote}` : ''}`;

          draft.users
            .filter((u) => u.status === 'active' && !isAdminOnlyUser(u))
            .forEach((member) => {
              queueEmailNotification(draft, {
                type: 'cooperative_notice',
                recipientEmail: member.email,
                recipientName: member.name,
                recipientUserId: member.id,
                subject,
                body,
                relatedId: reviewEntry.id,
              });
            });
        }

        return draft;
      });

      broadcastRealtimeEvent('config:updated', {
        monthlySavingAmount: nextState.fundConfig.monthlySavingAmount,
        lastSavingRateReviewMonth: cycleMonth,
        lastSavingRateReviewOutcome: decision,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: 'SAVING_RATE_REVIEWED',
        resourceType: 'config',
        resourceId: nextState.fundConfig.id,
      });
      if (notifyMembers) {
        broadcastRealtimeEvent('notification:created', { type: 'cooperative_notice' });
      }

      res.json({
        config: nextState.fundConfig,
        review: recordedReview,
      });
    } catch (err) {
      console.error('Contribution rate review error:', err);
      res.status(500).json({ error: 'Failed to record monthly savings review.' });
    }
  }
);

apiRouter.get(
  '/admin/system-status',
  requireAuth,
  requireRole(['admin']),
  async (_req: AuthenticatedRequest, res) => {
    try {
      const state = await loadDatabaseState();
      const smtpSummary = getSmtpStatusSummary();
      const queueStats = computeEmailQueueStats(state.emailQueue || []);
      const imageKitCfg = getImageKitConfig();
      const imageKitDiag = getImageKitEnvDiagnostics();
      const imageKitHealth = await checkImageKitHealth({ config: imageKitCfg });
      const hasImgbb = Boolean(process.env.IMGBB_API_KEY?.trim());
      const diag = getStorageDiagnostic();
      const mediaAudit = summarizeVaultMediaUrls(state, imageKitCfg?.urlEndpoint);

      res.json({
        storageEngine: diag.storageEngine,
        storageReason: diag.storageReason,
        connectionErrorCode: diag.connectionErrorCode,
        encryption: getEncryptionKeyStatus(),
        smtp: {
          ...smtpSummary,
          queueStats,
        },
        mediaStorage: {
          provider: imageKitCfg ? 'imagekit' : hasImgbb ? 'imgbb' : 'local_vault',
          folder: imageKitCfg?.folder || imageKitDiag.folder || null,
          urlEndpointConfigured: Boolean(imageKitCfg?.urlEndpoint || imageKitDiag.hasUrlEndpoint),
          urlEndpoint: imageKitCfg?.urlEndpoint || imageKitDiag.urlEndpoint || null,
          publicKeyConfigured: Boolean(imageKitCfg?.publicKey || imageKitDiag.hasPublicKey),
          imageKitStatus: imageKitHealth.status,
          imageKitError: imageKitHealth.error || null,
          endpointMismatch: Boolean(imageKitHealth.endpointMismatch),
          detectedEndpointOrigin: imageKitHealth.detectedEndpointOrigin || null,
          mediaAudit,
        },
        geminiAi: {
          configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
          model: 'gemini-4-hydrogen',
        },
        groqAi: {
          configured: isGroqConfigured(),
          model: getGroqModel(),
          features: [
            'Meeting Agenda Rewrite',
          ],
        },
        fcmPush: {
          configuredServer: isPushServerConfigured(),
          vapidConfigured: Boolean(getFirebaseVapidPublicKey()),
          registeredDevicesCount: (state.fcmTokens || []).length,
          subscribedMembersCount: new Set((state.fcmTokens || []).map((t) => t.userId)).size,
        },
        totals: {
          activeMembers: state.users.filter((u) => u.status === 'active').length,
          pendingMembers: state.users.filter(
            (u) => u.status === 'pending_approval' || u.status === 'pending_activation'
          ).length,
          savingsCount: state.savings.length,
          qardHasansCount: state.qardHasans.length,
          halalProjectsCount: state.halalProjects.length,
          auditLogsCount: state.auditLogs.length,
        },
        runtime: {
          nodeVersion: process.version,
          uptimeSeconds: Math.floor(process.uptime()),
        },
      });
    } catch (err) {
      console.error('Admin system status error:', err);
      res.status(500).json({ error: 'Failed to load system diagnostics.' });
    }
  }
);

apiRouter.post(
  '/admin/email-templates/test',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const viewer = req.authUser!;
      const rawKey = String(req.body?.templateKey || '').trim();
      if (!isValidEmailTemplateKey(rawKey)) {
        res.status(400).json({ error: 'Invalid email template key.' });
        return;
      }

      const recipientEmail = stripCrlf(
        req.body?.recipientEmail || viewer.email || '',
        254
      ).toLowerCase();
      if (!recipientEmail || !isValidEmailSyntax(recipientEmail)) {
        res.status(400).json({ error: 'Please provide a valid recipient email address.' });
        return;
      }

      const state = await loadDatabaseState();
      const overrides = req.body?.template
        ? mergeEmailTemplateCollections(state.fundConfig.emailTemplates, {
            [rawKey]: req.body.template,
          })
        : state.fundConfig.emailTemplates;

      const preview = buildEmailTemplatePreview({
        key: rawKey,
        templateOverrides: overrides,
        fundName: state.fundConfig.fundName,
        currency: state.fundConfig.currency,
      });

      const testSubject = `[TEST] ${preview.subject}`;
      const result = await sendEmail({
        to: recipientEmail,
        subject: testSubject,
        text: preview.text,
        html: preview.html,
        category: 'template_test',
        skipQueue: !Boolean(req.body?.queueOnFailure),
        bypassAuthCooldown: true,
      });

      res.json({
        ok: true,
        sent: result.sent,
        smtpConfigured: isSmtpConfigured(),
        recipientEmail,
        subject: testSubject,
        reason: result.reason,
        queuedId: result.queuedId,
      });
    } catch (err) {
      console.error('Test email template dispatch error:', err);
      res.status(500).json({ error: 'Failed to dispatch test email.' });
    }
  }
);

apiRouter.get(
  '/admin/email-queue',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const state = await loadDatabaseState();
      const allItems = state.emailQueue || [];
      const stats = computeEmailQueueStats(allItems);
      const statusFilter = String(req.query?.status || 'all').trim().toLowerCase();

      const filtered = allItems
        .filter((item) => {
          if (statusFilter === 'attention') {
            return (
              item.status === 'failed' ||
              item.status === 'retrying' ||
              item.status === 'pending'
            );
          }
          if (
            statusFilter === 'pending' ||
            statusFilter === 'retrying' ||
            statusFilter === 'failed' ||
            statusFilter === 'sent'
          ) {
            return item.status === statusFilter;
          }
          return true;
        })
        .map(sanitizeQueueItemForMonitor);

      res.json({
        items: filtered,
        stats,
        smtpConfigured: isSmtpConfigured(),
      });
    } catch (err) {
      console.error('Load email queue error:', err);
      res.status(500).json({ error: 'Failed to load email retry queue.' });
    }
  }
);

apiRouter.post(
  '/admin/email-queue/process',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const result = await processDueEmailQueue({
        forceAllPending: req.body?.forceAllPending !== false,
        limit: 50,
      });

      if (result.processed > 0) {
        await updateDatabaseState((draft) => {
          appendAuditLog(draft, {
            actor: viewer,
            action: 'EMAIL_QUEUE_PROCESSED',
            resourceType: 'notification',
            resourceId: 'email-queue',
            summary: `${viewer.name} processed ${result.processed} queued email(s): ${result.sent} sent, ${result.failed} failed`,
            payload: result,
          });
          return draft;
        });
        broadcastRealtimeEvent('audit:updated', { action: 'EMAIL_QUEUE_PROCESSED' });
      }

      const nextState = await loadDatabaseState();
      res.json({
        ok: true,
        ...result,
        stats: computeEmailQueueStats(nextState.emailQueue || []),
        smtpConfigured: isSmtpConfigured(),
      });
    } catch (err) {
      console.error('Process email queue error:', err);
      res.status(500).json({ error: 'Failed to process email queue.' });
    }
  }
);

apiRouter.post(
  '/admin/email-queue/retry-all',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const result = await retryAllFailedEmailQueueItems();

      if (result.queuedCount > 0) {
        await updateDatabaseState((draft) => {
          appendAuditLog(draft, {
            actor: viewer,
            action: 'EMAIL_QUEUE_RETRY_ALL',
            resourceType: 'notification',
            resourceId: 'email-queue',
            summary: `${viewer.name} retried ${result.queuedCount} queued/failed email(s): ${result.sent} sent, ${result.failed} still failed`,
            payload: result,
          });
          return draft;
        });
        broadcastRealtimeEvent('audit:updated', { action: 'EMAIL_QUEUE_RETRY_ALL' });
      }

      const nextState = await loadDatabaseState();
      res.json({
        ok: true,
        ...result,
        stats: computeEmailQueueStats(nextState.emailQueue || []),
        smtpConfigured: isSmtpConfigured(),
      });
    } catch (err) {
      console.error('Retry all email queue error:', err);
      res.status(500).json({ error: 'Failed to retry failed emails.' });
    }
  }
);

apiRouter.post(
  '/admin/email-queue/:id/retry',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const id = String(req.params.id || '');
      const result = await retryEmailQueueItemNow(id);
      if (!result.found) {
        res.status(404).json({ error: 'Email queue entry not found.' });
        return;
      }

      await updateDatabaseState((draft) => {
        appendAuditLog(draft, {
          actor: viewer,
          action: 'EMAIL_QUEUE_ITEM_RETRIED',
          resourceType: 'notification',
          resourceId: id,
          summary: `${viewer.name} manually retried queued email ${id} (${result.sent ? 'delivered' : 'failed'})`,
          payload: { id, sent: result.sent, reason: result.reason },
        });
        return draft;
      });
      broadcastRealtimeEvent('audit:updated', { action: 'EMAIL_QUEUE_ITEM_RETRIED' });

      const nextState = await loadDatabaseState();
      res.json({
        ok: true,
        sent: result.sent,
        reason: result.reason,
        item: result.item ? sanitizeQueueItemForMonitor(result.item) : undefined,
        stats: computeEmailQueueStats(nextState.emailQueue || []),
        smtpConfigured: isSmtpConfigured(),
      });
    } catch (err) {
      console.error('Retry single email queue item error:', err);
      res.status(500).json({ error: 'Failed to retry email delivery.' });
    }
  }
);

apiRouter.delete(
  '/admin/email-queue/sent',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      let removedCount = 0;
      const nextState = await updateDatabaseState((draft) => {
        const before = (draft.emailQueue || []).length;
        draft.emailQueue = (draft.emailQueue || []).filter((item) => item.status !== 'sent');
        removedCount = before - draft.emailQueue.length;
        if (removedCount > 0) {
          appendAuditLog(draft, {
            actor: viewer,
            action: 'EMAIL_QUEUE_CLEARED_SENT',
            resourceType: 'notification',
            resourceId: 'email-queue',
            summary: `${viewer.name} cleared ${removedCount} delivered email log(s) from the queue`,
            payload: { removedCount },
          });
        }
        return draft;
      });

      broadcastRealtimeEvent('email-queue:updated', { action: 'cleared_sent', removedCount });
      res.json({
        ok: true,
        removedCount,
        stats: computeEmailQueueStats(nextState.emailQueue || []),
      });
    } catch (err) {
      console.error('Clear sent email queue error:', err);
      res.status(500).json({ error: 'Failed to clear delivered email queue items.' });
    }
  }
);

apiRouter.delete(
  '/admin/email-queue/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const viewer = req.authUser!;
      const id = String(req.params.id || '');
      let removedSubject = '';

      const nextState = await updateDatabaseState((draft) => {
        const idx = (draft.emailQueue || []).findIndex((q) => q.id === id);
        if (idx === -1) return draft;
        const [removed] = draft.emailQueue!.splice(idx, 1);
        removedSubject = removed.subject;
        appendAuditLog(draft, {
          actor: viewer,
          action: 'EMAIL_QUEUE_ITEM_DELETED',
          resourceType: 'notification',
          resourceId: id,
          summary: `${viewer.name} discarded queued email "${removed.subject}"`,
          payload: { id, to: removed.to, status: removed.status },
        });
        return draft;
      });

      if (!removedSubject) {
        res.status(404).json({ error: 'Email queue entry not found.' });
        return;
      }

      broadcastRealtimeEvent('email-queue:updated', { action: 'deleted', id });
      broadcastRealtimeEvent('audit:updated', { action: 'EMAIL_QUEUE_ITEM_DELETED' });
      res.json({
        ok: true,
        id,
        stats: computeEmailQueueStats(nextState.emailQueue || []),
      });
    } catch (err) {
      console.error('Delete email queue item error:', err);
      res.status(500).json({ error: 'Failed to delete email queue item.' });
    }
  }
);

apiRouter.post(
  '/admin/constitution',
  requireAuth,
  requireRole(['admin']),
  uploadRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const viewer = req.authUser!;
      const rawData = String(req.body?.fileBase64 || req.body?.pdfBase64 || '').trim();
      const preUploadedUrl = String(req.body?.constitutionPdfUrl || '').trim();
      const preUploadedName = String(req.body?.constitutionPdfName || req.body?.name || '').trim();
      const preUploadedFileId = String(req.body?.constitutionPdfFileId || '').trim();
      const rawTitle = String(
        req.body?.title || req.body?.name || 'cooperative-constitution'
      ).trim();

      const currentState = await loadDatabaseState();
      const imagekitConfig = getImageKitConfig();

      let storedUrl = '';
      let storedFilename = '';
      let storedFileId = '';
      let sizeBytes = 0;
      let provider: 'imagekit' | 'local_vault' = 'local_vault';

      if (preUploadedUrl && !rawData) {
        if (!imagekitConfig || !isImageKitUrl(preUploadedUrl, imagekitConfig.urlEndpoint)) {
          res.status(400).json({
            error: 'Direct constitution PDF URL must come from the configured ImageKit.io CDN.',
          });
          return;
        }
        const safeName = path.basename(preUploadedName || preUploadedUrl.split('?')[0]);
        if (!/\.pdf$/i.test(safeName)) {
          res.status(400).json({
            error: 'Official Cooperative Constitution must be uploaded as a valid PDF document.',
          });
          return;
        }
        storedUrl = preUploadedUrl;
        storedFilename = safeName;
        storedFileId = preUploadedFileId;
        provider = 'imagekit';
      } else {
        let decoded: ReturnType<typeof validateAndDecodeUpload>;
        try {
          decoded = validateAndDecodeUpload({
            rawData,
            rawName: rawTitle,
            category: 'cooperative-constitution',
            subject:
              rawTitle !== 'cooperative-constitution'
                ? rawTitle
                : currentState.fundConfig.fundName,
            fallbackMimeType: 'application/pdf',
          });
        } catch (validationErr) {
          res.status(400).json({
            error:
              validationErr instanceof Error
                ? validationErr.message
                : 'Invalid Constitution PDF payload.',
          });
          return;
        }

        if (!decoded.isPdf) {
          res.status(400).json({
            error: 'Official Cooperative Constitution must be uploaded as a valid PDF document.',
          });
          return;
        }

        storedFilename = decoded.filename;
        sizeBytes = decoded.buffer.length;

        if (imagekitConfig) {
          const uploaded = await uploadToImageKit({
            fileName: decoded.filename,
            base64Payload: decoded.base64Payload,
            mimeType: decoded.mimeType,
            category: 'cooperative-constitution',
            config: imagekitConfig,
          });
          storedUrl = uploaded.url;
          storedFileId = uploaded.fileId;
          provider = uploaded.provider;
        } else {
          if (!fs.existsSync(UPLOADS_DIR)) {
            fs.mkdirSync(UPLOADS_DIR, { recursive: true });
          }
          fs.writeFileSync(path.join(UPLOADS_DIR, decoded.filename), decoded.buffer);
          storedUrl = `/api/uploads/${decoded.filename}`;
        }
      }

      const uploadedAt = new Date().toISOString();
      let previousUrl: string | undefined;
      let previousFileId: string | undefined;
      const nextState = await updateDatabaseState((draft) => {
        const cfg = draft.fundConfig;
        const previousName = cfg.constitutionPdfName || null;
        previousUrl = cfg.constitutionPdfUrl;
        previousFileId = cfg.constitutionPdfFileId;
        cfg.constitutionPdfUrl = storedUrl;
        cfg.constitutionPdfName = storedFilename;
        cfg.constitutionPdfFileId = storedFileId || undefined;
        cfg.constitutionUploadedAt = uploadedAt;
        cfg.constitutionUploadedBy = viewer.name;
        cfg.updatedAt = uploadedAt;
        cfg.updatedBy = viewer.name;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'CONSTITUTION_PDF_UPDATED',
          resourceType: 'config',
          resourceId: cfg.id,
          summary: `${viewer.name} uploaded cooperative Constitution PDF (${storedFilename})`,
          payload: {
            constitutionPdfName: storedFilename,
            constitutionPdfUrl: storedUrl,
            constitutionPdfFileId: storedFileId || undefined,
            provider,
            sizeBytes,
            previousConstitutionPdfName: previousName,
          },
        });
        return draft;
      });

      if (previousUrl || previousFileId) {
        void cleanupOrphanedMediaAssets(
          [{ url: previousUrl, fileId: previousFileId }],
          nextState
        );
      }

      broadcastRealtimeEvent('config:updated', {
        constitutionPdfUrl: storedUrl,
        constitutionPdfName: storedFilename,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: 'CONSTITUTION_PDF_UPDATED',
        resourceType: 'config',
        resourceId: nextState.fundConfig.id,
      });

      res.json({
        config: nextState.fundConfig,
        constitutionPdfUrl: storedUrl,
        constitutionPdfName: storedFilename,
        provider,
      });
    } catch (err) {
      console.error('Constitution upload error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to upload Constitution PDF.',
      });
    }
  }
);

apiRouter.delete(
  '/admin/constitution',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!(await assertStepUpTotp(req, res))) return;
      const viewer = req.authUser!;
      const now = new Date().toISOString();
      let removedUrl: string | undefined;
      let removedFileId: string | undefined;

      const nextState = await updateDatabaseState((draft) => {
        const cfg = draft.fundConfig;
        const previousName = cfg.constitutionPdfName || null;
        removedUrl = cfg.constitutionPdfUrl;
        removedFileId = cfg.constitutionPdfFileId;
        cfg.constitutionPdfUrl = undefined;
        cfg.constitutionPdfName = undefined;
        cfg.constitutionPdfFileId = undefined;
        cfg.constitutionUploadedAt = undefined;
        cfg.constitutionUploadedBy = undefined;
        cfg.updatedAt = now;
        cfg.updatedBy = viewer.name;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'CONSTITUTION_PDF_REMOVED',
          resourceType: 'config',
          resourceId: cfg.id,
          summary: `${viewer.name} removed the cooperative Constitution PDF (${previousName || 'unlisted'})`,
          payload: { previousConstitutionPdfName: previousName },
        });
        return draft;
      });

      if (removedUrl || removedFileId) {
        void cleanupOrphanedMediaAssets(
          [{ url: removedUrl, fileId: removedFileId }],
          nextState
        );
      }

      broadcastRealtimeEvent('config:updated', {
        constitutionPdfUrl: null,
        constitutionPdfName: null,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: 'CONSTITUTION_PDF_REMOVED',
        resourceType: 'config',
        resourceId: nextState.fundConfig.id,
      });

      res.json({ config: nextState.fundConfig });
    } catch (err) {
      console.error('Constitution delete error:', err);
      res.status(500).json({ error: 'Failed to remove Constitution PDF.' });
    }
  }
);

apiRouter.post(
  '/admin/media/sync',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const purgeOrphans = Boolean(req.body?.purgeOrphans);
      if (purgeOrphans && !(await assertStepUpTotp(req, res))) return;

      const cfg = getImageKitConfig();
      const health = await checkImageKitHealth({ config: cfg });
      let state = await loadDatabaseState();

      let migratedLocalCount = 0;
      let missingLocalCount = 0;
      let repairedPhotoDriftCount = 0;
      let purgedOrphansCount = 0;

      const localMigratedMap = new Map<string, { url: string; fileId: string }>();

      // 1. If ImageKit is reachable, migrate any existing local_vault /api/uploads/* files on disk to ImageKit.io
      if (cfg && health.status === 'connected') {
        const { rawUrls } = collectVaultMediaUrls(state);
        const localUrls = rawUrls.filter((u) => u.startsWith('/api/uploads/'));
        const uploadsRoot = path.resolve(UPLOADS_DIR);

        for (const localUrl of localUrls) {
          const safeName = path.basename(localUrl);
          if (!safeName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) continue;
          const filePath = path.resolve(uploadsRoot, safeName);
          if (!filePath.startsWith(uploadsRoot + path.sep) || !fs.existsSync(filePath)) {
            missingLocalCount += 1;
            continue;
          }
          const ext = path.extname(safeName).toLowerCase();
          const mimeType = ALLOWED_LOCAL_UPLOAD_TYPES[ext];
          if (!mimeType) continue;

          const category: UploadDocumentCategory = safeName.startsWith('cooperative-constitution')
            ? 'cooperative-constitution'
            : safeName.startsWith('member-kyc-photo')
              ? 'member-kyc-photo'
              : safeName.startsWith('member-nid-front')
                ? 'member-nid-front'
                : safeName.startsWith('member-nid-back')
                  ? 'member-nid-back'
                  : safeName.startsWith('member-signature')
                    ? 'member-signature'
                    : safeName.startsWith('member-signed-agreement')
                      ? 'member-signed-agreement'
                      : safeName.startsWith('nominee-kyc-photo')
                        ? 'nominee-kyc-photo'
                        : safeName.startsWith('nominee-identity-front')
                          ? 'nominee-identity-front'
                          : safeName.startsWith('nominee-identity-back')
                            ? 'nominee-identity-back'
                            : safeName.startsWith('saving-receipt')
                              ? 'saving-receipt'
                              : safeName.startsWith('qard-hasan-repayment-slip')
                                ? 'qard-hasan-repayment-slip'
                                : 'document';
          try {
            const buf = fs.readFileSync(filePath);
            const uploaded = await uploadToImageKit({
              fileName: safeName,
              base64Payload: buf.toString('base64'),
              mimeType,
              category,
              config: cfg,
            });
            localMigratedMap.set(localUrl, { url: uploaded.url, fileId: uploaded.fileId });
          } catch (uploadErr) {
            console.warn(`[ImageKit Sync] Failed to migrate local file ${safeName}:`, uploadErr);
          }
        }
      }

      // 2. Fetch ImageKit folder files (when connected) to reconcile fileIds & detect orphans
      const remoteFiles =
        cfg && health.status === 'connected'
          ? await listImageKitFilesInFolder({ folder: cfg.folder, config: cfg }).catch(() => [])
          : [];

      const remoteByCleanUrl = new Map<string, (typeof remoteFiles)[number]>();
      for (const file of remoteFiles) {
        const key = normalizeMediaUrlKey(file.url);
        if (key) remoteByCleanUrl.set(key, file);
      }

      const mapUrl = (val?: string | null): string | undefined => {
        if (!val) return val ?? undefined;
        return localMigratedMap.get(val)?.url || val;
      };

      // 3. Apply DB URL migrations, photoUrl drift repairs, and constitutionPdfFileId backfill atomically
      const constitutionFileMatch =
        state.fundConfig?.constitutionPdfUrl && !state.fundConfig?.constitutionPdfFileId
          ? remoteByCleanUrl.get(normalizeMediaUrlKey(state.fundConfig.constitutionPdfUrl))
          : undefined;

      let needsDbWrite = localMigratedMap.size > 0 || Boolean(constitutionFileMatch);
      if (!needsDbWrite) {
        for (const u of state.users || []) {
          if (u.encryptedRegistrationDetails) {
            try {
              const reg = decryptSensitiveObject<UserRegistrationDetails>(
                u.encryptedRegistrationDetails
              );
              const regPhoto = String(reg.photoUrl || '').trim();
              const topPhoto = String(u.photoUrl || '').trim();
              if (reg.gender !== 'female' && regPhoto && regPhoto !== topPhoto) {
                needsDbWrite = true;
                break;
              }
              if (reg.gender === 'female' && topPhoto) {
                needsDbWrite = true;
                break;
              }
            } catch {
              // ignore
            }
          }
        }
      }

      if (needsDbWrite) {
        state = await updateDatabaseState((draft) => {
          if (draft.fundConfig.constitutionPdfUrl) {
            const migrated = localMigratedMap.get(draft.fundConfig.constitutionPdfUrl);
            if (migrated) {
              draft.fundConfig.constitutionPdfUrl = migrated.url;
              draft.fundConfig.constitutionPdfFileId = migrated.fileId || undefined;
              migratedLocalCount += 1;
            } else if (constitutionFileMatch && !draft.fundConfig.constitutionPdfFileId) {
              draft.fundConfig.constitutionPdfFileId = constitutionFileMatch.fileId;
            }
          }

          for (const u of draft.users || []) {
            if (u.photoUrl && localMigratedMap.has(u.photoUrl)) {
              u.photoUrl = localMigratedMap.get(u.photoUrl)!.url;
              migratedLocalCount += 1;
            }
            if (u.encryptedRegistrationDetails) {
              try {
                const reg = decryptSensitiveObject<UserRegistrationDetails>(
                  u.encryptedRegistrationDetails
                );
                let regChanged = false;
                const checkReplace = (cur?: string) => {
                  const next = mapUrl(cur);
                  if (cur && next && next !== cur) {
                    migratedLocalCount += 1;
                    regChanged = true;
                    return next;
                  }
                  return cur;
                };
                reg.photoUrl = checkReplace(reg.photoUrl) || '';
                reg.nidFrontUrl = checkReplace(reg.nidFrontUrl);
                reg.nidBackUrl = checkReplace(reg.nidBackUrl);
                reg.signatureUrl = checkReplace(reg.signatureUrl);
                reg.agreementPhotoUrl = checkReplace(reg.agreementPhotoUrl);
                if (Array.isArray(reg.nominees)) {
                  reg.nominees = reg.nominees.map((nom) => ({
                    ...nom,
                    photoUrl: checkReplace(nom.photoUrl),
                    identityFrontUrl: checkReplace(nom.identityFrontUrl),
                    identityBackUrl: checkReplace(nom.identityBackUrl),
                  }));
                }

                // Repair top-level user.photoUrl <-> reg.photoUrl sync drift
                const expectedTopPhoto =
                  reg.gender === 'female' ? undefined : String(reg.photoUrl || '').trim() || undefined;
                if ((u.photoUrl || undefined) !== expectedTopPhoto) {
                  u.photoUrl = expectedTopPhoto;
                  repairedPhotoDriftCount += 1;
                }

                if (regChanged) {
                  u.encryptedRegistrationDetails = encryptSensitiveObject(reg);
                }
              } catch {
                // skip
              }
            }
          }

          for (const reqItem of draft.profileChangeRequests || []) {
            const ch = reqItem.requestedChanges;
            if (!ch) continue;
            if (ch.photoUrl && localMigratedMap.has(ch.photoUrl)) {
              ch.photoUrl = localMigratedMap.get(ch.photoUrl)!.url;
              migratedLocalCount += 1;
            }
            if (ch.nidFrontUrl && localMigratedMap.has(ch.nidFrontUrl)) {
              ch.nidFrontUrl = localMigratedMap.get(ch.nidFrontUrl)!.url;
              migratedLocalCount += 1;
            }
            if (ch.nidBackUrl && localMigratedMap.has(ch.nidBackUrl)) {
              ch.nidBackUrl = localMigratedMap.get(ch.nidBackUrl)!.url;
              migratedLocalCount += 1;
            }
            if (ch.signatureUrl && localMigratedMap.has(ch.signatureUrl)) {
              ch.signatureUrl = localMigratedMap.get(ch.signatureUrl)!.url;
              migratedLocalCount += 1;
            }
            if (Array.isArray(ch.nominees)) {
              ch.nominees = ch.nominees.map((nom) => {
                const p = nom.photoUrl ? mapUrl(nom.photoUrl) : nom.photoUrl;
                const f = nom.identityFrontUrl ? mapUrl(nom.identityFrontUrl) : nom.identityFrontUrl;
                const b = nom.identityBackUrl ? mapUrl(nom.identityBackUrl) : nom.identityBackUrl;
                return { ...nom, photoUrl: p, identityFrontUrl: f, identityBackUrl: b };
              });
            }
          }

          for (const c of draft.savings || []) {
            if (c.receiptPhotoUrl && localMigratedMap.has(c.receiptPhotoUrl)) {
              c.receiptPhotoUrl = localMigratedMap.get(c.receiptPhotoUrl)!.url;
              migratedLocalCount += 1;
            }
          }

          for (const l of draft.qardHasans || []) {
            if (
              l.accountsDisbursement?.receiptPhotoUrl &&
              localMigratedMap.has(l.accountsDisbursement.receiptPhotoUrl)
            ) {
              l.accountsDisbursement.receiptPhotoUrl = localMigratedMap.get(
                l.accountsDisbursement.receiptPhotoUrl
              )!.url;
              migratedLocalCount += 1;
            }
            for (const inst of l.installments || []) {
              if (inst.receiptPhotoUrl && localMigratedMap.has(inst.receiptPhotoUrl)) {
                inst.receiptPhotoUrl = localMigratedMap.get(inst.receiptPhotoUrl)!.url;
                migratedLocalCount += 1;
              }
            }
          }

          appendAuditLog(draft, {
            actor: viewer,
            action: 'MEDIA_IMAGEKIT_SYNCED',
            resourceType: 'config',
            resourceId: draft.fundConfig.id,
            summary: `${viewer.name} synchronized ImageKit.io media (${migratedLocalCount} local file(s) migrated, ${repairedPhotoDriftCount} profile photo drift(s) repaired)`,
            payload: {
              migratedLocalCount,
              missingLocalCount,
              repairedPhotoDriftCount,
            },
          });

          return draft;
        });
      }

      // 4. Identify orphaned ImageKit files not referenced by any DB record
      const postSyncRefs = collectVaultMediaUrls(state);
      const orphanedFiles = remoteFiles.filter(
        (file) => !postSyncRefs.normalizedKeys.has(normalizeMediaUrlKey(file.url))
      );

      if (purgeOrphans && cfg && orphanedFiles.length > 0) {
        const batchResult = await deleteImageKitFilesBatch(
          orphanedFiles.map((f) => f.fileId),
          cfg
        );
        purgedOrphansCount = batchResult.deletedCount;
        if (purgedOrphansCount > 0) {
          await updateDatabaseState((draft) => {
            appendAuditLog(draft, {
              actor: viewer,
              action: 'MEDIA_IMAGEKIT_ORPHANS_PURGED',
              resourceType: 'config',
              resourceId: draft.fundConfig.id,
              summary: `${viewer.name} purged ${purgedOrphansCount} unreferenced orphaned file(s) from ImageKit.io`,
              payload: { purgedOrphansCount },
            });
            return draft;
          });
        }
      }

      if (migratedLocalCount > 0 || repairedPhotoDriftCount > 0) {
        broadcastRealtimeEvent('config:updated', {});
        broadcastRealtimeEvent('members:updated', {});
        broadcastRealtimeEvent('savings:updated', {});
        broadcastRealtimeEvent('qardHasan:reviewed', {});
      }

      const summaryAfter = summarizeVaultMediaUrls(state, cfg?.urlEndpoint);
      const report: MediaSyncReport = {
        checkedAt: new Date().toISOString(),
        imageKitStatus: health.status,
        imageKitError: health.error || null,
        folder: cfg?.folder || null,
        totalReferences: summaryAfter.totalReferences,
        imagekitReferences: summaryAfter.imagekitCount,
        localVaultReferences: summaryAfter.localVaultCount,
        imgbbReferences: summaryAfter.imgbbCount,
        migratedLocalCount,
        missingLocalCount,
        repairedPhotoDriftCount,
        imagekitFilesCount: remoteFiles.length,
        orphanedFilesCount: Math.max(0, orphanedFiles.length - purgedOrphansCount),
        purgedOrphansCount,
        orphanedSample:
          purgedOrphansCount > 0
            ? []
            : orphanedFiles.slice(0, 12).map((f) => ({
                fileId: f.fileId,
                name: f.name,
                filePath: f.filePath,
                url: f.url,
              })),
      };

      res.json(report);
    } catch (err) {
      console.error('Media sync error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to synchronize ImageKit.io media.',
      });
    }
  }
);

}

