import type { Router } from 'express';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  EMAIL_BRAND_TAG,
  GoogleIdTokenError,
  IDENTITY_DOC_CATEGORIES,
  QRCode,
  appendAuditLog,
  authRateLimiter,
  bcrypt,
  broadcastRealtimeEvent,
  buildContentDispositionHeader,
  buildDigitalAgreementRecord,
  buildOtpAuthUri,
  clearAuthCookie,
  containsBanglaScript,
  createImageKitClientUploadAuth,
  crypto,
  decryptSensitiveObject,
  encryptSensitiveObject,
  extractPreviousProfileValues,
  formatBdAddress,
  fs,
  generateNextJiranMemberId,
  generateTotpSecret,
  getEffectiveMemberCommitteeAccess,
  getImageKitConfig,
  getMemberCommitteeAccess,
  getStorageDiagnostic,
  hasGovernanceCommitteeAccess,
  hydrateProfileChangeRequestsForViewer,
  isCanonicalMobileAlreadyRegistered,
  isSafeUploadedUrl,
  isSessionRole,
  isSmtpConfigured,
  isStrictGmailAddress,
  isValidBanglaName,
  isValidEmailSyntax,
  isValidFourDigitPin,
  issueMemberActivationInState,
  loadDatabaseState,
  loadFundConfigOnly,
  loadUserBootstrapSummary,
  maskReference,
  normalizeBdMobile,
  normalizeEmail,
  normalizeSafeHttpUrl,
  passwordResetRequestLimiter,
  passwordResetVerifyLimiter,
  path,
  publicVerifyRateLimiter,
  queueEmailNotification,
  registerDeviceOnUser,
  requireAuth,
  requireRole,
  resolveAvailableSessionRoles,
  resolveOptionalAuthUser,
  revokeDeviceOnUser,
  revokeRequestSessions,
  roleSwitchRateLimiter,
  sanitizeMobileMemberOverviewIcons,
  sanitizeUser,
  sanitizeUserWithSessionRoles,
  sendEmail,
  sendMemberActivationCodesEmail,
  sendMembershipActivatedConfirmationEmail,
  sendPasswordResetOtpEmail,
  sendRegistrationPendingAdminEmail,
  sessionRoleToBaseRole,
  setAuthCookie,
  signActivationChallengeToken,
  signAuthToken,
  updateDatabaseState,
  uploadRateLimiter,
  uploadToImageKit,
  userHasRole,
  validateAndDecodeUpload,
  validateAndNormalizeNominees,
  validateOptionalSecondaryEmail,
  validateStrongPassword,
  verifyActivationChallengeToken,
  verifyDigitalAgreementByToken,
  verifyGoogleFirebaseIdToken,
  verifyMemberActivationInState,
  verifyRegisteredDevicePinLogin,
  verifyTotpCode,
  type AuthenticatedRequest,
  type MaritalStatus,
  type MemberGender,
  type MemberPrimaryBankInfo,
  type MemberSocialMedia,
  type MobileMemberOverviewIconsConfig,
  type NotificationPreferences,
  type ProfileChangePayload,
  type ProfileChangeRequest,
  type RegisteredDeviceSummary,
  type Response,
  type StoredUser,
  type StructuredBdAddress,
  type UploadDocumentCategory,
  type UserRegistrationDetails,
} from './shared.ts';
import {
  UPLOADS_DIR,
  ALLOWED_LOCAL_UPLOAD_TYPES,
  collectRegistrationMediaUrls,
  collectProfileChangeMediaUrls,
  cleanupOrphanedMediaAssets,
} from './mediaHelpers.ts';

export function registerAuthAndProfileRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 1. Authentication (JWT + HttpOnly Cookie) & Step-Up 2FA (TOTP)
// ---------------------------------------------------------------------------

apiRouter.use('/auth', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

apiRouter.post('/auth/login', authRateLimiter, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    let state = await loadDatabaseState();
    if (state.users.length === 0) {
      state = await loadDatabaseState({ bypassCache: true });
    }
    if (state.users.length === 0) {
      res.status(401).json({
        error:
          'No member accounts exist yet. Use "Join Jiran" to register the first cooperative administrator account.',
      });
      return;
    }
    let user = state.users.find((u) => u.email.toLowerCase() === email);
    let passwordMatched =
      user && user.passwordHash ? await bcrypt.compare(password, user.passwordHash) : false;

    // Retry once against fresh storage in case a password reset just occurred on another worker
    if (!user || !passwordMatched) {
      const freshState = await loadDatabaseState({ bypassCache: true });
      const freshUser = freshState.users.find((u) => u.email.toLowerCase() === email);
      if (freshUser) {
        state = freshState;
        user = freshUser;
        passwordMatched = freshUser.passwordHash
          ? await bcrypt.compare(password, freshUser.passwordHash)
          : false;
      }
    }

    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!user.passwordHash) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!passwordMatched) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (user.status === 'pending_approval') {
      res.status(403).json({
        error:
          'Your membership application is awaiting administrator review. Once approved, your official Member ID and 6-digit Activation OTP will be emailed to you.',
      });
      return;
    }
    if (user.status === 'pending_activation') {
      const activationToken = signActivationChallengeToken(user);
      res.json({
        activationRequired: true,
        activationToken,
        applicant: {
          id: user.id,
          name: user.name,
          email: user.email,
          fundName: state.fundConfig.fundName,
        },
        message:
          'Your application has been approved. Enter your official Member ID and 6-digit Activation OTP to confirm your final agreement and activate your Jiran account.',
      });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: 'Account is suspended. Contact an administrator.' });
      return;
    }

    const initialSanitized = sanitizeUserWithSessionRoles(state, user);
    const initialSessionRole = initialSanitized.activeSessionRole || 'member';
    const initialBaseRole = sessionRoleToBaseRole(initialSessionRole);
    const sanitized = sanitizeUserWithSessionRoles(state, user, {
      activeBaseRole: initialBaseRole,
      activeSessionRole: initialSessionRole,
      sessionRoleLocked: true,
    });
    const token = signAuthToken(user, initialBaseRole, initialSessionRole);
    setAuthCookie(req, res, token);

    res.json({ user: sanitized, sessionToken: token });

    void updateDatabaseState((draft) => {
      appendAuditLog(draft, {
        actor: sanitized,
        action: 'AUTH_LOGIN',
        resourceType: 'auth',
        resourceId: sanitized.id,
        summary: `${sanitized.name} (${sanitized.role}) signed in via HttpOnly JWT session`,
        payload: { email: sanitized.email, role: sanitized.role },
      });
      return draft;
    })
      .then(() => {
        broadcastRealtimeEvent('audit:updated', {
          action: 'AUTH_LOGIN',
          resourceType: 'auth',
          resourceId: sanitized.id,
        });
      })
      .catch((auditErr) => {
        console.warn('Background login audit write failed:', auditErr);
      });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Authentication service failed.' });
  }
});

apiRouter.post('/auth/google', authRateLimiter, async (req, res) => {
  try {
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({ error: 'Google ID token is required.' });
      return;
    }

    const verified = await verifyGoogleFirebaseIdToken(idToken);

    let state = await loadDatabaseState();
    if (state.users.length === 0) {
      state = await loadDatabaseState({ bypassCache: true });
    }
    if (state.users.length === 0) {
      res.status(401).json({
        error:
          'No member accounts exist yet. Use "Join Jiran" to register the first cooperative administrator account.',
      });
      return;
    }

    let user = state.users.find((u) => (u.email || '').toLowerCase() === verified.email);
    if (!user) {
      const freshState = await loadDatabaseState({ bypassCache: true });
      const freshUser = freshState.users.find(
        (u) => (u.email || '').toLowerCase() === verified.email
      );
      if (freshUser) {
        state = freshState;
        user = freshUser;
      }
    }

    if (!user) {
      res.status(401).json({
        error:
          'No Jiran account is registered with this Gmail address. Please use your registered Gmail or apply via Join Jiran.',
      });
      return;
    }
    if (user.status === 'pending_approval') {
      res.status(403).json({
        error:
          'Your membership application is awaiting administrator review. Once approved, your official Member ID and 6-digit Activation OTP will be emailed to you.',
      });
      return;
    }
    if (user.status === 'pending_activation') {
      const activationToken = signActivationChallengeToken(user);
      res.json({
        activationRequired: true,
        activationToken,
        applicant: {
          id: user.id,
          name: user.name,
          email: user.email,
          fundName: state.fundConfig.fundName,
        },
        message:
          'Your application has been approved. Enter your official Member ID and 6-digit Activation OTP to confirm your final agreement and activate your Jiran account.',
      });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: 'Account is suspended. Contact an administrator.' });
      return;
    }

    const initialSanitized = sanitizeUserWithSessionRoles(state, user);
    const initialSessionRole = initialSanitized.activeSessionRole || 'member';
    const initialBaseRole = sessionRoleToBaseRole(initialSessionRole);
    const sanitized = sanitizeUserWithSessionRoles(state, user, {
      activeBaseRole: initialBaseRole,
      activeSessionRole: initialSessionRole,
      sessionRoleLocked: true,
    });
    const token = signAuthToken(user, initialBaseRole, initialSessionRole);
    setAuthCookie(req, res, token);

    res.json({ user: sanitized, sessionToken: token });

    void updateDatabaseState((draft) => {
      appendAuditLog(draft, {
        actor: sanitized,
        action: 'AUTH_LOGIN',
        resourceType: 'auth',
        resourceId: sanitized.id,
        summary: `${sanitized.name} (${sanitized.role}) signed in via verified Google Sign-In`,
        payload: { email: sanitized.email, role: sanitized.role, authMethod: 'google' },
      });
      return draft;
    })
      .then(() => {
        broadcastRealtimeEvent('audit:updated', {
          action: 'AUTH_LOGIN',
          resourceType: 'auth',
          resourceId: sanitized.id,
        });
      })
      .catch((auditErr) => {
        console.warn('Background Google login audit write failed:', auditErr);
      });
  } catch (err) {
    if (err instanceof GoogleIdTokenError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    console.error('Google login error:', err);
    res.status(500).json({ error: 'Google authentication service failed.' });
  }
});

apiRouter.post('/auth/activate-membership', authRateLimiter, async (req, res) => {
  try {
    const activationToken = String(req.body?.activationToken || '').trim();
    const fallbackEmail = String(req.body?.email || '').trim().toLowerCase();
    const fallbackPassword = String(req.body?.password || '');
    const memberCode = String(req.body?.memberCode || '').trim();
    const otp = String(req.body?.otp || '').trim();
    const agreedToTerms = Boolean(req.body?.agreedToTerms);

    let targetUserId = '';
    if (activationToken) {
      const payload = verifyActivationChallengeToken(activationToken);
      if (!payload) {
        res.status(401).json({
          error: 'Your activation session expired. Please sign in with your email and password again.',
          code: 'ACTIVATION_SESSION_EXPIRED',
        });
        return;
      }
      targetUserId = payload.sub;
    } else if (fallbackEmail && fallbackPassword) {
      const currentState = await loadDatabaseState();
      const matched = currentState.users.find((u) => u.email.toLowerCase() === fallbackEmail);
      if (!matched || !matched.passwordHash || !bcrypt.compareSync(fallbackPassword, matched.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      targetUserId = matched.id;
    } else {
      res.status(401).json({
        error: 'Activation session token is required. Please sign in first.',
        code: 'ACTIVATION_SESSION_EXPIRED',
      });
      return;
    }

    let verificationOutcome: ReturnType<typeof verifyMemberActivationInState> | null = null;
    const nextState = await updateDatabaseState((draft) => {
      verificationOutcome = verifyMemberActivationInState(draft, {
        userId: targetUserId,
        memberCode,
        otp,
        agreedToTerms,
      });
      return draft;
    });

    if (!verificationOutcome) {
      res.status(500).json({ error: 'Activation verification could not be completed.' });
      return;
    }

    const result = verificationOutcome as ReturnType<typeof verifyMemberActivationInState>;
    if ('code' in result) {
      const statusCode =
        result.code === 'TOO_MANY_ATTEMPTS'
          ? 429
          : result.code === 'ACCOUNT_SUSPENDED' || result.code === 'AWAITING_ADMIN_APPROVAL'
            ? 403
            : 400;
      res.status(statusCode).json({ error: result.message, code: result.code });
      return;
    }

    const activatedUser = result.user;
    const activatedAt = result.activatedAt;
    const initialSanitized = sanitizeUserWithSessionRoles(nextState, activatedUser);
    const initialSessionRole = initialSanitized.activeSessionRole || 'member';
    const initialBaseRole = sessionRoleToBaseRole(initialSessionRole);
    const sanitized = sanitizeUserWithSessionRoles(nextState, activatedUser, {
      activeBaseRole: initialBaseRole,
      activeSessionRole: initialSessionRole,
      sessionRoleLocked: true,
    });
    const sessionToken = signAuthToken(activatedUser, initialBaseRole, initialSessionRole);
    setAuthCookie(req, res, sessionToken);

    let confirmationEmailSent = false;
    let confirmationEmailReason: string | undefined;
    try {
      const emailRes = await Promise.race([
        sendMembershipActivatedConfirmationEmail({
          to: activatedUser.email,
          memberName: activatedUser.name,
          memberCode: activatedUser.memberCode,
          adminName: activatedUser.activationMeta?.issuedByName || 'Jiran Administration',
          fundName: nextState.fundConfig.fundName,
          activatedAtIso: activatedAt,
          templateOverrides: nextState.fundConfig.emailTemplates,
        }),
        new Promise<{ sent: false; reason: string }>((resolve) =>
          setTimeout(() => resolve({ sent: false, reason: 'SMTP_TIMEOUT' }), 6000)
        ),
      ]);
      confirmationEmailSent = emailRes.sent;
      confirmationEmailReason = emailRes.reason;
    } catch (emailErr) {
      confirmationEmailSent = false;
      confirmationEmailReason =
        emailErr instanceof Error ? emailErr.message : 'SMTP delivery failed';
      console.warn(
        '[EmailService] Final membership confirmation email failed safely:',
        confirmationEmailReason
      );
    }

    broadcastRealtimeEvent('members:updated', { userId: activatedUser.id });
    broadcastRealtimeEvent('notification:created', { type: 'signup_approved' });
    broadcastRealtimeEvent('audit:updated', {
      action: 'MEMBER_ACTIVATION_COMPLETED',
      resourceType: 'auth',
      resourceId: activatedUser.id,
    });

    res.json({
      activated: true,
      user: sanitized,
      sessionToken,
      activatedAt,
      confirmationEmailSent,
      confirmationEmailReason,
    });
  } catch (err) {
    console.error('Membership activation error:', err);
    res.status(500).json({ error: 'Failed to verify activation codes.' });
  }
});

const PASSWORD_RESET_OTP_EXPIRES_MINUTES = 15;
const PASSWORD_RESET_OTP_COOLDOWN_SECONDS = 60;
const PASSWORD_RESET_OTP_MAX_ATTEMPTS = 5;

function hashPasswordResetOtp(otp: string, salt: string): string {
  return crypto.scryptSync(otp, salt, 32).toString('hex');
}

function verifyPasswordResetOtpHash(otp: string, salt: string, expectedHashHex: string): boolean {
  if (!salt || !expectedHashHex) return false;
  const actualBuf = Buffer.from(hashPasswordResetOtp(otp, salt), 'hex');
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

apiRouter.post('/auth/forgot-password', passwordResetRequestLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);

    if (!email || !isValidEmailSyntax(email)) {
      res.status(400).json({ error: 'Please enter a valid registered email address.' });
      return;
    }

    const smtpReady = isSmtpConfigured();
    if (!smtpReady) {
      console.warn('[PasswordResetOTP] SMTP is not configured; skipping outbound OTP dispatch while returning uniform response.');
    }

    const uniformMessage =
      'If your email matches an approved member account, a 6-digit verification code (OTP) has been sent to your inbox. Please check your inbox and spam folder.';

    let dispatchTarget: {
      userId: string;
      email: string;
      name: string;
      memberCode: string;
      otp: string;
      fundName: string;
    } | null = null;
    let shouldSend = false;

    await updateDatabaseState((draft) => {
      if (!smtpReady) return draft;
      const target = draft.users.find((u) => u.email.toLowerCase() === email);
      if (!target || target.status !== 'active') return draft;

      const nowMs = Date.now();
      const existing = target.passwordResetOtp;
      if (existing?.issuedAt) {
        const issuedMs = Date.parse(existing.issuedAt);
        if (
          Number.isFinite(issuedMs) &&
          nowMs - issuedMs < PASSWORD_RESET_OTP_COOLDOWN_SECONDS * 1000
        ) {
          return draft;
        }
      }

      const otp = String(crypto.randomInt(100000, 1000000));
      const salt = crypto.randomBytes(16).toString('hex');
      const otpHash = hashPasswordResetOtp(otp, salt);
      const issuedAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(
        nowMs + PASSWORD_RESET_OTP_EXPIRES_MINUTES * 60 * 1000
      ).toISOString();

      target.passwordResetOtp = {
        otpHash,
        salt,
        issuedAt,
        expiresAt,
        failedAttempts: 0,
      };

      shouldSend = true;
      dispatchTarget = {
        userId: target.id,
        email: target.email,
        name: target.name,
        memberCode: target.memberCode,
        otp,
        fundName: draft.fundConfig.fundName,
      };
      return draft;
    });

    if (shouldSend && dispatchTarget) {
      const info = dispatchTarget as {
        userId: string;
        email: string;
        name: string;
        memberCode: string;
        otp: string;
        fundName: string;
      };
      const emailResult = await sendPasswordResetOtpEmail({
        to: info.email,
        memberName: info.name,
        memberCode: info.memberCode,
        otp: info.otp,
        expiresMinutes: PASSWORD_RESET_OTP_EXPIRES_MINUTES,
        fundName: info.fundName,
      });

      if (!emailResult.sent) {
        await updateDatabaseState((draft) => {
          const target = draft.users.find((u) => u.id === info.userId);
          if (target) {
            delete target.passwordResetOtp;
          }
          return draft;
        });
        console.warn('[PasswordResetOTP] Instant email dispatch failed:', emailResult.reason);
      } else {

        await updateDatabaseState((draft) => {
          const target = draft.users.find((u) => u.id === info.userId);
          if (!target) return draft;
          appendAuditLog(draft, {
            actor: sanitizeUser(target),
            action: 'PASSWORD_RESET_OTP_SENT',
            resourceType: 'auth',
            resourceId: target.id,
            summary: `Instant password-reset OTP emailed to ${target.name} (${target.memberCode})`,
            payload: {
              email: target.email,
              expiresMinutes: PASSWORD_RESET_OTP_EXPIRES_MINUTES,
            },
          });
          return draft;
        });
        broadcastRealtimeEvent('audit:updated', {
          action: 'PASSWORD_RESET_OTP_SENT',
          resourceType: 'auth',
          resourceId: info.userId,
        });
      }
    }

    res.json({
      ok: true,
      step: 'otp_sent',
      message: uniformMessage,
      expiresMinutes: PASSWORD_RESET_OTP_EXPIRES_MINUTES,
      cooldownSeconds: PASSWORD_RESET_OTP_COOLDOWN_SECONDS,
    });
  } catch (err) {
    console.error('Forgot password OTP request error:', err);
    res.status(500).json({ error: 'Failed to send password reset OTP.' });
  }
});

apiRouter.post('/auth/reset-password-otp', passwordResetVerifyLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const otp = String(req.body?.otp || '').replace(/\D/g, '').trim();
    const newPassword = String(req.body?.newPassword || '');

    if (!email || !isValidEmailSyntax(email)) {
      res.status(400).json({ error: 'Please enter a valid registered email address.' });
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Please enter the 6-digit verification code sent to your email.' });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      return;
    }

    let failureStatus: number | null = null;
    let failureMessage: string | null = null;
    let resetUserSummary: {
      id: string;
      email: string;
      name: string;
      memberCode: string;
      fundName: string;
    } | null = null;

    await updateDatabaseState((draft) => {
      const target = draft.users.find((u) => u.email.toLowerCase() === email);
      if (!target || target.status !== 'active' || !target.passwordResetOtp) {
        failureStatus = 400;
        failureMessage = 'Invalid or expired verification code. Please request a new OTP.';
        return draft;
      }

      const challenge = target.passwordResetOtp;
      const nowMs = Date.now();
      const expiresMs = Date.parse(challenge.expiresAt);
      if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
        delete target.passwordResetOtp;
        failureStatus = 400;
        failureMessage = 'Invalid or expired verification code. Please request a new OTP.';
        return draft;
      }

      if (challenge.failedAttempts >= PASSWORD_RESET_OTP_MAX_ATTEMPTS) {
        delete target.passwordResetOtp;
        failureStatus = 429;
        failureMessage = 'Too many incorrect OTP attempts. Please request a new code.';
        return draft;
      }

      const matches = verifyPasswordResetOtpHash(otp, challenge.salt, challenge.otpHash);
      if (!matches) {
        challenge.failedAttempts = (challenge.failedAttempts || 0) + 1;
        challenge.lastFailedAt = new Date(nowMs).toISOString();
        if (challenge.failedAttempts >= PASSWORD_RESET_OTP_MAX_ATTEMPTS) {
          delete target.passwordResetOtp;
          failureStatus = 429;
          failureMessage = 'Too many incorrect OTP attempts. Please request a new code.';
        } else {
          failureStatus = 400;
          failureMessage = 'Invalid or expired verification code. Please check the 6-digit code and try again.';
        }
        return draft;
      }

      target.passwordHash = bcrypt.hashSync(newPassword, 10);
      target.authProvider =
        target.authProvider === 'google' || target.authProvider === 'both' ? 'both' : 'password';
      target.tokenVersion = (target.tokenVersion || 0) + 1;
      delete target.passwordResetOtp;
      delete target.mustChangePassword;

      const nowIso = new Date(nowMs).toISOString();
      draft.passwordResetRequests = Array.isArray(draft.passwordResetRequests)
        ? draft.passwordResetRequests
        : [];
      draft.passwordResetRequests.forEach((r) => {
        if (r.userId === target.id && r.status === 'pending') {
          r.status = 'completed';
          r.resolvedAt = nowIso;
          r.resolvedByName = 'Self-Service Email OTP';
          r.emailSent = true;
        }
      });

      queueEmailNotification(draft, {
        type: 'cooperative_notice',
        recipientEmail: target.email,
        recipientName: target.name,
        recipientUserId: target.id,
        subject: `Password Updated (${target.memberCode})`,
        body: 'Your account password was successfully reset via email OTP verification. All previous active sessions were signed out for your security. If you did not perform this change, please contact an administrator immediately.',
        relatedId: target.id,
      });

      appendAuditLog(draft, {
        actor: sanitizeUser(target),
        action: 'PASSWORD_RESET_OTP_COMPLETED',
        resourceType: 'auth',
        resourceId: target.id,
        summary: `${target.name} (${target.memberCode}) reset password via self-service email OTP`,
        payload: {
          email: target.email,
          method: 'self_service_email_otp',
        },
      });

      resetUserSummary = {
        id: target.id,
        email: target.email,
        name: target.name,
        memberCode: target.memberCode,
        fundName: draft.fundConfig.fundName,
      };
      return draft;
    });

    if (failureStatus && failureMessage) {
      res.status(failureStatus).json({ error: failureMessage });
      return;
    }

    if (resetUserSummary) {
      const info = resetUserSummary as {
        id: string;
        email: string;
        name: string;
        memberCode: string;
        fundName: string;
      };
      broadcastRealtimeEvent('members:updated', { userId: info.id });
      broadcastRealtimeEvent('audit:updated', {
        action: 'PASSWORD_RESET_OTP_COMPLETED',
        resourceType: 'auth',
        resourceId: info.id,
      });
      void sendEmail({
        to: info.email,
        subject: `${EMAIL_BRAND_TAG} — Password Changed Successfully`,
        text: `Assalamu Alaikum ${info.name},\n\nYour password for account (${info.memberCode}) was successfully updated using email OTP verification. Previous sessions have been signed out for security.\n\nIf you did not perform this action, please contact an administrator immediately.`,
        category: 'password_reset',
      }).catch((err) => {
        console.warn('[EmailService] Password change confirmation email error:', err);
      });
    }

    res.json({
      ok: true,
      message: 'Your password has been updated. You can now sign in with your new password.',
    });
  } catch (err) {
    console.error('Reset password OTP error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});


apiRouter.get('/uploads/:filename', (req, res) => {
  try {
    const safeName = path.basename(String(req.params.filename || ''));
    if (!safeName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      res.status(400).json({ error: 'Invalid file name.' });
      return;
    }

    const ext = path.extname(safeName).toLowerCase();
    const expectedContentType = ALLOWED_LOCAL_UPLOAD_TYPES[ext];
    if (!expectedContentType) {
      res.status(400).json({ error: 'Unsupported uploaded file extension.' });
      return;
    }

    const uploadsRoot = path.resolve(UPLOADS_DIR);
    const filePath = path.resolve(uploadsRoot, safeName);
    if (!filePath.startsWith(uploadsRoot + path.sep)) {
      res.status(400).json({ error: 'Invalid file path.' });
      return;
    }

    if (fs.existsSync(filePath)) {
      const isSensitiveDoc =
        /^(member-nid-|member-kyc-|member-signature-|member-signed-agreement-|nominee-identity-|nominee-kyc-|saving-receipt-|qard-hasan-repayment-slip-)/i.test(
          safeName
        );
      res.setHeader('Content-Type', expectedContentType);
      res.setHeader('Content-Disposition', buildContentDispositionHeader('inline', safeName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Download-Options', 'noopen');
      if (isSensitiveDoc) {
        res.setHeader('Cache-Control', 'private, max-age=300, must-revalidate');
        res.setHeader('Vary', 'Cookie');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      }
      res.send(fs.readFileSync(filePath));
      return;
    }

    res.status(404).json({ error: 'Uploaded file not found.' });
  } catch (err) {
    console.error('Upload fetch error:', err);
    res.status(502).json({ error: 'Failed to retrieve file from storage.' });
  }
});

const ALLOWED_UPLOAD_CATEGORIES = new Set<UploadDocumentCategory>([
  'cooperative-constitution',
  'member-kyc-photo',
  'member-nid-front',
  'member-nid-back',
  'member-signature',
  'member-signed-agreement',
  'nominee-kyc-photo',
  'nominee-identity-front',
  'nominee-identity-back',
  'saving-receipt',
  'qard-hasan-repayment-slip',
  'meeting-agenda',
  'document',
]);

const PUBLIC_SIGNUP_UPLOAD_CATEGORIES = new Set<UploadDocumentCategory>([
  'member-kyc-photo',
  'member-nid-front',
  'member-nid-back',
  'member-signature',
  'member-signed-agreement',
  'nominee-kyc-photo',
  'nominee-identity-front',
  'nominee-identity-back',
]);


async function handleFileUpload(req: AuthenticatedRequest, res: Response) {
  try {
    const rawData = String(req.body?.fileBase64 || req.body?.imageBase64 || '').trim();
    const rawName = String(req.body?.name || 'member-upload').replace(/[^a-zA-Z0-9._-]/g, '_');
    const fallbackMimeType = String(req.body?.mimeType || '').trim() || undefined;
    const rawCategory = String(req.body?.category || '').trim() as UploadDocumentCategory;
    const category: UploadDocumentCategory | undefined = ALLOWED_UPLOAD_CATEGORIES.has(rawCategory)
      ? rawCategory
      : undefined;

    const optionalUser = await resolveOptionalAuthUser(req);
    if (category === 'cooperative-constitution' && optionalUser?.role !== 'admin') {
      res.status(403).json({
        error: 'Only administrators can upload the official cooperative constitution PDF.',
      });
      return;
    }

    if (category === 'meeting-agenda') {
      if (!optionalUser) {
        res.status(401).json({
          error: 'Authentication required to upload a meeting agenda PDF.',
        });
        return;
      }
      const stateForUpload = await loadDatabaseState();
      if (!hasGovernanceCommitteeAccess(stateForUpload, optionalUser)) {
        res.status(403).json({
          error:
            'Only admin, Shura members, and Accounts Committee members can upload a meeting agenda PDF.',
        });
        return;
      }
    }

    const effectiveCategory: UploadDocumentCategory = category || 'document';
    if (!optionalUser && !PUBLIC_SIGNUP_UPLOAD_CATEGORIES.has(effectiveCategory)) {
      res.status(401).json({
        error: 'Authentication required to upload this document category.',
      });
      return;
    }

    const explicitSubject = String(req.body?.subject || '').trim();
    const explicitFolderOwner = String(req.body?.folderOwner || '').trim();
    const subject =
      explicitSubject ||
      (optionalUser ? `${optionalUser.memberCode}-${optionalUser.name}` : undefined);
    const folderOwner = optionalUser
      ? `${optionalUser.memberCode}-${optionalUser.name}`
      : explicitFolderOwner || explicitSubject || undefined;

    let decoded: ReturnType<typeof validateAndDecodeUpload>;
    try {
      decoded = validateAndDecodeUpload({
        rawData,
        rawName,
        category,
        subject,
        fallbackMimeType,
      });
    } catch (validationErr) {
      res.status(400).json({
        error: validationErr instanceof Error ? validationErr.message : 'Invalid upload payload.',
      });
      return;
    }

    if (category === 'meeting-agenda' && !decoded.isPdf) {
      res.status(400).json({
        error: 'Meeting agenda attachment must be a valid PDF document (max 10 MB).',
      });
      return;
    }

    // 1. Primary provider: ImageKit.io Media Storage (supports both PDFs & photos)
    const imagekitConfig = getImageKitConfig();
    if (imagekitConfig) {
      const uploaded = await uploadToImageKit({
        fileName: decoded.filename,
        base64Payload: decoded.base64Payload,
        mimeType: decoded.mimeType,
        category: decoded.category,
        folderOwner,
        config: imagekitConfig,
      });
      res.json({
        url: uploaded.url,
        provider: uploaded.provider,
        fileId: uploaded.fileId,
        mimeType: decoded.mimeType,
        filename: decoded.filename,
        originalName: rawName,
        category: decoded.category,
        sizeBytes: decoded.buffer.length,
      });
      return;
    }

    // 2. Legacy image-only provider fallback if IMGBB_API_KEY is explicitly configured
    const imgbbApiKey = process.env.IMGBB_API_KEY?.trim();
    if (imgbbApiKey && !decoded.isPdf) {
      try {
        const formBody = new URLSearchParams();
        formBody.set('key', imgbbApiKey);
        formBody.set('image', decoded.base64Payload);
        formBody.set('name', decoded.filename);

        const imgbbRes = await fetch('https://api.imgbb.com/1/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody.toString(),
          signal: AbortSignal.timeout(20_000),
        });

        const imgbbJson = (await imgbbRes.json()) as {
          success?: boolean;
          data?: { url?: string; display_url?: string };
          error?: { message?: string };
        };

        if (imgbbRes.ok && imgbbJson.success && imgbbJson.data) {
          res.json({
            url: imgbbJson.data.display_url || imgbbJson.data.url,
            provider: 'imgbb',
            mimeType: decoded.mimeType,
            filename: decoded.filename,
            originalName: rawName,
            category: decoded.category,
            sizeBytes: decoded.buffer.length,
          });
          return;
        }
        console.warn(
          '[Upload] Legacy ImgBB fallback rejected upload, falling back to local vault:',
          imgbbJson.error?.message || imgbbRes.status
        );
      } catch (imgbbErr) {
        console.warn('[Upload] Legacy ImgBB fallback error, falling back to local vault:', imgbbErr);
      }
    }

    // 3. Graceful local vault disk fallback for both PDFs & photos when ImageKit credentials are omitted
    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
    fs.writeFileSync(path.join(UPLOADS_DIR, decoded.filename), decoded.buffer);

    res.json({
      url: `/api/uploads/${decoded.filename}`,
      provider: 'local_vault',
      mimeType: decoded.mimeType,
      filename: decoded.filename,
      originalName: rawName,
      category: decoded.category,
      sizeBytes: decoded.buffer.length,
    });
  } catch (err) {
    console.error('File upload error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to process file upload.',
    });
  }
}

apiRouter.post('/upload/imagekit-auth', uploadRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const rawCategory = String(req.body?.category || '').trim() as UploadDocumentCategory;
    const category: UploadDocumentCategory = ALLOWED_UPLOAD_CATEGORIES.has(rawCategory)
      ? rawCategory
      : 'document';

    const optionalUser = await resolveOptionalAuthUser(req);
    if (category === 'cooperative-constitution' && optionalUser?.role !== 'admin') {
      res.status(403).json({
        error: 'Only administrators can upload the official cooperative constitution PDF.',
      });
      return;
    }
    if (category === 'meeting-agenda') {
      if (!optionalUser) {
        res.status(401).json({
          error: 'Authentication required to upload a meeting agenda PDF.',
        });
        return;
      }
      const stateForUpload = await loadDatabaseState();
      if (!hasGovernanceCommitteeAccess(stateForUpload, optionalUser)) {
        res.status(403).json({
          error:
            'Only admin, Shura members, and Accounts Committee members can upload a meeting agenda PDF.',
        });
        return;
      }
    }
    if (!optionalUser && !PUBLIC_SIGNUP_UPLOAD_CATEGORIES.has(category)) {
      res.status(401).json({
        error: 'Authentication required to upload this document category.',
      });
      return;
    }

    const cfg = getImageKitConfig();
    if (!cfg || !cfg.publicKey) {
      res.json({ available: false });
      return;
    }

    const rawMime = String(req.body?.mimeType || '').trim().toLowerCase();
    const rawName = String(req.body?.name || 'member-upload').replace(/[^a-zA-Z0-9._-]/g, '_');
    const explicitSubject = String(req.body?.subject || '').trim();
    const explicitFolderOwner = String(req.body?.folderOwner || '').trim();
    const subject =
      explicitSubject ||
      (optionalUser ? `${optionalUser.memberCode}-${optionalUser.name}` : undefined);
    const folderOwner = optionalUser
      ? `${optionalUser.memberCode}-${optionalUser.name}`
      : explicitFolderOwner || explicitSubject || undefined;

    const extFromMime: Record<string, string> = {
      'application/pdf': 'pdf',
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
    };
    const ext =
      extFromMime[rawMime] ||
      (/\.pdf$/i.test(rawName)
        ? 'pdf'
        : /\.png$/i.test(rawName)
          ? 'png'
          : /\.webp$/i.test(rawName)
            ? 'webp'
            : /\.gif$/i.test(rawName)
              ? 'gif'
              : 'jpg');
    const isPdf = ext === 'pdf';

    if (category === 'meeting-agenda' && !isPdf) {
      res.status(400).json({
        error: 'Meeting agenda attachment must be a valid PDF document (max 10 MB).',
      });
      return;
    }

    if (IDENTITY_DOC_CATEGORIES.has(category) && !['png', 'jpg', 'webp'].includes(ext)) {
      res.status(400).json({
        error: 'Identity documents must be uploaded as PNG, JPG, or WEBP images (max 2 MB).',
      });
      return;
    }

    const auth = createImageKitClientUploadAuth({
      category,
      subject,
      folderOwner,
      rawName,
      ext,
      isPdf,
      config: cfg,
    });

    res.json({
      available: true,
      ...auth,
      category,
    });
  } catch (err) {
    console.error('ImageKit auth signature error:', err);
    res.status(500).json({ error: 'Failed to prepare ImageKit.io upload authorization.' });
  }
});

apiRouter.post('/upload', uploadRateLimiter, handleFileUpload);
apiRouter.post('/upload/imgbb', uploadRateLimiter, handleFileUpload);

apiRouter.get('/constitution', async (_req, res) => {
  try {
    const cfg = await loadFundConfigOnly();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({
      constitutionPdfUrl: cfg.constitutionPdfUrl || null,
      constitutionPdfName: cfg.constitutionPdfName || null,
      constitutionUploadedAt: cfg.constitutionUploadedAt || null,
      constitutionUploadedBy: cfg.constitutionUploadedBy || null,
      fundName: cfg.fundName,
    });
  } catch (err) {
    console.error('Constitution fetch error:', err);
    res.status(500).json({ error: 'Failed to load constitution document details.' });
  }
});

apiRouter.get('/public/verify-agreement/:token', publicVerifyRateLimiter, async (req, res) => {
  try {
    const rawToken = typeof req.params.token === 'string' ? req.params.token.trim() : '';
    if (!rawToken || rawToken.length > 128) {
      res.status(400).json({
        found: false,
        error: 'A valid Agreement ID or Member ID is required.',
      });
      return;
    }

    const state = await loadDatabaseState();
    const verification = verifyDigitalAgreementByToken(state, rawToken);
    if (!verification) {
      res.status(404).json({
        found: false,
        projectHeading: state.fundConfig?.fundName?.trim() || 'Jiran Housing Fund',
        error: 'No digital membership agreement record matched this verification code.',
      });
      return;
    }

    res.json({
      found: true,
      verification,
    });
  } catch (err) {
    console.error('Public agreement verify error:', err);
    res.status(500).json({
      found: false,
      error: 'Unable to verify digital agreement record at this moment.',
    });
  }
});

apiRouter.get('/auth/bootstrap-status', async (_req, res) => {
  try {
    const summary = await loadUserBootstrapSummary();
    const diag = getStorageDiagnostic();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({
      hasMembers: summary.hasMembers,
      activeMembersCount: summary.activeMembersCount,
      storageEngine: diag.storageEngine,
    });
  } catch (err) {
    console.error('Bootstrap status error:', err);
    res.status(500).json({ error: 'Failed to inspect cooperative setup status.' });
  }
});

apiRouter.get('/auth/references', async (_req, res) => {
  try {
    const summary = await loadUserBootstrapSummary();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({
      members: summary.activeReferences,
      hasMembers: summary.hasMembers,
    });
  } catch (err) {
    console.error('Reference list error:', err);
    res.status(500).json({ error: 'Failed to load reference members.' });
  }
});

apiRouter.post('/auth/check-preapproved-mobile', authRateLimiter, async (req, res) => {
  try {
    const rawMobile = typeof req.body?.mobile === 'string' ? req.body.mobile : '';
    const normalizedMobile = normalizeBdMobile(rawMobile);
    if (!normalizedMobile) {
      res.json({
        validFormat: false,
        normalizedMobile: null,
        listed: false,
      });
      return;
    }

    const state = await loadDatabaseState();
    const phones = state.preApprovedPhones || [];
    const listed = phones.some(
      (entry) => normalizeBdMobile(entry.phone) === normalizedMobile
    );
    const alreadyRegistered = isCanonicalMobileAlreadyRegistered(
      state.users || [],
      phones,
      normalizedMobile
    );
    res.json({
      validFormat: true,
      normalizedMobile,
      listed,
      ...(alreadyRegistered ? { alreadyRegistered: true } : {}),
    });
  } catch (err) {
    console.error('Check pre-approved mobile error:', err);
    res.status(500).json({ error: 'Failed to verify mobile number status.' });
  }
});

apiRouter.post('/auth/register', authRateLimiter, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const nameBn = String(req.body?.nameBn || '').trim() || undefined;
    const email = normalizeEmail(req.body?.email);
    const rawSecondaryEmail = req.body?.secondaryEmail;
    const password = String(req.body?.password || '');
    const fatherName = String(req.body?.fatherName || '').trim();
    const fatherNameBn = String(req.body?.fatherNameBn || '').trim() || undefined;
    const motherName = String(req.body?.motherName || '').trim();
    const motherNameBn = String(req.body?.motherNameBn || '').trim() || undefined;
    const rawGender = String(req.body?.gender || '').trim().toLowerCase();
    const gender: MemberGender | '' =
      rawGender === 'male' || rawGender === 'female' || rawGender === 'other'
        ? rawGender
        : '';
    const rawMaritalStatus = String(req.body?.maritalStatus || '').trim().toLowerCase();
    const maritalStatus: MaritalStatus | '' =
      rawMaritalStatus === 'single' ||
      rawMaritalStatus === 'married' ||
      rawMaritalStatus === 'widowed' ||
      rawMaritalStatus === 'divorced'
        ? rawMaritalStatus
        : '';
    const rawSpouseName = String(req.body?.spouseName || '').trim();
    const spouseName = maritalStatus === 'single' ? undefined : rawSpouseName || undefined;
    const rawSpouseNameBn = String(req.body?.spouseNameBn || '').trim();
    const spouseNameBn = maritalStatus === 'single' ? undefined : rawSpouseNameBn || undefined;
    const dateOfBirth = String(req.body?.dateOfBirth || '').trim();
    const rawReferenceMemberName = String(req.body?.referenceMemberName || '').trim();
    const currentVaultSnapshot = await loadDatabaseState();
    const isFirstAccountBootstrap = currentVaultSnapshot.users.length === 0;
    let referenceMemberName =
      rawReferenceMemberName || (isFirstAccountBootstrap ? 'Founding Administrator (Self)' : '');
    const mobile = String(req.body?.mobile || '').trim();
    const occupation = String(req.body?.occupation || '').trim();
    const companyOrganization = String(req.body?.companyOrganization || '').trim();
    const nid = String(req.body?.nid || '').trim();
    const normalizeStructuredAddress = (raw: unknown): StructuredBdAddress | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const obj = raw as Record<string, unknown>;
      const cleaned: StructuredBdAddress = {
        careOf: String(obj.careOf || '').trim(),
        villageRoadHouse: String(obj.villageRoadHouse || '').trim(),
        division: String(obj.division || '').trim(),
        district: String(obj.district || '').trim(),
        upazila: String(obj.upazila || '').trim(),
        postOffice: String(obj.postOffice || '').trim(),
        postCode: String(obj.postCode || '').trim(),
      };
      const hasAny = Object.values(cleaned).some(Boolean);
      return hasAny ? cleaned : undefined;
    };

    const normalizeSocialMedia = (raw: unknown): MemberSocialMedia | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const obj = raw as Record<string, unknown>;
      const whatsapp = String(obj.whatsapp || '').trim() || undefined;
      const facebook = normalizeSafeHttpUrl(obj.facebook);
      const linkedin = normalizeSafeHttpUrl(obj.linkedin);
      if (!whatsapp && !facebook && !linkedin) return undefined;
      return { whatsapp, facebook, linkedin };
    };

    const normalizePrimaryBankInfo = (raw: unknown): MemberPrimaryBankInfo | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const obj = raw as Record<string, unknown>;
      const bankName = String(obj.bankName || '').trim();
      const branchName = String(obj.branchName || '').trim();
      const accountName = String(obj.accountName || '').trim();
      const accountNo = String(obj.accountNo || '').trim();
      if (!bankName && !branchName && !accountName && !accountNo) return undefined;
      return { bankName, branchName, accountName, accountNo };
    };

    const presentAddressDetails = normalizeStructuredAddress(req.body?.presentAddressDetails);
    const permanentAddressDetails = normalizeStructuredAddress(req.body?.permanentAddressDetails);
    const presentAddress =
      String(req.body?.presentAddress || '').trim() ||
      (presentAddressDetails ? formatBdAddress(presentAddressDetails) : '');
    const permanentAddress =
      String(req.body?.permanentAddress || '').trim() ||
      (permanentAddressDetails ? formatBdAddress(permanentAddressDetails) : '');
    const socialMedia = normalizeSocialMedia(req.body?.socialMedia);
    const primaryBankInfo = normalizePrimaryBankInfo(req.body?.primaryBankInfo);
    const photoUrl = gender === 'female' ? '' : String(req.body?.photoUrl || '').trim();
    const nidFrontUrl = String(req.body?.nidFrontUrl || '').trim();
    const nidBackUrl = String(req.body?.nidBackUrl || '').trim();
    const signatureUrl = String(req.body?.signatureUrl || '').trim();
    const agreementPhotoUrl = String(req.body?.agreementPhotoUrl || '').trim();

    const passwordError = validateStrongPassword(password);
    if (passwordError) {
      res.status(400).json({ error: passwordError });
      return;
    }

    if (
      !name ||
      !email ||
      !fatherName ||
      !motherName ||
      !gender ||
      !maritalStatus ||
      !dateOfBirth ||
      (!isFirstAccountBootstrap && !referenceMemberName) ||
      !mobile ||
      !occupation ||
      !companyOrganization ||
      !nid ||
      !presentAddress ||
      !permanentAddress ||
      (gender !== 'female' && !photoUrl)
    ) {
      res.status(400).json({
        error:
          'All required registration fields (including photo unless female, father/mother name, gender, marital status, NID, DOB, reference member, mobile, occupation, organization, and addresses) must be completed.',
      });
      return;
    }

    if (
      !primaryBankInfo ||
      !primaryBankInfo.bankName ||
      !primaryBankInfo.branchName ||
      !primaryBankInfo.accountName ||
      !primaryBankInfo.accountNo
    ) {
      res.status(400).json({
        error:
          'Primary Transaction Bank Info (Bank Name, Branch Name, Account Name, and Account No) is required.',
      });
      return;
    }

    if (!isStrictGmailAddress(email)) {
      res.status(400).json({
        error:
          'Primary Email must be a valid @gmail.com address. Use Secondary Email (Optional) for other email providers.',
      });
      return;
    }

    const secondaryEmailCheck = validateOptionalSecondaryEmail(rawSecondaryEmail, email);
    if (!secondaryEmailCheck.valid) {
      res.status(400).json({
        error:
          secondaryEmailCheck.reason === 'bangla'
            ? 'Secondary Email must be entered in English only.'
            : secondaryEmailCheck.reason === 'same_as_primary'
              ? 'Secondary Email must be different from your Primary Gmail address.'
              : 'Please provide a valid Secondary Email address.',
      });
      return;
    }
    const secondaryEmail = secondaryEmailCheck.normalized;

    if (!nidFrontUrl || !nidBackUrl) {
      res.status(400).json({
        error: 'Both front and back scans of your National ID (NID) (max 2 MB each) are required.',
      });
      return;
    }
    if (!isSafeUploadedUrl(nidFrontUrl) || !isSafeUploadedUrl(nidBackUrl)) {
      res.status(400).json({
        error: 'Invalid National ID (NID) document attachment URL.',
      });
      return;
    }
    if (
      (photoUrl && !isSafeUploadedUrl(photoUrl)) ||
      (signatureUrl && !isSafeUploadedUrl(signatureUrl)) ||
      (agreementPhotoUrl && !isSafeUploadedUrl(agreementPhotoUrl))
    ) {
      res.status(400).json({
        error: 'Invalid uploaded KYC document or portrait URL.',
      });
      return;
    }

    if (maritalStatus === 'married' && !spouseName) {
      res.status(400).json({
        error: 'Spouse name is required when marital status is Married.',
      });
      return;
    }

    const englishOnlyChecks: Array<{ label: string; value?: string }> = [
      { label: 'Full Name (English)', value: name },
      { label: 'Email', value: email },
      { label: 'Secondary Email', value: secondaryEmail },
      { label: "Father's Name (English)", value: fatherName },
      { label: "Mother's Name (English)", value: motherName },
      { label: 'Spouse Name (English)', value: spouseName },
      { label: 'Reference Member', value: referenceMemberName },
      { label: 'Mobile Number', value: mobile },
      { label: 'Occupation', value: occupation },
      { label: 'Company / Organization', value: companyOrganization },
      { label: 'National ID (NID)', value: nid },
      { label: 'Present Address', value: presentAddress },
      { label: 'Permanent Address', value: permanentAddress },
      { label: 'WhatsApp Number', value: socialMedia?.whatsapp },
      { label: 'Facebook Profile', value: socialMedia?.facebook },
      { label: 'LinkedIn Profile', value: socialMedia?.linkedin },
      { label: 'Bank Name', value: primaryBankInfo.bankName },
      { label: 'Branch Name', value: primaryBankInfo.branchName },
      { label: 'Account Name', value: primaryBankInfo.accountName },
      { label: 'Account No', value: primaryBankInfo.accountNo },
    ];
    for (const check of englishOnlyChecks) {
      if (check.value && containsBanglaScript(check.value)) {
        res.status(400).json({
          error: `${check.label} must be entered in English only.`,
        });
        return;
      }
    }

    const banglaNameChecks: Array<{ label: string; value?: string }> = [
      { label: 'Full Name (Bangla)', value: nameBn },
      { label: "Father's Name (Bangla)", value: fatherNameBn },
      { label: "Mother's Name (Bangla)", value: motherNameBn },
      { label: 'Spouse Name (Bangla)', value: spouseNameBn },
    ];
    for (const check of banglaNameChecks) {
      if (check.value && !isValidBanglaName(check.value)) {
        res.status(400).json({
          error: `${check.label} must be entered in Bangla script.`,
        });
        return;
      }
    }

    const nomineeValidation = validateAndNormalizeNominees(req.body?.nominees, {
      requireIdentityDocs: true,
      maxCount: 1,
    });
    if ('error' in nomineeValidation) {
      res.status(400).json({ error: nomineeValidation.error });
      return;
    }

    const normalizedSubmittedMobile = normalizeBdMobile(mobile);
    if (!normalizedSubmittedMobile) {
      res.status(400).json({
        error: 'Mobile number must be a valid 11-digit number starting with 01 (e.g. 01751479474).',
      });
      return;
    }
    const canonicalMobile = normalizedSubmittedMobile;

    const registrationDetails: UserRegistrationDetails = {
      nameBn,
      fatherName,
      fatherNameBn,
      motherName,
      motherNameBn,
      gender,
      maritalStatus,
      spouseName,
      spouseNameBn,
      dateOfBirth,
      referenceMemberName,
      ...(secondaryEmail ? { secondaryEmail } : {}),
      mobile: canonicalMobile,
      occupation,
      companyOrganization,
      nid,
      presentAddress,
      permanentAddress,
      presentAddressDetails,
      permanentAddressDetails,
      socialMedia,
      primaryBankInfo,
      photoUrl,
      nidFrontUrl,
      nidBackUrl,
      signatureUrl: signatureUrl || undefined,
      agreementPhotoUrl: agreementPhotoUrl || undefined,
      nominees: nomineeValidation.nominees,
    };

    const passwordHash = bcrypt.hashSync(password, 10);
    const authProvider: StoredUser['authProvider'] = 'password';
    let createdUser!: StoredUser;
    let sanitized!: ReturnType<typeof sanitizeUser>;

    let adminEmailsForAlert: string[] = [];
    let fundNameForAlert = 'Jiran Housing Fund';
    let savedDigitalAgreement: UserRegistrationDetails['digitalAgreement'];
    let autoIssuedInfo: {
      otp: string;
      memberCode: string;
      issuedAt: string;
      email: string;
      name: string;
    } | null = null;

    let matchedPreApprovedPhoneId: string | null = null;
    let nextRegisterState = await updateDatabaseState((draft) => {
      if (draft.users.some((u) => u.email.toLowerCase() === email)) {
        throw new Error('EMAIL_IN_USE');
      }
      if (isCanonicalMobileAlreadyRegistered(draft.users, draft.preApprovedPhones, canonicalMobile)) {
        throw new Error('MOBILE_ALREADY_REGISTERED');
      }

      // First account on an empty cooperative becomes the bootstrap administrator.
      const isBootstrapAdmin = draft.users.length === 0;
      if (!isBootstrapAdmin && !rawReferenceMemberName) {
        throw new Error('REFERENCE_REQUIRED');
      }
      referenceMemberName =
        rawReferenceMemberName || (isBootstrapAdmin ? 'Founding Administrator (Self)' : '');
      registrationDetails.referenceMemberName = referenceMemberName;
      const matchedPreApproved = !isBootstrapAdmin
        ? (draft.preApprovedPhones || []).find(
            (entry) => normalizeBdMobile(entry.phone) === canonicalMobile
          )
        : undefined;
      const isPreApprovedPhone = Boolean(matchedPreApproved);
      fundNameForAlert = draft.fundConfig.fundName;
      const joinedAtIso = new Date().toISOString();

      savedDigitalAgreement = buildDigitalAgreementRecord({
        applicantName: name,
        email,
        fundName: fundNameForAlert,
        registrationDetails,
        signedAt: joinedAtIso,
        activatedAt: isBootstrapAdmin ? joinedAtIso : undefined,
      });
      registrationDetails.digitalAgreement = savedDigitalAgreement;

      createdUser = {
        id: `usr-${isBootstrapAdmin ? 'adm' : 'mem'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        email,
        passwordHash,
        authProvider,
        role: isBootstrapAdmin ? 'admin' : 'member',
        roles: [isBootstrapAdmin ? 'admin' : 'member'],
        memberCode: generateNextJiranMemberId(draft.users),
        status: isBootstrapAdmin ? 'active' : 'pending_approval',
        joinedAt: joinedAtIso,
        phoneMasked: maskReference(canonicalMobile),
        ...(photoUrl ? { photoUrl } : {}),
        encryptedRegistrationDetails: encryptSensitiveObject(registrationDetails),
      };

      sanitized = sanitizeUser(createdUser);
      draft.users.push(createdUser);

      if (isPreApprovedPhone && matchedPreApproved) {
        const autoActor = {
          id: 'system-preapproved-registry',
          name: 'Pre-Approved Number Registry',
          email: 'system@jiran.coop',
          role: 'admin' as const,
          memberCode: 'SYSTEM',
          status: 'active' as const,
          joinedAt: joinedAtIso,
        };
        const issued = issueMemberActivationInState(draft, {
          targetUserId: createdUser.id,
          admin: autoActor,
          nowIso: joinedAtIso,
          preApprovedAuto: true,
        });
        matchedPreApproved.joinedUserId = createdUser.id;
        matchedPreApproved.joinedMemberName = createdUser.name;
        matchedPreApproved.joinedMemberCode = issued.memberCode;
        matchedPreApproved.joinedAt = joinedAtIso;
        matchedPreApprovedPhoneId = matchedPreApproved.id;
        autoIssuedInfo = {
          otp: issued.otp,
          memberCode: issued.memberCode,
          issuedAt: issued.issuedAt,
          email: createdUser.email,
          name: createdUser.name,
        };
        sanitized = sanitizeUser(createdUser);
      } else if (!isBootstrapAdmin) {
        const activeAdmins = draft.users.filter(
          (u) => userHasRole(u, 'admin') && u.status === 'active'
        );
        adminEmailsForAlert = activeAdmins.map((a) => a.email).filter(Boolean);
        activeAdmins.forEach((admin) => {
          queueEmailNotification(draft, {
            type: 'signup_pending_admin',
            recipientEmail: admin.email,
            recipientName: admin.name,
            recipientUserId: admin.id,
            subject: `New Member Signup Pending Approval: ${name} (${createdUser.memberCode})`,
            body: `${name} (${email}${secondaryEmail ? `, Secondary Email: ${secondaryEmail}` : ''}, Mobile: ${canonicalMobile}, Ref: ${referenceMemberName}) submitted a cooperative membership application (${createdUser.memberCode}). Inspect their registration details and approve in Admin & Reports before they can sign in.`,
            relatedId: createdUser.id,
          });
        });

        appendAuditLog(draft, {
          actor: sanitized,
          action: 'MEMBER_SIGNUP_REQUESTED',
          resourceType: 'auth',
          resourceId: createdUser.id,
          summary: `New registration from ${name} (${createdUser.memberCode}) queued for administrator approval`,
          payload: {
            email: createdUser.email,
            memberCode: createdUser.memberCode,
            referenceMemberName,
            authProvider,
            status: createdUser.status,
            role: createdUser.role,
            bootstrap: false,
          },
        });
      }

      if (isBootstrapAdmin) {
        appendAuditLog(draft, {
          actor: sanitized,
          action: 'BOOTSTRAP_ADMIN_CREATED',
          resourceType: 'auth',
          resourceId: createdUser.id,
          summary: `Bootstrap administrator ${name} (${createdUser.memberCode}) created — empty cooperative initialized`,
          payload: {
            email: createdUser.email,
            memberCode: createdUser.memberCode,
            referenceMemberName,
            authProvider,
            status: createdUser.status,
            role: createdUser.role,
            bootstrap: true,
          },
        });
      }
      return draft;
    });

    let autoEmailSent = false;
    let autoEmailReason: string | undefined;
    if (autoIssuedInfo) {
      const issuedMeta: {
        otp: string;
        memberCode: string;
        issuedAt: string;
        email: string;
        name: string;
      } = autoIssuedInfo;
      try {
        const emailRes = await Promise.race([
          sendMemberActivationCodesEmail({
            to: issuedMeta.email,
            memberName: issuedMeta.name,
            memberCode: issuedMeta.memberCode,
            otp: issuedMeta.otp,
            adminName: 'Pre-Approved Number Registry',
            fundName: nextRegisterState.fundConfig?.fundName || fundNameForAlert,
            templateOverrides: nextRegisterState.fundConfig?.emailTemplates,
          }),
          new Promise<{ sent: false; reason: string }>((resolve) =>
            setTimeout(() => resolve({ sent: false, reason: 'SMTP_TIMEOUT' }), 6000)
          ),
        ]);
        autoEmailSent = emailRes.sent;
        autoEmailReason = emailRes.reason;
      } catch (emailErr) {
        autoEmailSent = false;
        autoEmailReason = emailErr instanceof Error ? emailErr.message : 'SMTP delivery failed';
        console.warn('[EmailService] Pre-approved auto activation email failed safely:', autoEmailReason);
      }

      nextRegisterState = await updateDatabaseState((draft) => {
        const target = draft.users.find((u) => u.id === createdUser.id);
        if (target?.activationMeta) {
          target.activationMeta.emailSent = autoEmailSent;
          target.activationMeta.emailSentAt = autoEmailSent ? new Date().toISOString() : undefined;
          target.activationMeta.emailError = autoEmailSent ? undefined : autoEmailReason;
        }
        return draft;
      });
    } else if (createdUser.status === 'pending_approval' && adminEmailsForAlert.length > 0) {
      void sendRegistrationPendingAdminEmail({
        adminEmails: adminEmailsForAlert,
        applicantName: createdUser.name,
        applicantCode: createdUser.memberCode,
        applicantEmail: createdUser.email,
        mobile: canonicalMobile,
        referenceMemberName,
        fundName: nextRegisterState.fundConfig?.fundName || fundNameForAlert,
        templateOverrides: nextRegisterState.fundConfig?.emailTemplates,
      }).catch((err) => {
        console.warn('[EmailService] Admin registration alert dispatch failed:', err);
      });
    }

    broadcastRealtimeEvent('members:updated', { userId: createdUser.id });
    if (matchedPreApprovedPhoneId) {
      broadcastRealtimeEvent('preapproved-phones:updated', {
        id: matchedPreApprovedPhoneId,
        joinedUserId: createdUser.id,
      });
    }
    if (createdUser.status === 'pending_approval') {
      broadcastRealtimeEvent('notification:created', { type: 'signup_pending_admin' });
    } else if (autoIssuedInfo) {
      broadcastRealtimeEvent('notification:created', { type: 'signup_activation_issued' });
    }
    broadcastRealtimeEvent('audit:updated', {
      action:
        createdUser.role === 'admin'
          ? 'BOOTSTRAP_ADMIN_CREATED'
          : autoIssuedInfo
            ? 'MEMBER_ACTIVATION_AUTO_ISSUED_PREAPPROVED_PHONE'
            : 'MEMBER_SIGNUP_REQUESTED',
      resourceType: 'auth',
      resourceId: createdUser.id,
    });

    const isBootstrapAdmin = createdUser.role === 'admin' && createdUser.status === 'active';
    let sessionToken: string | undefined;
    if (isBootstrapAdmin) {
      sessionToken = signAuthToken(createdUser);
      setAuthCookie(req, res, sessionToken);
    }

    const issuedForResponse = autoIssuedInfo as
      | { otp: string; memberCode: string; issuedAt: string; email: string; name: string }
      | null;
    const activationToken = issuedForResponse
      ? signActivationChallengeToken(createdUser)
      : undefined;
    const resolvedFundName = nextRegisterState.fundConfig?.fundName || fundNameForAlert;

    res.status(201).json({
      pendingApproval: createdUser.status === 'pending_approval',
      pendingActivation: createdUser.status === 'pending_activation',
      preApprovedPhone: Boolean(issuedForResponse),
      ...(issuedForResponse
        ? {
            emailSent: autoEmailSent,
            emailReason: autoEmailReason,
            activationToken,
            fundName: resolvedFundName,
          }
        : {}),
      bootstrapAdmin: isBootstrapAdmin,
      user: sanitized,
      digitalAgreement: savedDigitalAgreement,
      ...(sessionToken ? { sessionToken } : {}),
      message: isBootstrapAdmin
        ? 'You are the first member of this cooperative. Your account is the bootstrap administrator and is active immediately.'
        : issuedForResponse
          ? autoEmailSent
            ? `Your mobile number is listed in our pre-approved database! No manual admin approval was needed — your official Member ID (${issuedForResponse.memberCode}) and 6-digit Activation OTP have been sent to ${issuedForResponse.email}. Enter them now to activate immediately, or sign in later to activate.`
            : `Your mobile number is listed in our pre-approved database! No manual admin approval was needed — your official Member ID (${issuedForResponse.memberCode}) and 6-digit Activation OTP have been generated (awaiting activation), though email delivery could not complete right now${autoEmailReason ? ` (${autoEmailReason})` : ''}.`
          : 'Membership application & Digital Agreement saved. After administrator review, your official Member ID and unique 6-digit Activation OTP will be sent to your email so you can sign in and complete activation.',
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'EMAIL_IN_USE') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    if (err instanceof Error && err.message === 'MOBILE_ALREADY_REGISTERED') {
      res.status(409).json({
        error:
          'This mobile number is already registered with an existing member. Duplicate joining with the same mobile number is not permitted.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'REFERENCE_REQUIRED') {
      res.status(400).json({ error: 'A reference cooperative member name is required.' });
      return;
    }
    if (err instanceof Error && err.message === 'SELF_REG_MEMBER_CODE_EXHAUSTED') {
      res.status(409).json({
        error:
          'All self-registration Member IDs (AC001–AC025) are currently allocated. Contact a cooperative administrator.',
      });
      return;
    }
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed.' });
  }
});

apiRouter.post('/auth/logout', async (req, res) => {
  try {
    const bodyToken =
      typeof req.body?.sessionToken === 'string' ? req.body.sessionToken.trim() : '';
    await revokeRequestSessions(req, bodyToken ? [bodyToken] : []);
  } catch (err) {
    console.warn('[Auth] Failed to persist revoked session token during logout:', err);
  }
  clearAuthCookie(req, res);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.json({ ok: true });
});

apiRouter.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const state = await loadDatabaseState();
    const dbUser = state.users.find((u) => u.id === req.authUser!.id && u.status === 'active');
    if (dbUser) {
      const enriched = sanitizeUserWithSessionRoles(state, dbUser, {
        activeBaseRole: req.authUser!.role,
        activeSessionRole: req.authUser!.activeSessionRole,
        sessionRoleLocked: req.authUser!.sessionRoleLocked,
      });
      res.json({ user: enriched });
      return;
    }
  } catch {
    // Fallback to verified session user if vault lookup fails
  }
  res.json({ user: req.authUser });
});

apiRouter.post(
  '/auth/switch-role',
  requireAuth,
  roleSwitchRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const requestedRole = req.body?.role;
      if (!isSessionRole(requestedRole)) {
        res.status(400).json({
          error:
            'Select a valid cooperative role (admin, shura_member, accounts_committee, bank_holder, or member).',
        });
        return;
      }

      const state = await loadDatabaseState();
      const dbUser = state.users.find((u) => u.id === viewer.id && u.status === 'active');
      if (!dbUser) {
        res.status(401).json({ error: 'Account is inactive or not found.' });
        return;
      }

      const rawAccess = getMemberCommitteeAccess(state, dbUser.id);
      const availableSessionRoles = resolveAvailableSessionRoles(dbUser, rawAccess);
      if (!availableSessionRoles.includes(requestedRole)) {
        res.status(403).json({
          error: `Your account does not hold the "${requestedRole}" role.`,
        });
        return;
      }

      const nextBaseRole = sessionRoleToBaseRole(requestedRole);
      const sanitized = sanitizeUserWithSessionRoles(state, dbUser, {
        activeBaseRole: nextBaseRole,
        activeSessionRole: requestedRole,
        sessionRoleLocked: true,
      });

      const previousSessionRole = viewer.activeSessionRole || viewer.role;
      const isRoleChanged =
        previousSessionRole !== requestedRole || viewer.role !== nextBaseRole;

      // Idempotent no-op: keep existing valid session(s) unrevoked and return a fresh valid token for the same role.
      if (!isRoleChanged) {
        const activeToken = signAuthToken(dbUser, nextBaseRole, requestedRole);
        setAuthCookie(req, res, activeToken);
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.json({ user: sanitized, sessionToken: activeToken });
        return;
      }

      // Sign the replacement token BEFORE revoking prior tokens so a signing failure can never leave the user logged out.
      const token = signAuthToken(dbUser, nextBaseRole, requestedRole);

      // Persist audit log non-fatally with a timeout guard so transient DB latency cannot fail a valid role switch.
      try {
        let auditTimedOut = false;
        await Promise.race([
          updateDatabaseState((draft) => {
            appendAuditLog(draft, {
              actor: sanitized,
              action: 'AUTH_ROLE_SWITCHED',
              resourceType: 'auth',
              resourceId: sanitized.id,
              summary: `${sanitized.name} (${sanitized.memberCode}) switched session role from ${previousSessionRole} to ${requestedRole}`,
              payload: {
                previousRole: previousSessionRole,
                activeRole: requestedRole,
                baseRole: nextBaseRole,
                availableSessionRoles,
              },
            });
            return draft;
          }),
          new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              auditTimedOut = true;
              resolve();
            }, 8_000);
            if (typeof timer.unref === 'function') timer.unref();
          }),
        ]);
        if (auditTimedOut) {
          console.warn('[Auth] Role switch audit log write exceeded 8s; continuing switch safely.');
        } else {
          broadcastRealtimeEvent('audit:updated', {
            action: 'AUTH_ROLE_SWITCHED',
            resourceType: 'auth',
            resourceId: sanitized.id,
          });
        }
      } catch (auditErr) {
        console.warn('[Auth] Failed to persist role switch audit log (continuing switch):', auditErr);
      }

      // Revoke the prior session token(s) (e.g., an admin token) so switching away ends prior-role access immediately.
      try {
        await revokeRequestSessions(req);
      } catch (revokeErr) {
        console.warn('[Auth] Failed to persist prior token revocation during role switch:', revokeErr);
      }

      setAuthCookie(req, res, token);

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.json({ user: sanitized, sessionToken: token });
    } catch (err) {
      console.error('Switch session role error:', err);
      res.status(500).json({ error: 'Failed to switch session role.' });
    }
  }
);

apiRouter.post('/auth/2fa/setup', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const secret = generateTotpSecret(20);
    const otpAuthUri = buildOtpAuthUri({
      secret,
      accountEmail: viewer.email,
      issuer: 'Jiran',
    });
    const qrDataUrl = await QRCode.toDataURL(otpAuthUri, { width: 220, margin: 1 });

    await updateDatabaseState((draft) => {
      const user = draft.users.find((u) => u.id === viewer.id);
      if (!user) {
        throw new Error('USER_NOT_FOUND');
      }
      if (user.totpEnabled && user.encryptedTotpSecret) {
        throw new Error('TWO_FACTOR_ALREADY_ENABLED');
      }
      user.encryptedTotpSecret = encryptSensitiveObject({ secret });
      user.totpEnabled = false;
      return draft;
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ secret, otpAuthUri, qrDataUrl });
  } catch (err) {
    if (err instanceof Error && err.message === 'TWO_FACTOR_ALREADY_ENABLED') {
      res.status(409).json({
        error:
          'Two-factor authentication is already active. Disable your current 2FA using your authenticator code before setting up a new secret.',
      });
      return;
    }
    console.error('2FA setup error:', err);
    res.status(500).json({ error: 'Failed to initialize two-factor authentication.' });
  }
});

apiRouter.post('/auth/2fa/enable', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const code = String(req.body?.code || '').trim();
    if (!code) {
      res.status(400).json({ error: 'Enter the 6-digit authenticator verification code.' });
      return;
    }

    let updatedUser: ReturnType<typeof sanitizeUser> | null = null;
    await updateDatabaseState((draft) => {
      const user = draft.users.find((u) => u.id === viewer.id);
      if (!user || !user.encryptedTotpSecret) {
        throw new Error('NO_SETUP');
      }
      const { secret } = decryptSensitiveObject<{ secret: string }>(user.encryptedTotpSecret);
      if (!verifyTotpCode(secret, code)) {
        throw new Error('INVALID_CODE');
      }
      user.totpEnabled = true;
      updatedUser = sanitizeUserWithSessionRoles(draft, user, {
        activeBaseRole: viewer.role,
        activeSessionRole: viewer.activeSessionRole,
        sessionRoleLocked: viewer.sessionRoleLocked,
      });
      appendAuditLog(draft, {
        actor: updatedUser,
        action: 'TOTP_2FA_ENABLED',
        resourceType: 'auth',
        resourceId: viewer.id,
        summary: `${viewer.name} enabled TOTP two-factor step-up protection`,
        payload: { userId: viewer.id },
      });
      return draft;
    });

    broadcastRealtimeEvent('audit:updated', {
      action: 'TOTP_2FA_ENABLED',
      resourceType: 'auth',
      resourceId: viewer.id,
    });
    res.json({ user: updatedUser });
  } catch (err) {
    if (err instanceof Error && err.message === 'NO_SETUP') {
      res.status(400).json({ error: 'Run 2FA setup first before verifying a code.' });
      return;
    }
    if (err instanceof Error && err.message === 'INVALID_CODE') {
      res.status(400).json({ error: 'Invalid 6-digit verification code. Check device clock and try again.' });
      return;
    }
    console.error('2FA enable error:', err);
    res.status(500).json({ error: 'Failed to enable two-factor authentication.' });
  }
});

apiRouter.post('/auth/2fa/disable', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const code = String(req.body?.code || '').trim();
    let updatedUser: ReturnType<typeof sanitizeUser> | null = null;

    await updateDatabaseState((draft) => {
      const user = draft.users.find((u) => u.id === viewer.id);
      if (!user) return draft;
      if (user.totpEnabled && user.encryptedTotpSecret) {
        const { secret } = decryptSensitiveObject<{ secret: string }>(user.encryptedTotpSecret);
        if (!verifyTotpCode(secret, code)) {
          throw new Error('INVALID_CODE');
        }
      }
      user.totpEnabled = false;
      user.encryptedTotpSecret = undefined;
      updatedUser = sanitizeUserWithSessionRoles(draft, user, {
        activeBaseRole: viewer.role,
        activeSessionRole: viewer.activeSessionRole,
        sessionRoleLocked: viewer.sessionRoleLocked,
      });
      appendAuditLog(draft, {
        actor: updatedUser,
        action: 'TOTP_2FA_DISABLED',
        resourceType: 'auth',
        resourceId: viewer.id,
        summary: `${viewer.name} disabled TOTP two-factor protection`,
        payload: { userId: viewer.id },
      });
      return draft;
    });

    broadcastRealtimeEvent('audit:updated', {
      action: 'TOTP_2FA_DISABLED',
      resourceType: 'auth',
      resourceId: viewer.id,
    });
    res.json({ user: updatedUser });
  } catch (err) {
    if (err instanceof Error && err.message === 'INVALID_CODE') {
      res.status(403).json({ error: 'Valid current 6-digit 2FA code required to disable 2FA.' });
      return;
    }
    console.error('2FA disable error:', err);
    res.status(500).json({ error: 'Failed to disable two-factor authentication.' });
  }
});

apiRouter.post(
  '/auth/devices/register',
  requireAuth,
  authRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const pin = String(req.body?.pin || '').trim();
      const deviceName = String(req.body?.deviceName || '').trim();
      const existingDeviceId = req.body?.existingDeviceId
        ? String(req.body.existingDeviceId).trim()
        : undefined;

      if (!isValidFourDigitPin(pin)) {
        res.status(400).json({ error: 'PIN must be exactly 4 numeric digits (e.g. 1234).' });
        return;
      }

      let registeredDevice: RegisteredDeviceSummary | null = null;
      let issuedSecret = '';
      let isUpdate = false;
      let updatedUser: ReturnType<typeof sanitizeUser> | null = null;

      await updateDatabaseState((draft) => {
        const user = draft.users.find((u) => u.id === viewer.id);
        if (!user || user.status !== 'active') {
          throw new Error('USER_NOT_ACTIVE');
        }
        const result = registerDeviceOnUser(user, { pin, deviceName, existingDeviceId });
        registeredDevice = result.device;
        issuedSecret = result.deviceSecret;
        isUpdate = result.isUpdate;
        updatedUser = sanitizeUserWithSessionRoles(draft, user, {
          activeBaseRole: viewer.role,
          activeSessionRole: viewer.activeSessionRole,
          sessionRoleLocked: viewer.sessionRoleLocked,
        });

        appendAuditLog(draft, {
          actor: updatedUser,
          action: isUpdate ? 'MOBILE_DEVICE_PIN_UPDATED' : 'MOBILE_DEVICE_REGISTERED',
          resourceType: 'auth',
          resourceId: result.device.deviceId,
          summary: `${viewer.name} (${viewer.memberCode}) ${
            isUpdate ? 'updated 4-digit PIN for' : 'registered'
          } mobile device "${result.device.deviceName}"`,
          payload: {
            deviceId: result.device.deviceId,
            deviceName: result.device.deviceName,
            isUpdate,
          },
        });
        return draft;
      });

      broadcastRealtimeEvent('audit:updated', {
        action: isUpdate ? 'MOBILE_DEVICE_PIN_UPDATED' : 'MOBILE_DEVICE_REGISTERED',
        resourceType: 'auth',
        resourceId: registeredDevice!.deviceId,
      });

      res.json({
        device: registeredDevice,
        deviceSecret: issuedSecret,
        user: updatedUser,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'INVALID_PIN_FORMAT') {
        res.status(400).json({ error: 'PIN must be exactly 4 numeric digits.' });
        return;
      }
      if (err instanceof Error && err.message === 'USER_NOT_ACTIVE') {
        res.status(403).json({ error: 'Only active members can register mobile devices.' });
        return;
      }
      console.error('Register mobile device error:', err);
      res.status(500).json({ error: 'Failed to register mobile device.' });
    }
  }
);

apiRouter.delete('/auth/devices/:deviceId', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const deviceId = String(req.params.deviceId || '').trim();
    if (!deviceId) {
      res.status(400).json({ error: 'Device ID is required.' });
      return;
    }

    let removedName = '';
    let updatedUser: ReturnType<typeof sanitizeUser> | null = null;

    await updateDatabaseState((draft) => {
      const user = draft.users.find((u) => u.id === viewer.id);
      if (!user) return draft;
      const removed = revokeDeviceOnUser(user, deviceId);
      if (!removed) {
        throw new Error('DEVICE_NOT_FOUND');
      }
      removedName = removed.deviceName;
      updatedUser = sanitizeUserWithSessionRoles(draft, user, {
        activeBaseRole: viewer.role,
        activeSessionRole: viewer.activeSessionRole,
        sessionRoleLocked: viewer.sessionRoleLocked,
      });
      appendAuditLog(draft, {
        actor: updatedUser,
        action: 'MOBILE_DEVICE_REVOKED',
        resourceType: 'auth',
        resourceId: deviceId,
        summary: `${viewer.name} (${viewer.memberCode}) removed registered mobile device "${removedName}"`,
        payload: { deviceId, deviceName: removedName },
      });
      return draft;
    });

    broadcastRealtimeEvent('audit:updated', {
      action: 'MOBILE_DEVICE_REVOKED',
      resourceType: 'auth',
      resourceId: deviceId,
    });
    res.json({ ok: true, user: updatedUser });
  } catch (err) {
    if (err instanceof Error && err.message === 'DEVICE_NOT_FOUND') {
      res.status(404).json({ error: 'Registered mobile device not found.' });
      return;
    }
    console.error('Revoke mobile device error:', err);
    res.status(500).json({ error: 'Failed to remove registered mobile device.' });
  }
});

apiRouter.post('/auth/pin-login', authRateLimiter, async (req, res) => {
  try {
    const userId = String(req.body?.userId || '').trim();
    const deviceId = String(req.body?.deviceId || '').trim();
    const deviceSecret = String(req.body?.deviceSecret || '').trim();
    const pin = String(req.body?.pin || '').trim();

    if (!userId || !deviceId || !deviceSecret) {
      res.status(400).json({
        code: 'DEVICE_NOT_REGISTERED',
        error: 'Registered mobile device credentials are required.',
      });
      return;
    }
    if (!isValidFourDigitPin(pin)) {
      res.status(400).json({
        code: 'INVALID_PIN_FORMAT',
        error: 'Enter a valid 4-digit numeric PIN.',
      });
      return;
    }

    let failureResult: {
      status: number;
      code: string;
      message: string;
      remainingAttempts?: number;
      lockedMinutes?: number;
    } | null = null;
    let sanitized: ReturnType<typeof sanitizeUser> | null = null;
    let signedToken = '';
    let matchedDeviceName = '';

    await updateDatabaseState((draft) => {
      const user = draft.users.find((u) => u.id === userId);
      const verification = verifyRegisteredDevicePinLogin(user, { deviceId, deviceSecret, pin });
      if ('code' in verification) {
        const status =
          verification.code === 'ACCOUNT_PENDING' || verification.code === 'ACCOUNT_SUSPENDED'
            ? 403
            : verification.code === 'PIN_LOCKED'
              ? 429
              : 401;
        failureResult = {
          status,
          code: verification.code,
          message: verification.message,
          remainingAttempts: verification.remainingAttempts,
          lockedMinutes: verification.lockedMinutes,
        };
        return draft;
      }

      const verifiedUser = user!;
      if (verifiedUser.mustChangePassword) {
        failureResult = {
          status: 403,
          code: 'PASSWORD_CHANGE_REQUIRED',
          message:
            'Your password was reset by an administrator. Please sign in with your email and temporary password to set a new personal password.',
        };
        return draft;
      }
      matchedDeviceName = verification.device.deviceName;
      const initialSanitized = sanitizeUserWithSessionRoles(draft, verifiedUser);
      const initialSessionRole = initialSanitized.activeSessionRole || 'member';
      const initialBaseRole = sessionRoleToBaseRole(initialSessionRole);
      sanitized = sanitizeUserWithSessionRoles(draft, verifiedUser, {
        activeBaseRole: initialBaseRole,
        activeSessionRole: initialSessionRole,
        sessionRoleLocked: true,
      });
      signedToken = signAuthToken(verifiedUser, initialBaseRole, initialSessionRole);

      appendAuditLog(draft, {
        actor: sanitized,
        action: 'AUTH_PIN_LOGIN',
        resourceType: 'auth',
        resourceId: sanitized.id,
        summary: `${sanitized.name} (${sanitized.role}) signed in via 4-digit PIN on "${matchedDeviceName}"`,
        payload: {
          email: sanitized.email,
          role: sanitized.role,
          deviceId,
          deviceName: matchedDeviceName,
        },
      });
      return draft;
    });

    if (failureResult) {
      const fail = failureResult as {
        status: number;
        code: string;
        message: string;
        remainingAttempts?: number;
        lockedMinutes?: number;
      };
      res.status(fail.status).json({
        error: fail.message,
        code: fail.code,
        remainingAttempts: fail.remainingAttempts,
        lockedMinutes: fail.lockedMinutes,
      });
      return;
    }

    setAuthCookie(req, res, signedToken);
    broadcastRealtimeEvent('audit:updated', {
      action: 'AUTH_PIN_LOGIN',
      resourceType: 'auth',
      resourceId: sanitized!.id,
    });
    res.json({ user: sanitized, sessionToken: signedToken });
  } catch (err) {
    console.error('PIN login error:', err);
    res.status(500).json({ error: 'PIN authentication failed.' });
  }
});

apiRouter.patch('/profile/preferences', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const body = (req.body || {}) as Partial<NotificationPreferences> & {
      mobileOverviewIcons?: MobileMemberOverviewIconsConfig | null;
      themePreference?: 'light' | 'dark' | 'classic';
    };

    const hasThemeField = Object.prototype.hasOwnProperty.call(body, 'themePreference');
    let parsedThemePreference: 'light' | 'dark' | 'classic' | undefined;
    if (hasThemeField) {
      if (
        body.themePreference !== 'light' &&
        body.themePreference !== 'dark' &&
        body.themePreference !== 'classic'
      ) {
        res.status(400).json({ error: 'Invalid theme preference.' });
        return;
      }
      parsedThemePreference = body.themePreference;
    }

    const hasMobileIconsField = Object.prototype.hasOwnProperty.call(
      body,
      'mobileOverviewIcons'
    );
    let parsedMobileIcons: MobileMemberOverviewIconsConfig | null | undefined;
    if (hasMobileIconsField) {
      if (body.mobileOverviewIcons === null) {
        parsedMobileIcons = null;
      } else {
        const currentState = await loadDatabaseState();
        const effectiveAccess = getEffectiveMemberCommitteeAccess(currentState, viewer);
        const canUseGovernanceTiles =
          hasGovernanceCommitteeAccess(currentState, viewer) ||
          effectiveAccess.isBankHolderMember ||
          effectiveAccess.isSmsReceiver;
        const cleanIcons = sanitizeMobileMemberOverviewIcons(body.mobileOverviewIcons, {
          allowManagerTiles: canUseGovernanceTiles,
          allowAdminTiles: viewer.role === 'admin',
        });
        if (!cleanIcons) {
          res.status(400).json({ error: 'Invalid mobile dashboard icon selection.' });
          return;
        }
        parsedMobileIcons = cleanIcons;
      }
    }

    let updatedUser: ReturnType<typeof sanitizeUser> | null = null;

    await updateDatabaseState((draft) => {
      const target = draft.users.find((u) => u.id === viewer.id);
      if (!target) return draft;
      target.notificationPreferences = {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        ...(target.notificationPreferences || {}),
        ...(typeof body.inAppAlerts === 'boolean' ? { inAppAlerts: body.inAppAlerts } : {}),
        ...(typeof body.emailBallots === 'boolean' ? { emailBallots: body.emailBallots } : {}),
        ...(typeof body.emailRepayments === 'boolean'
          ? { emailRepayments: body.emailRepayments }
          : {}),
        ...(typeof body.soundEnabled === 'boolean' ? { soundEnabled: body.soundEnabled } : {}),
        ...(typeof body.pushAlerts === 'boolean' ? { pushAlerts: body.pushAlerts } : {}),
      };
      if (hasMobileIconsField) {
        if (parsedMobileIcons === null) {
          delete target.mobileOverviewIcons;
        } else if (parsedMobileIcons) {
          target.mobileOverviewIcons = parsedMobileIcons;
        }
      }
      if (parsedThemePreference) {
        target.themePreference = parsedThemePreference;
      }
      updatedUser = sanitizeUserWithSessionRoles(draft, target, {
        activeBaseRole: viewer.role,
        activeSessionRole: viewer.activeSessionRole,
        sessionRoleLocked: viewer.sessionRoleLocked,
      });
      return draft;
    });

    if (!updatedUser) {
      res.status(404).json({ error: 'Member profile not found.' });
      return;
    }
    res.json({ user: updatedUser });
  } catch (err) {
    console.error('Update preferences error:', err);
    res.status(500).json({ error: 'Failed to save user preferences.' });
  }
});

apiRouter.get('/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const storedUser = state.users.find((u) => u.id === req.authUser!.id);
    if (!storedUser) {
      res.status(404).json({ error: 'Member profile not found.' });
      return;
    }

    let registrationDetails: UserRegistrationDetails | undefined;
    if (storedUser.encryptedRegistrationDetails) {
      try {
        registrationDetails = decryptSensitiveObject<UserRegistrationDetails>(
          storedUser.encryptedRegistrationDetails
        );
      } catch {
        registrationDetails = undefined;
      }
    }

    res.json({
      user: {
        ...sanitizeUserWithSessionRoles(state, storedUser, {
          activeBaseRole: req.authUser!.role,
          activeSessionRole: req.authUser!.activeSessionRole,
          sessionRoleLocked: req.authUser!.sessionRoleLocked,
        }),
        registrationDetails,
      },
    });
  } catch (err) {
    console.error('Profile load error:', err);
    res.status(500).json({ error: 'Failed to load member profile.' });
  }
});

apiRouter.post('/profile/password', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    const viewer = req.authUser!;
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      return;
    }
    if (Buffer.byteLength(newPassword, 'utf8') > 72) {
      res.status(400).json({ error: 'New password must be 72 characters or fewer.' });
      return;
    }

    const hashedNew = await bcrypt.hash(newPassword, 10);
    let updatedUser: ReturnType<typeof sanitizeUser> | null = null;
    let rotatedSessionToken: string | undefined;
    await updateDatabaseState(async (draft) => {
      const target = draft.users.find((u) => u.id === viewer.id);
      if (!target) return draft;

      const wasForcedChange = Boolean(target.mustChangePassword);
      if (wasForcedChange && newPassword.length < 8) {
        throw new Error('FORCED_PASSWORD_TOO_SHORT');
      }

      if (target.passwordHash) {
        const matchesCurrent = currentPassword
          ? await bcrypt.compare(currentPassword, target.passwordHash)
          : false;
        if (!matchesCurrent) {
          throw new Error('INVALID_CURRENT_PASSWORD');
        }
        if (wasForcedChange && (await bcrypt.compare(newPassword, target.passwordHash))) {
          throw new Error('SAME_AS_TEMP_PASSWORD');
        }
      }

      target.passwordHash = hashedNew;
      target.tokenVersion = (target.tokenVersion ?? 0) + 1;
      delete target.mustChangePassword;
      if (target.authProvider === 'google') {
        target.authProvider = 'both';
      }
      rotatedSessionToken = signAuthToken(
        target,
        viewer.role,
        viewer.sessionRoleLocked ? viewer.activeSessionRole : undefined
      );
      updatedUser = sanitizeUserWithSessionRoles(draft, target, {
        activeBaseRole: viewer.role,
        activeSessionRole: viewer.activeSessionRole,
        sessionRoleLocked: viewer.sessionRoleLocked,
      });

      appendAuditLog(draft, {
        actor: updatedUser,
        action: 'MEMBER_PASSWORD_CHANGED',
        resourceType: 'auth',
        resourceId: target.id,
        summary: wasForcedChange
          ? `${target.name} (${target.memberCode}) replaced their temporary password on first sign-in`
          : `${target.name} (${target.memberCode}) changed their account password directly`,
        payload: {
          userId: target.id,
          forcedFirstLoginChange: wasForcedChange,
        },
      });

      return draft;
    });

    if (!updatedUser) {
      res.status(404).json({ error: 'Member account not found.' });
      return;
    }

    if (rotatedSessionToken) {
      setAuthCookie(req, res, rotatedSessionToken);
    }

    broadcastRealtimeEvent('audit:updated', {
      action: 'MEMBER_PASSWORD_CHANGED',
      resourceType: 'auth',
      resourceId: viewer.id,
    });
    res.json({
      ok: true,
      user: updatedUser,
      ...(rotatedSessionToken ? { sessionToken: rotatedSessionToken } : {}),
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'INVALID_CURRENT_PASSWORD') {
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (err instanceof Error && err.message === 'FORCED_PASSWORD_TOO_SHORT') {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }
    if (err instanceof Error && err.message === 'SAME_AS_TEMP_PASSWORD') {
      res.status(400).json({
        error: 'Please choose a new password that is different from your temporary password.',
      });
      return;
    }
    console.error('Password change error:', err);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

apiRouter.get('/profile/change-requests', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewer = req.authUser!;
    const list = hydrateProfileChangeRequestsForViewer(state, viewer);
    res.json({ requests: list });
  } catch (err) {
    console.error('Profile change requests load error:', err);
    res.status(500).json({ error: 'Failed to load profile update requests.' });
  }
});

apiRouter.patch('/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;

    const normalizeStructuredAddress = (raw: unknown): StructuredBdAddress | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const obj = raw as Record<string, unknown>;
      const cleaned: StructuredBdAddress = {
        careOf: String(obj.careOf || '').trim(),
        villageRoadHouse: String(obj.villageRoadHouse || '').trim(),
        division: String(obj.division || '').trim(),
        district: String(obj.district || '').trim(),
        upazila: String(obj.upazila || '').trim(),
        postOffice: String(obj.postOffice || '').trim(),
        postCode: String(obj.postCode || '').trim(),
      };
      return Object.values(cleaned).some(Boolean) ? cleaned : undefined;
    };

    const normalizeSocialMedia = (raw: unknown): MemberSocialMedia | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const obj = raw as Record<string, unknown>;
      const whatsapp = String(obj.whatsapp || '').trim() || undefined;
      const facebook = normalizeSafeHttpUrl(obj.facebook);
      const linkedin = normalizeSafeHttpUrl(obj.linkedin);
      if (!whatsapp && !facebook && !linkedin) return undefined;
      return { whatsapp, facebook, linkedin };
    };

    const normalizePrimaryBankInfo = (raw: unknown): MemberPrimaryBankInfo | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const obj = raw as Record<string, unknown>;
      const bankName = String(obj.bankName || '').trim();
      const branchName = String(obj.branchName || '').trim();
      const accountName = String(obj.accountName || '').trim();
      const accountNo = String(obj.accountNo || '').trim();
      if (!bankName && !branchName && !accountName && !accountNo) return undefined;
      return { bankName, branchName, accountName, accountNo };
    };

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : undefined;
    const hasNameBn = req.body?.nameBn !== undefined;
    const nameBn = hasNameBn ? String(req.body.nameBn || '').trim() : undefined;
    const email =
      req.body?.email !== undefined ? normalizeEmail(req.body.email) : undefined;
    const hasSecondaryEmail = req.body?.secondaryEmail !== undefined;
    const rawSecondaryEmail = hasSecondaryEmail ? req.body.secondaryEmail : undefined;
    const hasFatherName = req.body?.fatherName !== undefined;
    const fatherName = hasFatherName ? String(req.body.fatherName || '').trim() : undefined;
    const hasFatherNameBn = req.body?.fatherNameBn !== undefined;
    const fatherNameBn = hasFatherNameBn ? String(req.body.fatherNameBn || '').trim() : undefined;
    const hasMotherName = req.body?.motherName !== undefined;
    const motherName = hasMotherName ? String(req.body.motherName || '').trim() : undefined;
    const hasMotherNameBn = req.body?.motherNameBn !== undefined;
    const motherNameBn = hasMotherNameBn ? String(req.body.motherNameBn || '').trim() : undefined;

    const rawGender =
      req.body?.gender !== undefined ? String(req.body.gender || '').trim().toLowerCase() : undefined;
    const gender: MemberGender | undefined =
      rawGender === 'male' || rawGender === 'female' || rawGender === 'other'
        ? rawGender
        : undefined;
    if (rawGender !== undefined && rawGender !== '' && !gender) {
      res.status(400).json({ error: 'Gender must be Male, Female, or Other.' });
      return;
    }

    const rawMaritalStatus =
      req.body?.maritalStatus !== undefined
        ? String(req.body.maritalStatus || '').trim().toLowerCase()
        : undefined;
    const maritalStatus: MaritalStatus | undefined =
      rawMaritalStatus === 'single' ||
      rawMaritalStatus === 'married' ||
      rawMaritalStatus === 'widowed' ||
      rawMaritalStatus === 'divorced'
        ? rawMaritalStatus
        : undefined;
    if (rawMaritalStatus !== undefined && rawMaritalStatus !== '' && !maritalStatus) {
      res.status(400).json({ error: 'Invalid marital status selected.' });
      return;
    }

    const hasSpouseName = req.body?.spouseName !== undefined;
    const rawSpouseName = hasSpouseName ? String(req.body.spouseName || '').trim() : undefined;
    const spouseName =
      maritalStatus === 'single' ? '' : rawSpouseName;
    const hasSpouseNameBn = req.body?.spouseNameBn !== undefined;
    const rawSpouseNameBn = hasSpouseNameBn ? String(req.body.spouseNameBn || '').trim() : undefined;
    const spouseNameBn =
      maritalStatus === 'single' ? '' : rawSpouseNameBn;

    const hasDateOfBirth = req.body?.dateOfBirth !== undefined;
    const dateOfBirth = hasDateOfBirth ? String(req.body.dateOfBirth || '').trim() : undefined;
    const hasReference = req.body?.referenceMemberName !== undefined;
    const referenceMemberName = hasReference
      ? String(req.body.referenceMemberName || '').trim()
      : undefined;
    const mobile = String(req.body?.mobile || '').trim();
    const occupation =
      req.body?.occupation !== undefined ? String(req.body.occupation).trim() : undefined;
    const companyOrganization =
      req.body?.companyOrganization !== undefined
        ? String(req.body.companyOrganization).trim()
        : undefined;
    const hasNid = req.body?.nid !== undefined;
    const nid = hasNid ? String(req.body.nid || '').trim() : undefined;

    const presentAddressDetails = normalizeStructuredAddress(req.body?.presentAddressDetails);
    const permanentAddressDetails = normalizeStructuredAddress(req.body?.permanentAddressDetails);
    const presentAddress =
      String(req.body?.presentAddress || '').trim() ||
      (presentAddressDetails ? formatBdAddress(presentAddressDetails) : '');
    const permanentAddress =
      String(req.body?.permanentAddress || '').trim() ||
      (permanentAddressDetails ? formatBdAddress(permanentAddressDetails) : '');

    const hasSocialMedia = req.body?.socialMedia !== undefined;
    const socialMedia = hasSocialMedia ? normalizeSocialMedia(req.body?.socialMedia) : undefined;
    const hasPrimaryBankInfo = req.body?.primaryBankInfo !== undefined;
    const primaryBankInfo = hasPrimaryBankInfo
      ? normalizePrimaryBankInfo(req.body?.primaryBankInfo)
      : undefined;
    const hasPhotoUrl = req.body?.photoUrl !== undefined;
    const photoUrl = hasPhotoUrl ? String(req.body.photoUrl || '').trim() : undefined;
    const hasNidFrontUrl = req.body?.nidFrontUrl !== undefined;
    const nidFrontUrl = hasNidFrontUrl ? String(req.body.nidFrontUrl || '').trim() : undefined;
    const hasNidBackUrl = req.body?.nidBackUrl !== undefined;
    const nidBackUrl = hasNidBackUrl ? String(req.body.nidBackUrl || '').trim() : undefined;
    const hasSignatureUrl = req.body?.signatureUrl !== undefined;
    const signatureUrl = hasSignatureUrl ? String(req.body.signatureUrl || '').trim() : undefined;

    if ((nidFrontUrl && !isSafeUploadedUrl(nidFrontUrl)) || (nidBackUrl && !isSafeUploadedUrl(nidBackUrl))) {
      res.status(400).json({ error: 'Invalid National ID (NID) document attachment URL.' });
      return;
    }
    if ((photoUrl && !isSafeUploadedUrl(photoUrl)) || (signatureUrl && !isSafeUploadedUrl(signatureUrl))) {
      res.status(400).json({ error: 'Invalid uploaded profile photo or signature URL.' });
      return;
    }

    if (!mobile || !presentAddress || !permanentAddress) {
      res.status(400).json({
        error: 'Mobile number, present address, and permanent address are required.',
      });
      return;
    }

    if (name !== undefined && name.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }

    if (email !== undefined && !isValidEmailSyntax(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    let secondaryEmail: string | undefined;
    if (hasSecondaryEmail) {
      const secondaryCheck = validateOptionalSecondaryEmail(
        rawSecondaryEmail,
        email !== undefined ? email : viewer.email
      );
      if (!secondaryCheck.valid) {
        res.status(400).json({
          error:
            secondaryCheck.reason === 'bangla'
              ? 'Secondary Email must be entered in English only.'
              : secondaryCheck.reason === 'same_as_primary'
                ? 'Secondary Email must be different from your Primary Email address.'
                : 'Please provide a valid Secondary Email address.',
        });
        return;
      }
      secondaryEmail = secondaryCheck.normalized;
    }

    if (maritalStatus === 'married' && !spouseName) {
      res.status(400).json({ error: 'Spouse name is required when marital status is Married.' });
      return;
    }

    if (
      primaryBankInfo &&
      (!primaryBankInfo.bankName ||
        !primaryBankInfo.branchName ||
        !primaryBankInfo.accountName ||
        !primaryBankInfo.accountNo)
    ) {
      res.status(400).json({
        error:
          'All Primary Transaction Bank Info fields (Bank Name, Branch Name, Account Name, and Account No) must be completed together.',
      });
      return;
    }

    const englishOnlyChecks: Array<{ label: string; value?: string }> = [
      { label: 'Full Name (English)', value: name },
      { label: 'Email', value: email },
      { label: 'Secondary Email', value: secondaryEmail },
      { label: "Father's Name (English)", value: fatherName },
      { label: "Mother's Name (English)", value: motherName },
      { label: 'Spouse Name (English)', value: spouseName },
      { label: 'Reference Member', value: referenceMemberName },
      { label: 'Mobile Number', value: mobile },
      { label: 'Occupation', value: occupation },
      { label: 'Company / Organization', value: companyOrganization },
      { label: 'National ID (NID)', value: nid },
      { label: 'Present Address', value: presentAddress },
      { label: 'Permanent Address', value: permanentAddress },
      { label: 'WhatsApp Number', value: socialMedia?.whatsapp },
      { label: 'Facebook Profile', value: socialMedia?.facebook },
      { label: 'LinkedIn Profile', value: socialMedia?.linkedin },
      { label: 'Bank Name', value: primaryBankInfo?.bankName },
      { label: 'Branch Name', value: primaryBankInfo?.branchName },
      { label: 'Account Name', value: primaryBankInfo?.accountName },
      { label: 'Account No', value: primaryBankInfo?.accountNo },
    ];
    for (const check of englishOnlyChecks) {
      if (check.value && containsBanglaScript(check.value)) {
        res.status(400).json({
          error: `${check.label} must be entered in English only.`,
        });
        return;
      }
    }

    const banglaNameChecks: Array<{ label: string; value?: string }> = [
      { label: 'Full Name (Bangla)', value: nameBn },
      { label: "Father's Name (Bangla)", value: fatherNameBn },
      { label: "Mother's Name (Bangla)", value: motherNameBn },
      { label: 'Spouse Name (Bangla)', value: spouseNameBn },
    ];
    for (const check of banglaNameChecks) {
      if (check.value && !isValidBanglaName(check.value)) {
        res.status(400).json({
          error: `${check.label} must be entered in Bangla script.`,
        });
        return;
      }
    }

    const hasNominees = req.body?.nominees !== undefined;
    let validatedNominees: UserRegistrationDetails['nominees'] | undefined;
    if (hasNominees) {
      const hasAnyNomineeIdentityFields =
        Array.isArray(req.body.nominees) &&
        req.body.nominees.some(
          (n: Record<string, unknown>) =>
            Boolean(n?.identityDocType || n?.identityFrontUrl || n?.identityBackUrl)
        );
      const nomineeValidation = validateAndNormalizeNominees(req.body.nominees, {
        requireIdentityDocs: hasAnyNomineeIdentityFields,
        maxCount: 1,
      });
      if ('error' in nomineeValidation) {
        res.status(400).json({ error: nomineeValidation.error });
        return;
      }
      validatedNominees = nomineeValidation.nominees;
    }

    // All non-admin member & manager credential updates (everything except password) require Admin approval
    if (viewer.role !== 'admin') {
      let createdReq!: ProfileChangeRequest;
      let currentProfileUser: (ReturnType<typeof sanitizeUser> & {
        registrationDetails?: UserRegistrationDetails;
      }) | null = null;
      const supersededPendingUrls: string[] = [];

      const nextPendingState = await updateDatabaseState((draft) => {
        const target = draft.users.find((u) => u.id === viewer.id);
        if (!target) return draft;

        if (email && email !== target.email.toLowerCase()) {
          const duplicate = draft.users.some(
            (u) => u.id !== target.id && u.email.toLowerCase() === email
          );
          if (duplicate) {
            throw new Error('EMAIL_IN_USE');
          }
        }

        let regDetails: UserRegistrationDetails | undefined;
        if (target.encryptedRegistrationDetails) {
          try {
            regDetails = decryptSensitiveObject<UserRegistrationDetails>(
              target.encryptedRegistrationDetails
            );
          } catch {
            regDetails = undefined;
          }
        }

        const normStr = (v: unknown) => String(v || '').trim();
        const requestedChanges: ProfileChangePayload = {};

        if (name !== undefined && name !== target.name) {
          requestedChanges.name = name;
        }
        if (hasNameBn && normStr(nameBn) !== normStr(regDetails?.nameBn)) {
          requestedChanges.nameBn = nameBn;
        }
        if (email && email !== target.email.toLowerCase()) {
          requestedChanges.email = email;
        }
        if (hasSecondaryEmail && normStr(secondaryEmail) !== normStr(regDetails?.secondaryEmail)) {
          requestedChanges.secondaryEmail = secondaryEmail || '';
        }
        if (mobile !== normStr(regDetails?.mobile)) {
          requestedChanges.mobile = mobile;
        }
        if (hasFatherName && normStr(fatherName) !== normStr(regDetails?.fatherName)) {
          requestedChanges.fatherName = fatherName;
        }
        if (hasFatherNameBn && normStr(fatherNameBn) !== normStr(regDetails?.fatherNameBn)) {
          requestedChanges.fatherNameBn = fatherNameBn;
        }
        if (hasMotherName && normStr(motherName) !== normStr(regDetails?.motherName)) {
          requestedChanges.motherName = motherName;
        }
        if (hasMotherNameBn && normStr(motherNameBn) !== normStr(regDetails?.motherNameBn)) {
          requestedChanges.motherNameBn = motherNameBn;
        }
        if (gender && gender !== regDetails?.gender) {
          requestedChanges.gender = gender;
        }
        if (maritalStatus && maritalStatus !== regDetails?.maritalStatus) {
          requestedChanges.maritalStatus = maritalStatus;
        }
        if (
          (hasSpouseName || maritalStatus === 'single') &&
          normStr(spouseName) !== normStr(regDetails?.spouseName)
        ) {
          requestedChanges.spouseName = spouseName ?? '';
        }
        if (
          (hasSpouseNameBn || maritalStatus === 'single') &&
          normStr(spouseNameBn) !== normStr(regDetails?.spouseNameBn)
        ) {
          requestedChanges.spouseNameBn = spouseNameBn ?? '';
        }
        if (hasDateOfBirth && normStr(dateOfBirth) !== normStr(regDetails?.dateOfBirth)) {
          requestedChanges.dateOfBirth = dateOfBirth;
        }
        if (hasNid && normStr(nid) !== normStr(regDetails?.nid)) {
          requestedChanges.nid = nid;
        }
        if (
          hasReference &&
          normStr(referenceMemberName) !== normStr(regDetails?.referenceMemberName)
        ) {
          requestedChanges.referenceMemberName = referenceMemberName;
        }
        if (occupation !== undefined && normStr(occupation) !== normStr(regDetails?.occupation)) {
          requestedChanges.occupation = occupation;
        }
        if (
          companyOrganization !== undefined &&
          normStr(companyOrganization) !== normStr(regDetails?.companyOrganization)
        ) {
          requestedChanges.companyOrganization = companyOrganization;
        }

        const prevPresentAddrJson = JSON.stringify(regDetails?.presentAddressDetails || null);
        const nextPresentAddrJson = JSON.stringify(presentAddressDetails || null);
        if (
          presentAddress !== normStr(regDetails?.presentAddress) ||
          (presentAddressDetails && prevPresentAddrJson !== nextPresentAddrJson)
        ) {
          requestedChanges.presentAddress = presentAddress;
          if (presentAddressDetails) {
            requestedChanges.presentAddressDetails = presentAddressDetails;
          }
        }

        const prevPermAddrJson = JSON.stringify(regDetails?.permanentAddressDetails || null);
        const nextPermAddrJson = JSON.stringify(permanentAddressDetails || null);
        if (
          permanentAddress !== normStr(regDetails?.permanentAddress) ||
          (permanentAddressDetails && prevPermAddrJson !== nextPermAddrJson)
        ) {
          requestedChanges.permanentAddress = permanentAddress;
          if (permanentAddressDetails) {
            requestedChanges.permanentAddressDetails = permanentAddressDetails;
          }
        }

        if (hasSocialMedia) {
          const prevSocial = {
            whatsapp: normStr(regDetails?.socialMedia?.whatsapp),
            facebook: normStr(regDetails?.socialMedia?.facebook),
            linkedin: normStr(regDetails?.socialMedia?.linkedin),
          };
          const nextSocial = {
            whatsapp: normStr(socialMedia?.whatsapp),
            facebook: normStr(socialMedia?.facebook),
            linkedin: normStr(socialMedia?.linkedin),
          };
          if (JSON.stringify(prevSocial) !== JSON.stringify(nextSocial)) {
            requestedChanges.socialMedia = socialMedia || {};
          }
        }

        if (hasPrimaryBankInfo) {
          const prevBank = {
            bankName: normStr(regDetails?.primaryBankInfo?.bankName),
            branchName: normStr(regDetails?.primaryBankInfo?.branchName),
            accountName: normStr(regDetails?.primaryBankInfo?.accountName),
            accountNo: normStr(regDetails?.primaryBankInfo?.accountNo),
          };
          const nextBank = {
            bankName: normStr(primaryBankInfo?.bankName),
            branchName: normStr(primaryBankInfo?.branchName),
            accountName: normStr(primaryBankInfo?.accountName),
            accountNo: normStr(primaryBankInfo?.accountNo),
          };
          if (JSON.stringify(prevBank) !== JSON.stringify(nextBank)) {
            requestedChanges.primaryBankInfo = primaryBankInfo || {
              bankName: '',
              branchName: '',
              accountName: '',
              accountNo: '',
            };
          }
        }

        if (
          hasPhotoUrl &&
          normStr(photoUrl) !== normStr(regDetails?.photoUrl || target.photoUrl) &&
          (normStr(photoUrl) !== '' || (gender ?? regDetails?.gender) === 'female')
        ) {
          requestedChanges.photoUrl = photoUrl || '';
        }

        if (hasNidFrontUrl && normStr(nidFrontUrl) !== normStr(regDetails?.nidFrontUrl)) {
          requestedChanges.nidFrontUrl = nidFrontUrl || '';
        }

        if (hasNidBackUrl && normStr(nidBackUrl) !== normStr(regDetails?.nidBackUrl)) {
          requestedChanges.nidBackUrl = nidBackUrl || '';
        }

        if (
          hasSignatureUrl &&
          normStr(signatureUrl) !== normStr(regDetails?.signatureUrl)
        ) {
          requestedChanges.signatureUrl = signatureUrl;
        }

        if (hasNominees && validatedNominees) {
          const prevNomJson = JSON.stringify(regDetails?.nominees || []);
          const nextNomJson = JSON.stringify(validatedNominees);
          if (prevNomJson !== nextNomJson) {
            requestedChanges.nominees = validatedNominees;
          }
        }

        if (Object.keys(requestedChanges).length === 0) {
          throw new Error('NO_CHANGES');
        }

        draft.profileChangeRequests = Array.isArray(draft.profileChangeRequests)
          ? draft.profileChangeRequests
          : [];

        // Replace any older pending request from the same user so queue stays tidy
        for (const oldReq of draft.profileChangeRequests) {
          if (oldReq.userId === target.id && oldReq.status === 'pending') {
            supersededPendingUrls.push(...collectProfileChangeMediaUrls(oldReq.requestedChanges));
          }
        }
        draft.profileChangeRequests = draft.profileChangeRequests.filter(
          (r) => !(r.userId === target.id && r.status === 'pending')
        );

        createdReq = {
          id: `profreq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          userId: target.id,
          memberName: target.name,
          memberCode: target.memberCode,
          memberRole: target.role,
          requestedChanges,
          previousValues: extractPreviousProfileValues(requestedChanges, target, regDetails),
          status: 'pending',
          requestedAt: new Date().toISOString(),
        };
        draft.profileChangeRequests.unshift(createdReq);

        const approvers = draft.users.filter(
          (u) => u.status === 'active' && u.id !== target.id && userHasRole(u, 'admin')
        );
        approvers.forEach((adminUser) => {
          queueEmailNotification(draft, {
            type: 'profile_update_requested',
            recipientEmail: adminUser.email,
            recipientName: adminUser.name,
            recipientUserId: adminUser.id,
            subject: `Member Credential Update Approval Needed: ${target.name} (${target.memberCode})`,
            body: `${target.name} (${target.memberCode}) requested updates to their member credentials (${Object.keys(requestedChanges).join(', ')}). Please approve or decline in Member Registry / Admin Desk.`,
            relatedId: createdReq.id,
          });
        });

        const sanitized = sanitizeUserWithSessionRoles(draft, target, {
          activeBaseRole: viewer.role,
          activeSessionRole: viewer.activeSessionRole,
          sessionRoleLocked: viewer.sessionRoleLocked,
        });
        currentProfileUser = { ...sanitized, registrationDetails: regDetails };

        appendAuditLog(draft, {
          actor: sanitized,
          action: 'MEMBER_PROFILE_CHANGE_REQUESTED',
          resourceType: 'auth',
          resourceId: createdReq.id,
          summary: `${target.name} (${target.memberCode}) submitted member credential update request for Administrator approval`,
          payload: { requestId: createdReq.id, fields: Object.keys(requestedChanges) },
        });
        return draft;
      });

      if (!currentProfileUser) {
        res.status(404).json({ error: 'Member profile not found.' });
        return;
      }

      if (supersededPendingUrls.length > 0) {
        void cleanupOrphanedMediaAssets(
          supersededPendingUrls.map((url) => ({ url })),
          nextPendingState
        );
      }

      broadcastRealtimeEvent('profile:updated', { requestId: createdReq.id });
      broadcastRealtimeEvent('notification:created', { type: 'profile_update_requested' });
      res.status(202).json({
        pendingApproval: true,
        user: currentProfileUser,
        request: createdReq,
        message: 'Credential update request submitted for Administrator approval.',
      });
      return;
    }

    let updatedPublicUser: (ReturnType<typeof sanitizeUser> & {
      registrationDetails?: UserRegistrationDetails;
    }) | null = null;
    let rotatedSessionToken: string | undefined;
    const replacedAdminUrls: string[] = [];

    const nextDirectState = await updateDatabaseState((draft) => {
      const target = draft.users.find((u) => u.id === viewer.id);
      if (!target) return draft;

      const prevTopPhoto = target.photoUrl;
      let emailChanged = false;

      if (email && email !== target.email.toLowerCase()) {
        const duplicate = draft.users.some(
          (u) => u.id !== target.id && u.email.toLowerCase() === email
        );
        if (duplicate) {
          throw new Error('EMAIL_IN_USE');
        }
        target.email = email;
        target.tokenVersion = (target.tokenVersion ?? 0) + 1;
        emailChanged = true;
      }

      if (name) {
        target.name = name;
      }

      target.phoneMasked = maskReference(mobile);
      if (photoUrl) {
        target.photoUrl = photoUrl;
      }

      let existingDetails: UserRegistrationDetails = {
        dateOfBirth: '',
        referenceMemberName: 'Jiran Administrator',
        mobile,
        occupation: occupation || '',
        companyOrganization: companyOrganization || '',
        nid: '',
        presentAddress,
        permanentAddress,
        photoUrl: target.photoUrl || '',
      };

      if (target.encryptedRegistrationDetails) {
        try {
          existingDetails = decryptSensitiveObject<UserRegistrationDetails>(
            target.encryptedRegistrationDetails
          );
        } catch {
          // fallback to baseline object if decryption fails
        }
      }
      replacedAdminUrls.push(...collectRegistrationMediaUrls(existingDetails, prevTopPhoto));

      if (hasPhotoUrl && !photoUrl && (gender ?? existingDetails.gender) === 'female') {
        target.photoUrl = undefined;
      }

      const nextMaritalStatus = maritalStatus ?? existingDetails.maritalStatus;
      const nextDetails: UserRegistrationDetails = {
        ...existingDetails,
        nameBn: hasNameBn ? nameBn || undefined : existingDetails.nameBn,
        fatherName: hasFatherName ? fatherName || existingDetails.fatherName : existingDetails.fatherName,
        fatherNameBn: hasFatherNameBn ? fatherNameBn || undefined : existingDetails.fatherNameBn,
        motherName: hasMotherName ? motherName || existingDetails.motherName : existingDetails.motherName,
        motherNameBn: hasMotherNameBn ? motherNameBn || undefined : existingDetails.motherNameBn,
        gender: gender ?? existingDetails.gender,
        maritalStatus: nextMaritalStatus,
        spouseName:
          nextMaritalStatus === 'single'
            ? undefined
            : hasSpouseName
              ? spouseName || undefined
              : existingDetails.spouseName,
        spouseNameBn:
          nextMaritalStatus === 'single'
            ? undefined
            : hasSpouseNameBn
              ? spouseNameBn || undefined
              : existingDetails.spouseNameBn,
        dateOfBirth: hasDateOfBirth ? dateOfBirth || existingDetails.dateOfBirth : existingDetails.dateOfBirth,
        referenceMemberName: hasReference
          ? referenceMemberName || existingDetails.referenceMemberName
          : existingDetails.referenceMemberName,
        secondaryEmail: hasSecondaryEmail
          ? secondaryEmail || undefined
          : existingDetails.secondaryEmail,
        mobile,
        occupation: occupation !== undefined ? occupation : existingDetails.occupation,
        companyOrganization:
          companyOrganization !== undefined
            ? companyOrganization
            : existingDetails.companyOrganization,
        nid: hasNid ? nid || existingDetails.nid : existingDetails.nid,
        presentAddress,
        permanentAddress,
        presentAddressDetails: presentAddressDetails ?? existingDetails.presentAddressDetails,
        permanentAddressDetails: permanentAddressDetails ?? existingDetails.permanentAddressDetails,
        socialMedia: hasSocialMedia ? socialMedia : existingDetails.socialMedia,
        primaryBankInfo: hasPrimaryBankInfo ? primaryBankInfo : existingDetails.primaryBankInfo,
        photoUrl:
          (gender ?? existingDetails.gender) === 'female' && hasPhotoUrl && !photoUrl
            ? ''
            : photoUrl || existingDetails.photoUrl,
        nidFrontUrl: hasNidFrontUrl ? nidFrontUrl || undefined : existingDetails.nidFrontUrl,
        nidBackUrl: hasNidBackUrl ? nidBackUrl || undefined : existingDetails.nidBackUrl,
        signatureUrl: hasSignatureUrl ? signatureUrl || undefined : existingDetails.signatureUrl,
        nominees: hasNominees && validatedNominees ? validatedNominees : existingDetails.nominees,
      };

      target.encryptedRegistrationDetails = encryptSensitiveObject(nextDetails);

      const sanitized = sanitizeUserWithSessionRoles(draft, target, {
        activeBaseRole: viewer.role,
        activeSessionRole: viewer.activeSessionRole,
        sessionRoleLocked: viewer.sessionRoleLocked,
      });
      if (emailChanged) {
        rotatedSessionToken = signAuthToken(
          target,
          viewer.role,
          viewer.sessionRoleLocked ? viewer.activeSessionRole : undefined
        );
      }
      updatedPublicUser = {
        ...sanitized,
        registrationDetails: nextDetails,
      };

      appendAuditLog(draft, {
        actor: sanitized,
        action: 'MEMBER_PROFILE_UPDATED',
        resourceType: 'auth',
        resourceId: target.id,
        summary: `${target.name} (${target.memberCode}) updated encrypted member credentials`,
        payload: {
          userId: target.id,
          email: target.email,
          phoneMasked: target.phoneMasked,
        },
      });

      return draft;
    });

    if (!updatedPublicUser) {
      res.status(404).json({ error: 'Member profile not found.' });
      return;
    }

    if (replacedAdminUrls.length > 0) {
      void cleanupOrphanedMediaAssets(
        replacedAdminUrls.map((url) => ({ url })),
        nextDirectState
      );
    }

    if (rotatedSessionToken) {
      setAuthCookie(req, res, rotatedSessionToken);
    }

    broadcastRealtimeEvent('members:updated', { userId: viewer.id });
    broadcastRealtimeEvent('audit:updated', {
      action: 'MEMBER_PROFILE_UPDATED',
      resourceType: 'auth',
      resourceId: viewer.id,
    });
    res.json({
      pendingApproval: false,
      user: updatedPublicUser,
      ...(rotatedSessionToken ? { sessionToken: rotatedSessionToken } : {}),
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'EMAIL_IN_USE') {
      res.status(409).json({ error: 'Another member account already uses that email address.' });
      return;
    }
    if (err instanceof Error && err.message === 'NO_CHANGES') {
      res.status(400).json({ error: 'No changes detected compared to your saved credentials.' });
      return;
    }
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Failed to update member profile.' });
  }
});

apiRouter.patch(
  '/profile/change-requests/:id/review',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const decision =
        req.body?.decision === 'approved'
          ? 'approved'
          : req.body?.decision === 'rejected'
            ? 'rejected'
            : null;
      const reviewNote = String(req.body?.reviewNote || '').trim();

      if (!decision) {
        res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
        return;
      }
      if (decision === 'rejected' && !reviewNote) {
        res.status(400).json({ error: 'Provide a note explaining why the profile update was declined.' });
        return;
      }

      let reviewedReq: ProfileChangeRequest | null = null;
      const orphanCandidateUrls: string[] = [];
      const nextReviewState = await updateDatabaseState((draft) => {
        draft.profileChangeRequests = Array.isArray(draft.profileChangeRequests)
          ? draft.profileChangeRequests
          : [];
        const targetReq = draft.profileChangeRequests.find((r) => r.id === id);
        if (!targetReq) return draft;
        if (targetReq.status !== 'pending') {
          throw new Error('ALREADY_REVIEWED');
        }

        const member = draft.users.find((u) => u.id === targetReq.userId);
        if (!member) {
          throw new Error('USER_NOT_FOUND');
        }

        const reviewedAt = new Date().toISOString();
        targetReq.status = decision;
        targetReq.reviewedBy = viewer.id;
        targetReq.reviewerName = viewer.name;
        targetReq.reviewedAt = reviewedAt;
        targetReq.reviewNote = reviewNote || undefined;

        if (decision === 'rejected') {
          orphanCandidateUrls.push(...collectProfileChangeMediaUrls(targetReq.requestedChanges));
        }

        if (decision === 'approved') {
          const prevMemberPhoto = member.photoUrl;
          const ch = targetReq.requestedChanges;
          if (ch.email && ch.email !== member.email.toLowerCase()) {
            const duplicate = draft.users.some(
              (u) => u.id !== member.id && u.email.toLowerCase() === ch.email
            );
            if (duplicate) {
              throw new Error('EMAIL_IN_USE');
            }
            member.email = ch.email;
            member.tokenVersion = (member.tokenVersion ?? 0) + 1;
          }
          if (ch.name) {
            member.name = ch.name;
          }
          if (ch.mobile) {
            member.phoneMasked = maskReference(ch.mobile);
          }
          if (ch.photoUrl) {
            member.photoUrl = ch.photoUrl;
          }

          let existingDetails: UserRegistrationDetails = {
            dateOfBirth: '',
            referenceMemberName: 'Jiran Administrator',
            mobile: ch.mobile || '',
            occupation: ch.occupation || '',
            companyOrganization: ch.companyOrganization || '',
            nid: '',
            presentAddress: ch.presentAddress || '',
            permanentAddress: ch.permanentAddress || '',
            photoUrl: member.photoUrl || '',
          };
          if (member.encryptedRegistrationDetails) {
            try {
              existingDetails = decryptSensitiveObject<UserRegistrationDetails>(
                member.encryptedRegistrationDetails
              );
            } catch {
              // ignore
            }
          }
          orphanCandidateUrls.push(
            ...collectRegistrationMediaUrls(existingDetails, prevMemberPhoto)
          );

          if (ch.photoUrl === '' && (ch.gender ?? existingDetails.gender) === 'female') {
            member.photoUrl = undefined;
          }

          if (!targetReq.previousValues) {
            targetReq.previousValues = extractPreviousProfileValues(
              targetReq.requestedChanges,
              member,
              existingDetails
            );
          }

          const nextMaritalStatus = ch.maritalStatus ?? existingDetails.maritalStatus;
          const nextSocial =
            ch.socialMedia !== undefined
              ? ch.socialMedia.whatsapp || ch.socialMedia.facebook || ch.socialMedia.linkedin
                ? ch.socialMedia
                : undefined
              : existingDetails.socialMedia;
          const nextBank =
            ch.primaryBankInfo !== undefined
              ? ch.primaryBankInfo.bankName ||
                ch.primaryBankInfo.branchName ||
                ch.primaryBankInfo.accountName ||
                ch.primaryBankInfo.accountNo
                ? ch.primaryBankInfo
                : undefined
              : existingDetails.primaryBankInfo;

          const nextDetails: UserRegistrationDetails = {
            ...existingDetails,
            nameBn: ch.nameBn !== undefined ? ch.nameBn || undefined : existingDetails.nameBn,
            fatherName:
              ch.fatherName !== undefined
                ? ch.fatherName || existingDetails.fatherName
                : existingDetails.fatherName,
            fatherNameBn:
              ch.fatherNameBn !== undefined
                ? ch.fatherNameBn || undefined
                : existingDetails.fatherNameBn,
            motherName:
              ch.motherName !== undefined
                ? ch.motherName || existingDetails.motherName
                : existingDetails.motherName,
            motherNameBn:
              ch.motherNameBn !== undefined
                ? ch.motherNameBn || undefined
                : existingDetails.motherNameBn,
            gender: ch.gender ?? existingDetails.gender,
            maritalStatus: nextMaritalStatus,
            spouseName:
              nextMaritalStatus === 'single'
                ? undefined
                : ch.spouseName !== undefined
                  ? ch.spouseName || undefined
                  : existingDetails.spouseName,
            spouseNameBn:
              nextMaritalStatus === 'single'
                ? undefined
                : ch.spouseNameBn !== undefined
                  ? ch.spouseNameBn || undefined
                  : existingDetails.spouseNameBn,
            dateOfBirth:
              ch.dateOfBirth !== undefined
                ? ch.dateOfBirth || existingDetails.dateOfBirth
                : existingDetails.dateOfBirth,
            referenceMemberName:
              ch.referenceMemberName !== undefined
                ? ch.referenceMemberName || existingDetails.referenceMemberName
                : existingDetails.referenceMemberName,
            secondaryEmail:
              ch.secondaryEmail !== undefined
                ? ch.secondaryEmail || undefined
                : existingDetails.secondaryEmail,
            mobile: ch.mobile ?? existingDetails.mobile,
            occupation: ch.occupation !== undefined ? ch.occupation : existingDetails.occupation,
            companyOrganization:
              ch.companyOrganization !== undefined
                ? ch.companyOrganization
                : existingDetails.companyOrganization,
            nid: ch.nid !== undefined ? ch.nid || existingDetails.nid : existingDetails.nid,
            presentAddress: ch.presentAddress ?? existingDetails.presentAddress,
            permanentAddress: ch.permanentAddress ?? existingDetails.permanentAddress,
            presentAddressDetails:
              ch.presentAddressDetails ?? existingDetails.presentAddressDetails,
            permanentAddressDetails:
              ch.permanentAddressDetails ?? existingDetails.permanentAddressDetails,
            socialMedia: nextSocial,
            primaryBankInfo: nextBank,
            photoUrl:
              ch.photoUrl !== undefined ? ch.photoUrl : existingDetails.photoUrl,
            nidFrontUrl:
              ch.nidFrontUrl !== undefined
                ? ch.nidFrontUrl || undefined
                : existingDetails.nidFrontUrl,
            nidBackUrl:
              ch.nidBackUrl !== undefined
                ? ch.nidBackUrl || undefined
                : existingDetails.nidBackUrl,
            signatureUrl:
              ch.signatureUrl !== undefined
                ? ch.signatureUrl || undefined
                : existingDetails.signatureUrl,
            nominees: ch.nominees !== undefined ? ch.nominees : existingDetails.nominees,
          };
          member.encryptedRegistrationDetails = encryptSensitiveObject(nextDetails);
        }

        reviewedReq = targetReq;

        queueEmailNotification(draft, {
          type: 'profile_update_reviewed',
          recipientEmail: member.email,
          recipientName: member.name,
          recipientUserId: member.id,
          subject:
            decision === 'approved'
              ? 'Member Credentials Update Approved'
              : 'Member Credentials Update Declined — Please Review Note',
          body:
            decision === 'approved'
              ? `Assalamu Alaikum ${member.name}, your requested member credential updates have been approved by Administrator ${viewer.name}.`
              : `Assalamu Alaikum ${member.name}, your member credential update request was declined by Administrator ${viewer.name}. Note: ${reviewNote}`,
          relatedId: targetReq.id,
        });

        appendAuditLog(draft, {
          actor: viewer,
          action: decision === 'approved' ? 'PROFILE_CHANGE_APPROVED' : 'PROFILE_CHANGE_REJECTED',
          resourceType: 'auth',
          resourceId: targetReq.id,
          summary: `${viewer.name} ${decision} member credential update request for ${member.name} (${member.memberCode})`,
          payload: {
            requestId: targetReq.id,
            targetUserId: member.id,
            decision,
            reviewNote: reviewNote || undefined,
          },
        });
        return draft;
      });

      if (!reviewedReq) {
        res.status(404).json({ error: 'Profile update request not found.' });
        return;
      }

      if (orphanCandidateUrls.length > 0) {
        void cleanupOrphanedMediaAssets(
          orphanCandidateUrls.map((url) => ({ url })),
          nextReviewState
        );
      }

      broadcastRealtimeEvent('profile:updated', { requestId: id, decision });
      broadcastRealtimeEvent('members:updated', { userId: (reviewedReq as ProfileChangeRequest).userId });
      broadcastRealtimeEvent('notification:created', { type: 'profile_update_reviewed' });
      res.json({ request: reviewedReq });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_REVIEWED') {
        res.status(409).json({ error: 'This profile update request has already been reviewed.' });
        return;
      }
      if (err instanceof Error && err.message === 'EMAIL_IN_USE') {
        res.status(409).json({ error: 'Requested email address is already used by another user.' });
        return;
      }
      console.error('Review profile change request error:', err);
      res.status(500).json({ error: 'Failed to review profile change request.' });
    }
  }
);

}

