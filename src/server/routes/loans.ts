import type { Router } from 'express';
import {
  getShuraRequiredSignatures,
  allocateInstallmentAmountFifo,
  appendAuditLog,
  assertStepUpTotp,
  broadcastRealtimeEvent,
  buildApplicantSignatureRecord,
  buildDashboardOverview,
  buildSignedQardHasanApplicationJson,
  canUserViewQardHasanDossier,
  computeInstallmentDueDate,
  computeQardHasanPriorityScore,
  computeRequiredApprovals,
  computeSeparatedFundPools,
  computeSha256Hash,
  computeTargetQardHasanP2pFundingSummary,
  countShuraApprovalsInRound,
  decryptSensitiveObject,
  dispatchTransactionEmails,
  encryptSensitiveObject,
  evaluateQardHasanEligibility,
  evaluateMonthlyCollectionPriorityPlan,
  extractApplicantProfileForDossier,
  generateUniqueQardHasanApplicationId,
  getDhakaCurrentYearMonth,
  getDhakaTodayYmd,
  getEffectiveMemberCommitteeAccess,
  getInstallmentPendingAmount,
  getInstallmentRemainingDueBeforeP2p,
  getMemberCommitteeAccess,
  getMemberOpenP2pAssignedByInstallment,
  hasAccountsCommitteeAccess,
  hasCentralDepositVerifierAccess,
  hasShuraCommitteeAccess,
  hydrateQardHasanForViewer,
  isSafeUploadedUrl,
  loadAndSyncOverdueState,
  loadDatabaseState,
  maskReference,
  nextQardHasanId,
  normalizeFundingBreakdown,
  normalizeUrgencyLevel,
  queueEmailNotification,
  requireAuth,
  requireGovernanceAccess,
  resolveCentralDepositReviewers,
  resolveProjectStartDate,
  round2,
  sanitizeSignedQardHasanDocumentForViewer,
  shiftYearMonth,
  updateDatabaseState,
  userHasRole,
  verifyMemberSecretCredential,
  type AccountsCommitteeDecision,
  type AccountsDisbursementRecord,
  type AuthenticatedRequest,
  type FundConfig,
  type FundSourceAllocationBreakdown,
  type FundSourceKey,
  type InstallmentItem,
  type InstallmentSubmissionEntry,
  type QardHasanRequest,
  type QardHasanUrgencyLevel,
  type QardHasanVote,
  type P2pPaymentAssignment,
  type Response,
  type SecretAuthMethod,
  type SettlementChannel,
  type ShuraCommitteeReviewEntry,
  type StoredUser,
  type TransactionEmailSummaryInput,
} from './shared.ts';

export function registerQardHasanRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 4. Qard Hasan Loans, Eligibility, Member Voting, Disbursement & Repayments
// ---------------------------------------------------------------------------

apiRouter.get('/qard-hasan/eligibility', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadAndSyncOverdueState();
    const eligibility = evaluateQardHasanEligibility(
      state,
      req.authUser!.id,
      new Date(),
      req.authUser!.role
    );
    res.json({ eligibility });
  } catch (err) {
    console.error('Eligibility check error:', err);
    res.status(500).json({ error: 'Failed to evaluate eligibility.' });
  }
});

apiRouter.get('/qard-hasan', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadAndSyncOverdueState();
    const viewer = req.authUser!;
    const access = getEffectiveMemberCommitteeAccess(state, viewer);
    const isBankHolderOnly =
      viewer.role !== 'admin' &&
      !access.isAccountsMember &&
      !access.isShuraMember &&
      (access.isBankHolderMember || access.isSmsReceiver);
    const qardHasans = state.qardHasans.map((l) => {
      const hydrated = hydrateQardHasanForViewer(l, viewer, state);
      if (!isBankHolderOnly) return hydrated;
      return {
        ...hydrated,
        installments: (hydrated.installments || []).map((inst) => {
          const centralSubs = Array.isArray(inst.partialSubmissions)
            ? inst.partialSubmissions.filter((sub) => sub.settlementChannel !== 'p2p')
            : undefined;
          if (inst.settlementChannel === 'p2p') {
            return {
              ...inst,
              repaymentChannel: undefined,
              repaymentProvider: undefined,
              maskedReference: undefined,
              receiptPhotoUrl: undefined,
              decryptedReceipt: undefined,
              encryptedReceipt: undefined,
              p2pAssignmentId: undefined,
              p2pTargetQardHasanId: undefined,
              p2pRecipientUserId: undefined,
              p2pRecipientName: undefined,
              p2pRecipientCode: undefined,
              ...(centralSubs ? { partialSubmissions: centralSubs } : {}),
            };
          }
          return centralSubs ? { ...inst, partialSubmissions: centralSubs } : inst;
        }),
      };
    });
    res.json({ qardHasans });
  } catch (err) {
    console.error('List loans error:', err);
    res.status(500).json({ error: 'Failed to load loan requests.' });
  }
});

apiRouter.post('/qard-hasan', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    if (viewer.role === 'admin') {
      res.status(403).json({
        error:
          'Administrator accounts govern cooperative policy and cannot borrow Qard Hasan.',
      });
      return;
    }
    const rawAmount = Number(req.body?.amount);
    const installmentMonths = Number(req.body?.installmentMonths);
    const purpose = String(req.body?.purpose || '').trim();
    const urgencyLevel = normalizeUrgencyLevel(req.body?.urgencyLevel);
    const emergencyContext = String(req.body?.emergencyContext || '').trim();
    const disbursementAccount = String(req.body?.disbursementAccount || '').trim();
    const channel = req.body?.channel === 'mfs' ? 'mfs' : 'bank';
    const provider = String(req.body?.provider || '').trim();
    const bankBranch =
      channel === 'bank' ? String(req.body?.bankBranch || '').trim() : '';
    const bankAccountName =
      channel === 'bank' ? String(req.body?.bankAccountName || '').trim() : '';
    const authMethodRaw = String(req.body?.authMethod || '').trim().toLowerCase();
    const authMethod: SecretAuthMethod =
      authMethodRaw === 'pin' || authMethodRaw === 'password' ? authMethodRaw : 'auto';
    const authSecret = String(
      req.body?.authSecret ?? req.body?.pin ?? req.body?.password ?? ''
    );

    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      res.status(400).json({ error: 'Loan amount must be positive.' });
      return;
    }
    const amount = Math.round(rawAmount * 100) / 100;
    if (amount < 100) {
      res.status(400).json({ error: 'Minimum Qard Hasan loan amount is 100.' });
      return;
    }
    if (
      !Number.isFinite(installmentMonths) ||
      !Number.isInteger(installmentMonths) ||
      installmentMonths < 1 ||
      installmentMonths > 60
    ) {
      res.status(400).json({
        error: 'Installment duration must be a whole number between 1 and 60 months.',
      });
      return;
    }
    if (!purpose || !disbursementAccount || !provider) {
      res.status(400).json({
        error: 'Loan purpose, payout channel provider, and payout account/number are required.',
      });
      return;
    }
    if (!authSecret.trim()) {
      res.status(400).json({
        error: 'Please enter your account password or 4-digit Mobile PIN to sign and submit.',
        code: 'AUTH_SECRET_REQUIRED',
      });
      return;
    }

    const encryptedSensitiveNotes = encryptSensitiveObject({
      emergencyContext: emergencyContext || purpose,
      disbursementAccount,
      channel,
      provider,
      ...(bankBranch ? { bankBranch } : {}),
      ...(bankAccountName ? { bankAccountName } : {}),
    });

    let createdQardHasan: QardHasanRequest | null = null;
    let shuraReviewEmails: TransactionEmailSummaryInput[] = [];
    let authFailure: { status: number; code: string; message: string } | null = null;
    let currency: FundConfig['currency'] = 'BDT';

    const latestState = await updateDatabaseState((draft) => {
      const dbUser = draft.users.find((u) => u.id === viewer.id);
      if (!dbUser || dbUser.status !== 'active') {
        throw new Error('UNVERIFIED_MEMBER');
      }

      const authCheck = verifyMemberSecretCredential(dbUser, authMethod, authSecret);
      if (!authCheck.ok && 'status' in authCheck) {
        authFailure = {
          status: authCheck.status,
          code: authCheck.code,
          message: authCheck.message,
        };
        return draft;
      }

      const eligibility = evaluateQardHasanEligibility(draft, viewer.id, new Date(), viewer.role);
      if (!eligibility.eligible) {
        const err = new Error('QARD_HASAN_INELIGIBLE') as Error & { eligibility?: typeof eligibility };
        err.eligibility = eligibility;
        throw err;
      }

      const savingsCapPct =
        typeof draft.fundConfig.qardHasanSavingsCapPct === 'number' &&
        draft.fundConfig.qardHasanSavingsCapPct > 0
          ? draft.fundConfig.qardHasanSavingsCapPct
          : 75;
      const hardCap = Math.min(draft.fundConfig.maxQardHasanAmount || 50000, 50000);
      const effectiveMaxQardHasan = eligibility.effectiveMaxQardHasanAmount ?? hardCap;
      if (amount > hardCap || amount > effectiveMaxQardHasan) {
        throw new Error(
          `AMOUNT_EXCEEDS_SAVINGS_CAP:${effectiveMaxQardHasan}:${savingsCapPct}:${hardCap}`
        );
      }

      const effectiveMaxMonths =
        eligibility.effectiveMaxInstallmentMonths ?? draft.fundConfig.maxInstallmentMonths;
      if (installmentMonths > effectiveMaxMonths) {
        throw new Error(`MONTHS_EXCEED_MAX:${effectiveMaxMonths}`);
      }

      const overview = buildDashboardOverview(draft, viewer);
      const { activeVoters, requiredApprovals } = computeRequiredApprovals(draft);
      const nowDate = new Date();
      const id = nextQardHasanId(draft.qardHasans, getDhakaCurrentYearMonth(nowDate).year);
      const applicationId = generateUniqueQardHasanApplicationId(draft.qardHasans, nowDate, {
        memberCode: dbUser.memberCode || viewer.memberCode,
        projectStartDate: resolveProjectStartDate(draft.fundConfig),
      });
      const requestedAt = nowDate.toISOString();
      currency = draft.fundConfig.currency;

      const dueDay = draft.fundConfig.monthlyDueDay ?? 10;
      const baseInstallment = Math.floor((amount / installmentMonths) * 100) / 100;
      const installments: InstallmentItem[] = Array.from({ length: installmentMonths }, (_, idx) => {
        const isLast = idx === installmentMonths - 1;
        const installmentAmount = isLast
          ? Math.round((amount - baseInstallment * (installmentMonths - 1)) * 100) / 100
          : baseInstallment;

        return {
          installmentNumber: idx + 1,
          dueDate: computeInstallmentDueDate(requestedAt, idx + 1, dueDay),
          amount: installmentAmount,
          paidAmount: 0,
          status: 'scheduled',
        };
      });

      const profileExtras = extractApplicantProfileForDossier(dbUser);
      const applicantSignature = buildApplicantSignatureRecord({
        user: dbUser,
        applicationId,
        qardHasanId: id,
        amount,
        installmentMonths,
        authMethod: authCheck.method,
        signedAt: requestedAt,
        signatureImageUrl: profileExtras.signatureUrl,
      });

      const committeeAccess = getMemberCommitteeAccess(draft, viewer.id);
      const shuraAssignedMembers = committeeAccess.shuraMembers.map((seat) => ({ ...seat }));
      const shuraRequiredSignatures = getShuraRequiredSignatures(draft.fundConfig);

      const priorityScore = computeQardHasanPriorityScore(urgencyLevel, requestedAt);

      const draftQardHasan: QardHasanRequest = {
        id,
        applicationId,
        borrowerId: viewer.id,
        borrowerName: viewer.name,
        borrowerCode: viewer.memberCode,
        amount,
        installmentMonths,
        monthlyInstallment: Math.round((amount / installmentMonths) * 100) / 100,
        purpose,
        urgencyLevel,
        priorityScore,
        encryptedSensitiveNotes,
        status: 'pending_shura_review',
        eligibilitySnapshot: eligibility,
        applicantSignature,
        shuraReviewRound: 1,
        shuraRequiredSignatures,
        shuraAssignedMembers,
        shuraReviews: [],
        shuraReviewHistory: [],
        votes: [],
        requiredApprovals,
        totalEligibleVoters: activeVoters,
        voteResultRevealed: false,
        installments,
        totalRepaid: 0,
        remainingBalance: amount,
        requestedAt,
        entryHash: computeSha256Hash({
          id,
          applicationId,
          borrowerId: viewer.id,
          amount,
          installmentMonths,
          purpose,
          signatureHash: applicantSignature.signatureHash,
        }),
      };

      draftQardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
        state: draft,
        qardHasan: draftQardHasan,
        sensitiveNotes: {
          emergencyContext: emergencyContext || purpose,
          disbursementAccount,
          channel,
          provider,
        },
        nowIso: requestedAt,
      });

      createdQardHasan = draftQardHasan;
      draft.qardHasans.unshift(createdQardHasan);

      // Route to all active Shura Committee members' dashboards, push notifications & emails
      const seenShuraIds = new Set<string>();
      const shuraRecipients = shuraAssignedMembers
        .map((seat) => draft.users.find((u) => u.id === seat.memberId && u.status === 'active'))
        .filter((u): u is StoredUser => {
          if (!u || u.id === viewer.id || seenShuraIds.has(u.id)) return false;
          seenShuraIds.add(u.id);
          return true;
        });

      const fallbackReviewers =
        shuraRecipients.length > 0
          ? shuraRecipients
          : draft.users.filter(
              (u) => u.status === 'active' && u.id !== viewer.id && userHasRole(u, 'admin')
            );

      fallbackReviewers.forEach((shuraUser) => {
        queueEmailNotification(draft, {
          type: 'qard_hasan_shura_review_requested',
          recipientEmail: shuraUser.email,
          recipientName: shuraUser.name,
          recipientUserId: shuraUser.id,
          subject: `Shura Verification Needed: ${viewer.name} (${applicationId})`,
          body: `${viewer.name} (${viewer.memberCode}) submitted a signed Qard Hasan application (${applicationId}) for ${amount} ${currency} across ${installmentMonths} months. Please review the signed JSON dossier and sign or decline with reason in Qard Hasan → Shura Committee Queue.`,
          relatedId: id,
        });
      });

      shuraReviewEmails = fallbackReviewers
        .filter((u) => Boolean(u.email))
        .map((shuraUser) => ({
          to: shuraUser.email,
          recipientName: shuraUser.name,
          fundName: draft.fundConfig.fundName,
          currency,
          eventTitle: `Shura Verification Needed: ${applicationId}`,
          transactionType: 'Qard Hasan Shura Review',
          referenceId: applicationId,
          amount,
          statusLabel: `Pending Shura Review (0/${shuraRequiredSignatures})`,
          summaryText: `${viewer.name} (${viewer.memberCode}) submitted a signed Qard Hasan application (${applicationId}) for ${amount} ${currency} across ${installmentMonths} monthly installments. Please review and sign or decline in Shura Desk.`,
          details: [
            { label: 'Application ID', value: applicationId },
            { label: 'Applicant', value: `${viewer.name} (${viewer.memberCode})` },
            { label: 'Installments', value: `${installmentMonths} months` },
            { label: 'Urgency', value: urgencyLevel.toUpperCase() },
          ],
          timestampIso: requestedAt,
        }));

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_REQUEST_CREATED',
        resourceType: 'qardHasan',
        resourceId: id,
        summary: `${viewer.name} submitted signed Qard Hasan application ${applicationId} (${amount} ${currency}, ${installmentMonths} months) via ${authCheck.method.toUpperCase()} — routed to Shura Committee (${shuraRecipients.length}/5 seats)`,
        payload: {
          qardHasanId: id,
          applicationId,
          amount,
          installmentMonths,
          authMethod: authCheck.method,
          shuraSeatCount: shuraRecipients.length,
          availableLiquidityAtSubmission: overview.treasury.availableLiquidity,
        },
      });
      return draft;
    });

    if (authFailure) {
      const failure = authFailure as { status: number; code: string; message: string };
      res.status(failure.status).json({ error: failure.message, code: failure.code });
      return;
    }

    if (!createdQardHasan) {
      res.status(500).json({ error: 'Failed to record loan application.' });
      return;
    }

    const finalCreatedQardHasan = createdQardHasan as QardHasanRequest;
    {
      const borrower = latestState.users.find((u) => u.id === viewer.id);
      if (shuraReviewEmails.length > 0) {
        dispatchTransactionEmails(shuraReviewEmails);
      }
      if (borrower?.email) {
        dispatchTransactionEmails([
          {
            to: borrower.email,
            recipientName: borrower.name,
            fundName: latestState.fundConfig.fundName,
            currency: latestState.fundConfig.currency,
            eventTitle: 'Qard Hasan Application Signed & Submitted',
            transactionType: 'Qard Hasan Loan Request',
            referenceId: finalCreatedQardHasan.applicationId || finalCreatedQardHasan.id,
            amount: finalCreatedQardHasan.amount,
            statusLabel: 'Pending Shura Committee Review (0/5 Signatures)',
            summaryText: `Your Qard Hasan request (${finalCreatedQardHasan.applicationId}) for ${finalCreatedQardHasan.installmentMonths} monthly installments of ${finalCreatedQardHasan.monthlyInstallment} ${currency} has been digitally signed and sent to all Shura Committee members.`,
            details: [
              { label: 'Application ID', value: finalCreatedQardHasan.applicationId || finalCreatedQardHasan.id },
              { label: 'Installments', value: `${finalCreatedQardHasan.installmentMonths} months` },
              { label: 'Payout Channel', value: `${channel.toUpperCase()} · ${provider}` },
            ],
            timestampIso: finalCreatedQardHasan.requestedAt,
          },
        ]);
      }
    }

    broadcastRealtimeEvent('qardHasan:created', {
      qardHasanId: finalCreatedQardHasan.id,
      applicationId: finalCreatedQardHasan.applicationId,
      borrowerId: viewer.id,
      borrowerName: viewer.name,
      borrowerCode: viewer.memberCode,
      amount,
      currency,
      status: finalCreatedQardHasan.status,
      purpose,
    });
    broadcastRealtimeEvent('notification:created', {
      type: 'qard_hasan_shura_review_requested',
      qardHasanId: finalCreatedQardHasan.id,
    });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_REQUEST_CREATED',
      resourceType: 'qardHasan',
      resourceId: finalCreatedQardHasan.id,
    });

    res.status(201).json({ qardHasan: hydrateQardHasanForViewer(finalCreatedQardHasan, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'UNVERIFIED_MEMBER') {
        res.status(403).json({
          error: 'Only verified active members can submit a Qard Hasan loan request.',
        });
        return;
      }
      if (err.message === 'QARD_HASAN_INELIGIBLE') {
        const eligibility = (
          err as Error & { eligibility?: ReturnType<typeof evaluateQardHasanEligibility> }
        ).eligibility;
        res.status(400).json({
          error:
            eligibility?.reasons[0] || 'Member is not eligible for a Qard Hasan loan right now.',
          eligibility,
        });
        return;
      }
      if (err.message.startsWith('AMOUNT_EXCEEDS_MAX:')) {
        const cap = err.message.split(':')[1];
        res.status(400).json({ error: `Requested amount exceeds cooperative cap of ${cap}.` });
        return;
      }
      if (err.message.startsWith('AMOUNT_EXCEEDS_SAVINGS_CAP:')) {
        const [, cap, pct, hardCap] = err.message.split(':');
        res.status(400).json({
          error: `Requested amount cannot exceed ${cap} (the lower of ${pct}% of your own savings or ${hardCap || 50000}).`,
        });
        return;
      }
      if (err.message.startsWith('MONTHS_EXCEED_MAX:')) {
        const maxM = err.message.split(':')[1];
        res.status(400).json({ error: `Installment schedule cannot exceed ${maxM} months.` });
        return;
      }
    }
    console.error('Create loan error:', err);
    res.status(500).json({ error: 'Failed to submit loan request.' });
  }
});

/** Shura Committee review (5-of-5 signatures advance to Accounts Committee; any decline returns to applicant with mandatory reason). */
apiRouter.post('/qard-hasan/:id/shura-review', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    const decisionRaw = String(req.body?.decision || '').trim().toLowerCase();
    const decision: 'approve' | 'decline' | null =
      decisionRaw === 'approve' ? 'approve' : decisionRaw === 'decline' ? 'decline' : null;
    const reason = String(req.body?.reason ?? req.body?.note ?? '').trim();

    if (!decision) {
      res.status(400).json({ error: 'Decision must be "approve" or "decline".' });
      return;
    }
    if (decision === 'decline' && reason.length < 3) {
      res.status(400).json({
        error: 'A clear reason or message is mandatory when declining a Qard Hasan application.',
      });
      return;
    }

    let updatedQardHasan: QardHasanRequest | null = null;
    let reachedAllSignatures = false;

    const latestState = await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) return draft;

      if (viewer.role === 'admin') {
        throw new Error('ADMIN_CANNOT_SHURA_SIGN');
      }
      const access = getEffectiveMemberCommitteeAccess(draft, viewer);
      if (!access.isShuraMember) {
        throw new Error('NOT_SHURA_MEMBER');
      }
      if (qardHasan.borrowerId === viewer.id) {
        throw new Error('CANNOT_SELF_REVIEW');
      }
      if (qardHasan.status !== 'pending_shura_review') {
        throw new Error('NOT_PENDING_SHURA_REVIEW');
      }

      const round = qardHasan.shuraReviewRound || 1;
      qardHasan.shuraReviews = Array.isArray(qardHasan.shuraReviews) ? qardHasan.shuraReviews : [];
      qardHasan.shuraReviewHistory = Array.isArray(qardHasan.shuraReviewHistory)
        ? qardHasan.shuraReviewHistory
        : [];

      const alreadyReviewedInRound = qardHasan.shuraReviews.some(
        (r) => r.memberId === viewer.id && r.round === round
      );
      if (alreadyReviewedInRound) {
        throw new Error('ALREADY_REVIEWED_SHURA_ROUND');
      }

      const reviewedAt = new Date().toISOString();
      const seat = access.shuraMembers.find((m) => m.memberId === viewer.id);
      const entry: ShuraCommitteeReviewEntry = {
        memberId: viewer.id,
        memberName: viewer.name,
        memberCode: viewer.memberCode,
        photoUrl: seat?.photoUrl,
        decision,
        ...(reason ? { reason } : {}),
        reviewedAt,
        round,
        signatureHash: computeSha256Hash({
          kind: 'shura_review',
          qardHasanId: qardHasan.id,
          applicationId: qardHasan.applicationId || qardHasan.id,
          round,
          memberId: viewer.id,
          decision,
          reason: reason || undefined,
          reviewedAt,
        }),
      };

      qardHasan.shuraReviews.push(entry);
      qardHasan.shuraReviewHistory.push(entry);

      const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
      const appId = qardHasan.applicationId || qardHasan.id;
      const currency = draft.fundConfig.currency;

      if (decision === 'decline') {
        qardHasan.status = 'shura_declined';
        qardHasan.shuraDeclineSummary = {
          declinedById: viewer.id,
          declinedByName: viewer.name,
          declinedByCode: viewer.memberCode,
          reason,
          declinedAt: reviewedAt,
          round,
        };
        qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
          state: draft,
          qardHasan,
          nowIso: reviewedAt,
        });

        if (borrower) {
          queueEmailNotification(draft, {
            type: 'qard_hasan_shura_declined',
            recipientEmail: borrower.email,
            recipientName: borrower.name,
            recipientUserId: borrower.id,
            subject: `Shura Committee Declined Application (${appId})`,
            body: `Assalamu Alaikum ${borrower.name}, your Qard Hasan application (${appId}) was declined by the Shura Committee with reason: "${reason}". It has NOT been forwarded to the Accounts Committee. From your Qard Hasan dashboard you may either Acknowledge & Dismiss it, or Appeal / Resend it for reconsideration.`,
            relatedId: qardHasan.id,
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: 'QARD_HASAN_SHURA_DECLINED',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `A Shura Committee member declined Qard Hasan application ${appId} (Round ${round}) and returned it to ${qardHasan.borrowerName}: "${reason}"`,
          payload: {
            qardHasanId: qardHasan.id,
            applicationId: appId,
            round,
            reason,
          },
        });
      } else {
        const configuredShuraSeats = getShuraRequiredSignatures(draft.fundConfig);
        const requiredSignatures = Math.max(
          1,
          qardHasan.shuraRequiredSignatures || configuredShuraSeats
        );
        qardHasan.shuraRequiredSignatures = requiredSignatures;
        const { approveCount, hasDecline } = countShuraApprovalsInRound(qardHasan);

        if (
          access.shuraMembers.length >= requiredSignatures &&
          approveCount >= requiredSignatures &&
          !hasDecline
        ) {
          reachedAllSignatures = true;

          // Push notification BEFORE forwarding to Accounts Committee
          if (borrower) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_shura_all_signed',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `All ${approveCount} Shura Signatures Verified (${appId})`,
              body: `Assalamu Alaikum ${borrower.name}, all ${approveCount} Shura Committee members have signed your Qard Hasan application (${appId}). Preparing transfer to the Accounts Committee.`,
              relatedId: qardHasan.id,
            });
          }

          qardHasan.status = 'approved_pending_disbursement';
          qardHasan.approvedAt = reviewedAt;
          qardHasan.shuraCompletedAt = reviewedAt;
          qardHasan.shuraDeclineSummary = undefined;
          qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
            state: draft,
            qardHasan,
            nowIso: reviewedAt,
          });

          // Push notification AFTER forwarding to Accounts Committee
          if (borrower) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_accounts_handover',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Forwarded to Accounts Committee (${appId})`,
              body: `Assalamu Alaikum ${borrower.name}, your signed Qard Hasan application (${appId}) for ${qardHasan.amount} ${currency} has now been forwarded to the Accounts Committee for Bank/MFS disbursement.`,
              relatedId: qardHasan.id,
            });
          }

          // Notify all Accounts Committee members
          const accountsUsers = access.accountsMembers
            .map((seatItem) =>
              draft.users.find((u) => u.id === seatItem.memberId && u.status === 'active')
            )
            .filter((u): u is StoredUser => Boolean(u));
          const fallbackDisbursers =
            accountsUsers.length > 0
              ? accountsUsers
              : draft.users.filter((u) => u.status === 'active' && userHasRole(u, 'admin'));

          fallbackDisbursers.forEach((accUser) => {
            queueEmailNotification(draft, {
              type: 'qard_hasan_accounts_handover',
              recipientEmail: accUser.email,
              recipientName: accUser.name,
              recipientUserId: accUser.id,
              subject: `Accounts Disbursement Required: ${qardHasan.borrowerName} (${appId})`,
              body: `All ${approveCount} Shura Committee members signed ${qardHasan.borrowerName}'s Qard Hasan application (${appId}) for ${qardHasan.amount} ${currency}. Please disburse via Bank or MFS in Qard Hasan → Accounts Committee Disbursement.`,
              relatedId: qardHasan.id,
            });
          });

          appendAuditLog(draft, {
            actor: viewer,
            action: 'QARD_HASAN_SHURA_APPROVED_HANDOVER',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `Shura member ${viewer.name} added signature #${approveCount}/${requiredSignatures} on ${appId} — forwarded to Accounts Committee`,
            payload: {
              qardHasanId: qardHasan.id,
              applicationId: appId,
              round,
              approveCount,
              requiredSignatures,
            },
          });
        } else {
          qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
            state: draft,
            qardHasan,
            nowIso: reviewedAt,
          });
          appendAuditLog(draft, {
            actor: viewer,
            action: 'QARD_HASAN_SHURA_SIGNED',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `A confidential Shura Committee signature was recorded on Qard Hasan application ${appId} (${approveCount}/${requiredSignatures})`,
            payload: {
              qardHasanId: qardHasan.id,
              applicationId: appId,
              round,
              approveCount,
              requiredSignatures,
            },
          });
        }
      }

      updatedQardHasan = qardHasan;
      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan application not found.' });
      return;
    }

    const finalQardHasan = updatedQardHasan as QardHasanRequest;
    if (decision === 'decline') {
      const borrower = latestState.users.find((u) => u.id === finalQardHasan.borrowerId);
      const appId = finalQardHasan.applicationId || finalQardHasan.id;
      if (borrower?.email) {
        dispatchTransactionEmails([
          {
            to: borrower.email,
            recipientName: borrower.name,
            fundName: latestState.fundConfig.fundName,
            currency: latestState.fundConfig.currency,
            eventTitle: 'Qard Hasan Application Declined by Shura Committee',
            transactionType: 'Qard Hasan Shura Decision',
            referenceId: appId,
            amount: finalQardHasan.amount,
            statusLabel: 'Declined — Action Required',
            summaryText: `Your Qard Hasan application (${appId}) has been declined by the Shura Committee. Reviewer identity is strictly confidential. Reason: "${reason}". Open your Qard Hasan dashboard to either Acknowledge & Dismiss this application or Appeal / Resend it for reconsideration.`,
            details: [
              { label: 'Application ID', value: appId },
              { label: 'Reviewed By', value: 'Shura Committee (Confidential)' },
              { label: 'Reason', value: reason },
              { label: 'Next Options', value: 'Acknowledge & Dismiss, or Appeal / Resend for Reconsideration' },
            ],
            timestampIso: finalQardHasan.shuraDeclineSummary?.declinedAt || new Date().toISOString(),
          },
        ]);
      }
    }
    broadcastRealtimeEvent('qardHasan:reviewed', {
      qardHasanId: finalQardHasan.id,
      applicationId: finalQardHasan.applicationId,
      borrowerId: finalQardHasan.borrowerId,
      decision,
      status: finalQardHasan.status,
    });
    if (decision === 'decline') {
      broadcastRealtimeEvent('notification:created', {
        type: 'qard_hasan_shura_declined',
        recipientUserId: finalQardHasan.borrowerId,
        qardHasanId: finalQardHasan.id,
      });
    } else if (reachedAllSignatures) {
      broadcastRealtimeEvent('notification:created', {
        type: 'qard_hasan_accounts_handover',
        recipientUserId: finalQardHasan.borrowerId,
        qardHasanId: finalQardHasan.id,
      });
    }
    broadcastRealtimeEvent('audit:updated', {
      action:
        decision === 'decline'
          ? 'QARD_HASAN_SHURA_DECLINED'
          : reachedAllSignatures
            ? 'QARD_HASAN_SHURA_APPROVED_HANDOVER'
            : 'QARD_HASAN_SHURA_SIGNED',
      resourceType: 'qardHasan',
      resourceId: finalQardHasan.id,
    });

    res.json({ qardHasan: hydrateQardHasanForViewer(finalQardHasan, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'ADMIN_CANNOT_SHURA_SIGN' || err.message === 'NOT_SHURA_MEMBER') {
        res.status(403).json({
          error: 'Only active Shura Committee members can review and sign Qard Hasan applications.',
        });
        return;
      }
      if (err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Shura Committee members cannot review or sign their own loan application.',
        });
        return;
      }
      if (err.message === 'NOT_PENDING_SHURA_REVIEW') {
        res.status(409).json({
          error: 'This application is not currently awaiting Shura Committee verification.',
        });
        return;
      }
      if (err.message === 'ALREADY_REVIEWED_SHURA_ROUND') {
        res.status(409).json({
          error: 'You have already signed this application in the current review round.',
        });
        return;
      }
      if (err.message === 'DECLINE_REASON_REQUIRED') {
        res.status(400).json({
          error: 'A clear reason or message is mandatory when declining an application.',
        });
        return;
      }
    }
    console.error('Shura review error:', err);
    res.status(500).json({ error: 'Failed to submit Shura Committee decision.' });
  }
});

/** Shura Committee or Admin sets/updates Qard Hasan loan priority tier. */
apiRouter.patch('/qard-hasan/:id/priority', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    const rawUrgency = String(req.body?.urgencyLevel || '').trim().toLowerCase();
    const urgencyLevel: QardHasanUrgencyLevel | null =
      rawUrgency === 'emergency'
        ? 'emergency'
        : rawUrgency === 'high'
          ? 'high'
          : rawUrgency === 'normal'
            ? 'normal'
            : null;
    if (!urgencyLevel) {
      res.status(400).json({
        error: 'Priority urgencyLevel must be "normal", "high", or "emergency".',
      });
      return;
    }
    const note = String(req.body?.note || '').trim().slice(0, 300);

    let updatedQardHasan: QardHasanRequest | null = null;
    const latestState = await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) return draft;

      const access = getEffectiveMemberCommitteeAccess(draft, viewer);
      if (viewer.role !== 'admin' && !access.isShuraMember) {
        throw new Error('NOT_SHURA_OR_ADMIN');
      }
      if (qardHasan.borrowerId === viewer.id) {
        throw new Error('CANNOT_SELF_PRIORITIZE');
      }
      if (
        ![
          'pending_shura_review',
          'shura_declined',
          'pending_manager_review',
          'pending_vote',
          'pending_accounts_decision',
          'approved_pending_disbursement',
          'deferred_next_month',
        ].includes(qardHasan.status)
      ) {
        throw new Error('CANNOT_UPDATE_PRIORITY_FOR_STATUS');
      }

      const nowIso = new Date().toISOString();
      qardHasan.urgencyLevel = urgencyLevel;
      qardHasan.priorityScore = computeQardHasanPriorityScore(urgencyLevel, qardHasan.requestedAt);
      qardHasan.priorityUpdatedBy = viewer.name;
      qardHasan.priorityUpdatedAt = nowIso;
      if (note) {
        qardHasan.priorityNote = note;
      } else {
        delete qardHasan.priorityNote;
      }

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_PRIORITY_UPDATED',
        resourceType: 'qardHasan',
        resourceId: qardHasan.id,
        summary: `${viewer.name} set Qard Hasan priority for ${qardHasan.applicationId || qardHasan.id} to ${urgencyLevel.toUpperCase()}${note ? ` (${note})` : ''}`,
        payload: {
          qardHasanId: qardHasan.id,
          applicationId: qardHasan.applicationId || qardHasan.id,
          urgencyLevel,
          priorityScore: qardHasan.priorityScore,
          note: note || undefined,
        },
      });

      updatedQardHasan = qardHasan;
      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan application not found.' });
      return;
    }

    const finalQardHasan = updatedQardHasan as QardHasanRequest;
    broadcastRealtimeEvent('qardHasan:reviewed', {
      qardHasanId: finalQardHasan.id,
      status: finalQardHasan.status,
      urgencyLevel: finalQardHasan.urgencyLevel,
    });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_PRIORITY_UPDATED',
      resourceType: 'qardHasan',
      resourceId: finalQardHasan.id,
    });

    res.json({ qardHasan: hydrateQardHasanForViewer(finalQardHasan, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_SHURA_OR_ADMIN') {
        res.status(403).json({
          error: 'Only active Shura Committee members or administrators can update Qard Hasan priority.',
        });
        return;
      }
      if (err.message === 'CANNOT_SELF_PRIORITIZE') {
        res.status(403).json({
          error: 'Shura members cannot alter the priority tier of their own loan application.',
        });
        return;
      }
      if (err.message === 'CANNOT_UPDATE_PRIORITY_FOR_STATUS') {
        res.status(409).json({
          error: 'Priority can only be adjusted before loan disbursement or final rejection.',
        });
        return;
      }
    }
    console.error('Loan priority update error:', err);
    res.status(500).json({ error: 'Failed to update Qard Hasan priority.' });
  }
});

/** Applicant revises & re-submits a Shura-declined application with PIN/password verification. */
apiRouter.post('/qard-hasan/:id/resubmit', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    const rawAmount = Number(req.body?.amount);
    const installmentMonths = Number(req.body?.installmentMonths);
    const purpose = String(req.body?.purpose || '').trim();
    const emergencyContext = String(req.body?.emergencyContext || '').trim();
    const disbursementAccount = String(req.body?.disbursementAccount || '').trim();
    const channel: 'bank' | 'mfs' = req.body?.channel === 'mfs' ? 'mfs' : 'bank';
    const provider = String(req.body?.provider || '').trim();
    const bankBranch =
      channel === 'bank' ? String(req.body?.bankBranch || '').trim() : '';
    const bankAccountName =
      channel === 'bank' ? String(req.body?.bankAccountName || '').trim() : '';
    const resubmissionNote = String(req.body?.resubmissionNote || '').trim();
    const authMethodRaw = String(req.body?.authMethod || '').trim().toLowerCase();
    const authMethod: SecretAuthMethod =
      authMethodRaw === 'pin' || authMethodRaw === 'password' ? authMethodRaw : 'auto';
    const authSecret = String(
      req.body?.authSecret ?? req.body?.pin ?? req.body?.password ?? ''
    );

    if (!Number.isFinite(rawAmount) || rawAmount < 100) {
      res.status(400).json({ error: 'Loan amount must be at least 100.' });
      return;
    }
    const amount = Math.round(rawAmount * 100) / 100;
    if (
      !Number.isFinite(installmentMonths) ||
      !Number.isInteger(installmentMonths) ||
      installmentMonths < 1 ||
      installmentMonths > 60
    ) {
      res.status(400).json({
        error: 'Installment duration must be a whole number between 1 and 60 months.',
      });
      return;
    }
    if (!purpose || !disbursementAccount || !provider) {
      res.status(400).json({
        error: 'Loan purpose, payout provider, and payout account/number are required.',
      });
      return;
    }
    if (!authSecret.trim()) {
      res.status(400).json({
        error: 'Please enter your account password or 4-digit Mobile PIN to re-submit.',
        code: 'AUTH_SECRET_REQUIRED',
      });
      return;
    }

    let updatedQardHasan: QardHasanRequest | null = null;
    let shuraResubmitEmails: TransactionEmailSummaryInput[] = [];
    let authFailure: { status: number; code: string; message: string } | null = null;

    const latestState = await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) throw new Error('QARD_HASAN_NOT_FOUND');
      if (qardHasan.borrowerId !== viewer.id) throw new Error('NOT_BORROWER');
      if (qardHasan.status !== 'shura_declined') throw new Error('NOT_SHURA_DECLINED');

      const dbUser = draft.users.find((u) => u.id === viewer.id);
      if (!dbUser || dbUser.status !== 'active') throw new Error('UNVERIFIED_MEMBER');

      const authCheck = verifyMemberSecretCredential(dbUser, authMethod, authSecret);
      if (!authCheck.ok && 'status' in authCheck) {
        authFailure = {
          status: authCheck.status,
          code: authCheck.code,
          message: authCheck.message,
        };
        return draft;
      }

      const eligibility = evaluateQardHasanEligibility(draft, viewer.id, new Date(), viewer.role);
      if (!eligibility.eligible) {
        const err = new Error('QARD_HASAN_INELIGIBLE') as Error & { eligibility?: typeof eligibility };
        err.eligibility = eligibility;
        throw err;
      }
      const savingsCapPct =
        typeof draft.fundConfig.qardHasanSavingsCapPct === 'number' &&
        draft.fundConfig.qardHasanSavingsCapPct > 0
          ? draft.fundConfig.qardHasanSavingsCapPct
          : 75;
      const hardCap = Math.min(draft.fundConfig.maxQardHasanAmount || 50000, 50000);
      const effectiveMaxQardHasan = eligibility.effectiveMaxQardHasanAmount ?? hardCap;
      if (amount > hardCap || amount > effectiveMaxQardHasan) {
        throw new Error(
          `AMOUNT_EXCEEDS_SAVINGS_CAP:${effectiveMaxQardHasan}:${savingsCapPct}:${hardCap}`
        );
      }
      const effectiveMaxMonths =
        eligibility.effectiveMaxInstallmentMonths ?? draft.fundConfig.maxInstallmentMonths;
      if (installmentMonths > effectiveMaxMonths) {
        throw new Error(`MONTHS_EXCEED_MAX:${effectiveMaxMonths}`);
      }

      const nowIso = new Date().toISOString();
      const dueDay = draft.fundConfig.monthlyDueDay ?? 10;
      const baseInstallment = Math.floor((amount / installmentMonths) * 100) / 100;
      const installments: InstallmentItem[] = Array.from({ length: installmentMonths }, (_, idx) => {
        const isLast = idx === installmentMonths - 1;
        const installmentAmount = isLast
          ? Math.round((amount - baseInstallment * (installmentMonths - 1)) * 100) / 100
          : baseInstallment;
        return {
          installmentNumber: idx + 1,
          dueDate: computeInstallmentDueDate(nowIso, idx + 1, dueDay),
          amount: installmentAmount,
          paidAmount: 0,
          status: 'scheduled',
        };
      });

      const appId =
        qardHasan.applicationId ||
        generateUniqueQardHasanApplicationId(draft.qardHasans, new Date(), {
          memberCode: dbUser.memberCode || viewer.memberCode,
          projectStartDate: resolveProjectStartDate(draft.fundConfig),
        });
      const profileExtras = extractApplicantProfileForDossier(dbUser);
      const applicantSignature = buildApplicantSignatureRecord({
        user: dbUser,
        applicationId: appId,
        qardHasanId: qardHasan.id,
        amount,
        installmentMonths,
        authMethod: authCheck.method,
        signedAt: nowIso,
        signatureImageUrl: profileExtras.signatureUrl,
      });

      const nextRound = (qardHasan.shuraReviewRound || 1) + 1;
      const committeeAccess = getMemberCommitteeAccess(draft, viewer.id);
      const shuraAssignedMembers = committeeAccess.shuraMembers.map((seat) => ({ ...seat }));
      const shuraRequiredSignatures = getShuraRequiredSignatures(draft.fundConfig);

      const updatedEmergencyContext = resubmissionNote
        ? `${emergencyContext || purpose} [Applicant Revision Note: ${resubmissionNote}]`
        : emergencyContext || purpose;

      const sensitivePayload = {
        emergencyContext: updatedEmergencyContext,
        disbursementAccount,
        channel,
        provider,
        ...(bankBranch ? { bankBranch } : {}),
        ...(bankAccountName ? { bankAccountName } : {}),
      };

      const urgencyLevel = req.body?.urgencyLevel
        ? normalizeUrgencyLevel(req.body?.urgencyLevel)
        : normalizeUrgencyLevel(qardHasan.urgencyLevel);

      qardHasan.applicationId = appId;
      qardHasan.amount = amount;
      qardHasan.installmentMonths = installmentMonths;
      qardHasan.monthlyInstallment = Math.round((amount / installmentMonths) * 100) / 100;
      qardHasan.remainingBalance = amount;
      qardHasan.purpose = purpose;
      qardHasan.urgencyLevel = urgencyLevel;
      qardHasan.priorityScore = computeQardHasanPriorityScore(urgencyLevel, qardHasan.requestedAt);
      qardHasan.encryptedSensitiveNotes = encryptSensitiveObject(sensitivePayload);
      qardHasan.eligibilitySnapshot = eligibility;
      qardHasan.applicantSignature = applicantSignature;
      qardHasan.status = 'pending_shura_review';
      qardHasan.shuraReviewRound = nextRound;
      qardHasan.shuraRequiredSignatures = shuraRequiredSignatures;
      qardHasan.shuraAssignedMembers = shuraAssignedMembers;
      qardHasan.shuraReviews = [];
      qardHasan.shuraDeclineSummary = undefined;
      qardHasan.installments = installments;
      qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
        state: draft,
        qardHasan,
        sensitiveNotes: sensitivePayload,
        nowIso,
      });

      const seenShuraIds = new Set<string>();
      const shuraRecipients = shuraAssignedMembers
        .map((seat) => draft.users.find((u) => u.id === seat.memberId && u.status === 'active'))
        .filter((u): u is StoredUser => {
          if (!u || u.id === viewer.id || seenShuraIds.has(u.id)) return false;
          seenShuraIds.add(u.id);
          return true;
        });
      const fallbackReviewers =
        shuraRecipients.length > 0
          ? shuraRecipients
          : draft.users.filter(
              (u) => u.status === 'active' && u.id !== viewer.id && userHasRole(u, 'admin')
            );

      fallbackReviewers.forEach((shuraUser) => {
        queueEmailNotification(draft, {
          type: 'qard_hasan_shura_review_requested',
          recipientEmail: shuraUser.email,
          recipientName: shuraUser.name,
          recipientUserId: shuraUser.id,
          subject: `Re-submitted for Shura Review (Round ${nextRound}): ${viewer.name} (${appId})`,
          body: `${viewer.name} (${viewer.memberCode}) revised and re-submitted Qard Hasan application ${appId} (${amount} ${draft.fundConfig.currency}).${resubmissionNote ? ` Applicant note: "${resubmissionNote}".` : ''} Please verify and sign in Qard Hasan → Shura Committee Queue.`,
          relatedId: qardHasan.id,
        });
      });

      shuraResubmitEmails = fallbackReviewers
        .filter((u) => Boolean(u.email))
        .map((shuraUser) => ({
          to: shuraUser.email,
          recipientName: shuraUser.name,
          fundName: draft.fundConfig.fundName,
          currency: draft.fundConfig.currency,
          eventTitle: `Qard Hasan Re-submitted for Shura Review (Round ${nextRound})`,
          transactionType: 'Qard Hasan Shura Review',
          referenceId: appId,
          amount,
          statusLabel: `Pending Shura Review (0/${shuraRequiredSignatures})`,
          summaryText: `${viewer.name} (${viewer.memberCode}) revised and re-submitted Qard Hasan application ${appId} (${amount} ${draft.fundConfig.currency}).${resubmissionNote ? ` Applicant note: "${resubmissionNote}".` : ''} Please review in Shura Desk.`,
          details: [
            { label: 'Application ID', value: appId },
            { label: 'Applicant', value: `${viewer.name} (${viewer.memberCode})` },
            { label: 'Review Round', value: `Round ${nextRound}` },
            { label: 'Installments', value: `${installmentMonths} months` },
          ],
          timestampIso: nowIso,
        }));

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_RESUBMITTED_TO_SHURA',
        resourceType: 'qardHasan',
        resourceId: qardHasan.id,
        summary: `${viewer.name} re-submitted ${appId} to Shura Committee for verification Round ${nextRound} via ${authCheck.method.toUpperCase()}`,
        payload: {
          qardHasanId: qardHasan.id,
          applicationId: appId,
          round: nextRound,
          amount,
          installmentMonths,
        },
      });

      updatedQardHasan = qardHasan;
      return draft;
    });

    if (authFailure) {
      const failure = authFailure as { status: number; code: string; message: string };
      res.status(failure.status).json({ error: failure.message, code: failure.code });
      return;
    }

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan application not found.' });
      return;
    }

    if (shuraResubmitEmails.length > 0) {
      dispatchTransactionEmails(shuraResubmitEmails);
    }

    const finalQardHasan = updatedQardHasan as QardHasanRequest;
    broadcastRealtimeEvent('qardHasan:reviewed', {
      qardHasanId: finalQardHasan.id,
      applicationId: finalQardHasan.applicationId,
      borrowerId: finalQardHasan.borrowerId,
      decision: 'resubmitted',
      status: finalQardHasan.status,
    });
    broadcastRealtimeEvent('notification:created', {
      type: 'qard_hasan_shura_review_requested',
      qardHasanId: finalQardHasan.id,
    });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_RESUBMITTED_TO_SHURA',
      resourceType: 'qardHasan',
      resourceId: finalQardHasan.id,
    });

    res.json({ qardHasan: hydrateQardHasanForViewer(finalQardHasan, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'QARD_HASAN_NOT_FOUND') {
        res.status(404).json({ error: 'Loan application not found.' });
        return;
      }
      if (err.message === 'NOT_BORROWER') {
        res.status(403).json({ error: 'Only the applicant can re-submit this application.' });
        return;
      }
      if (err.message === 'NOT_SHURA_DECLINED') {
        res.status(409).json({
          error: 'Only applications declined and returned by the Shura Committee can be re-submitted.',
        });
        return;
      }
      if (err.message === 'QARD_HASAN_INELIGIBLE') {
        const eligibility = (
          err as Error & { eligibility?: ReturnType<typeof evaluateQardHasanEligibility> }
        ).eligibility;
        res.status(400).json({
          error: eligibility?.reasons[0] || 'Member is currently ineligible for Qard Hasan.',
          eligibility,
        });
        return;
      }
      if (err.message.startsWith('AMOUNT_EXCEEDS_SAVINGS_CAP:')) {
        const [, cap, pct, hardCap] = err.message.split(':');
        res.status(400).json({
          error: `Requested amount cannot exceed ${cap} (the lower of ${pct}% of your own savings or ${hardCap || 50000}).`,
        });
        return;
      }
      if (err.message.startsWith('MONTHS_EXCEED_MAX:')) {
        const maxM = err.message.split(':')[1];
        res.status(400).json({ error: `Installment schedule cannot exceed ${maxM} months.` });
        return;
      }
    }
    console.error('Resubmit loan error:', err);
    res.status(500).json({ error: 'Failed to re-submit loan application.' });
  }
});

/** Download / preview full signed JSON application dossier with all signatures. */
apiRouter.get('/qard-hasan/:id/signed-document', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    const state = await loadDatabaseState();
    const qardHasan = state.qardHasans.find((l) => l.id === id);
    if (!qardHasan) {
      res.status(404).json({ error: 'Loan application not found.' });
      return;
    }
    if (!canUserViewQardHasanDossier(state, viewer, qardHasan)) {
      res.status(403).json({
        error: 'You do not have permission to view this signed loan application dossier.',
      });
      return;
    }
    const rawDocument =
      qardHasan.signedApplicationJson || buildSignedQardHasanApplicationJson({ state, qardHasan });
    const document = sanitizeSignedQardHasanDocumentForViewer(rawDocument, qardHasan, viewer.id);
    res.json({ document });
  } catch (err) {
    console.error('Fetch signed loan document error:', err);
    res.status(500).json({ error: 'Failed to load signed loan application dossier.' });
  }
});

/** Applicant appeals / resends a Shura-declined application for reconsideration without necessarily altering terms. */
apiRouter.post('/qard-hasan/:id/appeal', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    const appealNote = String(req.body?.appealNote ?? req.body?.note ?? '').trim();

    if (appealNote.length < 3) {
      res.status(400).json({
        error: 'Please provide a brief appeal message explaining why the application should be reconsidered.',
      });
      return;
    }
    if (appealNote.length > 1000) {
      res.status(400).json({ error: 'Appeal message must be 1,000 characters or fewer.' });
      return;
    }

    let updatedQardHasan: QardHasanRequest | null = null;
    let shuraEmails: TransactionEmailSummaryInput[] = [];

    const latestState = await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) throw new Error('QARD_HASAN_NOT_FOUND');
      if (qardHasan.borrowerId !== viewer.id) throw new Error('NOT_BORROWER');
      if (qardHasan.status !== 'shura_declined') throw new Error('NOT_SHURA_DECLINED');

      const dbUser = draft.users.find((u) => u.id === viewer.id);
      if (!dbUser || dbUser.status !== 'active') throw new Error('UNVERIFIED_MEMBER');

      const eligibility = evaluateQardHasanEligibility(draft, viewer.id, new Date(), viewer.role);
      if (!eligibility.eligible) {
        const err = new Error('QARD_HASAN_INELIGIBLE') as Error & { eligibility?: typeof eligibility };
        err.eligibility = eligibility;
        throw err;
      }

      const nowIso = new Date().toISOString();
      const nextRound = (qardHasan.shuraReviewRound || 1) + 1;
      const appId = qardHasan.applicationId || qardHasan.id;
      const committeeAccess = getMemberCommitteeAccess(draft, viewer.id);
      const shuraAssignedMembers = committeeAccess.shuraMembers.map((seat) => ({ ...seat }));

      qardHasan.status = 'pending_shura_review';
      qardHasan.shuraReviewRound = nextRound;
      const shuraRequiredSignatures = getShuraRequiredSignatures(draft.fundConfig);
      qardHasan.shuraRequiredSignatures = shuraRequiredSignatures;
      qardHasan.shuraAssignedMembers = shuraAssignedMembers;
      qardHasan.shuraReviews = [];
      qardHasan.shuraDeclineSummary = undefined;
      qardHasan.appealNote = appealNote;
      qardHasan.appealedAt = nowIso;
      qardHasan.applicantDeclineResponse = 'appealed';
      qardHasan.applicantDeclineRespondedAt = nowIso;
      qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
        state: draft,
        qardHasan,
        nowIso,
      });

      const seenShuraIds = new Set<string>();
      const shuraRecipients = shuraAssignedMembers
        .map((seat) => draft.users.find((u) => u.id === seat.memberId && u.status === 'active'))
        .filter((u): u is StoredUser => {
          if (!u || u.id === viewer.id || seenShuraIds.has(u.id)) return false;
          seenShuraIds.add(u.id);
          return true;
        });
      const fallbackReviewers =
        shuraRecipients.length > 0
          ? shuraRecipients
          : draft.users.filter(
              (u) => u.status === 'active' && u.id !== viewer.id && userHasRole(u, 'admin')
            );

      fallbackReviewers.forEach((shuraUser) => {
        queueEmailNotification(draft, {
          type: 'qard_hasan_shura_review_requested',
          recipientEmail: shuraUser.email,
          recipientName: shuraUser.name,
          recipientUserId: shuraUser.id,
          subject: `Appeal for Reconsideration (Round ${nextRound}): ${viewer.name} (${appId})`,
          body: `${viewer.name} (${viewer.memberCode}) appealed and resent Qard Hasan application ${appId} (${qardHasan.amount} ${draft.fundConfig.currency}) for Shura reconsideration. Appeal note: "${appealNote}". Please review on your Shura dashboard.`,
          relatedId: qardHasan.id,
        });
      });

      shuraEmails = fallbackReviewers
        .filter((u) => Boolean(u.email))
        .map((shuraUser) => ({
          to: shuraUser.email,
          recipientName: shuraUser.name,
          fundName: draft.fundConfig.fundName,
          currency: draft.fundConfig.currency,
          eventTitle: `Qard Hasan Appeal for Reconsideration (Round ${nextRound})`,
          transactionType: 'Qard Hasan Shura Appeal',
          referenceId: appId,
          amount: qardHasan.amount,
          statusLabel: `Pending Shura Reconsideration (0/${shuraRequiredSignatures})`,
          summaryText: `${viewer.name} (${viewer.memberCode}) appealed and resent application ${appId} for Shura Committee reconsideration. Appeal message: "${appealNote}".`,
          details: [
            { label: 'Application ID', value: appId },
            { label: 'Applicant', value: `${viewer.name} (${viewer.memberCode})` },
            { label: 'Appeal Round', value: `Round ${nextRound}` },
            { label: 'Appeal Note', value: appealNote },
          ],
          timestampIso: nowIso,
        }));

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_APPEALED_FOR_RECONSIDERATION',
        resourceType: 'qardHasan',
        resourceId: qardHasan.id,
        summary: `${viewer.name} appealed and resent Qard Hasan application ${appId} for Shura reconsideration (Round ${nextRound})`,
        payload: {
          qardHasanId: qardHasan.id,
          applicationId: appId,
          round: nextRound,
          appealNote,
        },
      });

      updatedQardHasan = qardHasan;
      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan application not found.' });
      return;
    }

    if (shuraEmails.length > 0) {
      dispatchTransactionEmails(shuraEmails);
    }

    const finalQardHasan = updatedQardHasan as QardHasanRequest;
    broadcastRealtimeEvent('qardHasan:reviewed', {
      qardHasanId: finalQardHasan.id,
      applicationId: finalQardHasan.applicationId,
      borrowerId: finalQardHasan.borrowerId,
      decision: 'appealed',
      status: finalQardHasan.status,
    });
    broadcastRealtimeEvent('notification:created', {
      type: 'qard_hasan_shura_review_requested',
      qardHasanId: finalQardHasan.id,
    });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_APPEALED_FOR_RECONSIDERATION',
      resourceType: 'qardHasan',
      resourceId: finalQardHasan.id,
    });

    res.json({ qardHasan: hydrateQardHasanForViewer(finalQardHasan, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'QARD_HASAN_NOT_FOUND') {
        res.status(404).json({ error: 'Loan application not found.' });
        return;
      }
      if (err.message === 'NOT_BORROWER') {
        res.status(403).json({ error: 'Only the applicant can appeal this application.' });
        return;
      }
      if (err.message === 'NOT_SHURA_DECLINED') {
        res.status(409).json({
          error: 'Only applications declined by the Shura Committee can be appealed.',
        });
        return;
      }
      if (err.message === 'UNVERIFIED_MEMBER') {
        res.status(403).json({ error: 'Your membership must be active to appeal.' });
        return;
      }
      if (err.message === 'QARD_HASAN_INELIGIBLE') {
        const eligibility = (
          err as Error & { eligibility?: ReturnType<typeof evaluateQardHasanEligibility> }
        ).eligibility;
        res.status(400).json({
          error: eligibility?.reasons[0] || 'Member is currently ineligible for Qard Hasan.',
          eligibility,
        });
        return;
      }
    }
    console.error('Appeal loan error:', err);
    res.status(500).json({ error: 'Failed to submit appeal for reconsideration.' });
  }
});

/** Applicant acknowledges a Shura decline and dismisses/closes the application. */
apiRouter.post('/qard-hasan/:id/acknowledge-dismiss', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    const note = String(req.body?.note || '').trim().slice(0, 500);
    let updatedQardHasan: QardHasanRequest | null = null;

    const latestState = await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) throw new Error('QARD_HASAN_NOT_FOUND');
      if (qardHasan.borrowerId !== viewer.id) throw new Error('NOT_BORROWER');
      if (qardHasan.status !== 'shura_declined') throw new Error('NOT_SHURA_DECLINED');

      const nowIso = new Date().toISOString();
      qardHasan.status = 'rejected';
      qardHasan.applicantDeclineResponse = 'acknowledged_dismissed';
      qardHasan.applicantDeclineRespondedAt = nowIso;
      qardHasan.adminDecision = 'rejected';
      qardHasan.adminReviewedAt = nowIso;
      qardHasan.adminReviewedBy = viewer.name;
      qardHasan.adminReviewNote = note
        ? `Acknowledged & dismissed by applicant: ${note}`
        : 'Acknowledged & dismissed by applicant after Shura Committee decline.';
      qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
        state: draft,
        qardHasan,
        nowIso,
      });

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_DECLINE_ACKNOWLEDGED_DISMISSED',
        resourceType: 'qardHasan',
        resourceId: qardHasan.id,
        summary: `${viewer.name} acknowledged the Shura decline and dismissed Qard Hasan application ${qardHasan.applicationId || qardHasan.id}`,
        payload: {
          qardHasanId: qardHasan.id,
          applicationId: qardHasan.applicationId,
          ...(note ? { note } : {}),
        },
      });

      updatedQardHasan = qardHasan;
      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan application not found.' });
      return;
    }

    const finalQardHasan = updatedQardHasan as QardHasanRequest;
    broadcastRealtimeEvent('qardHasan:updated', {
      qardHasanId: finalQardHasan.id,
      status: 'rejected',
    });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_DECLINE_ACKNOWLEDGED_DISMISSED',
      resourceType: 'qardHasan',
      resourceId: finalQardHasan.id,
    });

    res.json({ qardHasan: hydrateQardHasanForViewer(finalQardHasan, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'QARD_HASAN_NOT_FOUND') {
        res.status(404).json({ error: 'Loan application not found.' });
        return;
      }
      if (err.message === 'NOT_BORROWER') {
        res.status(403).json({ error: 'Only the applicant can dismiss this application.' });
        return;
      }
      if (err.message === 'NOT_SHURA_DECLINED') {
        res.status(409).json({
          error: 'Only applications declined by the Shura Committee can be acknowledged and dismissed.',
        });
        return;
      }
    }
    console.error('Acknowledge dismiss loan error:', err);
    res.status(500).json({ error: 'Failed to acknowledge and dismiss application.' });
  }
});

/** Borrower may withdraw a pending or returned application so they can re-apply later. */
apiRouter.post('/qard-hasan/:id/withdraw', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    let updatedQardHasan: QardHasanRequest | null = null;

    const latestState = await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) throw new Error('QARD_HASAN_NOT_FOUND');
      if (qardHasan.borrowerId !== viewer.id) throw new Error('NOT_BORROWER');
      const previousStatus = qardHasan.status;
      if (
        previousStatus !== 'pending_manager_review' &&
        previousStatus !== 'pending_shura_review' &&
        previousStatus !== 'shura_declined'
      ) {
        throw new Error('NOT_WITHDRAWABLE');
      }

      qardHasan.status = 'rejected';
      qardHasan.adminDecision = 'rejected';
      qardHasan.adminReviewedAt = new Date().toISOString();
      qardHasan.adminReviewedBy = viewer.name;
      qardHasan.adminReviewNote = 'Withdrawn by applicant before disbursement.';
      qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
        state: draft,
        qardHasan,
        nowIso: qardHasan.adminReviewedAt,
      });
      updatedQardHasan = qardHasan;

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_WITHDRAWN_BY_BORROWER',
        resourceType: 'qardHasan',
        resourceId: qardHasan.id,
        summary: `${viewer.name} withdrew Qard Hasan application ${qardHasan.applicationId || qardHasan.id} (was ${previousStatus})`,
        payload: { qardHasanId: qardHasan.id, applicationId: qardHasan.applicationId, amount: qardHasan.amount, previousStatus },
      });
      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan application not found.' });
      return;
    }

    broadcastRealtimeEvent('qardHasan:updated', {
      qardHasanId: (updatedQardHasan as QardHasanRequest).id,
      status: 'rejected',
    });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_WITHDRAWN_BY_BORROWER',
      resourceType: 'qardHasan',
      resourceId: (updatedQardHasan as QardHasanRequest).id,
    });

    res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan as QardHasanRequest, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'QARD_HASAN_NOT_FOUND') {
        res.status(404).json({ error: 'Loan application not found.' });
        return;
      }
      if (err.message === 'NOT_BORROWER') {
        res.status(403).json({ error: 'Only the borrower can withdraw this application.' });
        return;
      }
      if (err.message === 'NOT_WITHDRAWABLE') {
        res.status(400).json({
          error:
            'Only pending or Shura-returned applications before disbursement can be withdrawn.',
        });
        return;
      }
    }
    console.error('Withdraw loan error:', err);
    res.status(500).json({ error: 'Failed to withdraw loan application.' });
  }
});
apiRouter.post(
  '/qard-hasan/:id/initiate-vote',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      // Voting window in hours (default 48). Governance committee may set 1–720 (30 days).
      const rawHours = Number(req.body?.durationHours ?? req.body?.voteDurationHours ?? 48);
      const durationHours = Number.isFinite(rawHours)
        ? Math.min(720, Math.max(1, Math.round(rawHours)))
        : 48;
      let updatedQardHasan: QardHasanRequest | null = null;

      await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;
        if (qardHasan.borrowerId === viewer.id) {
          throw new Error('CANNOT_SELF_REVIEW');
        }
        if (qardHasan.status !== 'pending_manager_review') {
          throw new Error('NOT_PENDING_MANAGER_REVIEW');
        }

        const { activeVoters, requiredApprovals } = computeRequiredApprovals(draft);
        if (activeVoters <= 0 || requiredApprovals <= 0) {
          throw new Error('NO_SHURA_SEATED');
        }
        const nowDate = new Date();
        const now = nowDate.toISOString();
        const deadline = new Date(nowDate.getTime() + durationHours * 60 * 60 * 1000).toISOString();
        qardHasan.status = 'pending_vote';
        qardHasan.voteInitiatedAt = now;
        qardHasan.voteInitiatedBy = viewer.name;
        qardHasan.voteDurationHours = durationHours;
        qardHasan.voteDeadlineAt = deadline;
        qardHasan.voteResultRevealed = false;
        qardHasan.totalEligibleVoters = activeVoters;
        qardHasan.requiredApprovals = requiredApprovals;

        const overview = buildDashboardOverview(draft, viewer);
        const shuraAccess = getMemberCommitteeAccess(draft, viewer.id);
        const shuraIds = new Set((shuraAccess.shuraMembers || []).map((s) => s.memberId));
        if (shuraIds.size === 0) {
          throw new Error('NO_SHURA_SEATED');
        }
        const eligibleVoters = draft.users.filter(
          (u) =>
            u.status === 'active' &&
            shuraIds.has(u.id) &&
            u.id !== qardHasan.borrowerId
        );
        eligibleVoters.forEach((member) => {
          queueEmailNotification(draft, {
            type: 'qard_hasan_vote_requested',
            recipientEmail: member.email,
            recipientName: member.name,
            recipientUserId: member.id,
            subject: `Opinion Ballot Open — Qard Hasan Vote: ${qardHasan.borrowerName} (${qardHasan.applicationId || qardHasan.id})`,
            body: `${viewer.name} opened voting on ${qardHasan.borrowerName}'s ${qardHasan.amount} ${draft.fundConfig.currency} Qard Hasan application for "${qardHasan.purpose}". Ballot closes at ${deadline}. Cast or change your secret vote in Opinion Ballot until the deadline (Treasury liquidity: ${overview.treasury.availableLiquidity} ${draft.fundConfig.currency}).`,
            relatedId: qardHasan.id,
          });
        });

        updatedQardHasan = qardHasan;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'QARD_HASAN_VOTE_INITIATED',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `${viewer.name} initiated secret Opinion Ballot on ${qardHasan.borrowerName}'s Qard Hasan request (${qardHasan.applicationId || qardHasan.id}) — ${durationHours}h window`,
          payload: {
            qardHasanId: qardHasan.id,
            requiredApprovals,
            totalEligibleVoters: activeVoters,
            durationHours,
            voteDeadlineAt: deadline,
          },
        });
        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan request not found.' });
        return;
      }

      broadcastRealtimeEvent('qardHasan:reviewed', { qardHasanId: id, decision: 'vote_initiated' });
      broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_vote_requested', qardHasanId: id });
      broadcastRealtimeEvent('audit:updated', {
        action: 'QARD_HASAN_VOTE_INITIATED',
        resourceType: 'qardHasan',
        resourceId: id,
      });
      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer) });
    } catch (err) {
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: You cannot initiate voting on your own Qard Hasan loan request.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_PENDING_MANAGER_REVIEW') {
        res.status(409).json({ error: 'This loan is not awaiting governance review to start voting.' });
        return;
      }
      if (err instanceof Error && err.message === 'NO_SHURA_SEATED') {
        res.status(409).json({
          error:
            'Cannot open a loan ballot until at least one active Shura committee member is seated.',
        });
        return;
      }
      console.error('Initiate loan vote error:', err);
      res.status(500).json({ error: 'Failed to initiate Qard Hasan voting.' });
    }
  }
);

apiRouter.post('/qard-hasan/:id/vote', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const rawDecision = String(req.body?.decision || '').toLowerCase();
    const decision =
      rawDecision === 'approve' || rawDecision === 'upvote'
        ? 'approve'
        : rawDecision === 'reject' || rawDecision === 'downvote'
          ? 'reject'
          : null;
    const comment = String(req.body?.comment || '').trim();

    if (!decision) {
      res.status(400).json({
        error: 'Vote decision must be "upvote", "downvote", "approve", or "reject".',
      });
      return;
    }

    const viewer = req.authUser!;
    if (viewer.status !== 'active') {
      res.status(403).json({
        error: 'Only verified active cooperative members can vote on Qard Hasan loan requests.',
      });
      return;
    }
    if (viewer.role === 'admin') {
      res.status(403).json({
        error:
          'Administrator accounts inspect audit ballots only and do not cast member votes.',
      });
      return;
    }

    let updatedQardHasan: QardHasanRequest | null = null;

    await updateDatabaseState((draft) => {
      const voterRecord = draft.users.find((u) => u.id === viewer.id);
      if (!voterRecord || voterRecord.status !== 'active') {
        throw new Error('UNVERIFIED_MEMBER');
      }

      const access = getEffectiveMemberCommitteeAccess(draft, viewer);
      if (!access.isShuraMember) {
        throw new Error('SHURA_ONLY_VOTE');
      }

      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) return draft;

      if (qardHasan.status !== 'pending_vote' || qardHasan.voteResultRevealed) {
        throw new Error('VOTING_CLOSED');
      }
      if (qardHasan.voteDeadlineAt && new Date(qardHasan.voteDeadlineAt).getTime() < Date.now()) {
        throw new Error('VOTING_DEADLINE_PASSED');
      }
      if (qardHasan.borrowerId === viewer.id) {
        throw new Error('CANNOT_VOTE_OWN');
      }

      const castAt = new Date().toISOString();
      const existingIdx = qardHasan.votes.findIndex((v) => v.voterId === viewer.id);
      const ballot: QardHasanVote = {
        voterId: viewer.id,
        voterName: viewer.name,
        voterRole: viewer.role,
        decision,
        comment: comment || undefined,
        castAt,
        signatureHash: computeSha256Hash({
          qardHasanId: qardHasan.id,
          voterId: viewer.id,
          decision,
          castAt,
        }),
      };
      const isChange = existingIdx >= 0;
      if (isChange) {
        qardHasan.votes[existingIdx] = ballot;
      } else {
        qardHasan.votes.push(ballot);
      }
      qardHasan.voteResultRevealed = false;
      updatedQardHasan = qardHasan;

      appendAuditLog(draft, {
        actor: viewer,
        action: isChange ? 'QARD_HASAN_VOTE_CHANGED' : 'QARD_HASAN_VOTE_CAST',
        resourceType: 'vote',
        resourceId: qardHasan.id,
        summary: isChange
          ? `An anonymized verified ballot was changed on Qard Hasan request ${qardHasan.applicationId || qardHasan.id} (${qardHasan.votes.length} total ballots)`
          : `An anonymized verified ballot was cast on Qard Hasan request ${qardHasan.applicationId || qardHasan.id} (${qardHasan.votes.length} total ballots cast)`,
        payload: {
          qardHasanId: qardHasan.id,
          decision,
          totalVotesCast: qardHasan.votes.length,
          changed: isChange,
        },
      });

      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan request not found.' });
      return;
    }

    broadcastRealtimeEvent('qardHasan:voted', { qardHasanId: id });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_VOTE_CAST',
      resourceType: 'vote',
      resourceId: id,
    });
    res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer) });
  } catch (err) {
    if (err instanceof Error && err.message === 'UNVERIFIED_MEMBER') {
      res.status(403).json({
        error: 'Only verified active cooperative members can vote on Qard Hasan loan requests.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'VOTING_CLOSED') {
      res.status(409).json({ error: 'Voting has already closed for this loan request.' });
      return;
    }
    if (err instanceof Error && err.message === 'VOTING_DEADLINE_PASSED') {
      res.status(409).json({
        error: 'The voting deadline has passed. Ballots can no longer be cast or changed.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'CANNOT_VOTE_OWN') {
      res.status(403).json({ error: 'You cannot vote on your own Qard Hasan application.' });
      return;
    }
    if (err instanceof Error && err.message === 'SHURA_ONLY_VOTE') {
      res.status(403).json({
        error:
          'Only seated Shura committee members may cast ballots on Qard Hasan loan applications.',
      });
      return;
    }
    console.error('Vote error:', err);
    res.status(500).json({ error: 'Failed to record vote.' });
  }
});

/** Seated Committee / Admin may extend the ballot deadline before results are revealed. */
apiRouter.post(
  '/qard-hasan/:id/extend-vote-deadline',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const extraHoursRaw = Number(req.body?.additionalHours ?? req.body?.hours ?? 24);
      const additionalHours = Number.isFinite(extraHoursRaw)
        ? Math.min(720, Math.max(1, Math.round(extraHoursRaw)))
        : 24;
      let updatedQardHasan: QardHasanRequest | null = null;

      await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;
        if (qardHasan.status !== 'pending_vote' || qardHasan.voteResultRevealed) {
          throw new Error('VOTING_NOT_OPEN');
        }
        const base = qardHasan.voteDeadlineAt
          ? new Date(qardHasan.voteDeadlineAt)
          : new Date();
        // If deadline already passed, extend from now; otherwise from current deadline.
        const from = base.getTime() < Date.now() ? new Date() : base;
        const nextDeadline = new Date(from.getTime() + additionalHours * 60 * 60 * 1000).toISOString();
        qardHasan.voteDeadlineAt = nextDeadline;
        qardHasan.voteDurationHours = (qardHasan.voteDurationHours || 0) + additionalHours;
        updatedQardHasan = qardHasan;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'QARD_HASAN_VOTE_DEADLINE_EXTENDED',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `${viewer.name} extended ballot deadline on ${qardHasan.applicationId || qardHasan.id} by ${additionalHours}h (new deadline ${nextDeadline})`,
          payload: {
            qardHasanId: qardHasan.id,
            additionalHours,
            voteDeadlineAt: nextDeadline,
          },
        });
        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan request not found.' });
        return;
      }

      broadcastRealtimeEvent('qardHasan:reviewed', { qardHasanId: id, decision: 'deadline_extended' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'QARD_HASAN_VOTE_DEADLINE_EXTENDED',
        resourceType: 'qardHasan',
        resourceId: id,
      });
      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer) });
    } catch (err) {
      if (err instanceof Error && err.message === 'VOTING_NOT_OPEN') {
        res.status(409).json({
          error: 'Ballot is not open; deadline can only be extended before results are revealed.',
        });
        return;
      }
      console.error('Extend vote deadline error:', err);
      res.status(500).json({ error: 'Failed to extend voting deadline.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/:id/reveal-vote',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      let updatedQardHasan: QardHasanRequest | null = null;
      let passed = false;

      await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;
        if (qardHasan.status !== 'pending_vote') {
          throw new Error('VOTING_NOT_OPEN');
        }

        const now = new Date().toISOString();
        const approveCount = qardHasan.votes.filter((v) => v.decision === 'approve').length;
        const rejectCount = qardHasan.votes.filter((v) => v.decision === 'reject').length;
        passed = approveCount >= qardHasan.requiredApprovals;

        qardHasan.voteResultRevealed = true;
        qardHasan.voteResultRevealedAt = now;
        qardHasan.voteResultRevealedBy = viewer.name;

        if (passed) {
          qardHasan.status = 'approved_pending_disbursement';
          qardHasan.approvedAt = now;
        } else {
          qardHasan.status = 'rejected';
        }

        const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        if (borrower) {
          queueEmailNotification(draft, {
            type: passed ? 'qard_hasan_approved_confirmation' : 'qard_hasan_rejected_notice',
            recipientEmail: borrower.email,
            recipientName: borrower.name,
            recipientUserId: borrower.id,
            subject: passed
              ? `Qard Hasan Vote Passed (${approveCount} Approve / ${rejectCount} Reject): ${qardHasan.applicationId || qardHasan.id}`
              : `Qard Hasan Vote Closed — Not Approved: ${qardHasan.applicationId || qardHasan.id}`,
            body: passed
              ? `Assalamu Alaikum ${borrower.name}, ${viewer.name} revealed the Qard Hasan vote result for ${qardHasan.applicationId || qardHasan.id} (${approveCount} approve vs ${rejectCount} reject). Your request is approved and awaiting Accounts Committee disbursement confirmation (fund balance will deduct upon confirmation).`
              : `Assalamu Alaikum ${borrower.name}, ${viewer.name} revealed the vote result for ${qardHasan.applicationId || qardHasan.id} (${approveCount} approve vs ${rejectCount} reject; ${qardHasan.requiredApprovals} required). The request was not approved.`,
            relatedId: qardHasan.id,
          });
        }

        updatedQardHasan = qardHasan;

        appendAuditLog(draft, {
          actor: viewer,
          action: passed ? 'QARD_HASAN_VOTE_REVEALED_APPROVED' : 'QARD_HASAN_VOTE_REVEALED_REJECTED',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `${viewer.name} stopped voting and revealed results for ${qardHasan.applicationId || qardHasan.id}: ${approveCount} approve, ${rejectCount} reject -> ${qardHasan.status}`,
          payload: {
            qardHasanId: qardHasan.id,
            approveCount,
            rejectCount,
            requiredApprovals: qardHasan.requiredApprovals,
            resultingStatus: qardHasan.status,
          },
        });
        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan request not found.' });
        return;
      }

      {
        const finalQardHasan = updatedQardHasan as QardHasanRequest;
        const st = await loadDatabaseState();
        const borrower = st.users.find((u) => u.id === finalQardHasan.borrowerId);
        if (borrower?.email) {
          const approveVotes = finalQardHasan.votes.filter((v) => v.decision === 'approve').length;
          const rejectVotes = finalQardHasan.votes.filter((v) => v.decision === 'reject').length;
          dispatchTransactionEmails([
            {
              to: borrower.email,
              recipientName: borrower.name,
              fundName: st.fundConfig.fundName,
              currency: st.fundConfig.currency,
              eventTitle: passed
                ? 'Qard Hasan Opinion Ballot Passed'
                : 'Qard Hasan Opinion Ballot Closed — Not Approved',
              transactionType: 'Qard Hasan Vote Result',
              referenceId: finalQardHasan.id,
              amount: finalQardHasan.amount,
              statusLabel: passed ? 'Approved — Awaiting Disbursement' : 'Declined',
              summaryText: passed
                ? `${viewer.name} revealed your Qard Hasan ballot result (${approveVotes} Approve / ${rejectVotes} Reject). Accounts Committee disbursement will be confirmed shortly.`
                : `${viewer.name} revealed your Qard Hasan ballot result (${approveVotes} Approve / ${rejectVotes} Reject; ${finalQardHasan.requiredApprovals} required).`,
              details: [
                { label: 'Ballot Tally', value: `${approveVotes} Approve · ${rejectVotes} Reject` },
                { label: 'Revealed By', value: viewer.name },
              ],
              timestampIso: finalQardHasan.voteResultRevealedAt,
            },
          ]);
        }
      }

      broadcastRealtimeEvent('qardHasan:voted', { qardHasanId: id });
      broadcastRealtimeEvent('qardHasan:reviewed', {
        qardHasanId: id,
        borrowerId: (updatedQardHasan as QardHasanRequest).borrowerId,
        decision: passed ? 'approve' : 'reject',
      });
      broadcastRealtimeEvent('notification:created', {
        type: passed ? 'qard_hasan_approved_confirmation' : 'qard_hasan_rejected_notice',
      });
      broadcastRealtimeEvent('audit:updated', {
        action: passed ? 'QARD_HASAN_VOTE_REVEALED_APPROVED' : 'QARD_HASAN_VOTE_REVEALED_REJECTED',
        resourceType: 'qardHasan',
        resourceId: id,
      });

      res.json({
        qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'VOTING_NOT_OPEN') {
        res.status(409).json({ error: 'Voting is not currently open on this loan.' });
        return;
      }
      console.error('Reveal loan vote error:', err);
      res.status(500).json({ error: 'Failed to reveal loan vote results.' });
    }
  }
);

apiRouter.patch(
  '/qard-hasan/:id/admin-review',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const decision =
        req.body?.decision === 'approve'
          ? 'approve'
          : req.body?.decision === 'reject'
            ? 'reject'
            : null;
      const reviewNote = String(req.body?.reviewNote || '').trim();

      if (!decision) {
        res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
        return;
      }

      const viewer = req.authUser!;
      let updatedQardHasan: QardHasanRequest | null = null;
      let reviewedBorrowerId = '';

      await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;

        if (qardHasan.borrowerId === viewer.id) {
          throw new Error('CANNOT_SELF_REVIEW');
        }
        if (qardHasan.status !== 'pending_vote' && qardHasan.status !== 'pending_manager_review') {
          throw new Error('ALREADY_REVIEWED');
        }

        const reviewedAt = new Date().toISOString();
        qardHasan.adminDecision = decision === 'approve' ? 'approved' : 'rejected';
        qardHasan.adminReviewedAt = reviewedAt;
        qardHasan.adminReviewedBy = viewer.name;
        qardHasan.adminReviewNote = reviewNote || undefined;
        qardHasan.voteResultRevealed = true;
        reviewedBorrowerId = qardHasan.borrowerId;

        if (decision === 'approve') {
          const overview = buildDashboardOverview(draft, viewer);
          if (qardHasan.amount > overview.treasury.availableLiquidity) {
            throw new Error('INSUFFICIENT_LIQUIDITY');
          }
          qardHasan.status = 'approved_pending_disbursement';
          qardHasan.approvedAt = reviewedAt;
        } else {
          qardHasan.status = 'rejected';
        }

        updatedQardHasan = qardHasan;

        const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        if (borrower) {
          queueEmailNotification(draft, {
            type: decision === 'approve' ? 'qard_hasan_approved_confirmation' : 'qard_hasan_rejected_notice',
            recipientEmail: borrower.email,
            recipientName: borrower.name,
            recipientUserId: borrower.id,
            subject:
              decision === 'approve'
                ? `Qard Hasan Approved by Administration: ${qardHasan.applicationId || qardHasan.id}`
                : `Qard Hasan Request Declined: ${qardHasan.applicationId || qardHasan.id}`,
            body:
              decision === 'approve'
                ? `Assalamu Alaikum ${borrower.name}, your Qard Hasan request (${qardHasan.applicationId || qardHasan.id}) for ${qardHasan.amount} ${draft.fundConfig.currency} has been approved during administrative review by ${viewer.name} and queued for treasury disbursement.${reviewNote ? ` Note: ${reviewNote}` : ''}`
                : `Assalamu Alaikum ${borrower.name}, your Qard Hasan request (${qardHasan.applicationId || qardHasan.id}) for ${qardHasan.amount} ${draft.fundConfig.currency} was declined during administrative review by ${viewer.name}.${reviewNote ? ` Reason: ${reviewNote}` : ''}`,
            relatedId: qardHasan.id,
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: decision === 'approve' ? 'QARD_HASAN_ADMIN_APPROVED' : 'QARD_HASAN_ADMIN_REJECTED',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `${viewer.name} ${decision === 'approve' ? 'approved' : 'declined'} ${qardHasan.borrowerName}'s Qard Hasan request (${qardHasan.applicationId || qardHasan.id}) in administrative review`,
          payload: {
            qardHasanId: qardHasan.id,
            decision,
            reviewNote: reviewNote || undefined,
            resultingStatus: qardHasan.status,
          },
        });

        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan request not found.' });
        return;
      }

      {
        const finalQardHasan = updatedQardHasan as QardHasanRequest;
        const st = await loadDatabaseState();
        const borrower = st.users.find((u) => u.id === finalQardHasan.borrowerId);
        if (borrower?.email) {
          dispatchTransactionEmails([
            {
              to: borrower.email,
              recipientName: borrower.name,
              fundName: st.fundConfig.fundName,
              currency: st.fundConfig.currency,
              eventTitle:
                decision === 'approve'
                  ? 'Qard Hasan Approved by Administration'
                  : 'Qard Hasan Declined in Review',
              transactionType: 'Qard Hasan Review',
              referenceId: finalQardHasan.applicationId || finalQardHasan.id,
              amount: finalQardHasan.amount,
              statusLabel: decision === 'approve' ? 'Approved Pending Disbursement' : 'Declined',
              summaryText:
                decision === 'approve'
                  ? `Your Qard Hasan application (${finalQardHasan.applicationId || finalQardHasan.id}) was approved by ${viewer.name} and queued for disbursement.`
                  : `Your Qard Hasan application (${finalQardHasan.applicationId || finalQardHasan.id}) was declined by ${viewer.name}.${reviewNote ? ` Note: "${reviewNote}"` : ''}`,
              details: [{ label: 'Reviewed By', value: viewer.name }],
              timestampIso: finalQardHasan.adminReviewedAt,
            },
          ]);
        }
      }

      const notifType =
        decision === 'approve' ? 'qard_hasan_approved_confirmation' : 'qard_hasan_rejected_notice';
      broadcastRealtimeEvent('qardHasan:reviewed', {
        qardHasanId: id,
        borrowerId: reviewedBorrowerId,
        decision,
      });
      broadcastRealtimeEvent('qardHasan:voted', { qardHasanId: id });
      broadcastRealtimeEvent('notification:created', {
        type: notifType,
        recipientUserId: reviewedBorrowerId,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: decision === 'approve' ? 'QARD_HASAN_ADMIN_APPROVED' : 'QARD_HASAN_ADMIN_REJECTED',
        resourceType: 'qardHasan',
        resourceId: id,
      });
      res.json({
        qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: Committee members cannot approve or decline their own Qard Hasan loan request.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ALREADY_REVIEWED') {
        res.status(409).json({ error: 'This loan request is no longer pending review.' });
        return;
      }
      if (err instanceof Error && err.message === 'INSUFFICIENT_LIQUIDITY') {
        res.status(400).json({
          error: 'Insufficient available central treasury liquidity to approve this loan for disbursement.',
        });
        return;
      }
      console.error('Admin loan review error:', err);
      res.status(500).json({ error: 'Failed to process administrative loan review.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/accounts-priority-defer',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const note = String(req.body?.note || '').trim();
      const targetQardHasanIds = Array.isArray(req.body?.qardHasanIds)
        ? new Set((req.body.qardHasanIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean))
        : null;

      let deferredQardHasans: QardHasanRequest[] = [];
      let resultingPlan: ReturnType<typeof evaluateMonthlyCollectionPriorityPlan> | null = null;

      const latestState = await updateDatabaseState((draft) => {
        if (!hasAccountsCommitteeAccess(draft, viewer)) {
          throw new Error('NOT_ACCOUNTS_COMMITTEE_MEMBER');
        }

        const now = new Date();
        const plan = evaluateMonthlyCollectionPriorityPlan(draft, now);
        const nextMonthKey = shiftYearMonth(plan.monthKey, 1);
        const nowIso = now.toISOString();

        const candidates = (plan.priorityQueue || []).filter((item) => {
          if (item.recommendedAction !== 'defer_next_month') return false;
          if (targetQardHasanIds && targetQardHasanIds.size > 0) return targetQardHasanIds.has(item.qardHasanId);
          return true;
        });

        for (const candidate of candidates) {
          const qardHasan = draft.qardHasans.find((l) => l.id === candidate.qardHasanId);
          if (!qardHasan) continue;
          if (qardHasan.borrowerId === viewer.id) continue;

          qardHasan.status = 'deferred_next_month';
          qardHasan.deferredFromMonth = plan.monthKey;
          qardHasan.deferredToMonth = nextMonthKey;
          qardHasan.deferralReason =
            note ||
            `Deferred to ${nextMonthKey} because ${plan.monthKey} monthly collection (${plan.monthlyTotalCollection}) was insufficient relative to higher-priority applications.`;
          qardHasan.deferredAt = nowIso;
          qardHasan.deferredBy = viewer.name;
          const breakdownRes = normalizeFundingBreakdown({
            qardHasanAmount: qardHasan.amount,
            requestedSource: 'monthly_savings',
          });
          qardHasan.accountsDecision = {
            decidedById: viewer.id,
            decidedByName: viewer.name,
            decidedByCode: viewer.memberCode,
            decidedAt: nowIso,
            action: 'defer_next_month',
            settlementChannel: 'central_account',
            fundingSource: 'monthly_savings',
            fundingBreakdown: breakdownRes.ok
              ? breakdownRes.fundingBreakdown
              : {
                  fromMonthlySavings: qardHasan.amount,
                  fromInstallmentRefunds: 0,
                  fromCentralOwnFund: 0,
                },
            scheduledForMonth: nextMonthKey,
            note: qardHasan.deferralReason,
            signatureHash: computeSha256Hash({
              kind: 'accounts_defer_next_month',
              qardHasanId: qardHasan.id,
              decidedBy: viewer.id,
              decidedAt: nowIso,
              nextMonthKey,
            }),
          };
          qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
            state: draft,
            qardHasan,
            nowIso,
          });
          deferredQardHasans.push(qardHasan);

          const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
          if (borrower) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_deferred_next_month',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Qard Hasan Carried Forward to ${nextMonthKey} (${qardHasan.applicationId || qardHasan.id})`,
              body: `Assalamu Alaikum ${borrower.name}, due to ${plan.monthKey} monthly collection capacity and urgent application priority order, Accounts Committee scheduled your Qard Hasan (${qardHasan.applicationId || qardHasan.id}, ${qardHasan.amount} ${draft.fundConfig.currency}) for priority review in ${nextMonthKey}.`,
              relatedId: qardHasan.id,
            });
          }
        }

        if (deferredQardHasans.length > 0) {
          appendAuditLog(draft, {
            actor: viewer,
            action: 'ACCOUNTS_PRIORITY_BATCH_DEFERRAL',
            resourceType: 'qardHasan',
            resourceId: deferredQardHasans[0].id,
            summary: `${viewer.name} (Accounts) deferred ${deferredQardHasans.length} lower-priority Qard Hasan loan(s) to ${nextMonthKey} due to ${plan.monthKey} collection shortfall`,
            payload: {
              monthKey: plan.monthKey,
              nextMonthKey,
              shortfallAmount: plan.shortfallAmount,
              deferredQardHasanIds: deferredQardHasans.map((l) => l.id),
            },
          });
        }

        resultingPlan = evaluateMonthlyCollectionPriorityPlan(draft, now);
        return draft;
      });

      if (deferredQardHasans.length > 0) {
        broadcastRealtimeEvent('qardHasan:reviewed', {
          decision: 'deferred_next_month',
          deferredCount: deferredQardHasans.length,
        });
        broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_deferred_next_month' });
        broadcastRealtimeEvent('audit:updated', {
          action: 'ACCOUNTS_PRIORITY_BATCH_DEFERRAL',
          resourceType: 'qardHasan',
          resourceId: deferredQardHasans[0].id,
        });
      }

      res.json({
        deferredQardHasans: deferredQardHasans.map((l) => hydrateQardHasanForViewer(l, viewer, latestState)),
        monthlyLiquidityPlan: resultingPlan,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only active Accounts Committee members can execute priority next-month deferral.',
        });
        return;
      }
      console.error('Accounts priority deferral error:', err);
      res.status(500).json({ error: 'Failed to process priority next-month deferral.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/accounts-return-to-shura',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const note = String(req.body?.note || '').trim();
      const targetQardHasanIds = Array.isArray(req.body?.qardHasanIds)
        ? new Set((req.body.qardHasanIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean))
        : null;

      let returnedQardHasans: QardHasanRequest[] = [];
      let shuraReturnEmails: TransactionEmailSummaryInput[] = [];
      let collectionGoal = 0;
      let totalDemand = 0;
      let monthKey = '';

      const latestState = await updateDatabaseState((draft) => {
        if (!hasAccountsCommitteeAccess(draft, viewer)) {
          throw new Error('NOT_ACCOUNTS_COMMITTEE_MEMBER');
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const overview = buildDashboardOverview(draft, viewer);
        monthKey = overview.treasury.thisMonthKey;
        const monthlySavingsTarget = overview.treasury.thisMonthSavingTarget || 0;
        const monthlyKistiTarget = overview.treasury.thisMonthHasanInstallmentNeed || 0;
        collectionGoal = round2(monthlySavingsTarget + monthlyKistiTarget);

        const eligibleQardHasans = draft.qardHasans.filter(
          (l) =>
            (l.status === 'pending_accounts_decision' ||
              l.status === 'approved_pending_disbursement') &&
            l.centralChequeDisbursement?.status !== 'pending_bank_entry'
        );

        totalDemand = round2(eligibleQardHasans.reduce((sum, l) => sum + l.amount, 0));

        const targets =
          targetQardHasanIds && targetQardHasanIds.size > 0
            ? eligibleQardHasans.filter((l) => targetQardHasanIds.has(l.id))
            : eligibleQardHasans;

        if (targets.length === 0) {
          throw new Error('NO_APPLICATIONS_TO_RETURN');
        }

        const reason =
          note ||
          `Total Shura-approved Qard Hasan demand (${totalDemand} ${draft.fundConfig.currency}) exceeds this month's collection goal (${collectionGoal} ${draft.fundConfig.currency}). Please re-order priority, waitlist lower-priority applications for next month, or mark approved ones for central fund cheque disbursement.`;

        for (const qardHasan of targets) {
          qardHasan.status = 'pending_accounts_decision';
          qardHasan.shuraPriorityReview = {
            returnedById: viewer.id,
            returnedByName: viewer.name,
            returnedByCode: viewer.memberCode,
            returnedAt: nowIso,
            reason,
            monthKey,
            totalDemand,
            collectionGoal,
          };
          returnedQardHasans.push(qardHasan);
        }

        const access = getMemberCommitteeAccess(draft, '');
        const seenShuraIds = new Set<string>();
        const shuraUsers = access.shuraMembers
          .map((seat) => draft.users.find((u) => u.id === seat.memberId && u.status === 'active'))
          .filter((u): u is StoredUser => {
            if (!u || seenShuraIds.has(u.id)) return false;
            seenShuraIds.add(u.id);
            return true;
          });
        const appIds = returnedQardHasans.map((l) => l.applicationId || l.id).join(', ');
        for (const shuraUser of shuraUsers) {
          queueEmailNotification(draft, {
            type: 'qard_hasan_shura_review_requested',
            recipientEmail: shuraUser.email,
            recipientName: shuraUser.name,
            recipientUserId: shuraUser.id,
            subject: `Priority Re-Order Requested by Accounts Committee (${returnedQardHasans.length})`,
            body: `Assalamu Alaikum ${shuraUser.name}, Accounts Committee member ${viewer.name} returned ${returnedQardHasans.length} approved Qard Hasan application(s) (${appIds}) for priority re-ordering. Total demand: ${totalDemand} ${draft.fundConfig.currency} vs. ${monthKey} collection goal: ${collectionGoal} ${draft.fundConfig.currency}. Reason: "${reason}". Please waitlist next-month applications or mark eligible ones for central fund cheque disbursement.`,
            relatedId: returnedQardHasans[0].id,
          });
        }
        shuraReturnEmails = shuraUsers
          .filter((u) => Boolean(u.email))
          .map((shuraUser) => ({
            to: shuraUser.email,
            recipientName: shuraUser.name,
            fundName: draft.fundConfig.fundName,
            currency: draft.fundConfig.currency,
            eventTitle: `Priority Re-Order Requested (${returnedQardHasans.length})`,
            transactionType: 'Qard Hasan Priority Review',
            referenceId: appIds,
            amount: totalDemand,
            statusLabel: 'Returned to Shura Desk',
            summaryText: `Accounts Committee member ${viewer.name} returned ${returnedQardHasans.length} approved Qard Hasan application(s) (${appIds}) for priority re-ordering. Reason: "${reason}".`,
            details: [
              { label: 'Applications', value: appIds },
              { label: 'Collection Goal', value: `${collectionGoal} ${draft.fundConfig.currency}` },
              { label: 'Total Demand', value: `${totalDemand} ${draft.fundConfig.currency}` },
            ],
            timestampIso: nowIso,
          }));

        appendAuditLog(draft, {
          actor: viewer,
          action: 'ACCOUNTS_RETURNED_QARD_HASANS_TO_SHURA',
          resourceType: 'qardHasan',
          resourceId: returnedQardHasans[0].id,
          summary: `${viewer.name} (Accounts) returned ${returnedQardHasans.length} Qard Hasan application(s) to Shura for priority re-ordering (Demand ${totalDemand} vs Goal ${collectionGoal})`,
          payload: {
            monthKey,
            collectionGoal,
            totalDemand,
            returnedQardHasanIds: returnedQardHasans.map((l) => l.id),
            note: reason,
          },
        });

        return draft;
      });

      if (shuraReturnEmails.length > 0) {
        dispatchTransactionEmails(shuraReturnEmails);
      }

      broadcastRealtimeEvent('qardHasan:reviewed', {
        decision: 'returned_to_shura',
        count: returnedQardHasans.length,
      });
      broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_shura_review_requested' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'ACCOUNTS_RETURNED_QARD_HASANS_TO_SHURA',
        resourceType: 'qardHasan',
        resourceId: returnedQardHasans[0].id,
      });

      res.json({
        returnedQardHasans: returnedQardHasans.map((l) => hydrateQardHasanForViewer(l, viewer, latestState)),
        monthKey,
        collectionGoal,
        totalDemand,
        overage: round2(Math.max(0, totalDemand - collectionGoal)),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only seated Accounts Committee members can return applications to Shura.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NO_APPLICATIONS_TO_RETURN') {
        res.status(409).json({
          error: 'No eligible Shura-approved applications are waiting for this month.',
        });
        return;
      }
      console.error('Return loans to Shura error:', err);
      res.status(500).json({ error: 'Failed to return applications to Shura Committee.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/:id/shura-priority-action',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const rawAction = String(req.body?.action || '').trim();
      const action =
        rawAction === 'waitlist_next_month' ||
        rawAction === 'mark_central_cheque' ||
        rawAction === 'keep_this_month'
          ? rawAction
          : null;
      if (!action) {
        res.status(400).json({
          error: 'Action must be "waitlist_next_month", "mark_central_cheque", or "keep_this_month".',
        });
        return;
      }
      const note = String(req.body?.note || '').trim();
      const requestedDeferMonth = String(req.body?.deferToMonth || '').trim();
      let updatedQardHasan: QardHasanRequest | null = null;

      const latestState = await updateDatabaseState((draft) => {
        if (!hasShuraCommitteeAccess(draft, viewer)) {
          throw new Error('NOT_SHURA_COMMITTEE_MEMBER');
        }
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;
        if (qardHasan.borrowerId === viewer.id) {
          throw new Error('CANNOT_SELF_REVIEW');
        }
        if (
          qardHasan.status !== 'pending_accounts_decision' &&
          qardHasan.status !== 'approved_pending_disbursement' &&
          qardHasan.status !== 'deferred_next_month'
        ) {
          throw new Error('INVALID_STATUS_FOR_SHURA_PRIORITY');
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const { monthKey: currentMonthKey } = getDhakaCurrentYearMonth(now);
        const nextMonthKey =
          requestedDeferMonth && /^\d{4}-\d{2}$/.test(requestedDeferMonth)
            ? requestedDeferMonth
            : shiftYearMonth(currentMonthKey, 1);
        const appId = qardHasan.applicationId || qardHasan.id;
        const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        const access = getMemberCommitteeAccess(draft, '');

        if (action === 'waitlist_next_month') {
          qardHasan.status = 'deferred_next_month';
          qardHasan.deferredFromMonth = currentMonthKey;
          qardHasan.deferredToMonth = nextMonthKey;
          qardHasan.deferralReason =
            note ||
            `Placed on ${nextMonthKey} waiting list by Shura Committee after priority review against ${currentMonthKey} collection goal.`;
          qardHasan.deferredAt = nowIso;
          qardHasan.deferredBy = viewer.name;
          qardHasan.shuraPriorityReview = undefined;
          if (qardHasan.centralChequeDisbursement?.status === 'pending_bank_entry') {
            qardHasan.centralChequeDisbursement = undefined;
          }

          if (borrower) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_deferred_next_month',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Qard Hasan Waitlisted for ${nextMonthKey} (${appId})`,
              body: `Assalamu Alaikum ${borrower.name}, following priority review against this month's collection goal, Shura Committee placed your Qard Hasan application (${appId}, ${qardHasan.amount} ${draft.fundConfig.currency}) on the waiting list for ${nextMonthKey}.`,
              relatedId: qardHasan.id,
            });
          }

          appendAuditLog(draft, {
            actor: viewer,
            action: 'SHURA_WAITLISTED_QARD_HASAN_NEXT_MONTH',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `${viewer.name} (Shura) waitlisted ${appId} (${qardHasan.amount}) for ${nextMonthKey}`,
            payload: { qardHasanId: qardHasan.id, nextMonthKey, note: qardHasan.deferralReason },
          });
        } else if (action === 'mark_central_cheque') {
          qardHasan.status = 'approved_pending_disbursement';
          qardHasan.shuraPriorityReview = undefined;
          qardHasan.deferralReason = undefined;
          qardHasan.deferredAt = undefined;
          qardHasan.deferredBy = undefined;
          qardHasan.centralChequeDisbursement = {
            status: 'pending_bank_entry',
            markedById: viewer.id,
            markedByName: viewer.name,
            markedByCode: viewer.memberCode,
            markedAt: nowIso,
            ...(note ? { note } : {}),
          };
          const breakdownRes = normalizeFundingBreakdown({
            qardHasanAmount: qardHasan.amount,
            requestedSource: qardHasan.accountsDecision?.fundingSource || 'central_own_fund',
          });
          qardHasan.accountsDecision = {
            decidedById: viewer.id,
            decidedByName: viewer.name,
            decidedByCode: viewer.memberCode,
            decidedAt: nowIso,
            action: 'approve_allocate',
            settlementChannel: 'central_account',
            fundingSource: qardHasan.accountsDecision?.fundingSource || 'central_own_fund',
            fundingBreakdown: breakdownRes.ok
              ? breakdownRes.fundingBreakdown
              : {
                  fromMonthlySavings: 0,
                  fromInstallmentRefunds: 0,
                  fromCentralOwnFund: qardHasan.amount,
                },
            note:
              note ||
              `Marked by Shura Committee (${viewer.name}) for central fund cheque disbursement by any Bank Account Holder.`,
            signatureHash: computeSha256Hash({
              kind: 'shura_mark_central_cheque',
              qardHasanId: qardHasan.id,
              markedBy: viewer.id,
              markedAt: nowIso,
            }),
          };

          const bankHolderUsers = access.bankHolderMembers
            .map((seat) => draft.users.find((u) => u.id === seat.memberId && u.status === 'active'))
            .filter((u): u is StoredUser => Boolean(u));
          for (const holder of bankHolderUsers) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_accounts_handover',
              recipientEmail: holder.email,
              recipientName: holder.name,
              recipientUserId: holder.id,
              subject: `Cheque Disbursement Ready: ${appId} (${qardHasan.amount} ${draft.fundConfig.currency})`,
              body: `Assalamu Alaikum ${holder.name}, Shura Committee member ${viewer.name} marked Qard Hasan application ${appId} for ${qardHasan.borrowerName} (${qardHasan.amount} ${draft.fundConfig.currency}) to be disbursed from the central fund by cheque. Any Bank Account Holder can enter the cheque transaction in Bank Desk to initiate this Qard Hasan.`,
              relatedId: qardHasan.id,
            });
          }
          if (borrower) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_approved_confirmation',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Qard Hasan Scheduled for Central Fund Cheque (${appId})`,
              body: `Assalamu Alaikum ${borrower.name}, Shura Committee marked your Qard Hasan application (${appId}, ${qardHasan.amount} ${draft.fundConfig.currency}) for disbursement from the central fund by cheque. Once a Bank Account Holder records the cheque transaction, your Qard Hasan will become active.`,
              relatedId: qardHasan.id,
            });
          }

          appendAuditLog(draft, {
            actor: viewer,
            action: 'SHURA_MARKED_QARD_HASAN_CENTRAL_CHEQUE',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `${viewer.name} (Shura) marked ${appId} (${qardHasan.amount}) for central fund cheque disbursement`,
            payload: { qardHasanId: qardHasan.id, note: note || undefined },
          });
        } else {
          qardHasan.status = 'approved_pending_disbursement';
          qardHasan.shuraPriorityReview = undefined;
          appendAuditLog(draft, {
            actor: viewer,
            action: 'SHURA_CONFIRMED_QARD_HASAN_THIS_MONTH',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `${viewer.name} (Shura) kept ${appId} (${qardHasan.amount}) prioritized for this month`,
            payload: { qardHasanId: qardHasan.id, note: note || undefined },
          });
        }

        qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
          state: draft,
          qardHasan,
          nowIso,
        });
        updatedQardHasan = qardHasan;
        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan request not found.' });
        return;
      }

      broadcastRealtimeEvent('qardHasan:reviewed', {
        qardHasanId: id,
        decision: action,
      });
      broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_accounts_handover' });
      broadcastRealtimeEvent('audit:updated', {
        action: `SHURA_PRIORITY_${action.toUpperCase()}`,
        resourceType: 'qardHasan',
        resourceId: id,
      });

      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer, latestState) });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_SHURA_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only seated Shura Committee members can update priority disposition.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: Shura members cannot prioritize their own loan application.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'INVALID_STATUS_FOR_SHURA_PRIORITY') {
        res.status(409).json({
          error: 'Only Shura-approved pending or waitlisted applications can be updated here.',
        });
        return;
      }
      console.error('Shura priority action error:', err);
      res.status(500).json({ error: 'Failed to update Shura priority disposition.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/:id/bank-cheque-disburse',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const chequeNumber = String(req.body?.chequeNumber || req.body?.transactionNumber || '').trim();
      const bankName = String(req.body?.bankName || req.body?.provider || '').trim();
      const chequeDate = String(req.body?.chequeDate || '').trim();
      const receiptPhotoUrl = String(req.body?.receiptPhotoUrl || '').trim();
      const entryNotes = String(req.body?.notes || '').trim();

      if (chequeNumber.length < 3) {
        res.status(400).json({
          error: 'A valid cheque number or transaction reference (at least 3 characters) is required.',
        });
        return;
      }
      if (receiptPhotoUrl && !isSafeUploadedUrl(receiptPhotoUrl)) {
        res.status(400).json({ error: 'Invalid cheque receipt attachment URL.' });
        return;
      }

      let updatedQardHasan: QardHasanRequest | null = null;

      const latestState = await updateDatabaseState((draft) => {
        const access = getEffectiveMemberCommitteeAccess(draft, viewer);
        if (!access.isBankHolderMember) {
          throw new Error('NOT_BANK_HOLDER_MEMBER');
        }
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;
        if (qardHasan.borrowerId === viewer.id) {
          throw new Error('CANNOT_SELF_REVIEW');
        }
        if (
          qardHasan.centralChequeDisbursement?.status !== 'pending_bank_entry' ||
          (qardHasan.status !== 'approved_pending_disbursement' &&
            qardHasan.status !== 'pending_accounts_decision')
        ) {
          throw new Error('NOT_MARKED_FOR_CENTRAL_CHEQUE');
        }

        const overview = buildDashboardOverview(draft, viewer);
        if (qardHasan.amount > overview.treasury.availableLiquidity) {
          throw new Error('INSUFFICIENT_LIQUIDITY');
        }

        const signedAt = new Date().toISOString();
        const finalBankName = bankName || 'Cooperative Central Bank';
        const breakdownRes = normalizeFundingBreakdown({
          qardHasanAmount: qardHasan.amount,
          requestedSource: qardHasan.accountsDecision?.fundingSource || 'central_own_fund',
          requestedBreakdown: qardHasan.accountsDecision?.fundingBreakdown,
        });
        const fundingSource: FundSourceKey = breakdownRes.ok
          ? breakdownRes.fundingSource
          : 'central_own_fund';
        const fundingBreakdown: FundSourceAllocationBreakdown = breakdownRes.ok
          ? breakdownRes.fundingBreakdown
          : {
              fromMonthlySavings: 0,
              fromInstallmentRefunds: 0,
              fromCentralOwnFund: qardHasan.amount,
            };

        const signatureHash = computeSha256Hash({
          kind: 'bank_cheque_disburse',
          qardHasanId: qardHasan.id,
          amount: qardHasan.amount,
          chequeNumber,
          bankName: finalBankName,
          enteredBy: viewer.id,
          signedAt,
        });

        qardHasan.status = 'active';
        qardHasan.approvedAt = qardHasan.approvedAt || signedAt;
        qardHasan.disbursedAt = signedAt;
        qardHasan.remainingBalance = qardHasan.amount;
        qardHasan.centralChequeDisbursement = {
          ...qardHasan.centralChequeDisbursement,
          status: 'disbursed',
          chequeNumber,
          ...(chequeDate ? { chequeDate } : {}),
          bankName: finalBankName,
          enteredById: viewer.id,
          enteredByName: viewer.name,
          enteredByCode: viewer.memberCode,
          enteredAt: signedAt,
          ...(receiptPhotoUrl ? { receiptPhotoUrl } : {}),
          ...(entryNotes ? { entryNotes } : {}),
        };
        qardHasan.disbursementSignature = {
          signedById: viewer.id,
          signedByName: viewer.name,
          signedByRole: viewer.role,
          signedAt,
          signatureHash,
          transactionNumber: chequeNumber,
        };
        qardHasan.accountsDisbursement = {
          disbursedById: viewer.id,
          disbursedByName: viewer.name,
          disbursedByCode: viewer.memberCode,
          disbursedByRole: viewer.role,
          disbursedAt: signedAt,
          channel: 'bank',
          provider: finalBankName,
          transactionNumber: chequeNumber,
          ...(receiptPhotoUrl ? { receiptPhotoUrl } : {}),
          ...(entryNotes ? { notes: entryNotes } : {}),
          signatureHash,
          settlementChannel: 'central_account',
          fundingSource,
          fundingBreakdown,
        };

        const dueDay = draft.fundConfig.monthlyDueDay ?? 10;
        if (!Array.isArray(qardHasan.installments) || qardHasan.installments.length === 0) {
          const perMonth = round2(qardHasan.amount / qardHasan.installmentMonths);
          qardHasan.installments = Array.from({ length: qardHasan.installmentMonths }, (_, idx) => {
            const amount =
              idx === qardHasan.installmentMonths - 1
                ? round2(qardHasan.amount - perMonth * (qardHasan.installmentMonths - 1))
                : perMonth;
            return {
              installmentNumber: idx + 1,
              dueDate: computeInstallmentDueDate(signedAt, idx + 1, dueDay),
              amount,
              paidAmount: 0,
              status: 'scheduled' as const,
            };
          });
        } else {
          qardHasan.installments = qardHasan.installments.map((inst, idx) => ({
            ...inst,
            dueDate: computeInstallmentDueDate(signedAt, idx + 1, dueDay),
          }));
        }

        qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
          state: draft,
          qardHasan,
          nowIso: signedAt,
        });

        const appId = qardHasan.applicationId || qardHasan.id;
        const firstDueDate =
          qardHasan.installments[0]?.dueDate || computeInstallmentDueDate(signedAt, 1, dueDay);
        const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        if (borrower) {
          queueEmailNotification(draft, {
            type: 'qard_hasan_disbursed_active',
            recipientEmail: borrower.email,
            recipientName: borrower.name,
            recipientUserId: borrower.id,
            subject: `Qard Hasan Disbursed by Cheque & Active: ${appId}`,
            body: `Assalamu Alaikum ${borrower.name}, Bank Account Holder ${viewer.name} recorded central fund cheque #${chequeNumber} (${finalBankName}) for ${qardHasan.amount} ${draft.fundConfig.currency} (${appId}). Your Qard Hasan is now active and your 1st installment due date is ${firstDueDate}.`,
            relatedId: qardHasan.id,
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: 'BANK_HOLDER_CHEQUE_DISBURSED_QARD_HASAN',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `${viewer.name} (Bank Account Holder) recorded cheque #${chequeNumber} (${finalBankName}) and initiated Qard Hasan ${appId} (${qardHasan.amount})`,
          payload: {
            qardHasanId: qardHasan.id,
            applicationId: appId,
            chequeNumber,
            bankName: finalBankName,
            chequeDate: chequeDate || undefined,
            amount: qardHasan.amount,
            firstInstallmentDueDate: firstDueDate,
            signatureHash,
          },
        });

        updatedQardHasan = qardHasan;
        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan request not found.' });
        return;
      }

      broadcastRealtimeEvent('qardHasan:reviewed', {
        qardHasanId: id,
        decision: 'active',
        via: 'central_cheque',
      });
      broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_disbursed_active' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'BANK_HOLDER_CHEQUE_DISBURSED_QARD_HASAN',
        resourceType: 'qardHasan',
        resourceId: id,
      });

      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer, latestState) });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_BANK_HOLDER_MEMBER') {
        res.status(403).json({
          error: 'Only seated Bank Account Holders can record central fund cheque disbursements.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: Bank Account Holders cannot disburse their own loan.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_MARKED_FOR_CENTRAL_CHEQUE') {
        res.status(409).json({
          error: 'This application is not currently marked for central fund cheque disbursement.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'INSUFFICIENT_LIQUIDITY') {
        res.status(400).json({
          error: 'Insufficient available cooperative fund liquidity to initiate this cheque disbursement.',
        });
        return;
      }
      console.error('Bank cheque disbursement error:', err);
      res.status(500).json({ error: 'Failed to record cheque disbursement and initiate Qard Hasan.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/:id/accounts-decision',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const rawAction = String(req.body?.action || '').trim();
      const action =
        rawAction === 'approve_allocate' ||
        rawAction === 'defer_next_month' ||
        rawAction === 'reactivate_deferred'
          ? rawAction
          : null;
      if (!action) {
        res.status(400).json({
          error:
            'Action must be "approve_allocate", "defer_next_month", or "reactivate_deferred".',
        });
        return;
      }

      const settlementChannel: SettlementChannel =
        req.body?.settlementChannel === 'p2p' ? 'p2p' : 'central_account';
      const note = String(req.body?.note || '').trim();
      const requestedDeferMonth = String(req.body?.deferToMonth || '').trim();

      let updatedQardHasan: QardHasanRequest | null = null;

      const latestState = await updateDatabaseState((draft) => {
        if (!hasAccountsCommitteeAccess(draft, viewer)) {
          throw new Error('NOT_ACCOUNTS_COMMITTEE_MEMBER');
        }

        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;

        if (qardHasan.borrowerId === viewer.id) {
          throw new Error('CANNOT_SELF_REVIEW');
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const { monthKey: currentMonthKey } = getDhakaCurrentYearMonth(now);
        const nextMonthKey =
          requestedDeferMonth && /^\d{4}-\d{2}$/.test(requestedDeferMonth)
            ? requestedDeferMonth
            : shiftYearMonth(currentMonthKey, 1);

        if (action === 'reactivate_deferred') {
          if (qardHasan.status !== 'deferred_next_month') {
            throw new Error('NOT_DEFERRED');
          }
          qardHasan.status = 'approved_pending_disbursement';
          qardHasan.deferralReason = undefined;
          qardHasan.deferredAt = undefined;
          qardHasan.deferredBy = undefined;
          qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
            state: draft,
            qardHasan,
            nowIso,
          });
          updatedQardHasan = qardHasan;

          appendAuditLog(draft, {
            actor: viewer,
            action: 'QARD_HASAN_REACTIVATED_FROM_DEFERRAL',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `${viewer.name} (Accounts) reactivated deferred loan ${qardHasan.applicationId || qardHasan.id} for current cycle`,
            payload: { qardHasanId: qardHasan.id, note: note || undefined },
          });
          return draft;
        }

        if (
          qardHasan.status !== 'approved_pending_disbursement' &&
          qardHasan.status !== 'pending_accounts_decision' &&
          qardHasan.status !== 'deferred_next_month'
        ) {
          throw new Error('NOT_READY_FOR_ACCOUNTS_DECISION');
        }
        if (qardHasan.shuraDeclineSummary) {
          throw new Error('NOT_READY_FOR_ACCOUNTS_DECISION');
        }
        if (Array.isArray(qardHasan.shuraReviews) && qardHasan.shuraReviews.length > 0) {
          const { approveCount, hasDecline } = countShuraApprovalsInRound(qardHasan);
          const requiredSigs = Math.max(
            1,
            qardHasan.shuraRequiredSignatures || getShuraRequiredSignatures(draft.fundConfig)
          );
          if (hasDecline || approveCount < requiredSigs) {
            throw new Error('NOT_READY_FOR_ACCOUNTS_DECISION');
          }
        }

        const breakdownRes = normalizeFundingBreakdown({
          qardHasanAmount: qardHasan.amount,
          requestedSource: req.body?.fundingSource,
          requestedBreakdown: req.body?.fundingBreakdown,
        });
        if (!breakdownRes.ok && 'error' in breakdownRes) {
          throw new Error(`INVALID_BREAKDOWN:${breakdownRes.error}`);
        }
        const { fundingSource, fundingBreakdown } = breakdownRes;

        if (action === 'defer_next_month') {
          qardHasan.status = 'deferred_next_month';
          qardHasan.deferredFromMonth = currentMonthKey;
          qardHasan.deferredToMonth = nextMonthKey;
          qardHasan.deferralReason =
            note || `Deferred to ${nextMonthKey} by Accounts Committee priority review.`;
          qardHasan.deferredAt = nowIso;
          qardHasan.deferredBy = viewer.name;
          qardHasan.accountsDecision = {
            decidedById: viewer.id,
            decidedByName: viewer.name,
            decidedByCode: viewer.memberCode,
            decidedAt: nowIso,
            action: 'defer_next_month',
            settlementChannel,
            fundingSource,
            fundingBreakdown,
            scheduledForMonth: nextMonthKey,
            note: qardHasan.deferralReason,
            signatureHash: computeSha256Hash({
              kind: 'accounts_decision',
              qardHasanId: qardHasan.id,
              action: 'defer_next_month',
              decidedBy: viewer.id,
              decidedAt: nowIso,
            }),
          };
          qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
            state: draft,
            qardHasan,
            nowIso,
          });
          updatedQardHasan = qardHasan;

          const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
          if (borrower) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_deferred_next_month',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Qard Hasan Deferred to ${nextMonthKey} (${qardHasan.applicationId || qardHasan.id})`,
              body: `Assalamu Alaikum ${borrower.name}, Accounts Committee reviewed ${qardHasan.applicationId || qardHasan.id} (${qardHasan.amount} ${draft.fundConfig.currency}) and scheduled disbursement for ${nextMonthKey}. Note: ${qardHasan.deferralReason}`,
              relatedId: qardHasan.id,
            });
          }

          appendAuditLog(draft, {
            actor: viewer,
            action: 'QARD_HASAN_DEFERRED_NEXT_MONTH',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `${viewer.name} (Accounts) deferred ${qardHasan.applicationId || qardHasan.id} to ${nextMonthKey}`,
            payload: {
              qardHasanId: qardHasan.id,
              deferredFromMonth: currentMonthKey,
              deferredToMonth: nextMonthKey,
              reason: qardHasan.deferralReason,
            },
          });
          return draft;
        }

        // approve_allocate
        if (settlementChannel === 'central_account') {
          const pools = computeSeparatedFundPools(draft);
          if (
            fundingBreakdown.fromMonthlySavings > 0 &&
            fundingBreakdown.fromMonthlySavings > pools.monthlySavingsAvailable + 0.05
          ) {
            throw new Error(
              `POOL_SHORTFALL:Monthly Savings (${pools.monthlySavingsAvailable})`
            );
          }
          if (
            fundingBreakdown.fromInstallmentRefunds > 0 &&
            fundingBreakdown.fromInstallmentRefunds > pools.installmentRefundsAvailable + 0.05
          ) {
            throw new Error(
              `POOL_SHORTFALL:Installment Refunds (${pools.installmentRefundsAvailable})`
            );
          }
          if (qardHasan.amount > pools.centralAccountCashBalance + 0.05) {
            throw new Error('INSUFFICIENT_CENTRAL_CASH');
          }
        }

        const decisionRecord: AccountsCommitteeDecision = {
          decidedById: viewer.id,
          decidedByName: viewer.name,
          decidedByCode: viewer.memberCode,
          decidedAt: nowIso,
          action: 'approve_allocate',
          settlementChannel,
          fundingSource,
          fundingBreakdown,
          scheduledForMonth: currentMonthKey,
          ...(note ? { note } : {}),
          signatureHash: computeSha256Hash({
            kind: 'accounts_decision',
            qardHasanId: qardHasan.id,
            action: 'approve_allocate',
            settlementChannel,
            fundingSource,
            fundingBreakdown,
            decidedBy: viewer.id,
            decidedAt: nowIso,
          }),
        };

        qardHasan.status = 'approved_pending_disbursement';
        qardHasan.accountsDecision = decisionRecord;
        qardHasan.deferralReason = undefined;
        qardHasan.deferredAt = undefined;
        qardHasan.deferredBy = undefined;
        qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
          state: draft,
          qardHasan,
          nowIso,
        });
        updatedQardHasan = qardHasan;

        const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        if (borrower) {
          queueEmailNotification(draft, {
            type: 'qard_hasan_accounts_handover',
            recipientEmail: borrower.email,
            recipientName: borrower.name,
            recipientUserId: borrower.id,
            subject: `Funding Plan Decided (${settlementChannel === 'p2p' ? 'P2P Direct' : 'Central Account'}): ${qardHasan.applicationId || qardHasan.id}`,
            body: `Assalamu Alaikum ${borrower.name}, Accounts Committee assigned ${qardHasan.applicationId || qardHasan.id} (${qardHasan.amount} ${draft.fundConfig.currency}) to ${settlementChannel === 'p2p' ? 'P2P Direct member transfers (acknowledge receipt as members send funds)' : 'Central Account Bank/MFS disbursement'} from ${fundingSource.replace(/_/g, ' ')}.`,
            relatedId: qardHasan.id,
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: 'ACCOUNTS_FUNDING_DECIDED',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `${viewer.name} (Accounts) allocated ${qardHasan.applicationId || qardHasan.id} via ${settlementChannel} from ${fundingSource}`,
          payload: {
            qardHasanId: qardHasan.id,
            settlementChannel,
            fundingSource,
            fundingBreakdown,
          },
        });

        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan request not found.' });
        return;
      }

      broadcastRealtimeEvent('qardHasan:reviewed', {
        qardHasanId: id,
        decision: action,
        status: (updatedQardHasan as QardHasanRequest).status,
      });
      broadcastRealtimeEvent('notification:created', {
        type:
          action === 'defer_next_month'
            ? 'qard_hasan_deferred_next_month'
            : 'qard_hasan_accounts_handover',
      });
      broadcastRealtimeEvent('audit:updated', {
        action:
          action === 'defer_next_month' ? 'QARD_HASAN_DEFERRED_NEXT_MONTH' : 'ACCOUNTS_FUNDING_DECIDED',
        resourceType: 'qardHasan',
        resourceId: id,
      });

      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer, latestState) });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only active Accounts Committee members can decide Qard Hasan funding or deferrals.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: Committee members cannot decide funding for their own loan.',
        });
        return;
      }
      if (err instanceof Error && err.message.startsWith('INVALID_BREAKDOWN:')) {
        res.status(400).json({ error: err.message.slice('INVALID_BREAKDOWN:'.length) });
        return;
      }
      if (err instanceof Error && err.message.startsWith('POOL_SHORTFALL:')) {
        res.status(400).json({
          error: `Selected fund pool lacks sufficient available liquidity: ${err.message.slice('POOL_SHORTFALL:'.length)}.`,
        });
        return;
      }
      if (err instanceof Error && err.message === 'INSUFFICIENT_CENTRAL_CASH') {
        res.status(400).json({
          error: 'Insufficient Central Account cash liquidity. Switch to P2P Direct or defer to next month.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_DEFERRED') {
        res.status(409).json({ error: 'Only deferred loans can be reactivated.' });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_READY_FOR_ACCOUNTS_DECISION') {
        res.status(409).json({
          error: 'Application must complete Shura verification before Accounts Committee decision.',
        });
        return;
      }
      console.error('Accounts decision error:', err);
      res.status(500).json({ error: 'Failed to save Accounts Committee decision.' });
    }
  }
);

async function handleQardHasanDisbursementRequest(req: AuthenticatedRequest, res: Response, requireTransactionNumber: boolean) {
  try {
    if (!(await assertStepUpTotp(req, res))) return;
    const { id } = req.params;
    const viewer = req.authUser!;
    const transactionNumber = String(req.body?.transactionNumber || '').trim();
    const channelRaw = req.body?.channel;
    const overrideChannel = channelRaw === 'bank' || channelRaw === 'mfs' ? channelRaw : undefined;
    const overrideProvider = String(req.body?.provider || '').trim();
    const receiptPhotoUrl = String(req.body?.receiptPhotoUrl || '').trim();
    const notes = String(req.body?.notes || '').trim();
    const requestedSettlementChannel: SettlementChannel | undefined =
      req.body?.settlementChannel === 'p2p'
        ? 'p2p'
        : req.body?.settlementChannel === 'central_account'
          ? 'central_account'
          : undefined;
    const requestedFundingSource = req.body?.fundingSource as FundSourceKey | undefined;
    const requestedFundingBreakdown = req.body?.fundingBreakdown as
      | Partial<FundSourceAllocationBreakdown>
      | undefined;

    if (
      requireTransactionNumber &&
      requestedSettlementChannel !== 'p2p' &&
      transactionNumber.length < 3
    ) {
      res.status(400).json({
        error: 'A valid Bank/MFS Transaction Number or Reference is required to confirm disbursement.',
      });
      return;
    }

    if (receiptPhotoUrl && !isSafeUploadedUrl(receiptPhotoUrl)) {
      res.status(400).json({ error: 'Invalid receipt attachment URL.' });
      return;
    }

    let updatedQardHasan: QardHasanRequest | null = null;

    const latestState = await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) return draft;

      if (!hasAccountsCommitteeAccess(draft, viewer)) {
        throw new Error('NOT_ACCOUNTS_COMMITTEE_MEMBER');
      }

      if (qardHasan.borrowerId === viewer.id) {
        throw new Error('CANNOT_SELF_REVIEW');
      }
      if (
        qardHasan.status !== 'approved_pending_disbursement' &&
        qardHasan.status !== 'pending_accounts_decision'
      ) {
        throw new Error('NOT_READY_FOR_DISBURSEMENT');
      }
      if (qardHasan.shuraDeclineSummary) {
        throw new Error('NOT_READY_FOR_DISBURSEMENT');
      }
      if (Array.isArray(qardHasan.shuraReviews) && qardHasan.shuraReviews.length > 0) {
        const { approveCount, hasDecline } = countShuraApprovalsInRound(qardHasan);
        const requiredSigs = Math.max(
          1,
          qardHasan.shuraRequiredSignatures || getShuraRequiredSignatures(draft.fundConfig)
        );
        if (hasDecline || approveCount < requiredSigs) {
          throw new Error('NOT_READY_FOR_DISBURSEMENT');
        }
      }

      const finalSettlementChannel: SettlementChannel =
        requestedSettlementChannel || qardHasan.accountsDecision?.settlementChannel || 'central_account';

      if (
        finalSettlementChannel === 'p2p' &&
        (qardHasan.p2pFundedAmount || 0) <= 0 &&
        transactionNumber.length < 3
      ) {
        // Still require either acknowledged P2P transfers or an explicit settlement reference when activating directly
        throw new Error('P2P_FUNDING_OR_REF_REQUIRED');
      }

      const breakdownRes = normalizeFundingBreakdown({
        qardHasanAmount: qardHasan.amount,
        requestedSource: requestedFundingSource || qardHasan.accountsDecision?.fundingSource,
        requestedBreakdown: requestedFundingBreakdown || qardHasan.accountsDecision?.fundingBreakdown,
      });
      if (!breakdownRes.ok && 'error' in breakdownRes) {
        throw new Error(`INVALID_BREAKDOWN:${breakdownRes.error}`);
      }
      const { fundingSource, fundingBreakdown } = breakdownRes;

      const overview = buildDashboardOverview(draft, viewer);
      if (qardHasan.amount > overview.treasury.availableLiquidity) {
        throw new Error('INSUFFICIENT_LIQUIDITY');
      }

      let existingSensitive: {
        emergencyContext?: string;
        disbursementAccount?: string;
        channel?: 'bank' | 'mfs';
        provider?: string;
      } = {};
      try {
        existingSensitive = decryptSensitiveObject(qardHasan.encryptedSensitiveNotes);
      } catch {
        existingSensitive = {};
      }

      const finalChannel = overrideChannel || existingSensitive.channel || 'bank';
      const finalProvider = overrideProvider || existingSensitive.provider || 'Bank / MFS Transfer';
      const signedAt = new Date().toISOString();
      const signatureHash = computeSha256Hash({
        disburse: qardHasan.id,
        applicationId: qardHasan.applicationId || qardHasan.id,
        amount: qardHasan.amount,
        signedBy: viewer.id,
        signedAt,
        settlementChannel: finalSettlementChannel,
        fundingSource,
        fundingBreakdown,
        channel: finalChannel,
        provider: finalProvider,
        transactionNumber: transactionNumber || undefined,
      });

      qardHasan.status = 'active';
      qardHasan.disbursedAt = signedAt;
      qardHasan.disbursementSignature = {
        signedById: viewer.id,
        signedByName: viewer.name,
        signedByRole: viewer.role,
        signedAt,
        signatureHash,
        ...(transactionNumber ? { transactionNumber } : {}),
      };

      const accountsDisbursement: AccountsDisbursementRecord = {
        disbursedById: viewer.id,
        disbursedByName: viewer.name,
        disbursedByCode: viewer.memberCode,
        disbursedByRole: viewer.role,
        disbursedAt: signedAt,
        channel: finalChannel,
        provider: finalProvider,
        transactionNumber: transactionNumber || (finalSettlementChannel === 'p2p' ? 'P2P-ACK-SETTLED' : qardHasan.id),
        ...(receiptPhotoUrl ? { receiptPhotoUrl } : {}),
        ...(notes ? { notes } : {}),
        signatureHash,
        settlementChannel: finalSettlementChannel,
        fundingSource,
        fundingBreakdown,
      };
      qardHasan.accountsDisbursement = accountsDisbursement;

      const dueDay = draft.fundConfig.monthlyDueDay ?? 10;
      qardHasan.installments = qardHasan.installments.map((inst, idx) => ({
        ...inst,
        dueDate: computeInstallmentDueDate(signedAt, idx + 1, dueDay),
      }));

      qardHasan.signedApplicationJson = buildSignedQardHasanApplicationJson({
        state: draft,
        qardHasan,
        sensitiveNotes: {
          emergencyContext: existingSensitive.emergencyContext || qardHasan.purpose,
          disbursementAccount: existingSensitive.disbursementAccount || '',
          channel: finalChannel,
          provider: finalProvider,
        },
        nowIso: signedAt,
      });

      const appId = qardHasan.applicationId || qardHasan.id;
      const firstDueDate =
        qardHasan.installments[0]?.dueDate || computeInstallmentDueDate(signedAt, 1, dueDay);
      const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
      if (borrower) {
        queueEmailNotification(draft, {
          type: 'qard_hasan_disbursed_active',
          recipientEmail: borrower.email,
          recipientName: borrower.name,
          recipientUserId: borrower.id,
          subject: `Qard Hasan Disbursed & Active: ${appId}`,
          body: `Assalamu Alaikum ${borrower.name}, Accounts Committee member ${viewer.name} finalized ${finalSettlementChannel === 'p2p' ? 'P2P Direct' : finalChannel.toUpperCase()} (${finalProvider}) disbursement of ${qardHasan.amount} ${draft.fundConfig.currency} for ${appId} from ${fundingSource.replace(/_/g, ' ')}.${transactionNumber ? ` TrxID: ${transactionNumber}.` : ''} Your Qard Hasan is now active and your 1st installment due date is ${firstDueDate}.`,
          relatedId: qardHasan.id,
        });
      }

      updatedQardHasan = qardHasan;

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_DISBURSED',
        resourceType: 'qardHasan',
        resourceId: qardHasan.id,
        summary: `${viewer.name} disbursed ${qardHasan.amount} via ${finalSettlementChannel} / ${finalChannel.toUpperCase()} (${finalProvider}) from ${fundingSource} to ${qardHasan.borrowerName} (${appId})${transactionNumber ? ` [Trx #${transactionNumber}]` : ''} — 1st installment ${firstDueDate}`,
        payload: {
          qardHasanId: qardHasan.id,
          applicationId: appId,
          borrowerId: qardHasan.borrowerId,
          amount: qardHasan.amount,
          settlementChannel: finalSettlementChannel,
          fundingSource,
          fundingBreakdown,
          channel: finalChannel,
          provider: finalProvider,
          transactionNumber: transactionNumber || undefined,
          firstInstallmentDueDate: firstDueDate,
          signatureHash,
        },
      });

      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan request not found.' });
      return;
    }

    const finalQardHasan = updatedQardHasan as QardHasanRequest;
    {
      const borrower = latestState.users.find((u) => u.id === finalQardHasan.borrowerId);
      if (borrower?.email) {
        const firstDue = finalQardHasan.installments[0]?.dueDate || '';
        dispatchTransactionEmails([
          {
            to: borrower.email,
            recipientName: borrower.name,
            fundName: latestState.fundConfig.fundName,
            currency: latestState.fundConfig.currency,
            eventTitle: 'Qard Hasan Disbursed & Active',
            transactionType: 'Loan Disbursement (0% Qard Hasan)',
            referenceId: finalQardHasan.applicationId || finalQardHasan.id,
            amount: finalQardHasan.amount,
            statusLabel: 'Active — Disbursed',
            summaryText: `${viewer.name} (Accounts Committee) completed treasury disbursement for your Qard Hasan loan (${finalQardHasan.applicationId || finalQardHasan.id}). Your ${finalQardHasan.installmentMonths}-month repayment schedule is now active.`,
            details: [
              ...(transactionNumber
                ? [{ label: 'Transaction Number', value: transactionNumber }]
                : []),
              {
                label: 'Fund Source',
                value: (finalQardHasan.accountsDisbursement?.fundingSource || 'monthly_savings').replace(/_/g, ' '),
              },
              { label: 'First Installment Date', value: firstDue || '10th of next month' },
              {
                label: 'Monthly Installment',
                value: `${finalQardHasan.monthlyInstallment} ${latestState.fundConfig.currency}`,
              },
              { label: 'Disbursed By', value: viewer.name },
            ],
            timestampIso: finalQardHasan.disbursedAt,
          },
        ]);
      }
    }

    broadcastRealtimeEvent('qardHasan:reviewed', {
      qardHasanId: id,
      applicationId: finalQardHasan.applicationId,
      borrowerId: finalQardHasan.borrowerId,
      decision: 'disbursed',
    });
    broadcastRealtimeEvent('notification:created', {
      type: 'qard_hasan_disbursed_active',
      recipientUserId: finalQardHasan.borrowerId,
    });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_DISBURSED',
      resourceType: 'qardHasan',
      resourceId: id,
    });

    res.json({ qardHasan: hydrateQardHasanForViewer(finalQardHasan, viewer, latestState) });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
      res.status(403).json({
        error: 'Only active Accounts Committee members can execute Bank/MFS disbursement.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
      res.status(403).json({
        error: 'Governance rule: Committee members cannot execute disbursement on their own loan.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'NOT_READY_FOR_DISBURSEMENT') {
      res.status(409).json({
        error: 'Application must receive all required Shura Committee signatures before disbursement.',
      });
      return;
    }
    if (err instanceof Error && err.message.startsWith('INVALID_BREAKDOWN:')) {
      res.status(400).json({ error: err.message.slice('INVALID_BREAKDOWN:'.length) });
      return;
    }
    if (err instanceof Error && err.message === 'P2P_FUNDING_OR_REF_REQUIRED') {
      res.status(400).json({
        error: 'Confirm either borrower P2P transfer acknowledgement(s) or a valid Transaction Number before activating.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'INSUFFICIENT_LIQUIDITY') {
      res.status(400).json({
        error: 'Insufficient available cooperative liquidity for disbursement.',
      });
      return;
    }
    console.error('Disbursement error:', err);
    res.status(500).json({ error: 'Failed to disburse loan.' });
  }
}

apiRouter.post(
  '/qard-hasan/:id/accounts-disburse',
  requireAuth,
  async (req: AuthenticatedRequest, res) => handleQardHasanDisbursementRequest(req, res, true)
);

apiRouter.post(
  '/qard-hasan/:id/disburse',
  requireAuth,
  async (req: AuthenticatedRequest, res) => handleQardHasanDisbursementRequest(req, res, false)
);

apiRouter.post(
  '/qard-hasan/:id/installments/submit-consolidated',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const requestedNumbersRaw = Array.isArray(req.body?.installmentNumbers)
        ? (req.body.installmentNumbers as unknown[])
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 1)
        : [];
      const requestedNumbers = Array.from(new Set(requestedNumbersRaw)).sort((a, b) => a - b);
      const requestedAmountRaw =
        req.body?.amount !== undefined && req.body?.amount !== ''
          ? Number(req.body.amount)
          : undefined;
      const channel = req.body?.channel === 'mfs' ? 'mfs' : 'bank';
      const providerName = String(req.body?.providerName || '').trim();
      const referenceId = String(req.body?.referenceId || '').trim();
      const senderAccount = String(req.body?.senderAccount || '').trim();
      const notes = String(req.body?.notes || '').trim();
      const receiptPhotoUrl = String(req.body?.receiptPhotoUrl || '').trim();
      const p2pAssignmentId = String(req.body?.p2pAssignmentId || '').trim();
      const settlementChannel: SettlementChannel =
        p2pAssignmentId || req.body?.settlementChannel === 'p2p' ? 'p2p' : 'central_account';
      let p2pTargetQardHasanId = String(req.body?.p2pTargetQardHasanId || '').trim();

      if (
        requestedAmountRaw !== undefined &&
        (!Number.isFinite(requestedAmountRaw) || requestedAmountRaw <= 0)
      ) {
        res.status(400).json({ error: 'Installment repayment amount must be greater than zero.' });
        return;
      }
      if (!providerName || !referenceId || !senderAccount) {
        res
          .status(400)
          .json({ error: 'Payment provider, sender account/number, and reference TrxID are required.' });
        return;
      }
      if (settlementChannel === 'p2p' && !p2pTargetQardHasanId && !p2pAssignmentId) {
        res.status(400).json({
          error: 'Select the approved Qard Hasan borrower to receive this P2P installment transfer.',
        });
        return;
      }
      if (receiptPhotoUrl && !isSafeUploadedUrl(receiptPhotoUrl)) {
        res.status(400).json({ error: 'Invalid repayment receipt attachment URL.' });
        return;
      }

      const viewer = req.authUser!;
      let updatedQardHasan: QardHasanRequest | null = null;
      let submittedTotalAmount = 0;
      let batchGroupId = '';
      let coveredAllocations: Array<{ installmentNumber: number; amount: number; dueDate?: string }> =
        [];

      const latestState = await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;

        if (qardHasan.borrowerId !== viewer.id && !hasAccountsCommitteeAccess(draft, viewer)) {
          throw new Error('FORBIDDEN');
        }
        if (qardHasan.status !== 'active') {
          throw new Error('QARD_HASAN_NOT_ACTIVE');
        }

        let linkedAssignment: P2pPaymentAssignment | undefined;
        if (p2pAssignmentId) {
          linkedAssignment = (draft.p2pAssignments || []).find((a) => a.id === p2pAssignmentId);
          if (!linkedAssignment) {
            throw new Error('P2P_ASSIGNMENT_NOT_FOUND');
          }
          if (linkedAssignment.payerUserId !== qardHasan.borrowerId) {
            throw new Error('P2P_ASSIGNMENT_NOT_YOURS');
          }
          if (linkedAssignment.paymentType !== 'installment') {
            throw new Error('P2P_ASSIGNMENT_TYPE_MISMATCH');
          }
          if (linkedAssignment.status !== 'assigned') {
            throw new Error('P2P_ASSIGNMENT_NOT_OPEN');
          }
          if (!p2pTargetQardHasanId) {
            p2pTargetQardHasanId = linkedAssignment.targetQardHasanId;
          }
        }

        const currentMonthKey = getDhakaCurrentYearMonth().monthKey;
        const openP2pByInst = getMemberOpenP2pAssignedByInstallment(
          draft.p2pAssignments,
          qardHasan.borrowerId
        );

        const sortedSchedule = [...(qardHasan.installments || [])].sort(
          (a, b) => a.installmentNumber - b.installmentNumber
        );

        if (
          linkedAssignment?.installmentAllocations &&
          linkedAssignment.installmentAllocations.length > 0 &&
          (requestedAmountRaw === undefined ||
            Math.abs(requestedAmountRaw - linkedAssignment.assignedAmount) < 0.01)
        ) {
          for (const alloc of linkedAssignment.installmentAllocations) {
            const inst = sortedSchedule.find((i) => i.installmentNumber === alloc.installmentNumber);
            if (!inst) throw new Error('INSTALLMENT_NOT_FOUND');
            const rem = getInstallmentRemainingDueBeforeP2p(inst);
            if (inst.status === 'paid' || rem < alloc.amount) {
              throw new Error('INSTALLMENT_ALREADY_SUBMITTED');
            }
          }
          coveredAllocations = linkedAssignment.installmentAllocations.map((a) => ({ ...a }));
          submittedTotalAmount = round2(
            coveredAllocations.reduce((sum, a) => sum + a.amount, 0)
          );
        } else {
          const targetInsts =
            requestedNumbers.length > 0
              ? requestedNumbers.map((num) => {
                  const found = sortedSchedule.find((i) => i.installmentNumber === num);
                  if (!found) throw new Error('INSTALLMENT_NOT_FOUND');
                  return found;
                })
              : sortedSchedule.filter((inst) => {
                  const dueMonth = (inst.dueDate || '').slice(0, 7);
                  const isDueNow = Boolean(dueMonth && dueMonth <= currentMonthKey) || inst.status === 'overdue';
                  return isDueNow && getInstallmentRemainingDueBeforeP2p(inst) > 0;
                });

          if (targetInsts.length === 0) {
            throw new Error('INSTALLMENT_ALREADY_SUBMITTED');
          }

          let openP2pTotalOnTargets = 0;
          const payableCandidates = targetInsts.map((inst) => {
            const remUnsettled = getInstallmentRemainingDueBeforeP2p(inst);
            const openP2pForInst = openP2pByInst.get(inst.installmentNumber) || 0;
            openP2pTotalOnTargets = round2(openP2pTotalOnTargets + openP2pForInst);
            const maxPayable =
              settlementChannel === 'central_account'
                ? round2(Math.max(0, remUnsettled - openP2pForInst))
                : remUnsettled;
            return {
              installmentNumber: inst.installmentNumber,
              remainingAmount: maxPayable,
              dueDate: inst.dueDate,
            };
          });

          const totalMaxPayable = round2(
            payableCandidates.reduce((sum, item) => sum + item.remainingAmount, 0)
          );
          if (totalMaxPayable <= 0) {
            if (settlementChannel === 'central_account' && openP2pTotalOnTargets > 0) {
              throw new Error(
                `P2P_RESERVED_FOR_INSTALLMENT:${targetInsts.map((i) => i.installmentNumber).join(',')}:${openP2pTotalOnTargets}`
              );
            }
            throw new Error('INSTALLMENT_ALREADY_SUBMITTED');
          }

          const resolvedTotal =
            requestedAmountRaw !== undefined
              ? round2(requestedAmountRaw)
              : linkedAssignment
                ? round2(Math.min(totalMaxPayable, linkedAssignment.assignedAmount))
                : totalMaxPayable;

          if (resolvedTotal <= 0 || resolvedTotal > totalMaxPayable) {
            if (settlementChannel === 'central_account' && openP2pTotalOnTargets > 0) {
              throw new Error(`CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE:${totalMaxPayable}`);
            }
            throw new Error(`INSTALLMENT_AMOUNT_EXCEEDS_DUE:${totalMaxPayable}`);
          }

          coveredAllocations = allocateInstallmentAmountFifo(resolvedTotal, payableCandidates);
          submittedTotalAmount = round2(
            coveredAllocations.reduce((sum, a) => sum + a.amount, 0)
          );
        }

        if (coveredAllocations.length === 0 || submittedTotalAmount <= 0) {
          throw new Error('INSTALLMENT_ALREADY_SUBMITTED');
        }

        let targetQardHasan: QardHasanRequest | undefined;
        let targetAccountMasked: string | undefined;
        if (settlementChannel === 'p2p') {
          targetQardHasan = draft.qardHasans.find((l) => l.id === p2pTargetQardHasanId);
          if (!targetQardHasan) {
            throw new Error('P2P_TARGET_QARD_HASAN_NOT_FOUND');
          }
          if (
            targetQardHasan.borrowerId === viewer.id ||
            targetQardHasan.borrowerId === qardHasan.borrowerId ||
            targetQardHasan.id === qardHasan.id
          ) {
            throw new Error('P2P_SELF_TRANSFER_FORBIDDEN');
          }
          if (
            targetQardHasan.status !== 'approved_pending_disbursement' &&
            targetQardHasan.status !== 'pending_accounts_decision' &&
            targetQardHasan.status !== 'active'
          ) {
            throw new Error('P2P_TARGET_QARD_HASAN_NOT_ELIGIBLE');
          }
          if (targetQardHasan.accountsDecision?.settlementChannel === 'central_account') {
            throw new Error('P2P_TARGET_IS_CENTRAL_ONLY');
          }
          if (!linkedAssignment) {
            const targetFunding = computeTargetQardHasanP2pFundingSummary(draft, targetQardHasan.id);
            if (
              targetFunding.remainingAssignableAmount <= 0 ||
              submittedTotalAmount > targetFunding.remainingAssignableAmount
            ) {
              throw new Error(
                `P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND:${targetFunding.remainingAssignableAmount}`
              );
            }
          }
          try {
            const dec = decryptSensitiveObject<{ disbursementAccount?: string }>(
              targetQardHasan.encryptedSensitiveNotes
            );
            if (dec.disbursementAccount) {
              targetAccountMasked = maskReference(dec.disbursementAccount);
            }
          } catch {
            targetAccountMasked = undefined;
          }
        }

        const nowIso = new Date().toISOString();
        const maskedRef = maskReference(referenceId);
        batchGroupId = `kisti-batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const coveredNumsLabel = coveredAllocations
          .map((a) => `#${a.installmentNumber}`)
          .join(', ');

        for (let idx = 0; idx < coveredAllocations.length; idx += 1) {
          const alloc = coveredAllocations[idx];
          const inst = qardHasan.installments.find((i) => i.installmentNumber === alloc.installmentNumber);
          if (!inst) throw new Error('INSTALLMENT_NOT_FOUND');

          const encryptedReceipt = encryptSensitiveObject({
            referenceId,
            senderAccount,
            notes:
              notes ||
              `Consolidated installment payment (${coveredNumsLabel}, #${alloc.installmentNumber})`,
          });

          const subEntry: InstallmentSubmissionEntry = {
            id: `inst-sub-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            amount: round2(alloc.amount),
            status: settlementChannel === 'p2p' ? 'awaiting_recipient_ack' : 'pending_verification',
            settlementChannel,
            batchGroupId,
            ...(settlementChannel === 'p2p' && targetQardHasan
              ? {
                  ...(linkedAssignment ? { p2pAssignmentId: linkedAssignment.id } : {}),
                  p2pTargetQardHasanId: targetQardHasan.id,
                  p2pTargetApplicationId: targetQardHasan.applicationId || targetQardHasan.id,
                  p2pRecipientUserId: targetQardHasan.borrowerId,
                  p2pRecipientName: targetQardHasan.borrowerName,
                  p2pRecipientCode: targetQardHasan.borrowerCode,
                  p2pRecipientAccountMasked: targetAccountMasked,
                  p2pPayerConfirmedAt: nowIso,
                }
              : {}),
            submittedAt: nowIso,
            repaymentChannel: channel,
            repaymentProvider: providerName,
            maskedReference: maskedRef,
            receiptPhotoUrl: receiptPhotoUrl || undefined,
            encryptedReceipt,
          };

          inst.partialSubmissions = Array.isArray(inst.partialSubmissions)
            ? [...inst.partialSubmissions, subEntry]
            : [subEntry];
          inst.pendingAmount = getInstallmentPendingAmount(inst);
          inst.status =
            settlementChannel === 'p2p' ? 'awaiting_recipient_ack' : 'pending_verification';
          inst.settlementChannel = settlementChannel;
          if (settlementChannel === 'p2p' && targetQardHasan) {
            inst.p2pAssignmentId = linkedAssignment?.id;
            inst.p2pTargetQardHasanId = targetQardHasan.id;
            inst.p2pTargetApplicationId = targetQardHasan.applicationId || targetQardHasan.id;
            inst.p2pRecipientUserId = targetQardHasan.borrowerId;
            inst.p2pRecipientName = targetQardHasan.borrowerName;
            inst.p2pRecipientCode = targetQardHasan.borrowerCode;
            inst.p2pRecipientAccountMasked = targetAccountMasked;
            inst.p2pPayerConfirmedAt = nowIso;
          } else {
            inst.p2pAssignmentId = undefined;
            inst.p2pTargetQardHasanId = undefined;
            inst.p2pTargetApplicationId = undefined;
            inst.p2pRecipientUserId = undefined;
            inst.p2pRecipientName = undefined;
            inst.p2pRecipientCode = undefined;
            inst.p2pRecipientAccountMasked = undefined;
            inst.p2pPayerConfirmedAt = undefined;
          }
          inst.submittedAt = nowIso;
          inst.repaymentChannel = channel;
          inst.repaymentProvider = providerName;
          inst.maskedReference = maskedRef;
          inst.receiptPhotoUrl = receiptPhotoUrl || undefined;
          inst.encryptedReceipt = encryptedReceipt;
        }

        if (settlementChannel === 'p2p' && linkedAssignment) {
          linkedAssignment.status = 'submitted';
          linkedAssignment.linkedTransactionId = `${qardHasan.id}#batch#${batchGroupId}`;
          linkedAssignment.installmentNumbers = coveredAllocations.map((a) => a.installmentNumber);
          linkedAssignment.submittedAt = nowIso;
          linkedAssignment.updatedAt = nowIso;
        }

        updatedQardHasan = qardHasan;

        if (settlementChannel === 'p2p' && targetQardHasan) {
          const recipientUser = draft.users.find((u) => u.id === targetQardHasan!.borrowerId);
          if (recipientUser) {
            queueEmailNotification(draft, {
              type: 'p2p_transfer_ack_requested',
              recipientEmail: recipientUser.email,
              recipientName: recipientUser.name,
              recipientUserId: recipientUser.id,
              subject: `P2P Installment Transfer Sent (${coveredNumsLabel}) — Please Acknowledge (${submittedTotalAmount} ${draft.fundConfig.currency})`,
              body: `Assalamu Alaikum ${recipientUser.name}, ${viewer.name} sent consolidated Qard Hasan installment (${coveredNumsLabel}, totaling ${submittedTotalAmount} ${draft.fundConfig.currency}) via P2P (${providerName}, Ref ${maskedRef}) directly to your personal account for ${targetQardHasan.applicationId || targetQardHasan.id}. Please acknowledge receipt in the app to post this transaction.`,
              relatedId: `${qardHasan.id}#${coveredAllocations[0].installmentNumber}`,
            });
          }
        } else {
          const reviewers = resolveCentralDepositReviewers(draft);
          reviewers.forEach((acct) => {
            queueEmailNotification(draft, {
              type: 'qard_hasan_repayment_notice',
              recipientEmail: acct.email,
              recipientName: acct.name,
              recipientUserId: acct.id,
              subject: `Central Account Consolidated Installment Verification: ${qardHasan.applicationId || qardHasan.id} (${coveredNumsLabel})`,
              body: `${viewer.name} submitted consolidated installment (${coveredNumsLabel}) totaling ${submittedTotalAmount} ${draft.fundConfig.currency} for ${qardHasan.applicationId || qardHasan.id} to Central Account via ${providerName} (${maskedRef}). Please confirm bank SMS receipt to credit the Installment Refund pool.`,
              relatedId: `${qardHasan.id}#${coveredAllocations[0].installmentNumber}`,
            });
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action:
            settlementChannel === 'p2p' ? 'REPAYMENT_P2P_SUBMITTED' : 'REPAYMENT_SUBMITTED',
          resourceType: 'repayment',
          resourceId: `${qardHasan.id}#${coveredAllocations[0].installmentNumber}`,
          summary:
            settlementChannel === 'p2p' && targetQardHasan
              ? `${viewer.name} confirmed consolidated P2P installment ${coveredNumsLabel} (${submittedTotalAmount}) directly to ${targetQardHasan.borrowerName}`
              : `${viewer.name} submitted consolidated Central installment ${coveredNumsLabel} (${submittedTotalAmount}) via ${providerName}`,
          payload: {
            qardHasanId: qardHasan.id,
            batchGroupId,
            installmentNumbers: coveredAllocations.map((a) => a.installmentNumber),
            installmentAllocations: coveredAllocations,
            amount: submittedTotalAmount,
            channel,
            settlementChannel,
            p2pTargetQardHasanId: targetQardHasan?.id,
            providerName,
            maskedReference: maskedRef,
          },
        });

        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan not found.' });
        return;
      }

      const finalQardHasan = updatedQardHasan as QardHasanRequest;
      const borrower = latestState.users.find((u) => u.id === finalQardHasan.borrowerId);
      const coveredNumsLabel = coveredAllocations.map((a) => `#${a.installmentNumber}`).join(', ');
      if (borrower?.email) {
        dispatchTransactionEmails([
          {
            to: borrower.email,
            recipientName: borrower.name,
            fundName: latestState.fundConfig.fundName,
            currency: latestState.fundConfig.currency,
            eventTitle: `Qard Hasan Installment ${coveredNumsLabel} Submitted`,
            transactionType:
              settlementChannel === 'p2p'
                ? 'P2P Consolidated Loan Installment Repayment'
                : 'Consolidated Loan Installment Repayment',
            referenceId: `${finalQardHasan.id}#${coveredAllocations[0].installmentNumber}`,
            amount: submittedTotalAmount,
            statusLabel:
              settlementChannel === 'p2p'
                ? 'Awaiting Recipient Borrower Acknowledgement'
                : 'Pending Accounts Committee Verification',
            summaryText:
              settlementChannel === 'p2p'
                ? `Consolidated P2P installment transfer (${coveredNumsLabel}, ${submittedTotalAmount}) via ${providerName} was sent and awaits recipient acknowledgement.`
                : `Consolidated installment repayment (${coveredNumsLabel}, ${submittedTotalAmount}) via ${providerName} has been submitted for Accounts Committee verification.`,
            details: [
              { label: 'Loan ID', value: finalQardHasan.applicationId || finalQardHasan.id },
              { label: 'Covered Installments', value: coveredNumsLabel },
              {
                label: 'Settlement Mode',
                value: settlementChannel === 'p2p' ? 'P2P Direct' : 'Central Account',
              },
              { label: 'Provider / Channel', value: `${channel.toUpperCase()} · ${providerName}` },
              { label: 'Transaction Ref', value: maskReference(referenceId) },
            ],
            timestampIso: new Date().toISOString(),
          },
        ]);
      }

      broadcastRealtimeEvent('repayment:submitted', {
        qardHasanId: id,
        installmentNumber: coveredAllocations[0]?.installmentNumber,
        settlementChannel,
      });
      broadcastRealtimeEvent('notification:created', {
        type:
          settlementChannel === 'p2p' ? 'p2p_transfer_ack_requested' : 'qard_hasan_repayment_notice',
      });
      broadcastRealtimeEvent('audit:updated', {
        action: settlementChannel === 'p2p' ? 'REPAYMENT_P2P_SUBMITTED' : 'REPAYMENT_SUBMITTED',
        resourceType: 'repayment',
        resourceId: `${id}#${coveredAllocations[0]?.installmentNumber}`,
      });
      if (p2pAssignmentId) {
        broadcastRealtimeEvent('p2p:assignment-updated', {
          assignmentId: p2pAssignmentId,
          action: 'submitted',
          payerUserId: finalQardHasan.borrowerId,
        });
      }

      res.json({
        qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer, latestState),
        batchGroupId,
        coveredAllocations,
      });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('P2P_RESERVED_FOR_INSTALLMENT:')) {
        const [, instLabel, openAmt] = err.message.split(':');
        res.status(409).json({
          code: 'P2P_RESERVED_FOR_INSTALLMENT',
          error: `Installment #${instLabel} (${openAmt}) is already assigned for P2P transfer. Complete the P2P transfer or ask Accounts Committee to cancel the assignment before paying Central Account.`,
        });
        return;
      }
      if (
        err instanceof Error &&
        err.message.startsWith('CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE:')
      ) {
        const rem = err.message.slice('CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE:'.length);
        res.status(409).json({
          code: 'CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE',
          error: `Central Account installment payment cannot exceed your remaining unassigned balance (${rem}) after active P2P assignments.`,
        });
        return;
      }
      if (err instanceof Error && err.message.startsWith('P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND:')) {
        const cap = err.message.slice('P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND:'.length);
        res.status(400).json({
          code: 'P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND',
          error: `P2P transfer amount exceeds the recipient borrower's remaining demanded loan balance (${cap}).`,
        });
        return;
      }
      if (err instanceof Error && err.message.startsWith('INSTALLMENT_AMOUNT_EXCEEDS_DUE:')) {
        const rem = err.message.slice('INSTALLMENT_AMOUNT_EXCEEDS_DUE:'.length);
        res.status(400).json({
          error: `Repayment amount cannot exceed remaining unpaid installment balance (${rem}).`,
        });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Selected P2P payment assignment was not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_NOT_YOURS') {
        res.status(403).json({ error: 'This P2P payment assignment belongs to another member.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_TYPE_MISMATCH') {
        res.status(400).json({ error: 'This P2P assignment is for monthly savings, not installments.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_NOT_OPEN') {
        res.status(409).json({ error: 'This P2P payment assignment has already been submitted or closed.' });
        return;
      }
      if (err instanceof Error && err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'Only the borrower or treasury staff can submit installments.' });
        return;
      }
      if (err instanceof Error && err.message === 'QARD_HASAN_NOT_ACTIVE') {
        res.status(409).json({ error: 'Repayments can only be submitted on active disbursed loans.' });
        return;
      }
      if (err instanceof Error && err.message === 'INSTALLMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Installment number not found on this loan schedule.' });
        return;
      }
      if (err instanceof Error && err.message === 'INSTALLMENT_ALREADY_SUBMITTED') {
        res.status(409).json({ error: 'Installments are already paid or awaiting confirmation.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_TARGET_QARD_HASAN_NOT_FOUND') {
        res.status(404).json({ error: 'Selected P2P recipient loan was not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_SELF_TRANSFER_FORBIDDEN') {
        res.status(403).json({ error: 'You cannot route a P2P repayment to your own loan.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_TARGET_QARD_HASAN_NOT_ELIGIBLE') {
        res.status(409).json({ error: 'Selected loan is not eligible to receive P2P funds.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_TARGET_IS_CENTRAL_ONLY') {
        res.status(409).json({
          error: 'Accounts Committee designated that loan for Central Account payout, not P2P.',
        });
        return;
      }
      console.error('Submit consolidated installments error:', err);
      res.status(500).json({ error: 'Failed to submit consolidated installment repayment.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/:id/installments/:installmentNumber/submit',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id, installmentNumber } = req.params;
      const num = Number(installmentNumber);
      const requestedAmountRaw =
        req.body?.amount !== undefined && req.body?.amount !== ''
          ? Number(req.body.amount)
          : undefined;
      const channel = req.body?.channel === 'mfs' ? 'mfs' : 'bank';
      const providerName = String(req.body?.providerName || '').trim();
      const referenceId = String(req.body?.referenceId || '').trim();
      const senderAccount = String(req.body?.senderAccount || '').trim();
      const notes = String(req.body?.notes || '').trim();
      const receiptPhotoUrl = String(req.body?.receiptPhotoUrl || '').trim();
      const p2pAssignmentId = String(req.body?.p2pAssignmentId || '').trim();
      const settlementChannel: SettlementChannel =
        p2pAssignmentId || req.body?.settlementChannel === 'p2p' ? 'p2p' : 'central_account';
      let p2pTargetQardHasanId = String(req.body?.p2pTargetQardHasanId || '').trim();

      if (!Number.isInteger(num) || num < 1) {
        res.status(400).json({ error: 'Installment number must be a positive integer.' });
        return;
      }
      if (
        requestedAmountRaw !== undefined &&
        (!Number.isFinite(requestedAmountRaw) || requestedAmountRaw <= 0)
      ) {
        res.status(400).json({ error: 'Installment repayment amount must be greater than zero.' });
        return;
      }
      if (!providerName || !referenceId || !senderAccount) {
        res
          .status(400)
          .json({ error: 'Payment provider, sender account/number, and reference TrxID are required.' });
        return;
      }
      if (settlementChannel === 'p2p' && !p2pTargetQardHasanId && !p2pAssignmentId) {
        res.status(400).json({
          error: 'Select the approved Qard Hasan borrower to receive this P2P installment transfer.',
        });
        return;
      }
      if (receiptPhotoUrl && !isSafeUploadedUrl(receiptPhotoUrl)) {
        res.status(400).json({ error: 'Invalid repayment receipt attachment URL.' });
        return;
      }

      const viewer = req.authUser!;
      let updatedQardHasan: QardHasanRequest | null = null;
      let submittedEntryAmount = 0;

      const latestState = await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;

        if (qardHasan.borrowerId !== viewer.id && !hasAccountsCommitteeAccess(draft, viewer)) {
          throw new Error('FORBIDDEN');
        }
        if (qardHasan.status !== 'active') {
          throw new Error('QARD_HASAN_NOT_ACTIVE');
        }

        const inst = qardHasan.installments.find((i) => i.installmentNumber === num);
        if (!inst) {
          throw new Error('INSTALLMENT_NOT_FOUND');
        }
        const remainingUnsettled = getInstallmentRemainingDueBeforeP2p(inst);
        if (inst.status === 'paid' || remainingUnsettled <= 0) {
          throw new Error('INSTALLMENT_ALREADY_SUBMITTED');
        }

        const openP2pByInst = getMemberOpenP2pAssignedByInstallment(
          draft.p2pAssignments,
          qardHasan.borrowerId
        );
        const openP2pForInst = openP2pByInst.get(num) || 0;
        const maxCentralPayable = round2(Math.max(0, remainingUnsettled - openP2pForInst));
        if (settlementChannel === 'central_account' && openP2pForInst > 0 && maxCentralPayable <= 0) {
          throw new Error(`P2P_RESERVED_FOR_INSTALLMENT:${num}:${openP2pForInst}`);
        }

        let linkedAssignment: P2pPaymentAssignment | undefined;
        if (p2pAssignmentId) {
          linkedAssignment = (draft.p2pAssignments || []).find((a) => a.id === p2pAssignmentId);
          if (!linkedAssignment) {
            throw new Error('P2P_ASSIGNMENT_NOT_FOUND');
          }
          if (linkedAssignment.payerUserId !== qardHasan.borrowerId) {
            throw new Error('P2P_ASSIGNMENT_NOT_YOURS');
          }
          if (linkedAssignment.paymentType !== 'installment') {
            throw new Error('P2P_ASSIGNMENT_TYPE_MISMATCH');
          }
          if (linkedAssignment.status !== 'assigned') {
            throw new Error('P2P_ASSIGNMENT_NOT_OPEN');
          }
          if (!p2pTargetQardHasanId) {
            p2pTargetQardHasanId = linkedAssignment.targetQardHasanId;
          }
        }

        const defaultUnassignedAmount =
          settlementChannel === 'central_account' && openP2pForInst > 0
            ? maxCentralPayable
            : remainingUnsettled;
        const resolvedAmount =
          requestedAmountRaw !== undefined
            ? round2(requestedAmountRaw)
            : linkedAssignment
              ? round2(Math.min(remainingUnsettled, linkedAssignment.assignedAmount))
              : defaultUnassignedAmount;

        if (
          settlementChannel === 'central_account' &&
          openP2pForInst > 0 &&
          resolvedAmount > maxCentralPayable
        ) {
          throw new Error(`CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE:${maxCentralPayable}`);
        }
        if (resolvedAmount <= 0 || resolvedAmount > remainingUnsettled) {
          throw new Error(`INSTALLMENT_AMOUNT_EXCEEDS_DUE:${remainingUnsettled}`);
        }
        submittedEntryAmount = resolvedAmount;

        let targetQardHasan: QardHasanRequest | undefined;
        let targetAccountMasked: string | undefined;
        if (settlementChannel === 'p2p') {
          targetQardHasan = draft.qardHasans.find((l) => l.id === p2pTargetQardHasanId);
          if (!targetQardHasan) {
            throw new Error('P2P_TARGET_QARD_HASAN_NOT_FOUND');
          }
          if (
            targetQardHasan.borrowerId === viewer.id ||
            targetQardHasan.borrowerId === qardHasan.borrowerId ||
            targetQardHasan.id === qardHasan.id
          ) {
            throw new Error('P2P_SELF_TRANSFER_FORBIDDEN');
          }
          if (
            targetQardHasan.status !== 'approved_pending_disbursement' &&
            targetQardHasan.status !== 'pending_accounts_decision' &&
            targetQardHasan.status !== 'active'
          ) {
            throw new Error('P2P_TARGET_QARD_HASAN_NOT_ELIGIBLE');
          }
          if (targetQardHasan.accountsDecision?.settlementChannel === 'central_account') {
            throw new Error('P2P_TARGET_IS_CENTRAL_ONLY');
          }
          if (!linkedAssignment) {
            const targetFunding = computeTargetQardHasanP2pFundingSummary(draft, targetQardHasan.id);
            if (
              targetFunding.remainingAssignableAmount <= 0 ||
              resolvedAmount > targetFunding.remainingAssignableAmount
            ) {
              throw new Error(
                `P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND:${targetFunding.remainingAssignableAmount}`
              );
            }
          }
          try {
            const dec = decryptSensitiveObject<{ disbursementAccount?: string }>(
              targetQardHasan.encryptedSensitiveNotes
            );
            if (dec.disbursementAccount) {
              targetAccountMasked = maskReference(dec.disbursementAccount);
            }
          } catch {
            targetAccountMasked = undefined;
          }
        }

        const nowIso = new Date().toISOString();
        const encryptedReceipt = encryptSensitiveObject({
          referenceId,
          senderAccount,
          notes: notes || `Installment #${num} repayment`,
        });
        const maskedRef = maskReference(referenceId);
        const subEntry: InstallmentSubmissionEntry = {
          id: `inst-sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          amount: resolvedAmount,
          status: settlementChannel === 'p2p' ? 'awaiting_recipient_ack' : 'pending_verification',
          settlementChannel,
          ...(settlementChannel === 'p2p' && targetQardHasan
            ? {
                ...(linkedAssignment ? { p2pAssignmentId: linkedAssignment.id } : {}),
                p2pTargetQardHasanId: targetQardHasan.id,
                p2pTargetApplicationId: targetQardHasan.applicationId || targetQardHasan.id,
                p2pRecipientUserId: targetQardHasan.borrowerId,
                p2pRecipientName: targetQardHasan.borrowerName,
                p2pRecipientCode: targetQardHasan.borrowerCode,
                p2pRecipientAccountMasked: targetAccountMasked,
                p2pPayerConfirmedAt: nowIso,
              }
            : {}),
          submittedAt: nowIso,
          repaymentChannel: channel,
          repaymentProvider: providerName,
          maskedReference: maskedRef,
          receiptPhotoUrl: receiptPhotoUrl || undefined,
          encryptedReceipt,
        };

        inst.partialSubmissions = Array.isArray(inst.partialSubmissions)
          ? [...inst.partialSubmissions, subEntry]
          : [subEntry];
        inst.pendingAmount = getInstallmentPendingAmount(inst);
        inst.status = settlementChannel === 'p2p' ? 'awaiting_recipient_ack' : 'pending_verification';
        inst.settlementChannel = settlementChannel;
        if (settlementChannel === 'p2p' && targetQardHasan) {
          inst.p2pAssignmentId = linkedAssignment?.id;
          inst.p2pTargetQardHasanId = targetQardHasan.id;
          inst.p2pTargetApplicationId = targetQardHasan.applicationId || targetQardHasan.id;
          inst.p2pRecipientUserId = targetQardHasan.borrowerId;
          inst.p2pRecipientName = targetQardHasan.borrowerName;
          inst.p2pRecipientCode = targetQardHasan.borrowerCode;
          inst.p2pRecipientAccountMasked = targetAccountMasked;
          inst.p2pPayerConfirmedAt = nowIso;
          if (linkedAssignment) {
            linkedAssignment.status = 'submitted';
            linkedAssignment.linkedTransactionId = `${qardHasan.id}#${num}#${subEntry.id}`;
            linkedAssignment.installmentNumber = num;
            linkedAssignment.submittedAt = nowIso;
            linkedAssignment.updatedAt = nowIso;
          }
        } else {
          inst.p2pAssignmentId = undefined;
          inst.p2pTargetQardHasanId = undefined;
          inst.p2pTargetApplicationId = undefined;
          inst.p2pRecipientUserId = undefined;
          inst.p2pRecipientName = undefined;
          inst.p2pRecipientCode = undefined;
          inst.p2pRecipientAccountMasked = undefined;
          inst.p2pPayerConfirmedAt = undefined;
        }
        inst.submittedAt = nowIso;
        inst.repaymentChannel = channel;
        inst.repaymentProvider = providerName;
        inst.maskedReference = maskedRef;
        inst.receiptPhotoUrl = receiptPhotoUrl || undefined;
        inst.encryptedReceipt = encryptedReceipt;

        updatedQardHasan = qardHasan;

        if (settlementChannel === 'p2p' && targetQardHasan) {
          const recipientUser = draft.users.find((u) => u.id === targetQardHasan!.borrowerId);
          if (recipientUser) {
            queueEmailNotification(draft, {
              type: 'p2p_transfer_ack_requested',
              recipientEmail: recipientUser.email,
              recipientName: recipientUser.name,
              recipientUserId: recipientUser.id,
              subject: `P2P Installment Transfer Sent — Please Acknowledge Receipt (${resolvedAmount} ${draft.fundConfig.currency})`,
              body: `Assalamu Alaikum ${recipientUser.name}, ${viewer.name} sent Qard Hasan installment #${num} (${resolvedAmount} ${draft.fundConfig.currency}) via P2P (${providerName}, Ref ${maskedRef}) directly to your personal account for ${targetQardHasan.applicationId || targetQardHasan.id}. Please acknowledge receipt in the app to post this transaction.`,
              relatedId: `${qardHasan.id}#${num}`,
            });
          }
        } else {
          const reviewers = resolveCentralDepositReviewers(draft);
          reviewers.forEach((acct) => {
            queueEmailNotification(draft, {
              type: 'qard_hasan_repayment_notice',
              recipientEmail: acct.email,
              recipientName: acct.name,
              recipientUserId: acct.id,
              subject: `Central Account Installment Verification: ${qardHasan.applicationId || qardHasan.id} Installment #${num}`,
              body: `${viewer.name} submitted installment #${num} (${resolvedAmount} ${draft.fundConfig.currency}) for ${qardHasan.applicationId || qardHasan.id} to Central Account via ${providerName} (${maskedRef}). Please confirm bank SMS receipt to credit the Installment Refund pool.`,
              relatedId: `${qardHasan.id}#${num}`,
            });
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action:
            settlementChannel === 'p2p' ? 'REPAYMENT_P2P_SUBMITTED' : 'REPAYMENT_SUBMITTED',
          resourceType: 'repayment',
          resourceId: `${qardHasan.id}#${num}`,
          summary:
            settlementChannel === 'p2p' && targetQardHasan
              ? `${viewer.name} confirmed P2P installment #${num} (${resolvedAmount}) directly to ${targetQardHasan.borrowerName} awaiting recipient acknowledgement`
              : `${viewer.name} submitted Central installment #${num} repayment (${resolvedAmount}) via ${providerName}`,
          payload: {
            qardHasanId: qardHasan.id,
            installmentNumber: num,
            submissionId: subEntry.id,
            amount: resolvedAmount,
            channel,
            settlementChannel,
            p2pTargetQardHasanId: targetQardHasan?.id,
            providerName,
            maskedReference: maskedRef,
          },
        });

        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan not found.' });
        return;
      }

      {
        const finalQardHasan = updatedQardHasan as QardHasanRequest;
        const borrower = latestState.users.find((u) => u.id === finalQardHasan.borrowerId);
        const instItem = finalQardHasan.installments.find((i) => i.installmentNumber === num);
        if (borrower?.email && instItem) {
          dispatchTransactionEmails([
            {
              to: borrower.email,
              recipientName: borrower.name,
              fundName: latestState.fundConfig.fundName,
              currency: latestState.fundConfig.currency,
              eventTitle: `Qard Hasan Installment #${num} Submitted`,
              transactionType:
                settlementChannel === 'p2p'
                  ? 'P2P Loan Installment Repayment'
                  : 'Loan Installment Repayment',
              referenceId: `${finalQardHasan.id}#${num}`,
              amount: submittedEntryAmount || instItem.amount,
              statusLabel:
                settlementChannel === 'p2p'
                  ? 'Awaiting Recipient Borrower Acknowledgement'
                  : 'Pending Accounts Committee Verification',
              summaryText:
                settlementChannel === 'p2p'
                  ? `Installment #${num} P2P transfer (${submittedEntryAmount || instItem.amount}) via ${providerName} was sent to ${instItem.p2pRecipientName || 'designated recipient'} and awaits their receipt acknowledgement.`
                  : `Installment #${num} repayment (${submittedEntryAmount || instItem.amount}) via ${providerName} has been submitted for Accounts Committee verification.`,
              details: [
                { label: 'Loan ID', value: finalQardHasan.applicationId || finalQardHasan.id },
                {
                  label: 'Settlement Mode',
                  value: settlementChannel === 'p2p' ? 'P2P Direct' : 'Central Account',
                },
                { label: 'Provider / Channel', value: `${channel.toUpperCase()} · ${providerName}` },
                { label: 'Transaction Ref', value: maskReference(referenceId) },
              ],
              timestampIso: instItem.submittedAt,
            },
          ]);
        }
      }

      broadcastRealtimeEvent('repayment:submitted', {
        qardHasanId: id,
        installmentNumber: num,
        settlementChannel,
      });
      broadcastRealtimeEvent('notification:created', {
        type:
          settlementChannel === 'p2p' ? 'p2p_transfer_ack_requested' : 'qard_hasan_repayment_notice',
      });
      broadcastRealtimeEvent('audit:updated', {
        action: settlementChannel === 'p2p' ? 'REPAYMENT_P2P_SUBMITTED' : 'REPAYMENT_SUBMITTED',
        resourceType: 'repayment',
        resourceId: `${id}#${num}`,
      });
      if (p2pAssignmentId) {
        broadcastRealtimeEvent('p2p:assignment-updated', {
          assignmentId: p2pAssignmentId,
          action: 'submitted',
          payerUserId: (updatedQardHasan as QardHasanRequest).borrowerId,
        });
      }
      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer, latestState) });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('P2P_RESERVED_FOR_INSTALLMENT:')) {
        const [, instLabel, openAmt] = err.message.split(':');
        res.status(409).json({
          code: 'P2P_RESERVED_FOR_INSTALLMENT',
          error: `Installment #${instLabel} (${openAmt}) is already covered by an open P2P payment assignment. Complete the P2P transfer or ask Accounts Committee to cancel the assignment before paying Central Account.`,
        });
        return;
      }
      if (
        err instanceof Error &&
        err.message.startsWith('CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE:')
      ) {
        const rem = err.message.slice('CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE:'.length);
        res.status(409).json({
          code: 'CENTRAL_INSTALLMENT_EXCEEDS_UNASSIGNED_DUE',
          error: `Central Account installment payment cannot exceed your remaining unassigned balance (${rem}) after active P2P assignments.`,
        });
        return;
      }
      if (err instanceof Error && err.message.startsWith('P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND:')) {
        const cap = err.message.slice('P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND:'.length);
        res.status(400).json({
          code: 'P2P_EXCEEDS_TARGET_QARD_HASAN_DEMAND',
          error: `P2P transfer amount exceeds the recipient borrower's remaining demanded loan balance (${cap}).`,
        });
        return;
      }
      if (err instanceof Error && err.message.startsWith('INSTALLMENT_AMOUNT_EXCEEDS_DUE:')) {
        const rem = err.message.slice('INSTALLMENT_AMOUNT_EXCEEDS_DUE:'.length);
        res.status(400).json({
          error: `Repayment amount cannot exceed remaining unpaid installment balance (${rem}).`,
        });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Selected P2P payment assignment was not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_NOT_YOURS') {
        res.status(403).json({ error: 'This P2P payment assignment belongs to another member.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_TYPE_MISMATCH') {
        res.status(400).json({ error: 'This P2P assignment is for monthly savings, not installments.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_NOT_OPEN') {
        res.status(409).json({ error: 'This P2P payment assignment has already been submitted or closed.' });
        return;
      }
      if (err instanceof Error && err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'Only the borrower or treasury staff can submit installments.' });
        return;
      }
      if (err instanceof Error && err.message === 'QARD_HASAN_NOT_ACTIVE') {
        res.status(409).json({ error: 'Repayments can only be submitted on active disbursed loans.' });
        return;
      }
      if (err instanceof Error && err.message === 'INSTALLMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Installment number not found on this loan schedule.' });
        return;
      }
      if (err instanceof Error && err.message === 'INSTALLMENT_ALREADY_SUBMITTED') {
        res.status(409).json({ error: 'Installment is already paid or awaiting confirmation.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_TARGET_QARD_HASAN_NOT_FOUND') {
        res.status(404).json({ error: 'Selected P2P recipient loan was not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_SELF_TRANSFER_FORBIDDEN') {
        res.status(403).json({ error: 'You cannot route a P2P repayment to your own loan.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_TARGET_QARD_HASAN_NOT_ELIGIBLE') {
        res.status(409).json({ error: 'Selected loan is not eligible to receive P2P funds.' });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_TARGET_IS_CENTRAL_ONLY') {
        res.status(409).json({
          error: 'Accounts Committee designated that loan for Central Account payout, not P2P.',
        });
        return;
      }
      console.error('Submit installment error:', err);
      res.status(500).json({ error: 'Failed to submit installment repayment.' });
    }
  }
);

apiRouter.post(
  '/qard-hasan/:id/installments/:installmentNumber/p2p-acknowledge',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id, installmentNumber } = req.params;
      const num = Number(installmentNumber);
      const decision =
        req.body?.decision === 'acknowledge'
          ? 'acknowledge'
          : req.body?.decision === 'dispute'
            ? 'dispute'
            : null;
      const note = String(req.body?.note || '').trim();
      const submissionId = req.body?.submissionId ? String(req.body.submissionId).trim() : '';

      if (!Number.isInteger(num) || num < 1) {
        res.status(400).json({ error: 'Installment number must be a positive integer.' });
        return;
      }
      if (!decision) {
        res.status(400).json({ error: 'Decision must be "acknowledge" or "dispute".' });
        return;
      }
      if (decision === 'dispute' && note.length < 3) {
        res.status(400).json({
          error: 'Please enter a brief explanation when disputing a P2P installment transfer receipt.',
        });
        return;
      }

      const viewer = req.authUser!;
      let updatedQardHasan: QardHasanRequest | null = null;
      let syncedAssignmentId: string | undefined;
      let ackAmount = 0;
      let coveredInstNums: number[] = [num];

      const latestState = await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;

        const inst = qardHasan.installments.find((i) => i.installmentNumber === num);
        if (!inst) throw new Error('INSTALLMENT_NOT_FOUND');

        const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
        const hasSubs = subs.length > 0;
        const nowIso = new Date().toISOString();
        const todayYmd = getDhakaTodayYmd();

        if (hasSubs) {
          const targetSub = submissionId
            ? subs.find((s) => s.id === submissionId)
            : subs.find(
                (s) => s.status === 'awaiting_recipient_ack' && s.p2pRecipientUserId === viewer.id
              ) || subs.find((s) => s.status === 'awaiting_recipient_ack');

          if (!targetSub) {
            const anyP2pSub = subs.some((s) => s.settlementChannel === 'p2p');
            if (!anyP2pSub && inst.settlementChannel !== 'p2p') {
              throw new Error('NOT_P2P_INSTALLMENT');
            }
            throw new Error('NO_PENDING_P2P_ACK');
          }
          if (targetSub.settlementChannel !== 'p2p') throw new Error('NOT_P2P_INSTALLMENT');
          if (targetSub.p2pRecipientUserId !== viewer.id) throw new Error('NOT_P2P_RECIPIENT');
          if (targetSub.status !== 'awaiting_recipient_ack') throw new Error('NO_PENDING_P2P_ACK');

          const batchItems: Array<{ inst: InstallmentItem; sub: InstallmentSubmissionEntry }> = [];
          if (targetSub.batchGroupId) {
            for (const candidateInst of qardHasan.installments) {
              for (const candidateSub of candidateInst.partialSubmissions || []) {
                if (
                  candidateSub.batchGroupId === targetSub.batchGroupId &&
                  candidateSub.settlementChannel === 'p2p' &&
                  candidateSub.p2pRecipientUserId === viewer.id &&
                  candidateSub.status === 'awaiting_recipient_ack'
                ) {
                  batchItems.push({ inst: candidateInst, sub: candidateSub });
                }
              }
            }
          }
          if (batchItems.length === 0) {
            batchItems.push({ inst, sub: targetSub });
          }

          coveredInstNums = batchItems
            .map((b) => b.inst.installmentNumber)
            .sort((a, b) => a - b);
          ackAmount = round2(batchItems.reduce((sum, b) => sum + b.sub.amount, 0));

          for (const { inst: itemInst, sub: itemSub } of batchItems) {
            const itemSubs = Array.isArray(itemInst.partialSubmissions)
              ? itemInst.partialSubmissions
              : [];
            if (decision === 'acknowledge') {
              itemSub.status = 'paid';
              itemSub.paidAt = nowIso;
              itemSub.p2pRecipientConfirmedAt = nowIso;
              itemSub.p2pRecipientConfirmedBy = viewer.id;
              itemSub.p2pRecipientNote =
                note || 'P2P installment receipt acknowledged by borrower recipient.';
              itemSub.verifiedBy = viewer.id;
              itemSub.verifierName = `${viewer.name} (P2P Recipient)`;

              itemInst.paidAmount = round2(
                Math.min(itemInst.amount, (itemInst.paidAmount || 0) + itemSub.amount)
              );
              itemInst.pendingAmount = getInstallmentPendingAmount(itemInst);
              if (itemInst.paidAmount >= itemInst.amount) {
                itemInst.status = 'paid';
                itemInst.paidAt = nowIso;
                itemInst.verifiedBy = viewer.id;
                itemInst.verifierName = `${viewer.name} (P2P Recipient)`;
                itemInst.rejectionNote = undefined;
                itemInst.rejectedBy = undefined;
                itemInst.rejectedAt = undefined;
              } else {
                const nextOpen = itemSubs.find(
                  (s) =>
                    s.id !== itemSub.id &&
                    (s.status === 'awaiting_recipient_ack' || s.status === 'pending_verification')
                );
                if (nextOpen) {
                  itemInst.status =
                    nextOpen.status === 'awaiting_recipient_ack'
                      ? 'awaiting_recipient_ack'
                      : 'pending_verification';
                  itemInst.settlementChannel = nextOpen.settlementChannel;
                  itemInst.p2pAssignmentId = nextOpen.p2pAssignmentId;
                  itemInst.p2pTargetQardHasanId = nextOpen.p2pTargetQardHasanId;
                  itemInst.p2pTargetApplicationId = nextOpen.p2pTargetApplicationId;
                  itemInst.p2pRecipientUserId = nextOpen.p2pRecipientUserId;
                  itemInst.p2pRecipientName = nextOpen.p2pRecipientName;
                  itemInst.p2pRecipientCode = nextOpen.p2pRecipientCode;
                  itemInst.p2pRecipientAccountMasked = nextOpen.p2pRecipientAccountMasked;
                  itemInst.repaymentProvider = nextOpen.repaymentProvider;
                  itemInst.maskedReference = nextOpen.maskedReference;
                  itemInst.encryptedReceipt = nextOpen.encryptedReceipt;
                } else {
                  itemInst.status = itemInst.dueDate < todayYmd ? 'overdue' : 'scheduled';
                  itemInst.p2pAssignmentId = undefined;
                  itemInst.p2pTargetQardHasanId = undefined;
                  itemInst.p2pTargetApplicationId = undefined;
                  itemInst.p2pRecipientUserId = undefined;
                  itemInst.p2pRecipientName = undefined;
                  itemInst.p2pRecipientCode = undefined;
                  itemInst.p2pRecipientAccountMasked = undefined;
                }
              }

              if (itemSub.p2pTargetQardHasanId) {
                const targetQardHasan = draft.qardHasans.find((l) => l.id === itemSub.p2pTargetQardHasanId);
                if (targetQardHasan) {
                  targetQardHasan.p2pFundedAmount = round2(
                    (targetQardHasan.p2pFundedAmount || 0) + itemSub.amount
                  );
                }
              }
            } else {
              itemSub.status = 'rejected';
              itemSub.p2pRecipientConfirmedAt = nowIso;
              itemSub.p2pRecipientConfirmedBy = viewer.id;
              itemSub.p2pRecipientNote = note;
              itemSub.rejectionNote = note;
              itemSub.rejectedBy = `${viewer.name} (P2P Recipient)`;
              itemSub.rejectedAt = nowIso;

              itemInst.pendingAmount = getInstallmentPendingAmount(itemInst);
              itemInst.rejectionNote = note;
              itemInst.rejectedBy = `${viewer.name} (P2P Recipient)`;
              itemInst.rejectedAt = nowIso;

              const nextOpen = itemSubs.find(
                (s) =>
                  s.id !== itemSub.id &&
                  (s.status === 'awaiting_recipient_ack' || s.status === 'pending_verification')
              );
              if (nextOpen) {
                itemInst.status =
                  nextOpen.status === 'awaiting_recipient_ack'
                    ? 'awaiting_recipient_ack'
                    : 'pending_verification';
                itemInst.settlementChannel = nextOpen.settlementChannel;
                itemInst.p2pAssignmentId = nextOpen.p2pAssignmentId;
                itemInst.p2pTargetQardHasanId = nextOpen.p2pTargetQardHasanId;
                itemInst.p2pTargetApplicationId = nextOpen.p2pTargetApplicationId;
                itemInst.p2pRecipientUserId = nextOpen.p2pRecipientUserId;
                itemInst.p2pRecipientName = nextOpen.p2pRecipientName;
                itemInst.p2pRecipientCode = nextOpen.p2pRecipientCode;
                itemInst.p2pRecipientAccountMasked = nextOpen.p2pRecipientAccountMasked;
                itemInst.repaymentProvider = nextOpen.repaymentProvider;
                itemInst.maskedReference = nextOpen.maskedReference;
                itemInst.encryptedReceipt = nextOpen.encryptedReceipt;
              } else {
                itemInst.status = itemInst.dueDate < todayYmd ? 'overdue' : 'scheduled';
                itemInst.submittedAt = undefined;
                itemInst.repaymentChannel = undefined;
                itemInst.repaymentProvider = undefined;
                itemInst.maskedReference = undefined;
                itemInst.receiptPhotoUrl = undefined;
                itemInst.encryptedReceipt = undefined;
                itemInst.p2pAssignmentId = undefined;
              }
            }
          }

          if (decision === 'acknowledge') {
            qardHasan.totalRepaid =
              Math.round(qardHasan.installments.reduce((s, i) => s + i.paidAmount, 0) * 100) / 100;
            qardHasan.remainingBalance = Math.max(
              0,
              Math.round((qardHasan.amount - qardHasan.totalRepaid) * 100) / 100
            );
            if (qardHasan.remainingBalance <= 0) {
              qardHasan.status = 'repaid';
              qardHasan.completedAt = nowIso;
            }
          }

          const assignmentIdToSync =
            targetSub.p2pAssignmentId ||
            batchItems.find((b) => Boolean(b.sub.p2pAssignmentId))?.sub.p2pAssignmentId;
          if (assignmentIdToSync) {
            syncedAssignmentId = assignmentIdToSync;
            const assignment = (draft.p2pAssignments || []).find(
              (a) => a.id === assignmentIdToSync
            );
            if (assignment && assignment.status !== 'cancelled') {
              if (decision === 'acknowledge') {
                assignment.status = 'completed';
                assignment.completedAt = nowIso;
                assignment.updatedAt = nowIso;
              } else {
                assignment.status = 'assigned';
                assignment.submittedAt = undefined;
                assignment.linkedTransactionId = undefined;
                assignment.updatedAt = nowIso;
              }
            }
          }
        } else {
          if (inst.settlementChannel !== 'p2p') throw new Error('NOT_P2P_INSTALLMENT');
          if (inst.p2pRecipientUserId !== viewer.id) throw new Error('NOT_P2P_RECIPIENT');
          if (inst.status !== 'awaiting_recipient_ack') throw new Error('NO_PENDING_P2P_ACK');

          ackAmount = round2(Math.max(0, inst.amount - (inst.paidAmount || 0))) || inst.amount;
          if (decision === 'acknowledge') {
            inst.status = 'paid';
            inst.paidAmount = inst.amount;
            inst.pendingAmount = 0;
            inst.paidAt = nowIso;
            inst.p2pRecipientConfirmedAt = nowIso;
            inst.p2pRecipientConfirmedBy = viewer.id;
            inst.p2pRecipientNote = note || 'P2P installment receipt acknowledged by borrower recipient.';
            inst.verifiedBy = viewer.id;
            inst.verifierName = `${viewer.name} (P2P Recipient)`;
            inst.rejectionNote = undefined;
            inst.rejectedBy = undefined;
            inst.rejectedAt = undefined;

            qardHasan.totalRepaid =
              Math.round(qardHasan.installments.reduce((s, i) => s + i.paidAmount, 0) * 100) / 100;
            qardHasan.remainingBalance = Math.max(
              0,
              Math.round((qardHasan.amount - qardHasan.totalRepaid) * 100) / 100
            );
            if (qardHasan.remainingBalance <= 0) {
              qardHasan.status = 'repaid';
              qardHasan.completedAt = nowIso;
            }

            if (inst.p2pTargetQardHasanId) {
              const targetQardHasan = draft.qardHasans.find((l) => l.id === inst.p2pTargetQardHasanId);
              if (targetQardHasan) {
                targetQardHasan.p2pFundedAmount = round2((targetQardHasan.p2pFundedAmount || 0) + ackAmount);
              }
            }
            if (inst.p2pAssignmentId) {
              syncedAssignmentId = inst.p2pAssignmentId;
              const assignment = (draft.p2pAssignments || []).find(
                (a) => a.id === inst.p2pAssignmentId
              );
              if (assignment && assignment.status !== 'cancelled') {
                assignment.status = 'completed';
                assignment.completedAt = nowIso;
                assignment.updatedAt = nowIso;
              }
            }
          } else {
            inst.status = inst.dueDate < todayYmd ? 'overdue' : 'scheduled';
            inst.pendingAmount = 0;
            inst.submittedAt = undefined;
            inst.repaymentChannel = undefined;
            inst.repaymentProvider = undefined;
            inst.maskedReference = undefined;
            inst.receiptPhotoUrl = undefined;
            inst.encryptedReceipt = undefined;
            inst.p2pRecipientConfirmedAt = nowIso;
            inst.p2pRecipientConfirmedBy = viewer.id;
            inst.p2pRecipientNote = note;
            inst.rejectionNote = note;
            inst.rejectedBy = `${viewer.name} (P2P Recipient)`;
            inst.rejectedAt = nowIso;

            if (inst.p2pAssignmentId) {
              syncedAssignmentId = inst.p2pAssignmentId;
              const assignment = (draft.p2pAssignments || []).find(
                (a) => a.id === inst.p2pAssignmentId
              );
              if (assignment && assignment.status !== 'cancelled') {
                assignment.status = 'assigned';
                assignment.submittedAt = undefined;
                assignment.linkedTransactionId = undefined;
                assignment.updatedAt = nowIso;
              }
            }
            inst.p2pAssignmentId = undefined;
          }
        }

        updatedQardHasan = qardHasan;
        const kistiNumsLabel = coveredInstNums.map((n) => `#${n}`).join(', ');

        const payerBorrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        if (payerBorrower) {
          queueEmailNotification(draft, {
            type:
              decision === 'acknowledge'
                ? 'p2p_transfer_acknowledged'
                : 'p2p_transfer_disputed',
            recipientEmail: payerBorrower.email,
            recipientName: payerBorrower.name,
            recipientUserId: payerBorrower.id,
            subject:
              decision === 'acknowledge'
                ? `P2P Installment ${kistiNumsLabel} Confirmed (${qardHasan.applicationId || qardHasan.id})`
                : `P2P Installment ${kistiNumsLabel} Disputed (${qardHasan.applicationId || qardHasan.id})`,
            body:
              decision === 'acknowledge'
                ? `Assalamu Alaikum ${payerBorrower.name}, ${viewer.name} confirmed receipt of your P2P installment ${kistiNumsLabel} (${ackAmount} ${draft.fundConfig.currency}) for ${qardHasan.applicationId || qardHasan.id}. Your remaining balance is now ${qardHasan.remainingBalance} ${draft.fundConfig.currency}.`
                : `Assalamu Alaikum ${payerBorrower.name}, ${viewer.name} disputed receipt of P2P installment ${kistiNumsLabel} for ${qardHasan.applicationId || qardHasan.id}. Reason: "${note}".`,
            relatedId: `${qardHasan.id}#${num}`,
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action:
            decision === 'acknowledge'
              ? 'REPAYMENT_P2P_ACKNOWLEDGED'
              : 'REPAYMENT_P2P_DISPUTED',
          resourceType: 'repayment',
          resourceId: `${qardHasan.id}#${num}`,
          summary: `${viewer.name} ${decision === 'acknowledge' ? 'acknowledged receipt of' : 'disputed'} P2P installment ${kistiNumsLabel} (${ackAmount}) from ${qardHasan.borrowerName}`,
          payload: {
            qardHasanId: qardHasan.id,
            installmentNumber: num,
            installmentNumbers: coveredInstNums,
            submissionId: submissionId || undefined,
            amount: ackAmount,
            decision,
            note: note || undefined,
            remainingBalance: qardHasan.remainingBalance,
            qardHasanStatus: qardHasan.status,
          },
        });

        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan not found.' });
        return;
      }

      broadcastRealtimeEvent('repayment:verified', {
        qardHasanId: id,
        installmentNumber: num,
        approved: decision === 'acknowledge',
        settlementChannel: 'p2p',
      });
      broadcastRealtimeEvent('notification:created', {
        type:
          decision === 'acknowledge' ? 'p2p_transfer_acknowledged' : 'p2p_transfer_disputed',
      });
      broadcastRealtimeEvent('audit:updated', {
        action:
          decision === 'acknowledge'
            ? 'REPAYMENT_P2P_ACKNOWLEDGED'
            : 'REPAYMENT_P2P_DISPUTED',
        resourceType: 'repayment',
        resourceId: `${id}#${num}`,
      });
      if (syncedAssignmentId) {
        broadcastRealtimeEvent('p2p:assignment-updated', {
          assignmentId: syncedAssignmentId,
          action: decision === 'acknowledge' ? 'completed' : 'assigned',
          payerUserId: (updatedQardHasan as QardHasanRequest).borrowerId,
          recipientUserId: viewer.id,
        });
      }

      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer, latestState) });
    } catch (err) {
      if (err instanceof Error && err.message === 'INSTALLMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Installment number not found on this loan schedule.' });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_P2P_INSTALLMENT') {
        res.status(409).json({
          error: 'Only P2P installment transfers require recipient acknowledgement.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_P2P_RECIPIENT') {
        res.status(403).json({
          error: 'Only the designated P2P recipient borrower can acknowledge or dispute this transfer.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NO_PENDING_P2P_ACK') {
        res.status(409).json({ error: 'This P2P installment transfer is not awaiting acknowledgement.' });
        return;
      }
      console.error('P2P installment acknowledge error:', err);
      res.status(500).json({ error: 'Failed to process P2P installment receipt confirmation.' });
    }
  }
);

apiRouter.patch(
  '/qard-hasan/:id/installments/:installmentNumber/verify',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id, installmentNumber } = req.params;
      const num = Number(installmentNumber);
      const rawDecision = req.body?.decision;
      const reviewNote = String(req.body?.reviewNote || '').trim();
      const submissionId = req.body?.submissionId ? String(req.body.submissionId).trim() : '';
      if (!Number.isInteger(num) || num < 1) {
        res.status(400).json({ error: 'Installment number must be a positive integer.' });
        return;
      }
      if (rawDecision !== 'approve' && rawDecision !== 'reject') {
        res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
        return;
      }
      const approve = rawDecision === 'approve';
      if (!approve && !reviewNote) {
        res.status(400).json({
          error:
            'A correction note is required when denying an installment payment so the borrower can fix and resubmit.',
        });
        return;
      }
      const viewer = req.authUser!;
      let updatedQardHasan: QardHasanRequest | null = null;
      let verifiedAmount = 0;
      let coveredInstNums: number[] = [num];

      const latestState = await updateDatabaseState((draft) => {
        if (!hasCentralDepositVerifierAccess(draft, viewer)) {
          const access = getMemberCommitteeAccess(draft, viewer.id);
          throw new Error(
            access.hasDesignatedSmsReceiver
              ? 'NOT_SMS_RECEIVER_VERIFIER'
              : 'NOT_ACCOUNTS_COMMITTEE_MEMBER'
          );
        }

        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;

        const effectiveAccess = getEffectiveMemberCommitteeAccess(draft, viewer);
        const isSmsReceiverVerifier =
          effectiveAccess.hasDesignatedSmsReceiver && effectiveAccess.isSmsReceiver;
        const isSelfReview = qardHasan.borrowerId === viewer.id;
        if (isSelfReview && !isSmsReceiverVerifier) {
          throw new Error('CANNOT_SELF_REVIEW');
        }
        const inst = qardHasan.installments.find((i) => i.installmentNumber === num);
        if (!inst) {
          throw new Error('INSTALLMENT_NOT_FOUND');
        }

        const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
        const hasSubs = subs.length > 0;
        const verifierRoleLabel = effectiveAccess.hasDesignatedSmsReceiver
          ? 'Bank Account Holder (SMS Receiver)'
          : 'Accounts Committee';
        const nowIso = new Date().toISOString();
        const todayYmd = getDhakaTodayYmd();

        if (hasSubs) {
          const targetSub = submissionId
            ? subs.find((s) => s.id === submissionId)
            : subs.find((s) => s.status === 'pending_verification' && s.settlementChannel !== 'p2p');

          if (!targetSub) {
            if (subs.some((s) => s.status === 'awaiting_recipient_ack' && s.settlementChannel === 'p2p')) {
              throw new Error('P2P_REQUIRES_RECIPIENT_ACK');
            }
            throw new Error('NO_PENDING_INSTALLMENT');
          }
          if (targetSub.settlementChannel === 'p2p' || targetSub.status === 'awaiting_recipient_ack') {
            throw new Error('P2P_REQUIRES_RECIPIENT_ACK');
          }
          if (targetSub.status !== 'pending_verification') {
            throw new Error('NO_PENDING_INSTALLMENT');
          }

          const batchItems: Array<{ inst: InstallmentItem; sub: InstallmentSubmissionEntry }> = [];
          if (targetSub.batchGroupId) {
            for (const candidateInst of qardHasan.installments) {
              for (const candidateSub of candidateInst.partialSubmissions || []) {
                if (
                  candidateSub.batchGroupId === targetSub.batchGroupId &&
                  candidateSub.settlementChannel !== 'p2p' &&
                  candidateSub.status === 'pending_verification'
                ) {
                  batchItems.push({ inst: candidateInst, sub: candidateSub });
                }
              }
            }
          }
          if (batchItems.length === 0) {
            batchItems.push({ inst, sub: targetSub });
          }
          coveredInstNums = batchItems
            .map((b) => b.inst.installmentNumber)
            .sort((a, b) => a - b);
          verifiedAmount = round2(batchItems.reduce((sum, b) => sum + b.sub.amount, 0));

          for (const { inst: itemInst, sub: itemSub } of batchItems) {
            const itemSubs = Array.isArray(itemInst.partialSubmissions)
              ? itemInst.partialSubmissions
              : [];
            if (approve) {
              itemSub.status = 'paid';
              itemSub.paidAt = nowIso;
              itemSub.verifiedBy = viewer.id;
              itemSub.verifierName = viewer.name;

              itemInst.paidAmount = round2(
                Math.min(itemInst.amount, (itemInst.paidAmount || 0) + itemSub.amount)
              );
              itemInst.pendingAmount = getInstallmentPendingAmount(itemInst);
              if (itemInst.paidAmount >= itemInst.amount) {
                itemInst.status = 'paid';
                itemInst.paidAt = nowIso;
                itemInst.verifiedBy = viewer.id;
                itemInst.verifierName = viewer.name;
                itemInst.rejectionNote = undefined;
                itemInst.rejectedBy = undefined;
                itemInst.rejectedAt = undefined;
              } else {
                const nextOpen = itemSubs.find(
                  (s) =>
                    s.id !== itemSub.id &&
                    (s.status === 'awaiting_recipient_ack' || s.status === 'pending_verification')
                );
                itemInst.status = nextOpen
                  ? nextOpen.status === 'awaiting_recipient_ack'
                    ? 'awaiting_recipient_ack'
                    : 'pending_verification'
                  : itemInst.dueDate < todayYmd
                    ? 'overdue'
                    : 'scheduled';
              }
            } else {
              itemSub.status = 'rejected';
              itemSub.rejectionNote = reviewNote;
              itemSub.rejectedBy = viewer.name;
              itemSub.rejectedAt = nowIso;

              itemInst.pendingAmount = getInstallmentPendingAmount(itemInst);
              const nextOpen = itemSubs.find(
                (s) =>
                  s.id !== itemSub.id &&
                  (s.status === 'awaiting_recipient_ack' || s.status === 'pending_verification')
              );
              itemInst.status = nextOpen
                ? nextOpen.status === 'awaiting_recipient_ack'
                  ? 'awaiting_recipient_ack'
                  : 'pending_verification'
                : itemInst.dueDate < todayYmd
                  ? 'overdue'
                  : 'scheduled';
              if (!nextOpen) {
                itemInst.submittedAt = undefined;
                itemInst.repaymentChannel = undefined;
                itemInst.repaymentProvider = undefined;
                itemInst.maskedReference = undefined;
                itemInst.receiptPhotoUrl = undefined;
                itemInst.encryptedReceipt = undefined;
              }
              itemInst.rejectionNote = reviewNote;
              itemInst.rejectedBy = viewer.name;
              itemInst.rejectedAt = nowIso;
            }
          }

          if (approve) {
            qardHasan.totalRepaid =
              Math.round(qardHasan.installments.reduce((s, i) => s + i.paidAmount, 0) * 100) / 100;
            qardHasan.remainingBalance = Math.max(
              0,
              Math.round((qardHasan.amount - qardHasan.totalRepaid) * 100) / 100
            );
            if (qardHasan.remainingBalance <= 0) {
              qardHasan.status = 'repaid';
              qardHasan.completedAt = nowIso;
            }
          }
        } else {
          if (inst.settlementChannel === 'p2p' || inst.status === 'awaiting_recipient_ack') {
            throw new Error('P2P_REQUIRES_RECIPIENT_ACK');
          }
          if (inst.status !== 'pending_verification') {
            throw new Error('NO_PENDING_INSTALLMENT');
          }

          verifiedAmount = round2(Math.max(0, inst.amount - (inst.paidAmount || 0))) || inst.amount;
          if (approve) {
            inst.status = 'paid';
            inst.paidAmount = inst.amount;
            inst.pendingAmount = 0;
            inst.paidAt = nowIso;
            inst.verifiedBy = viewer.id;
            inst.verifierName = viewer.name;
            inst.rejectionNote = undefined;
            inst.rejectedBy = undefined;
            inst.rejectedAt = undefined;

            qardHasan.totalRepaid =
              Math.round(qardHasan.installments.reduce((s, i) => s + i.paidAmount, 0) * 100) / 100;
            qardHasan.remainingBalance = Math.max(0, Math.round((qardHasan.amount - qardHasan.totalRepaid) * 100) / 100);

            if (qardHasan.remainingBalance <= 0) {
              qardHasan.status = 'repaid';
              qardHasan.completedAt = nowIso;
            }
          } else {
            inst.status = inst.dueDate < todayYmd ? 'overdue' : 'scheduled';
            inst.pendingAmount = 0;
            inst.submittedAt = undefined;
            inst.repaymentChannel = undefined;
            inst.repaymentProvider = undefined;
            inst.maskedReference = undefined;
            inst.receiptPhotoUrl = undefined;
            inst.encryptedReceipt = undefined;
            inst.rejectionNote = reviewNote;
            inst.rejectedBy = viewer.name;
            inst.rejectedAt = nowIso;
          }
        }

        updatedQardHasan = qardHasan;
        const kistiNumsLabel = coveredInstNums.map((n) => `#${n}`).join(', ');

        const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        if (borrower) {
          if (approve) {
            queueEmailNotification(draft, {
              type: 'qard_hasan_repayment_notice',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Repayment Verified: ${qardHasan.applicationId || qardHasan.id} Installment ${kistiNumsLabel}`,
              body: `Assalamu Alaikum ${borrower.name}, installment ${kistiNumsLabel} (${verifiedAmount} ${draft.fundConfig.currency}) for ${qardHasan.applicationId || qardHasan.id} has been verified by ${verifierRoleLabel} (${viewer.name}) and added back to the Installment Refund pool. Remaining balance: ${qardHasan.remainingBalance} ${draft.fundConfig.currency}.`,
              relatedId: `${qardHasan.id}#${num}`,
            });
          } else {
            queueEmailNotification(draft, {
              type: 'qard_hasan_repayment_rejected',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Installment ${kistiNumsLabel} Repayment Denied — Action Needed (${qardHasan.applicationId || qardHasan.id})`,
              body: `Assalamu Alaikum ${borrower.name}, your repayment submission for installment ${kistiNumsLabel} (${qardHasan.applicationId || qardHasan.id}) was denied by ${viewer.name}. Correction Note: "${reviewNote}". Please verify your TrxID/account and resubmit.`,
              relatedId: `${qardHasan.id}#${num}`,
            });
          }
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: approve ? 'REPAYMENT_VERIFIED' : 'REPAYMENT_REJECTED',
          resourceType: 'repayment',
          resourceId: `${qardHasan.id}#${num}`,
          summary: `${viewer.name} (${verifierRoleLabel}) ${approve ? 'verified' : 'rejected'} installment ${kistiNumsLabel} (${verifiedAmount}) for ${qardHasan.borrowerName}'s loan`,
          payload: {
            qardHasanId: qardHasan.id,
            installmentNumber: num,
            installmentNumbers: coveredInstNums,
            submissionId: submissionId || undefined,
            amount: verifiedAmount,
            approved: approve,
            verifierRole: verifierRoleLabel,
            smsReceiverSelfVerified: isSelfReview && isSmsReceiverVerifier ? true : undefined,
            reviewNote: reviewNote || undefined,
            remainingBalance: qardHasan.remainingBalance,
            qardHasanStatus: qardHasan.status,
          },
        });

        if (approve && qardHasan.status === 'repaid') {
          appendAuditLog(draft, {
            actor: viewer,
            action: 'QARD_HASAN_REPAID_COMPLETED',
            resourceType: 'qardHasan',
            resourceId: qardHasan.id,
            summary: `Qard Hasan loan ${qardHasan.applicationId || qardHasan.id} (${qardHasan.borrowerName}) fully repaid and closed`,
            payload: {
              qardHasanId: qardHasan.id,
              previousStatus: 'active',
              resultingStatus: 'repaid',
              totalRepaid: qardHasan.totalRepaid,
            },
          });
        }

        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan not found.' });
        return;
      }

      {
        const finalQardHasan = updatedQardHasan as QardHasanRequest;
        const borrower = latestState.users.find((u) => u.id === finalQardHasan.borrowerId);
        const instItem = finalQardHasan.installments.find((i) => i.installmentNumber === num);
        if (borrower?.email && instItem) {
          dispatchTransactionEmails([
            {
              to: borrower.email,
              recipientName: borrower.name,
              fundName: latestState.fundConfig.fundName,
              currency: latestState.fundConfig.currency,
              eventTitle: approve
                ? `Qard Hasan Installment #${num} Verified`
                : `Qard Hasan Installment #${num} Denied — Action Needed`,
              transactionType: 'Loan Installment Verification',
              referenceId: `${finalQardHasan.id}#${num}`,
              amount: instItem.amount,
              statusLabel: approve
                ? finalQardHasan.status === 'repaid'
                  ? 'Paid — Loan Fully Repaid'
                  : 'Verified & Credited'
                : 'Rejected — Needs Correction',
              summaryText: approve
                ? `Installment #${num} for loan ${finalQardHasan.applicationId || finalQardHasan.id} was verified by ${viewer.name}. Remaining balance: ${finalQardHasan.remainingBalance} ${latestState.fundConfig.currency}.`
                : `Installment #${num} for loan ${finalQardHasan.applicationId || finalQardHasan.id} was declined by ${viewer.name}. Correction Note: "${reviewNote}".`,
              details: [
                { label: 'Loan ID', value: finalQardHasan.applicationId || finalQardHasan.id },
                { label: 'Remaining Balance', value: `${finalQardHasan.remainingBalance} ${latestState.fundConfig.currency}` },
                { label: 'Verified By', value: viewer.name },
              ],
              timestampIso: instItem.paidAt || instItem.rejectedAt,
            },
          ]);
        }
      }

      broadcastRealtimeEvent('repayment:verified', {
        qardHasanId: id,
        installmentNumber: num,
        approved: approve,
      });
      broadcastRealtimeEvent('notification:created', {
        type: approve ? 'qard_hasan_repayment_notice' : 'qard_hasan_repayment_rejected',
      });
      broadcastRealtimeEvent('audit:updated', {
        action: approve ? 'REPAYMENT_VERIFIED' : 'REPAYMENT_REJECTED',
        resourceType: 'repayment',
        resourceId: `${id}#${num}`,
      });
      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer, latestState) });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_SMS_RECEIVER_VERIFIER') {
        res.status(403).json({
          error:
            'Only the designated Bank Account Holder (SMS Receiver) can approve or deny Central Account repayments.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only active Accounts Committee members can verify Central Account repayments.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_REQUIRES_RECIPIENT_ACK') {
        res.status(409).json({
          error: 'P2P installments enter the ledger only after the designated recipient borrower acknowledges receipt.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: Committee members cannot verify or reject their own loan repayments.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'INSTALLMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Installment number not found on this loan schedule.' });
        return;
      }
      if (err instanceof Error && err.message === 'NO_PENDING_INSTALLMENT') {
        res.status(409).json({ error: 'Installment is not pending verification.' });
        return;
      }
      console.error('Verify installment error:', err);
      res.status(500).json({ error: 'Failed to verify installment.' });
    }
  }
);

apiRouter.post('/qard-hasan/:id/reschedule', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    const requestedMonths = Number(req.body?.requestedMonths);
    const reason = String(req.body?.reason || '').trim();

    if (!Number.isInteger(requestedMonths) || requestedMonths < 1 || requestedMonths > 36) {
      res.status(400).json({ error: 'Requested remaining months must be between 1 and 36.' });
      return;
    }
    if (!reason || reason.length < 6) {
      res.status(400).json({ error: 'Provide a clear reason (at least 6 characters) for rescheduling.' });
      return;
    }

    let updatedQardHasan: QardHasanRequest | null = null;
    await updateDatabaseState((draft) => {
      const qardHasan = draft.qardHasans.find((l) => l.id === id);
      if (!qardHasan) return draft;
      if (qardHasan.borrowerId !== viewer.id && viewer.role === 'member') {
        throw new Error('FORBIDDEN');
      }
      if (qardHasan.status !== 'active' || qardHasan.remainingBalance <= 0) {
        throw new Error('NOT_ACTIVE');
      }
      if (qardHasan.rescheduleRequest?.status === 'pending') {
        throw new Error('ALREADY_PENDING');
      }
      const now = new Date();
      const { year: dhakaYear, month: dhakaMonth } = getDhakaCurrentYearMonth(now);
      const maturity = new Date(`${draft.fundConfig.maturityDate}T23:59:59.999Z`);
      if (now > maturity) {
        throw new Error('EXCEEDS_MATURITY:0');
      }
      const monthsRemainingUntilMaturity =
        (maturity.getUTCFullYear() - dhakaYear) * 12 +
        (maturity.getUTCMonth() + 1 - dhakaMonth);
      const maxAllowedReschedule = Math.max(1, Math.min(36, monthsRemainingUntilMaturity));
      if (requestedMonths > maxAllowedReschedule) {
        throw new Error(`EXCEEDS_MATURITY:${maxAllowedReschedule}`);
      }

      qardHasan.rescheduleRequest = {
        requestedMonths,
        reason,
        status: 'pending',
        requestedAt: new Date().toISOString(),
      };
      updatedQardHasan = qardHasan;

      const access = getMemberCommitteeAccess(draft, viewer.id);
      const accountsUsers = access.accountsMembers
        .map((seat) => draft.users.find((u) => u.id === seat.memberId && u.status === 'active'))
        .filter((u): u is StoredUser => Boolean(u));
      const staff =
        accountsUsers.length > 0
          ? accountsUsers
          : draft.users.filter((u) => userHasRole(u, 'admin') && u.status === 'active');
      staff.forEach((mgr) => {
        queueEmailNotification(draft, {
          type: 'qard_hasan_repayment_notice',
          recipientEmail: mgr.email,
          recipientName: mgr.name,
          recipientUserId: mgr.id,
          subject: `Loan Reschedule Request: ${qardHasan.applicationId || qardHasan.id} (${viewer.name})`,
          body: `${viewer.name} requested rescheduling remaining balance (${qardHasan.remainingBalance} ${draft.fundConfig.currency}) of ${qardHasan.applicationId || qardHasan.id} across ${requestedMonths} remaining installments. Reason: "${reason}".`,
          relatedId: qardHasan.id,
        });
      });

      appendAuditLog(draft, {
        actor: viewer,
        action: 'QARD_HASAN_RESCHEDULE_REQUESTED',
        resourceType: 'qardHasan',
        resourceId: qardHasan.id,
        summary: `${viewer.name} requested rescheduling ${qardHasan.applicationId || qardHasan.id} remaining balance over ${requestedMonths} installments`,
        payload: { qardHasanId: qardHasan.id, requestedMonths, remainingBalance: qardHasan.remainingBalance },
      });
      return draft;
    });

    if (!updatedQardHasan) {
      res.status(404).json({ error: 'Loan not found.' });
      return;
    }

    broadcastRealtimeEvent('qardHasan:reviewed', { qardHasanId: id, decision: 'reschedule_requested' });
    broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_repayment_notice' });
    broadcastRealtimeEvent('audit:updated', {
      action: 'QARD_HASAN_RESCHEDULE_REQUESTED',
      resourceType: 'qardHasan',
      resourceId: id,
    });
    res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer) });
  } catch (err) {
    if (err instanceof Error && err.message === 'FORBIDDEN') {
      res.status(403).json({ error: 'Only the borrower or Accounts Committee can request rescheduling.' });
      return;
    }
    if (err instanceof Error && err.message === 'NOT_ACTIVE') {
      res.status(409).json({ error: 'Only active loans with remaining balance can be rescheduled.' });
      return;
    }
    if (err instanceof Error && err.message === 'ALREADY_PENDING') {
      res.status(409).json({ error: 'A reschedule request is already awaiting review.' });
      return;
    }
    if (err instanceof Error && err.message.startsWith('EXCEEDS_MATURITY:')) {
      const maxAllowed = Number(err.message.split(':')[1] || 0);
      res.status(400).json({
        error:
          maxAllowed <= 0
            ? 'Cooperative has reached maturity; active loan schedules can no longer be extended.'
            : `Requested reschedule duration cannot exceed ${maxAllowed} month(s) remaining before cooperative maturity.`,
      });
      return;
    }
    console.error('Reschedule request error:', err);
    res.status(500).json({ error: 'Failed to submit loan reschedule request.' });
  }
});

apiRouter.patch(
  '/qard-hasan/:id/reschedule/review',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const decision =
        req.body?.decision === 'approve'
          ? 'approve'
          : req.body?.decision === 'reject'
            ? 'reject'
            : null;
      const reviewNote = String(req.body?.reviewNote || '').trim();

      if (!decision) {
        res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
        return;
      }

      let updatedQardHasan: QardHasanRequest | null = null;
      await updateDatabaseState((draft) => {
        const qardHasan = draft.qardHasans.find((l) => l.id === id);
        if (!qardHasan) return draft;
        if (qardHasan.borrowerId === viewer.id) {
          throw new Error('CANNOT_SELF_REVIEW');
        }
        if (!qardHasan.rescheduleRequest || qardHasan.rescheduleRequest.status !== 'pending') {
          throw new Error('NO_PENDING_RESCHEDULE');
        }

        const reviewedAt = new Date().toISOString();
        qardHasan.rescheduleRequest.status = decision === 'approve' ? 'approved' : 'rejected';
        qardHasan.rescheduleRequest.reviewedBy = viewer.name;
        qardHasan.rescheduleRequest.reviewedAt = reviewedAt;
        qardHasan.rescheduleRequest.reviewNote = reviewNote || undefined;

        if (decision === 'approve') {
          const settledOrPending: InstallmentItem[] = [];
          for (const inst of qardHasan.installments) {
            const paidAmt = round2(Math.max(0, inst.paidAmount || 0));
            const pendingAmt = round2(Math.max(0, getInstallmentPendingAmount(inst)));

            if (inst.status === 'paid') {
              const settledAmt = paidAmt > 0 ? paidAmt : round2(inst.amount || 0);
              settledOrPending.push({
                ...inst,
                amount: settledAmt,
                paidAmount: settledAmt,
                pendingAmount: 0,
              });
            } else if (
              inst.status === 'pending_verification' ||
              inst.status === 'awaiting_recipient_ack'
            ) {
              const committedAmt = round2(paidAmt + pendingAmt);
              if (committedAmt > 0) {
                settledOrPending.push({
                  ...inst,
                  amount: Math.min(round2(inst.amount || committedAmt), committedAmt),
                  paidAmount: paidAmt,
                  pendingAmount: pendingAmt,
                });
              }
            } else if (paidAmt > 0) {
              // Freeze any partial repayment already settled so it is never erased or rescheduled
              settledOrPending.push({
                ...inst,
                amount: paidAmt,
                paidAmount: paidAmt,
                pendingAmount: 0,
                status: 'paid',
                paidAt: inst.paidAt || reviewedAt,
              });
            }
          }

          const allocatedSoFar = round2(
            settledOrPending.reduce((sum, i) => sum + round2(i.amount || 0), 0)
          );
          const remainingToSchedule = Math.max(0, round2(qardHasan.amount - allocatedSoFar));
          if (remainingToSchedule <= 0) {
            qardHasan.installments = [...settledOrPending];
            qardHasan.installmentMonths = qardHasan.installments.length;
            qardHasan.monthlyInstallment = 0;
          } else {
            const dueDay = draft.fundConfig.monthlyDueDay ?? 10;
            const newCount = qardHasan.rescheduleRequest.requestedMonths;
            const base = Math.floor((remainingToSchedule / newCount) * 100) / 100;
            const anchor = new Date();

            const newInstallments: InstallmentItem[] = Array.from({ length: newCount }, (_, idx) => {
              const isLast = idx === newCount - 1;
              const amt = isLast
                ? round2(remainingToSchedule - base * (newCount - 1))
                : base;
              return {
                installmentNumber: settledOrPending.length + idx + 1,
                dueDate: computeInstallmentDueDate(anchor, idx + 1, dueDay),
                amount: amt,
                paidAmount: 0,
                status: 'scheduled',
              };
            });

            qardHasan.installments = [...settledOrPending, ...newInstallments];
            qardHasan.installmentMonths = qardHasan.installments.length;
            qardHasan.monthlyInstallment = round2(remainingToSchedule / newCount);
          }

          qardHasan.totalRepaid = round2(
            qardHasan.installments.reduce((sum, i) => sum + round2(i.paidAmount || 0), 0)
          );
          qardHasan.remainingBalance = Math.max(0, round2(qardHasan.amount - qardHasan.totalRepaid));
        }

        updatedQardHasan = qardHasan;

        const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
        if (borrower) {
          queueEmailNotification(draft, {
            type: 'qard_hasan_repayment_notice',
            recipientEmail: borrower.email,
            recipientName: borrower.name,
            recipientUserId: borrower.id,
            subject: `Loan Reschedule ${decision === 'approve' ? 'Approved' : 'Declined'}: ${qardHasan.applicationId || qardHasan.id}`,
            body:
              decision === 'approve'
                ? `Assalamu Alaikum ${borrower.name}, ${viewer.name} approved rescheduling ${qardHasan.applicationId || qardHasan.id} across ${qardHasan.rescheduleRequest.requestedMonths} remaining monthly installments.`
                : `Assalamu Alaikum ${borrower.name}, ${viewer.name} declined the reschedule request for ${qardHasan.applicationId || qardHasan.id}.${reviewNote ? ` Note: ${reviewNote}` : ''}`,
            relatedId: qardHasan.id,
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: decision === 'approve' ? 'QARD_HASAN_RESCHEDULE_APPROVED' : 'QARD_HASAN_RESCHEDULE_REJECTED',
          resourceType: 'qardHasan',
          resourceId: qardHasan.id,
          summary: `${viewer.name} ${decision === 'approve' ? 'approved' : 'declined'} reschedule request for ${qardHasan.applicationId || qardHasan.id}`,
          payload: {
            qardHasanId: qardHasan.id,
            decision,
            requestedMonths: qardHasan.rescheduleRequest.requestedMonths,
            reviewNote: reviewNote || undefined,
          },
        });
        return draft;
      });

      if (!updatedQardHasan) {
        res.status(404).json({ error: 'Loan not found.' });
        return;
      }

      broadcastRealtimeEvent('qardHasan:reviewed', { qardHasanId: id, decision: `reschedule_${decision}` });
      broadcastRealtimeEvent('notification:created', { type: 'qard_hasan_repayment_notice' });
      broadcastRealtimeEvent('audit:updated', {
        action: decision === 'approve' ? 'QARD_HASAN_RESCHEDULE_APPROVED' : 'QARD_HASAN_RESCHEDULE_REJECTED',
        resourceType: 'qardHasan',
        resourceId: id,
      });
      res.json({ qardHasan: hydrateQardHasanForViewer(updatedQardHasan, viewer) });
    } catch (err) {
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: Committee members cannot approve or decline their own loan reschedule request.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NO_PENDING_RESCHEDULE') {
        res.status(409).json({ error: 'No pending reschedule request exists on this loan.' });
        return;
      }
      console.error('Review reschedule error:', err);
      res.status(500).json({ error: 'Failed to review loan reschedule request.' });
    }
  }
);

}

