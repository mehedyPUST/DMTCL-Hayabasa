import type { Router } from 'express';
import {
  allocateContributionAmountFifo,
  appendAuditLog,
  broadcastRealtimeEvent,
  computeLoanPriorityScore,
  computeMemberP2pDuesSummary,
  computeSha256Hash,
  computeTargetLoanP2pFundingSummary,
  decryptSensitiveObject,
  dispatchTransactionEmails,
  encryptSensitiveObject,
  getDhakaCurrentYearMonth,
  getEffectiveMemberCommitteeAccess,
  getMemberCommitteeAccess,
  getMemberOpenP2pAssignedByMonth,
  hasAccountsCommitteeAccess,
  hasCentralDepositVerifierAccess,
  hasGovernanceCommitteeAccess,
  hydrateContributionForViewer,
  hydrateP2pAssignmentForViewer,
  isAdminOnlyUser,
  isSafeUploadedUrl,
  loadAndSyncOverdueState,
  loadDatabaseState,
  maskReference,
  normalizeUrgencyLevel,
  queueEmailNotification,
  requireAuth,
  resolveCentralDepositReviewers,
  resolveLoanPayoutInfo,
  resolveMonthlyContributionTarget,
  resolveRelevantBillingMonth,
  round2,
  updateDatabaseState,
  userHasRole,
  validateP2pAssignmentAllocations,
  type AuthenticatedRequest,
  type Contribution,
  type LoanRequest,
  type P2pAllocationRequestItem,
  type P2pAssigneePaymentDetails,
  type P2pAssigneeResponseStatus,
  type P2pAssignmentPaymentType,
  type P2pPaymentAssignment,
  type SettlementChannel,
  type StoredUser,
  type TransactionEmailSummaryInput,
} from './shared.ts';

export function registerContributionsAndP2pRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 3. Monthly Contributions (Bank / MFS -> Manager Approval)
// ---------------------------------------------------------------------------

apiRouter.get('/p2p/targets', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewer = req.authUser!;
    const viewerDb = state.users.find((u) => u.id === viewer.id);
    if (!viewerDb || viewerDb.status !== 'active') {
      res.status(403).json({ error: 'Only active cooperative members can view P2P transfer targets.' });
      return;
    }

    const targets = state.loans
      .filter(
        (l) =>
          l.borrowerId !== viewer.id &&
          (l.status === 'approved_pending_disbursement' || l.status === 'pending_accounts_decision') &&
          (!l.accountsDecision || l.accountsDecision.settlementChannel === 'p2p')
      )
      .map((l) => {
        const payout = resolveLoanPayoutInfo(state, l);
        const funding = computeTargetLoanP2pFundingSummary(state, l.id);
        return {
          loanId: l.id,
          applicationId: l.applicationId || l.id,
          borrowerId: l.borrowerId,
          borrowerName: l.borrowerName,
          borrowerCode: l.borrowerCode,
          amount: l.amount,
          p2pFundedAmount: funding.settledAmount,
          p2pInFlightSubmittedAmount: funding.inFlightSubmittedAmount,
          p2pOpenAssignedAmount: funding.openAssignedAmount,
          remainingAssignableAmount: funding.remainingAssignableAmount,
          remainingToFund: funding.remainingAssignableAmount,
          urgencyLevel: normalizeUrgencyLevel(l.urgencyLevel),
          priorityScore:
            l.priorityScore ||
            computeLoanPriorityScore(normalizeUrgencyLevel(l.urgencyLevel), l.requestedAt),
          isDesignatedP2p: l.accountsDecision?.settlementChannel === 'p2p',
          fundingSource: l.accountsDecision?.fundingSource || 'monthly_contributions',
          payoutChannel: payout.payoutChannel,
          provider: payout.provider,
          disbursementAccount: payout.disbursementAccount,
          accountMasked: payout.accountMasked,
        };
      })
      .sort(
        (a, b) =>
          Number(b.remainingAssignableAmount > 0) - Number(a.remainingAssignableAmount > 0) ||
          Number(b.isDesignatedP2p) - Number(a.isDesignatedP2p) ||
          b.priorityScore - a.priorityScore
      );

    res.json({ targets });
  } catch (err) {
    console.error('List P2P targets error:', err);
    res.status(500).json({ error: 'Failed to load P2P borrower targets.' });
  }
});

// ---------------------------------------------------------------------------
// 3b. Accounts Committee Direct P2P Payment Assignments
// ---------------------------------------------------------------------------

apiRouter.get('/p2p-assignments', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewer = req.authUser!;
    const isGovernance = hasGovernanceCommitteeAccess(state, viewer);
    const rawType = typeof req.query?.paymentType === 'string' ? req.query.paymentType.trim() : '';
    const rawStatus = typeof req.query?.status === 'string' ? req.query.status.trim() : '';

    const list = (state.p2pAssignments || []).filter((item) => {
      if (rawType && item.paymentType !== rawType) return false;
      if (rawStatus && item.status !== rawStatus) return false;
      if (isGovernance) return true;
      return item.payerUserId === viewer.id || item.recipientUserId === viewer.id;
    });

    res.json({
      assignments: list.map((item) => hydrateP2pAssignmentForViewer(item, viewer, state)),
    });
  } catch (err) {
    console.error('List P2P assignments error:', err);
    res.status(500).json({ error: 'Failed to load P2P payment assignments.' });
  }
});

apiRouter.get('/p2p-assignments/payer-dues', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadAndSyncOverdueState();
    const viewer = req.authUser!;
    if (!hasGovernanceCommitteeAccess(state, viewer)) {
      res.status(403).json({
        error: 'Only seated Accounts/Shura Committee members or administrators can inspect member P2P dues.',
      });
      return;
    }

    const rawMonth = typeof req.query?.month === 'string' ? req.query.month.trim() : undefined;
    const relevantMonth = resolveRelevantBillingMonth(rawMonth);

    const members = state.users
      .filter((u) => u.status === 'active' && !isAdminOnlyUser(u))
      .map((u) => computeMemberP2pDuesSummary(state, u.id, { relevantMonth }))
      .filter((summary): summary is NonNullable<typeof summary> => Boolean(summary))
      .sort((a, b) => a.memberCode.localeCompare(b.memberCode));

    res.json({
      relevantMonth,
      currentMonthKey: getDhakaCurrentYearMonth().monthKey,
      members,
    });
  } catch (err) {
    console.error('Load P2P payer dues error:', err);
    res.status(500).json({ error: 'Failed to compute member P2P dues breakdown.' });
  }
});

apiRouter.post('/p2p-assignments', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const payerUserId = String(req.body?.payerUserId || '').trim();
    const targetLoanId = String(req.body?.targetLoanId || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 500);
    const rawRelevantMonth = req.body?.relevantMonth
      ? String(req.body.relevantMonth).trim()
      : '';
    if (rawRelevantMonth && !/^\d{4}-\d{2}$/.test(rawRelevantMonth)) {
      res.status(400).json({ error: 'Relevant month must use YYYY-MM format.' });
      return;
    }
    const relevantMonth = resolveRelevantBillingMonth(rawRelevantMonth || undefined);

    if (!payerUserId || !targetLoanId) {
      res.status(400).json({
        error: 'Select both the sending member and the receiving borrower loan.',
      });
      return;
    }

    const requestedAllocations: P2pAllocationRequestItem[] = [];
    if (req.body?.mode === 'both') {
      const contributionAmount = Number(req.body?.contributionAmount);
      const installmentAmount = Number(req.body?.installmentAmount);
      const billingMonth = req.body?.billingMonth ? String(req.body.billingMonth).trim() : '';
      const billingMonths = Array.isArray(req.body?.billingMonths)
        ? (req.body.billingMonths as unknown[]).map((m) => String(m || '').trim()).filter(Boolean)
        : [];
      const contributionConsolidated = Boolean(req.body?.contributionConsolidated);
      const installmentNumberRaw =
        req.body?.installmentNumber !== undefined && req.body?.installmentNumber !== ''
          ? Number(req.body.installmentNumber)
          : undefined;
      const installmentNumbers = Array.isArray(req.body?.installmentNumbers)
        ? (req.body.installmentNumbers as unknown[])
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 1)
        : [];
      const installmentConsolidated = Boolean(req.body?.installmentConsolidated);
      const dueDate = req.body?.dueDate ? String(req.body.dueDate).trim() : '';

      if (!Number.isFinite(contributionAmount) || contributionAmount <= 0) {
        res.status(400).json({ error: 'Savings transfer amount must be greater than zero.' });
        return;
      }
      if (!Number.isFinite(installmentAmount) || installmentAmount <= 0) {
        res.status(400).json({ error: 'Loan installment transfer amount must be greater than zero.' });
        return;
      }
      if (billingMonth && !/^\d{4}-\d{2}$/.test(billingMonth)) {
        res.status(400).json({ error: 'Billing month must use YYYY-MM format.' });
        return;
      }
      if (billingMonths.some((m) => !/^\d{4}-\d{2}$/.test(m))) {
        res.status(400).json({ error: 'All billing months must use YYYY-MM format.' });
        return;
      }
      if (
        installmentNumberRaw !== undefined &&
        (!Number.isInteger(installmentNumberRaw) || installmentNumberRaw < 1)
      ) {
        res.status(400).json({ error: 'Installment number must be a positive integer.' });
        return;
      }
      requestedAllocations.push(
        {
          paymentType: 'contribution',
          assignedAmount: contributionAmount,
          ...(billingMonth ? { billingMonth } : {}),
          ...(billingMonths.length > 0 ? { billingMonths } : {}),
          ...(contributionConsolidated ? { consolidated: true } : {}),
        },
        {
          paymentType: 'installment',
          assignedAmount: installmentAmount,
          ...(installmentNumberRaw !== undefined ? { installmentNumber: installmentNumberRaw } : {}),
          ...(installmentNumbers.length > 0 ? { installmentNumbers } : {}),
          ...(installmentConsolidated ? { consolidated: true } : {}),
          ...(dueDate ? { dueDate } : {}),
        }
      );
    } else if (Array.isArray(req.body?.allocations)) {
      const rawList = req.body.allocations as Array<Record<string, unknown>>;
      if (rawList.length === 0 || rawList.length > 10) {
        res.status(400).json({ error: 'Provide between 1 and 10 P2P payment allocations.' });
        return;
      }
      for (const entry of rawList) {
        const pt: P2pAssignmentPaymentType | null =
          entry?.paymentType === 'contribution'
            ? 'contribution'
            : entry?.paymentType === 'installment'
              ? 'installment'
              : null;
        if (!pt) {
          res.status(400).json({
            error: 'Each allocation paymentType must be "contribution" or "installment".',
          });
          return;
        }
        const amt = Number(entry?.assignedAmount);
        if (!Number.isFinite(amt) || amt <= 0) {
          res.status(400).json({ error: 'Assigned transfer amount must be greater than zero.' });
          return;
        }
        const bm = entry?.billingMonth ? String(entry.billingMonth).trim() : '';
        if (bm && !/^\d{4}-\d{2}$/.test(bm)) {
          res.status(400).json({ error: 'Billing month must use YYYY-MM format.' });
          return;
        }
        const bms = Array.isArray(entry?.billingMonths)
          ? (entry.billingMonths as unknown[]).map((m) => String(m || '').trim()).filter(Boolean)
          : [];
        if (bms.some((m) => !/^\d{4}-\d{2}$/.test(m))) {
          res.status(400).json({ error: 'All billing months must use YYYY-MM format.' });
          return;
        }
        const instNum =
          entry?.installmentNumber !== undefined && entry?.installmentNumber !== ''
            ? Number(entry.installmentNumber)
            : undefined;
        if (instNum !== undefined && (!Number.isInteger(instNum) || instNum < 1)) {
          res.status(400).json({ error: 'Installment number must be a positive integer.' });
          return;
        }
        const instNums = Array.isArray(entry?.installmentNumbers)
          ? (entry.installmentNumbers as unknown[])
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n >= 1)
          : [];
        const consolidated = Boolean(entry?.consolidated);
        const dueDate = entry?.dueDate ? String(entry.dueDate).trim() : '';
        requestedAllocations.push({
          paymentType: pt,
          assignedAmount: amt,
          ...(bm ? { billingMonth: bm } : {}),
          ...(bms.length > 0 ? { billingMonths: bms } : {}),
          ...(instNum !== undefined ? { installmentNumber: instNum } : {}),
          ...(instNums.length > 0 ? { installmentNumbers: instNums } : {}),
          ...(consolidated ? { consolidated: true } : {}),
          ...(dueDate ? { dueDate } : {}),
        });
      }
    } else {
      const paymentType: P2pAssignmentPaymentType | null =
        req.body?.paymentType === 'contribution'
          ? 'contribution'
          : req.body?.paymentType === 'installment'
            ? 'installment'
            : null;
      const assignedAmount = Number(req.body?.assignedAmount);
      const billingMonth = req.body?.billingMonth ? String(req.body.billingMonth).trim() : '';
      const billingMonths = Array.isArray(req.body?.billingMonths)
        ? (req.body.billingMonths as unknown[]).map((m) => String(m || '').trim()).filter(Boolean)
        : [];
      const installmentNumberRaw =
        req.body?.installmentNumber !== undefined && req.body?.installmentNumber !== ''
          ? Number(req.body.installmentNumber)
          : undefined;
      const installmentNumbers = Array.isArray(req.body?.installmentNumbers)
        ? (req.body.installmentNumbers as unknown[])
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 1)
        : [];
      const consolidated = Boolean(req.body?.consolidated);
      const dueDate = req.body?.dueDate ? String(req.body.dueDate).trim() : '';

      if (!paymentType) {
        res.status(400).json({
          error: 'Payment type must be "contribution" (Monthly Savings) or "installment" (Loan Installment).',
        });
        return;
      }
      if (!Number.isFinite(assignedAmount) || assignedAmount <= 0) {
        res.status(400).json({ error: 'Assigned transfer amount must be greater than zero.' });
        return;
      }
      if (billingMonth && !/^\d{4}-\d{2}$/.test(billingMonth)) {
        res.status(400).json({ error: 'Billing month must use YYYY-MM format.' });
        return;
      }
      if (billingMonths.some((m) => !/^\d{4}-\d{2}$/.test(m))) {
        res.status(400).json({ error: 'All billing months must use YYYY-MM format.' });
        return;
      }
      if (
        installmentNumberRaw !== undefined &&
        (!Number.isInteger(installmentNumberRaw) || installmentNumberRaw < 1)
      ) {
        res.status(400).json({ error: 'Installment number must be a positive integer.' });
        return;
      }
      requestedAllocations.push({
        paymentType,
        assignedAmount,
        ...(billingMonth ? { billingMonth } : {}),
        ...(billingMonths.length > 0 ? { billingMonths } : {}),
        ...(installmentNumberRaw !== undefined ? { installmentNumber: installmentNumberRaw } : {}),
        ...(installmentNumbers.length > 0 ? { installmentNumbers } : {}),
        ...(consolidated ? { consolidated: true } : {}),
        ...(dueDate ? { dueDate } : {}),
      });
    }

    const createdAssignments: P2pPaymentAssignment[] = [];
    const latestState = await updateDatabaseState((draft) => {
      if (!hasAccountsCommitteeAccess(draft, viewer)) {
        throw new Error('NOT_ACCOUNTS_COMMITTEE_MEMBER');
      }

      const payer = draft.users.find((u) => u.id === payerUserId && u.status === 'active');
      if (!payer || isAdminOnlyUser(payer)) {
        throw new Error('PAYER_NOT_FOUND');
      }

      const targetLoan = draft.loans.find((l) => l.id === targetLoanId);
      if (!targetLoan) {
        throw new Error('P2P_TARGET_LOAN_NOT_FOUND');
      }
      if (targetLoan.borrowerId === payer.id) {
        throw new Error('P2P_SELF_TRANSFER_FORBIDDEN');
      }
      if (
        targetLoan.status !== 'approved_pending_disbursement' &&
        targetLoan.status !== 'pending_accounts_decision'
      ) {
        throw new Error('P2P_TARGET_LOAN_NOT_ELIGIBLE');
      }
      if (targetLoan.accountsDecision?.settlementChannel === 'central_account') {
        throw new Error('P2P_TARGET_IS_CENTRAL_ONLY');
      }

      const validation = validateP2pAssignmentAllocations(
        draft,
        payer.id,
        requestedAllocations,
        { relevantMonth }
      );
      if (!validation.ok || 'code' in validation) {
        const errCode = 'code' in validation ? validation.code : 'INVALID_ALLOCATION';
        const errMsg = 'message' in validation ? validation.message : 'Invalid P2P allocation.';
        throw new Error(`DUE_VALIDATION:${errCode}:${errMsg}`);
      }

      const targetFunding = computeTargetLoanP2pFundingSummary(draft, targetLoan.id);
      const requestedGrandTotal = round2(
        validation.resolvedItems.reduce((sum, entry) => sum + entry.assignedAmount, 0)
      );
      if (targetFunding.remainingAssignableAmount <= 0) {
        throw new Error(
          `DUE_VALIDATION:P2P_EXCEEDS_TARGET_LOAN_DEMAND:${targetLoan.borrowerName}'s loan (${targetLoan.applicationId || targetLoan.id}) already has its full demanded amount (${targetFunding.targetAmount}) funded or assigned.`
        );
      }
      if (requestedGrandTotal > targetFunding.remainingAssignableAmount) {
        throw new Error(
          `DUE_VALIDATION:P2P_EXCEEDS_TARGET_LOAN_DEMAND:Assigned total (${requestedGrandTotal}) exceeds borrower ${targetLoan.borrowerName}'s remaining demanded loan balance (${targetFunding.remainingAssignableAmount} of ${targetFunding.targetAmount}).`
        );
      }

      const payout = resolveLoanPayoutInfo(draft, targetLoan);
      const nowIso = new Date().toISOString();
      const batchGroupId =
        validation.resolvedItems.length > 1
          ? `p2p-grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          : undefined;

      draft.p2pAssignments = Array.isArray(draft.p2pAssignments) ? draft.p2pAssignments : [];

      for (let idx = 0; idx < validation.resolvedItems.length; idx += 1) {
        const item = validation.resolvedItems[idx];
        const assignment: P2pPaymentAssignment = {
          id: `p2p-asn-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          paymentType: item.paymentType,
          payerUserId: payer.id,
          payerName: payer.name,
          payerCode: payer.memberCode,
          targetLoanId: targetLoan.id,
          targetApplicationId: targetLoan.applicationId || targetLoan.id,
          recipientUserId: targetLoan.borrowerId,
          recipientName: targetLoan.borrowerName,
          recipientCode: targetLoan.borrowerCode,
          recipientChannel: payout.payoutChannel,
          recipientProvider: payout.provider,
          recipientAccountMasked: payout.accountMasked,
          assignedAmount: round2(item.assignedAmount),
          ...(item.isPartial ? { isPartial: true } : {}),
          ...(batchGroupId ? { batchGroupId } : {}),
          ...(item.resolvedBillingMonth
            ? { billingMonth: item.resolvedBillingMonth }
            : item.billingMonth
              ? { billingMonth: item.billingMonth }
              : {}),
          ...(item.resolvedBillingMonths?.length
            ? { billingMonths: item.resolvedBillingMonths }
            : {}),
          ...(item.resolvedContributionAllocations?.length
            ? { contributionAllocations: item.resolvedContributionAllocations }
            : {}),
          ...(item.resolvedInstallmentNumber !== undefined
            ? { installmentNumber: item.resolvedInstallmentNumber }
            : {}),
          ...(item.resolvedInstallmentNumbers?.length
            ? { installmentNumbers: item.resolvedInstallmentNumbers }
            : {}),
          ...(item.resolvedInstallmentAllocations?.length
            ? { installmentAllocations: item.resolvedInstallmentAllocations }
            : {}),
          ...(item.resolvedDueDate ? { dueDate: item.resolvedDueDate } : {}),
          ...(note ? { note } : {}),
          status: 'assigned',
          assignedById: viewer.id,
          assignedByName: viewer.name,
          assignedByCode: viewer.memberCode,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        draft.p2pAssignments.unshift(assignment);
        createdAssignments.push(assignment);

        appendAuditLog(draft, {
          actor: viewer,
          action: 'P2P_PAYMENT_ASSIGNED',
          resourceType: 'loan',
          resourceId: assignment.id,
          summary: `${viewer.name} (Accounts) assigned ${payer.name} to send ${round2(item.assignedAmount)} (${item.paymentType}${item.isPartial ? ', partial' : ''}) via P2P to ${targetLoan.borrowerName} (${targetLoan.applicationId || targetLoan.id})`,
          payload: {
            assignmentId: assignment.id,
            batchGroupId,
            paymentType: item.paymentType,
            payerUserId: payer.id,
            targetLoanId: targetLoan.id,
            recipientUserId: targetLoan.borrowerId,
            assignedAmount: assignment.assignedAmount,
            isPartial: Boolean(item.isPartial),
            billingMonth: assignment.billingMonth || undefined,
            billingMonths: assignment.billingMonths || undefined,
            installmentNumber: assignment.installmentNumber,
            installmentNumbers: assignment.installmentNumbers || undefined,
            ...(note ? { note } : {}),
          },
        });
      }

      const totalAssignedNow = round2(
        createdAssignments.reduce((s, a) => s + a.assignedAmount, 0)
      );
      const breakdownLabel = createdAssignments
        .map((a) =>
          a.paymentType === 'contribution'
            ? `Monthly Savings${a.billingMonths?.length ? ` (${a.billingMonths.join(', ')})` : a.billingMonth ? ` (${a.billingMonth})` : ''}: ${a.assignedAmount}`
            : `Qard Hasan Installment${a.installmentNumbers?.length ? ` #${a.installmentNumbers.join(', #')}` : a.installmentNumber ? ` #${a.installmentNumber}` : ''}: ${a.assignedAmount}`
        )
        .join(' + ');

      queueEmailNotification(draft, {
        type: 'p2p_payment_assigned',
        recipientEmail: payer.email,
        recipientName: payer.name,
        recipientUserId: payer.id,
        subject: `P2P Payment Instruction (${createdAssignments.length > 1 ? 'Savings + Installment' : createdAssignments[0].paymentType === 'contribution' ? 'Monthly Savings' : 'Loan Installment'}): ${totalAssignedNow} ${draft.fundConfig.currency}`,
        body: `Assalamu Alaikum ${payer.name}, Accounts Committee (${viewer.name}) assigned you to send ${totalAssignedNow} ${draft.fundConfig.currency} (${breakdownLabel}) via P2P (${payout.provider}${payout.accountMasked ? ` · ${payout.accountMasked}` : ''}) directly to ${targetLoan.borrowerName} (${targetLoan.borrowerCode}) for ${targetLoan.applicationId || targetLoan.id}.${note ? ` Note from Accounts Committee: "${note}"` : ''} Open your dashboard to view full account details and submit the transfer reference.`,
        relatedId: createdAssignments[0].id,
      });

      return draft;
    });

    for (const item of createdAssignments) {
      broadcastRealtimeEvent('p2p:assignment-updated', {
        assignmentId: item.id,
        action: 'assigned',
        payerUserId,
        recipientUserId: item.recipientUserId,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: 'P2P_PAYMENT_ASSIGNED',
        resourceType: 'loan',
        resourceId: item.id,
      });
    }
    broadcastRealtimeEvent('notification:created', {
      type: 'p2p_payment_assigned',
      recipientUserId: payerUserId,
    });

    const hydratedAssignments = createdAssignments.map((a) =>
      hydrateP2pAssignmentForViewer(a, viewer, latestState)
    );
    const updatedPayerDues = computeMemberP2pDuesSummary(latestState, payerUserId, {
      relevantMonth,
    });

    res.status(201).json({
      assignment: hydratedAssignments[0],
      assignments: hydratedAssignments,
      payerDues: updatedPayerDues,
    });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message.startsWith('DUE_VALIDATION:')) {
        const [, code, ...msgParts] = err.message.split(':');
        const message = msgParts.join(':');
        if (code === 'PAYER_NOT_FOUND') {
          res.status(404).json({ error: message, code });
          return;
        }
        if (code === 'PAYER_HAS_NO_ACTIVE_LOAN' || code === 'INSTALLMENT_ALREADY_SETTLED') {
          res.status(409).json({ error: message, code });
          return;
        }
        if (code === 'INSTALLMENT_NOT_FOUND') {
          res.status(404).json({ error: message, code });
          return;
        }
        res.status(400).json({ error: message, code });
        return;
      }
      if (err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only active Accounts Committee members can assign member P2P payments.',
        });
        return;
      }
      if (err.message === 'PAYER_NOT_FOUND') {
        res.status(404).json({ error: 'Selected paying member was not found or is inactive.' });
        return;
      }
      if (err.message === 'P2P_TARGET_LOAN_NOT_FOUND') {
        res.status(404).json({ error: 'Selected recipient borrower loan was not found.' });
        return;
      }
      if (err.message === 'P2P_SELF_TRANSFER_FORBIDDEN') {
        res.status(400).json({ error: 'A member cannot be assigned to send P2P funds to their own loan.' });
        return;
      }
      if (err.message === 'P2P_TARGET_LOAN_NOT_ELIGIBLE') {
        res.status(409).json({
          error: 'Selected recipient loan is not currently awaiting disbursement funding.',
        });
        return;
      }
      if (err.message === 'P2P_TARGET_IS_CENTRAL_ONLY') {
        res.status(409).json({
          error: 'Accounts Committee marked that loan for Central Account settlement, not P2P.',
        });
        return;
      }
      if (err.message === 'PAYER_HAS_NO_ACTIVE_LOAN') {
        res.status(409).json({
          error: 'Selected member does not have an active Qard Hasan loan to pay an installment for.',
        });
        return;
      }
      if (err.message === 'INSTALLMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Selected installment number was not found on the member loan.' });
        return;
      }
      if (err.message === 'INSTALLMENT_ALREADY_SETTLED') {
        res.status(409).json({
          error: 'That installment is already paid or awaiting confirmation.',
        });
        return;
      }
    }
    console.error('Create P2P assignment error:', err);
    res.status(500).json({ error: 'Failed to assign P2P payment.' });
  }
});

apiRouter.patch(
  '/p2p-assignments/:id/cancel',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const reason = String(req.body?.reason || '').trim();

      let updated: P2pPaymentAssignment | null = null;
      const latestState = await updateDatabaseState((draft) => {
        if (!hasAccountsCommitteeAccess(draft, viewer)) {
          throw new Error('NOT_ACCOUNTS_COMMITTEE_MEMBER');
        }
        const assignment = (draft.p2pAssignments || []).find((a) => a.id === id);
        if (!assignment) return draft;
        if (assignment.status === 'submitted') {
          throw new Error('CANNOT_CANCEL_PAID');
        }
        const hasSubmittedContrib = (draft.contributions || []).some(
          (c) => c.p2pAssignmentId === assignment.id && c.status !== 'rejected'
        );
        const hasSubmittedInst = (draft.loans || []).some((l) =>
          (l.installments || []).some((inst) => {
            if (Array.isArray(inst.partialSubmissions) && inst.partialSubmissions.length > 0) {
              return inst.partialSubmissions.some(
                (s) => s.p2pAssignmentId === assignment.id && s.status !== 'rejected'
              );
            }
            return (
              inst.p2pAssignmentId === assignment.id &&
              (inst.status === 'paid' ||
                inst.status === 'awaiting_recipient_ack' ||
                inst.status === 'pending_verification')
            );
          })
        );
        if (hasSubmittedContrib || hasSubmittedInst) {
          throw new Error('CANNOT_CANCEL_PAID');
        }
        if (assignment.status === 'completed' || assignment.status === 'cancelled') {
          throw new Error('CANNOT_CANCEL');
        }
        const nowIso = new Date().toISOString();
        assignment.status = 'cancelled';
        assignment.cancelledAt = nowIso;
        assignment.cancelledReason = reason || `Cancelled by Accounts Committee (${viewer.name})`;
        assignment.updatedAt = nowIso;
        updated = assignment;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'P2P_PAYMENT_ASSIGNMENT_CANCELLED',
          resourceType: 'loan',
          resourceId: assignment.id,
          summary: `${viewer.name} (Accounts) cancelled P2P payment assignment ${assignment.id} for ${assignment.payerName}`,
          payload: {
            assignmentId: assignment.id,
            reason: assignment.cancelledReason,
          },
        });
        return draft;
      });

      if (!updated) {
        res.status(404).json({ error: 'P2P payment assignment not found.' });
        return;
      }

      const finalAssignment = updated as P2pPaymentAssignment;
      broadcastRealtimeEvent('p2p:assignment-updated', {
        assignmentId: finalAssignment.id,
        action: 'cancelled',
        payerUserId: finalAssignment.payerUserId,
        recipientUserId: finalAssignment.recipientUserId,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: 'P2P_PAYMENT_ASSIGNMENT_CANCELLED',
        resourceType: 'loan',
        resourceId: finalAssignment.id,
      });

      res.json({
        assignment: hydrateP2pAssignmentForViewer(finalAssignment, viewer, latestState),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only active Accounts Committee members can cancel P2P payment assignments.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_CANCEL_PAID') {
        res.status(409).json({
          code: 'CANNOT_CANCEL_PAID',
          error:
            'This P2P assignment cannot be cancelled because the assigned member has already paid or submitted the transfer.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_CANCEL') {
        res.status(409).json({
          code: 'CANNOT_CANCEL',
          error: 'Completed or already cancelled P2P assignments cannot be cancelled.',
        });
        return;
      }
      console.error('Cancel P2P assignment error:', err);
      res.status(500).json({ error: 'Failed to cancel P2P payment assignment.' });
    }
  }
);

const P2P_PRESET_RESPONSE_TEXT: Record<'will_pay' | 'unable_to_pay', string> = {
  will_pay: "I will complete this payment on time, Insha'Allah.",
  unable_to_pay:
    'I am unable to make this payment this month. If this disbursement is urgent, please reassign it to another member.',
};

function sanitizeP2pTextField(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

apiRouter.patch(
  '/p2p-assignments/:id/respond',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const rawStatus = typeof req.body?.responseStatus === 'string' ? req.body.responseStatus.trim() : '';
      const responseStatus: P2pAssigneeResponseStatus | null =
        rawStatus === 'will_pay' || rawStatus === 'unable_to_pay' || rawStatus === 'custom'
          ? rawStatus
          : null;

      if (!responseStatus) {
        res.status(400).json({
          error: 'Invalid response option. Choose will_pay, unable_to_pay, or custom.',
        });
        return;
      }

      const customMessage = sanitizeP2pTextField(req.body?.message, 500);
      if (responseStatus === 'custom' && !customMessage) {
        res.status(400).json({
          error: 'Please enter your custom message.',
        });
        return;
      }

      const needsReassignment =
        responseStatus === 'unable_to_pay'
          ? true
          : responseStatus === 'custom'
            ? Boolean(req.body?.needsReassignment)
            : false;

      const applyToBatch = req.body?.applyToBatch !== false;
      const rawDetails =
        req.body?.paymentDetails && typeof req.body.paymentDetails === 'object'
          ? (req.body.paymentDetails as Record<string, unknown>)
          : null;

      const shouldAcceptDetails = !needsReassignment && (responseStatus === 'will_pay' || rawDetails !== null);
      let validatedDetails: Omit<P2pAssigneePaymentDetails, 'submittedAt'> | undefined;

      if (shouldAcceptDetails) {
        const hasAnyDetailInput =
          rawDetails !== null &&
          (sanitizeP2pTextField(rawDetails.providerName, 80).length > 0 ||
            sanitizeP2pTextField(rawDetails.senderAccount, 64).length > 0 ||
            sanitizeP2pTextField(rawDetails.referenceId, 80).length > 0 ||
            sanitizeP2pTextField(rawDetails.plannedDate, 20).length > 0 ||
            sanitizeP2pTextField(rawDetails.note, 300).length > 0);

        if (responseStatus === 'will_pay' || hasAnyDetailInput) {
          const channelRaw =
            rawDetails && typeof rawDetails.channel === 'string'
              ? rawDetails.channel.trim()
              : '';
          if (channelRaw !== 'bank' && channelRaw !== 'mfs') {
            res.status(400).json({
              error: 'Please select a payment method (MFS or Bank Transfer).',
            });
            return;
          }
          const providerName = sanitizeP2pTextField(rawDetails?.providerName, 80);
          if (!providerName) {
            res.status(400).json({
              error: 'Please select or specify your payment provider or bank name.',
            });
            return;
          }
          const senderAccount = sanitizeP2pTextField(rawDetails?.senderAccount, 64);
          if (senderAccount.length < 4) {
            res.status(400).json({
              error: 'Please enter a valid sender account or mobile number (minimum 4 characters).',
            });
            return;
          }
          const referenceId = sanitizeP2pTextField(rawDetails?.referenceId, 80);
          const plannedDate = sanitizeP2pTextField(rawDetails?.plannedDate, 20);
          if (plannedDate && !/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) {
            res.status(400).json({
              error: 'Expected transfer date must be in YYYY-MM-DD format.',
            });
            return;
          }
          const detailNote = sanitizeP2pTextField(rawDetails?.note, 300);
          validatedDetails = {
            channel: channelRaw,
            providerName,
            senderAccount,
            ...(referenceId ? { referenceId } : {}),
            ...(plannedDate ? { plannedDate } : {}),
            ...(detailNote ? { note: detailNote } : {}),
          };
        }
      }

      const finalMessage =
        responseStatus === 'custom'
          ? customMessage
          : P2P_PRESET_RESPONSE_TEXT[responseStatus];

      let updatedList: P2pPaymentAssignment[] = [];
      let notifiedAccountsIds: string[] = [];
      let notifiedRecipientUserId: string | null = null;
      let emittedNotifType:
        | 'p2p_assignment_reassignment_needed'
        | 'p2p_assignment_payment_details'
        | null = null;

      const latestState = await updateDatabaseState((draft) => {
        const primary = (draft.p2pAssignments || []).find((a) => a.id === id);
        if (!primary) {
          throw new Error('P2P_ASSIGNMENT_NOT_FOUND');
        }
        if (primary.payerUserId !== viewer.id) {
          throw new Error('P2P_NOT_ASSIGNED_PAYER');
        }
        if (primary.status !== 'assigned') {
          throw new Error(
            primary.status === 'submitted'
              ? 'P2P_ALREADY_SUBMITTED'
              : 'P2P_NOT_OPEN'
          );
        }

        const targets =
          applyToBatch && primary.batchGroupId
            ? (draft.p2pAssignments || []).filter(
                (a) =>
                  a.batchGroupId === primary.batchGroupId &&
                  a.payerUserId === viewer.id &&
                  a.status === 'assigned'
              )
            : [primary];

        const nowIso = new Date().toISOString();
        const storedPaymentDetails: P2pAssigneePaymentDetails | undefined = validatedDetails
          ? {
              ...validatedDetails,
              submittedAt: nowIso,
            }
          : undefined;

        for (const item of targets) {
          item.assigneeResponseStatus = responseStatus;
          item.assigneeResponseMessage = finalMessage;
          item.assigneeRespondedAt = nowIso;
          item.assigneeNeedsReassignment = needsReassignment;
          if (needsReassignment) {
            item.assigneePaymentDetails = undefined;
          } else if (storedPaymentDetails) {
            item.assigneePaymentDetails = storedPaymentDetails;
          }
          item.updatedAt = nowIso;
        }
        updatedList = targets;

        // Mark payer's own p2p_payment_assigned notifications for these assignments as read
        const targetIds = new Set(targets.map((t) => t.id));
        for (const n of draft.emailNotifications) {
          if (
            n.type === 'p2p_payment_assigned' &&
            n.recipientUserId === viewer.id &&
            n.relatedId &&
            targetIds.has(n.relatedId)
          ) {
            n.readByRecipient = true;
          }
        }

        const targetLoan = draft.loans.find((l) => l.id === primary.targetLoanId);
        const appId = primary.targetApplicationId || targetLoan?.applicationId || primary.targetLoanId;
        const totalAmount = round2(targets.reduce((sum, a) => sum + a.assignedAmount, 0));
        const breakdownLabel = targets
          .map((a) =>
            a.paymentType === 'contribution'
              ? `Monthly Savings${a.billingMonths?.length ? ` (${a.billingMonths.join(', ')})` : a.billingMonth ? ` (${a.billingMonth})` : ''}: ${a.assignedAmount}`
              : `Loan Installment${a.installmentNumbers?.length ? ` #${a.installmentNumbers.join(', #')}` : a.installmentNumber ? ` #${a.installmentNumber}` : ''}: ${a.assignedAmount}`
          )
          .join(' + ');
        const currency = draft.fundConfig.currency;

        if (needsReassignment || !storedPaymentDetails) {
          // Immediately alert Accounts Committee (fallback to active Admins if no seated Accounts members)
          const access = getMemberCommitteeAccess(draft, viewer.id);
          const accountsUsers = access.accountsMembers
            .map((seatItem) =>
              draft.users.find((u) => u.id === seatItem.memberId && u.status === 'active')
            )
            .filter((u): u is StoredUser => Boolean(u));
          const recipients =
            accountsUsers.length > 0
              ? accountsUsers
              : draft.users.filter((u) => u.status === 'active' && userHasRole(u, 'admin'));

          emittedNotifType = 'p2p_assignment_reassignment_needed';
          const uniqueRecipientIds = new Set<string>();
          for (const accUser of recipients) {
            if (uniqueRecipientIds.has(accUser.id)) continue;
            uniqueRecipientIds.add(accUser.id);
            notifiedAccountsIds.push(accUser.id);
            queueEmailNotification(draft, {
              type: 'p2p_assignment_reassignment_needed',
              recipientEmail: accUser.email,
              recipientName: accUser.name,
              recipientUserId: accUser.id,
              subject: needsReassignment
                ? `P2P Reassignment Required: ${viewer.name} (${viewer.memberCode}) → ${primary.recipientName} (${appId})`
                : `P2P Assignment Update: ${viewer.name} (${viewer.memberCode}) → ${primary.recipientName} (${appId})`,
              body: needsReassignment
                ? `${viewer.name} (${viewer.memberCode}) reported an inability to complete the assigned payment of ${totalAmount} ${currency} (${breakdownLabel}) for ${primary.recipientName} (${appId}). Member statement: "${finalMessage}". Please review Accounts Desk → P2P Routing to cancel this assignment and designate another member promptly.`
                : `${viewer.name} (${viewer.memberCode}) shared an update regarding the assigned payment of ${totalAmount} ${currency} (${breakdownLabel}) for ${primary.recipientName} (${appId}): "${finalMessage}".`,
              relatedId: primary.id,
            });
          }
        } else if (storedPaymentDetails) {
          // Forward assignee's payment details directly to the loan applicant's desk
          const borrower = draft.users.find((u) => u.id === primary.recipientUserId);
          if (borrower) {
            emittedNotifType = 'p2p_assignment_payment_details';
            notifiedRecipientUserId = borrower.id;
            const detailsParts = [
              `${storedPaymentDetails.channel.toUpperCase()} · ${storedPaymentDetails.providerName}`,
              `Sender Account: ${storedPaymentDetails.senderAccount}`,
              ...(storedPaymentDetails.referenceId
                ? [`Reference: ${storedPaymentDetails.referenceId}`]
                : []),
              ...(storedPaymentDetails.plannedDate
                ? [`Expected Date: ${storedPaymentDetails.plannedDate}`]
                : []),
              ...(storedPaymentDetails.note ? [`Note: ${storedPaymentDetails.note}`] : []),
            ];
            queueEmailNotification(draft, {
              type: 'p2p_assignment_payment_details',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `P2P Payment Details Submitted by ${viewer.name} (${viewer.memberCode}) · ${totalAmount} ${currency} (${appId})`,
              body: `Assalamu Alaikum ${borrower.name}, ${viewer.name} (${viewer.memberCode}) has responded regarding your Qard Hasan application ${appId} (${breakdownLabel} = ${totalAmount} ${currency}). Member statement: "${finalMessage}". Payment details: ${detailsParts.join(' · ')}. Please visit your Qard Hasan desk to monitor incoming funds.`,
              relatedId: primary.id,
            });
          }
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: needsReassignment
            ? 'P2P_ASSIGNEE_UNABLE_REASSIGNMENT_REQUESTED'
            : 'P2P_ASSIGNEE_RESPONDED',
          resourceType: 'loan',
          resourceId: primary.id,
          summary: `${viewer.name} responded (${responseStatus}${needsReassignment ? ', reassignment requested' : ''}) to P2P assignment ${primary.id} (${totalAmount} ${currency}) for ${primary.recipientName} (${appId})`,
          payload: {
            assignmentId: primary.id,
            batchGroupId: primary.batchGroupId,
            responseStatus,
            needsReassignment,
            hasPaymentDetails: Boolean(storedPaymentDetails),
            targetLoanId: primary.targetLoanId,
          },
        });

        return draft;
      });

      const hydratedList = updatedList.map((item) =>
        hydrateP2pAssignmentForViewer(item, viewer, latestState)
      );
      for (const item of updatedList) {
        broadcastRealtimeEvent('p2p:assignment-updated', {
          assignmentId: item.id,
          action: needsReassignment ? 'reassignment_requested' : 'assignee_responded',
          payerUserId: item.payerUserId,
          recipientUserId: item.recipientUserId,
        });
      }
      if (emittedNotifType === 'p2p_assignment_reassignment_needed') {
        for (const accId of notifiedAccountsIds) {
          broadcastRealtimeEvent('notification:created', {
            type: 'p2p_assignment_reassignment_needed',
            recipientUserId: accId,
          });
        }
      } else if (emittedNotifType === 'p2p_assignment_payment_details' && notifiedRecipientUserId) {
        broadcastRealtimeEvent('notification:created', {
          type: 'p2p_assignment_payment_details',
          recipientUserId: notifiedRecipientUserId,
        });
      }
      broadcastRealtimeEvent('audit:updated', {
        action: needsReassignment
          ? 'P2P_ASSIGNEE_UNABLE_REASSIGNMENT_REQUESTED'
          : 'P2P_ASSIGNEE_RESPONDED',
        resourceType: 'loan',
        resourceId: id,
      });

      res.json({
        assignment: hydratedList[0],
        assignments: hydratedList,
      });
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === 'P2P_ASSIGNMENT_NOT_FOUND') {
          res.status(404).json({ error: 'P2P payment assignment not found.' });
          return;
        }
        if (err.message === 'P2P_NOT_ASSIGNED_PAYER') {
          res.status(403).json({
            error: 'Only the member assigned to this P2P payment can respond to it.',
          });
          return;
        }
        if (err.message === 'P2P_ALREADY_SUBMITTED') {
          res.status(409).json({
            error: 'Payment has already been submitted for this P2P assignment.',
          });
          return;
        }
        if (err.message === 'P2P_NOT_OPEN') {
          res.status(409).json({
            error: 'This P2P assignment is no longer active.',
          });
          return;
        }
      }
      console.error('Respond to P2P assignment error:', err);
      res.status(500).json({ error: 'Failed to save your P2P assignment response.' });
    }
  }
);

apiRouter.get('/contributions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewer = req.authUser!;
    const access = getEffectiveMemberCommitteeAccess(state, viewer);
    const isGovernance =
      viewer.role === 'admin' || access.isAccountsMember || access.isShuraMember;
    const isBankHolderOnly =
      !isGovernance && (access.isBankHolderMember || access.isSmsReceiver);

    const list = isGovernance
      ? state.contributions
      : isBankHolderOnly
        ? state.contributions.filter((c) => c.settlementChannel !== 'p2p')
        : state.contributions.filter(
            (c) => c.userId === viewer.id || c.p2pRecipientUserId === viewer.id
          );

    const hydrated = list.map((c) => hydrateContributionForViewer(c, viewer, state));
    res.json({ contributions: hydrated });
  } catch (err) {
    console.error('List contributions error:', err);
    res.status(500).json({ error: 'Failed to load savings records.' });
  }
});

apiRouter.post('/contributions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    if (viewer.role === 'admin') {
      res.status(403).json({
        error:
          'Administrator accounts govern site settings, member roles, and audits only and cannot submit member contributions.',
      });
      return;
    }
    const rawMonths = Array.isArray(req.body?.billingMonths)
      ? (req.body.billingMonths as unknown[]).map((m) => String(m || '').trim()).filter(Boolean)
      : [];
    const singleBillingMonth = String(req.body?.billingMonth || '').trim();
    const billingMonths = Array.from(
      new Set(rawMonths.length > 0 ? rawMonths : singleBillingMonth ? [singleBillingMonth] : [])
    ).sort();

    const amount = Number(req.body?.amount);
    const channel = req.body?.channel === 'mfs' ? 'mfs' : 'bank';
    const providerName = String(req.body?.providerName || '').trim();
    const referenceId = String(req.body?.referenceId || '').trim();
    const senderAccount = String(req.body?.senderAccount || '').trim();
    const senderAccountHolder = String(req.body?.senderAccountHolder || '').trim().slice(0, 120);
    const notes = String(req.body?.notes || '').trim();
    const receiptPhotoUrl = String(req.body?.receiptPhotoUrl || '').trim();
    const receiptAiSummary = String(req.body?.receiptAiSummary || '').trim();
    const p2pAssignmentId = String(req.body?.p2pAssignmentId || '').trim();
    const settlementChannel: SettlementChannel =
      p2pAssignmentId || req.body?.settlementChannel === 'p2p' ? 'p2p' : 'central_account';
    let p2pTargetLoanId = String(req.body?.p2pTargetLoanId || '').trim();

    if (billingMonths.length === 0 || billingMonths.length > 12) {
      res.status(400).json({ error: 'Select between 1 and 12 billing months.' });
      return;
    }
    if (!billingMonths.every((m) => /^\d{4}-\d{2}$/.test(m))) {
      res.status(400).json({ error: 'All billing months must be in YYYY-MM format.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Savings amount must be greater than zero.' });
      return;
    }
    if (!providerName || !referenceId || !senderAccount) {
      res
        .status(400)
        .json({ error: 'Provider/bank name, sender account/number, and TrxID/reference are required.' });
      return;
    }
    if (settlementChannel === 'p2p' && !p2pTargetLoanId && !p2pAssignmentId) {
      res.status(400).json({
        error: 'Select the approved Qard Hasan borrower to receive this P2P direct transfer.',
      });
      return;
    }
    if (receiptPhotoUrl && !isSafeUploadedUrl(receiptPhotoUrl)) {
      res.status(400).json({ error: 'Invalid savings receipt attachment URL.' });
      return;
    }

    const count = billingMonths.length;
    const batchGroupId =
      count > 1 ? `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` : undefined;
    const submittedAt = new Date().toISOString();
    const createdList: Contribution[] = [];

    const latestState = await updateDatabaseState((draft) => {
      const refDate = new Date();
      const currentMonthKey = getDhakaCurrentYearMonth(refDate).monthKey;
      const futureMonths = billingMonths.filter((m) => m > currentMonthKey);
      if (futureMonths.length > 0) {
        throw new Error(`FUTURE_BILLING_MONTHS:${futureMonths.join(', ')}`);
      }
      const remainingDueByMonth = new Map<string, number>();
      const duplicateMonths = billingMonths.filter((m) => {
        const monthTarget = resolveMonthlyContributionTarget(draft.fundConfig, m, refDate);
        const committed = round2(
          draft.contributions
            .filter(
              (c) => c.userId === viewer.id && c.billingMonth === m && c.status !== 'rejected'
            )
            .reduce((sum, c) => sum + c.amount, 0)
        );
        remainingDueByMonth.set(m, round2(Math.max(0, monthTarget - committed)));
        return committed >= monthTarget;
      });
      if (duplicateMonths.length > 0) {
        throw new Error(`DUPLICATE_MONTHS:${duplicateMonths.join(', ')}`);
      }

      const openP2pByMonth = getMemberOpenP2pAssignedByMonth(draft.p2pAssignments, viewer.id);
      if (settlementChannel === 'central_account') {
        const hasReservedOnSelected = billingMonths.some(
          (m) => (openP2pByMonth.get(m) || 0) > 0
        );
        if (hasReservedOnSelected) {
          const remainingCentralByMonth = new Map<string, number>();
          let totalCentralCap = 0;
          const zeroCentralMonths: string[] = [];
          for (const m of billingMonths) {
            const remDue = remainingDueByMonth.get(m) ?? 0;
            const openP2p = openP2pByMonth.get(m) || 0;
            const remCentral = round2(Math.max(0, remDue - openP2p));
            remainingCentralByMonth.set(m, remCentral);
            totalCentralCap = round2(totalCentralCap + remCentral);
            if (openP2p > 0 && remCentral <= 0) {
              zeroCentralMonths.push(m);
            }
          }
          if (zeroCentralMonths.length > 0) {
            throw new Error(`P2P_RESERVED_FOR_CONTRIBUTION:${zeroCentralMonths.join(', ')}`);
          }
          if (amount > totalCentralCap) {
            throw new Error(`CENTRAL_EXCEEDS_UNASSIGNED_DUE:${totalCentralCap}`);
          }
        }
      }

      let linkedAssignment: P2pPaymentAssignment | undefined;
      if (p2pAssignmentId) {
        linkedAssignment = (draft.p2pAssignments || []).find((a) => a.id === p2pAssignmentId);
        if (!linkedAssignment) {
          throw new Error('P2P_ASSIGNMENT_NOT_FOUND');
        }
        if (linkedAssignment.payerUserId !== viewer.id) {
          throw new Error('P2P_ASSIGNMENT_NOT_YOURS');
        }
        if (linkedAssignment.paymentType !== 'contribution') {
          throw new Error('P2P_ASSIGNMENT_TYPE_MISMATCH');
        }
        if (linkedAssignment.status !== 'assigned') {
          throw new Error('P2P_ASSIGNMENT_NOT_OPEN');
        }
        if (!p2pTargetLoanId) {
          p2pTargetLoanId = linkedAssignment.targetLoanId;
        }
      }

      let targetLoan: LoanRequest | undefined;
      let targetAccountMasked: string | undefined;
      if (settlementChannel === 'p2p') {
        targetLoan = draft.loans.find((l) => l.id === p2pTargetLoanId);
        if (!targetLoan) {
          throw new Error('P2P_TARGET_LOAN_NOT_FOUND');
        }
        if (targetLoan.borrowerId === viewer.id) {
          throw new Error('P2P_SELF_TRANSFER_FORBIDDEN');
        }
        if (
          targetLoan.status !== 'approved_pending_disbursement' &&
          targetLoan.status !== 'pending_accounts_decision' &&
          targetLoan.status !== 'active'
        ) {
          throw new Error('P2P_TARGET_LOAN_NOT_ELIGIBLE');
        }
        if (targetLoan.accountsDecision?.settlementChannel === 'central_account') {
          throw new Error('P2P_TARGET_IS_CENTRAL_ONLY');
        }
        if (!linkedAssignment) {
          const targetFunding = computeTargetLoanP2pFundingSummary(draft, targetLoan.id);
          if (targetFunding.remainingAssignableAmount <= 0 || amount > targetFunding.remainingAssignableAmount) {
            throw new Error(
              `P2P_EXCEEDS_TARGET_LOAN_DEMAND:${targetFunding.remainingAssignableAmount}`
            );
          }
        }
        try {
          const dec = decryptSensitiveObject<{ disbursementAccount?: string }>(
            targetLoan.encryptedSensitiveNotes
          );
          if (dec.disbursementAccount) {
            targetAccountMasked = maskReference(dec.disbursementAccount);
          }
        } catch {
          targetAccountMasked = undefined;
        }
      }

      const linkedAllocs =
        linkedAssignment?.contributionAllocations &&
        linkedAssignment.contributionAllocations.length > 0 &&
        Math.abs(amount - linkedAssignment.assignedAmount) < 0.01 &&
        billingMonths.join(',') ===
          [...linkedAssignment.contributionAllocations.map((a) => a.billingMonth)].sort().join(',')
          ? linkedAssignment.contributionAllocations
          : null;

      const monthAllocations =
        linkedAllocs ||
        allocateContributionAmountFifo(amount, billingMonths, remainingDueByMonth);

      monthAllocations.forEach((alloc, idx) => {
        const month = alloc.billingMonth;
        const allocAmount = round2(alloc.amount);

        const id = `contrib-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        const encryptedDetails = encryptSensitiveObject({
          referenceId,
          senderAccount,
          ...(senderAccountHolder ? { senderAccountHolder } : {}),
          notes:
            notes ||
            (monthAllocations.length > 1
              ? `Multi-month consolidated contribution (${month}, batch ${idx + 1}/${monthAllocations.length})`
              : `Monthly contribution for ${month}`),
        });

        const item: Contribution = {
          id,
          userId: viewer.id,
          memberName: viewer.name,
          memberCode: viewer.memberCode,
          billingMonth: month,
          amount: allocAmount,
          channel,
          providerName,
          maskedReference: maskReference(referenceId),
          receiptPhotoUrl: receiptPhotoUrl || undefined,
          receiptAiSummary: receiptAiSummary || undefined,
          batchGroupId: monthAllocations.length > 1 ? batchGroupId : undefined,
          encryptedDetails,
          status: settlementChannel === 'p2p' ? 'awaiting_recipient_ack' : 'pending',
          settlementChannel,
          ...(settlementChannel === 'p2p' && targetLoan
            ? {
                ...(linkedAssignment ? { p2pAssignmentId: linkedAssignment.id } : {}),
                p2pTargetLoanId: targetLoan.id,
                p2pTargetApplicationId: targetLoan.applicationId || targetLoan.id,
                p2pRecipientUserId: targetLoan.borrowerId,
                p2pRecipientName: targetLoan.borrowerName,
                p2pRecipientCode: targetLoan.borrowerCode,
                p2pRecipientAccountMasked: targetAccountMasked,
                p2pPayerConfirmedAt: submittedAt,
              }
            : {}),
          submittedAt,
          entryHash: computeSha256Hash({
            id,
            userId: viewer.id,
            billingMonth: month,
            amount: allocAmount,
            channel,
            settlementChannel,
            p2pAssignmentId: linkedAssignment?.id,
            p2pTargetLoanId: targetLoan?.id,
            referenceId,
            batchGroupId: monthAllocations.length > 1 ? batchGroupId : undefined,
          }),
        };

        draft.contributions.unshift(item);
        createdList.push(item);
      });

      if (linkedAssignment && createdList[0]) {
        linkedAssignment.status = 'submitted';
        linkedAssignment.linkedTransactionId = createdList[0].id;
        linkedAssignment.submittedAt = submittedAt;
        linkedAssignment.updatedAt = submittedAt;
      }

      const monthsLabel = billingMonths.join(', ');
      if (settlementChannel === 'p2p' && targetLoan) {
        const recipientUser = draft.users.find((u) => u.id === targetLoan!.borrowerId);
        if (recipientUser) {
          queueEmailNotification(draft, {
            type: 'p2p_transfer_ack_requested',
            recipientEmail: recipientUser.email,
            recipientName: recipientUser.name,
            recipientUserId: recipientUser.id,
            subject: `P2P Transfer Sent — Please Acknowledge Receipt (${amount} ${draft.fundConfig.currency})`,
            body: `Assalamu Alaikum ${recipientUser.name}, ${viewer.name} (${viewer.memberCode}) sent a P2P monthly savings deposit of ${amount} ${draft.fundConfig.currency} directly to your account via ${providerName} (Ref ${maskReference(referenceId)}) for your Qard Hasan (${targetLoan.applicationId || targetLoan.id}). Confirm receipt in the app to record this transaction in the cooperative ledger.`,
            relatedId: createdList[0].id,
          });
        }
      } else {
        const reviewers = resolveCentralDepositReviewers(draft);
        reviewers.forEach((acct) => {
          queueEmailNotification(draft, {
            type: 'contribution_placed_manager',
            recipientEmail: acct.email,
            recipientName: acct.name,
            recipientUserId: acct.id,
            subject:
              count > 1
                ? `Central Account Deposit Batch (${count} months): ${viewer.name}`
                : `Central Account Savings Verification: ${viewer.name} (${monthsLabel})`,
            body: `${viewer.name} (${viewer.memberCode}) submitted ${count > 1 ? `a consolidated ${count}-month savings deposit totaling` : 'a monthly savings deposit of'} ${amount} ${draft.fundConfig.currency} to the Central Account via ${channel.toUpperCase()} (${providerName}, Ref ${maskReference(referenceId)}) for ${monthsLabel}. Please confirm bank SMS receipt in Verification Desk.`,
            relatedId: createdList[0].id,
          });
        });
      }

      appendAuditLog(draft, {
        actor: viewer,
        action: settlementChannel === 'p2p' ? 'CONTRIBUTION_P2P_SUBMITTED' : 'CONTRIBUTION_SUBMITTED',
        resourceType: 'contribution',
        resourceId: createdList[0].id,
        summary:
          settlementChannel === 'p2p' && targetLoan
            ? `${viewer.name} confirmed P2P direct contribution (${amount}) to ${targetLoan.borrowerName} (${targetLoan.applicationId || targetLoan.id}) awaiting recipient acknowledgement`
            : `${viewer.name} submitted ${channel.toUpperCase()} central contribution (${providerName}) for ${monthsLabel} totaling ${amount}`,
        payload: {
          contributionIds: createdList.map((c) => c.id),
          billingMonths,
          amount,
          channel,
          settlementChannel,
          p2pTargetLoanId: targetLoan?.id,
          providerName,
          batchGroupId,
        },
      });
      return draft;
    });

    let txEmailPayload: TransactionEmailSummaryInput | null = null;
    {
      const submitter = latestState.users.find((u) => u.id === viewer.id);
      const monthsLabel = billingMonths.join(', ');
      if (submitter?.email) {
        txEmailPayload = {
          to: submitter.email,
          recipientName: submitter.name,
          fundName: latestState.fundConfig.fundName,
          currency: latestState.fundConfig.currency,
          eventTitle:
            settlementChannel === 'p2p'
              ? 'P2P Direct Savings Submitted'
              : 'Monthly Savings Submitted',
          transactionType:
            settlementChannel === 'p2p' ? 'P2P Savings Transfer' : 'Savings Request',
          referenceId: createdList[0].id,
          amount,
          statusLabel:
            settlementChannel === 'p2p'
              ? 'Awaiting Recipient Borrower Acknowledgement'
              : 'Pending Accounts Committee Verification',
          summaryText:
            settlementChannel === 'p2p'
              ? `Your P2P contribution (${monthsLabel}) via ${providerName} has been sent to the designated borrower (${createdList[0].p2pRecipientName || ''}) and will enter the cooperative ledger once they confirm receipt.`
              : `Your Central Account contribution request (${monthsLabel}) via ${channel.toUpperCase()} (${providerName}) has been received and queued for Accounts Committee verification.`,
          details: [
            { label: 'Billing Month(s)', value: monthsLabel },
            { label: 'Settlement Mode', value: settlementChannel === 'p2p' ? 'P2P Direct' : 'Central Account' },
            { label: 'Channel / Provider', value: `${channel.toUpperCase()} · ${providerName}` },
            { label: 'Transaction Ref', value: maskReference(referenceId) },
          ],
          timestampIso: createdList[0].submittedAt,
        };
      }
    }
    if (txEmailPayload) dispatchTransactionEmails([txEmailPayload]);

    broadcastRealtimeEvent('contribution:submitted', {
      contributionId: createdList[0].id,
      billingMonth: billingMonths[0],
      amount,
      count,
      settlementChannel,
    });
    broadcastRealtimeEvent('notification:created', {
      type: settlementChannel === 'p2p' ? 'p2p_transfer_ack_requested' : 'contribution_placed_manager',
    });
    broadcastRealtimeEvent('audit:updated', {
      action: settlementChannel === 'p2p' ? 'CONTRIBUTION_P2P_SUBMITTED' : 'CONTRIBUTION_SUBMITTED',
      resourceType: 'contribution',
      resourceId: createdList[0].id,
    });

    if (p2pAssignmentId) {
      broadcastRealtimeEvent('p2p:assignment-updated', {
        assignmentId: p2pAssignmentId,
        action: 'submitted',
        payerUserId: viewer.id,
        recipientUserId: createdList[0]?.p2pRecipientUserId,
      });
    }

    res.status(201).json({
      contribution: hydrateContributionForViewer(createdList[0], viewer, latestState),
      contributions: createdList.map((c) => hydrateContributionForViewer(c, viewer, latestState)),
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('FUTURE_BILLING_MONTHS:')) {
      const months = err.message.slice('FUTURE_BILLING_MONTHS:'.length);
      res.status(400).json({
        code: 'FUTURE_BILLING_MONTHS',
        error: `Advance monthly savings deposits are not allowed. Future month(s) cannot be deposited yet: ${months}.`,
      });
      return;
    }
    if (err instanceof Error && err.message.startsWith('P2P_RESERVED_FOR_CONTRIBUTION:')) {
      const months = err.message.slice('P2P_RESERVED_FOR_CONTRIBUTION:'.length);
      res.status(409).json({
        code: 'P2P_RESERVED_FOR_CONTRIBUTION',
        error: `Savings for ${months} are already covered by an open P2P payment assignment. Complete the P2P transfer or ask Accounts Committee to cancel the assignment before paying to Central Account.`,
      });
      return;
    }
    if (err instanceof Error && err.message.startsWith('CENTRAL_EXCEEDS_UNASSIGNED_DUE:')) {
      const cap = err.message.slice('CENTRAL_EXCEEDS_UNASSIGNED_DUE:'.length);
      res.status(409).json({
        code: 'CENTRAL_EXCEEDS_UNASSIGNED_DUE',
        error: `Central Account payment exceeds your remaining unassigned savings balance (${cap}) after subtracting active P2P assignments.`,
      });
      return;
    }
    if (err instanceof Error && err.message.startsWith('P2P_EXCEEDS_TARGET_LOAN_DEMAND:')) {
      const cap = err.message.slice('P2P_EXCEEDS_TARGET_LOAN_DEMAND:'.length);
      res.status(400).json({
        code: 'P2P_EXCEEDS_TARGET_LOAN_DEMAND',
        error: `P2P transfer amount exceeds the recipient borrower's remaining demanded loan balance (${cap}).`,
      });
      return;
    }
    if (err instanceof Error && err.message.startsWith('DUPLICATE_MONTHS:')) {
      const months = err.message.slice('DUPLICATE_MONTHS:'.length);
      res.status(409).json({
        error: `A pending or approved savings entry already exists for: ${months}.`,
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
      res.status(400).json({ error: 'This P2P assignment is for loan installment, not monthly savings.' });
      return;
    }
    if (err instanceof Error && err.message === 'P2P_ASSIGNMENT_NOT_OPEN') {
      res.status(409).json({ error: 'This P2P payment assignment has already been submitted or closed.' });
      return;
    }
    if (err instanceof Error && err.message === 'P2P_TARGET_LOAN_NOT_FOUND') {
      res.status(404).json({ error: 'Selected P2P recipient loan was not found.' });
      return;
    }
    if (err instanceof Error && err.message === 'P2P_SELF_TRANSFER_FORBIDDEN') {
      res.status(403).json({ error: 'You cannot route a P2P payment to your own loan.' });
      return;
    }
    if (err instanceof Error && err.message === 'P2P_TARGET_LOAN_NOT_ELIGIBLE') {
      res.status(409).json({ error: 'Selected loan is not currently eligible to receive P2P funds.' });
      return;
    }
    if (err instanceof Error && err.message === 'P2P_TARGET_IS_CENTRAL_ONLY') {
      res.status(409).json({
        error: 'Accounts Committee designated that loan for Central Account payout, not P2P.',
      });
      return;
    }
    console.error('Create contribution error:', err);
    res.status(500).json({ error: 'Failed to submit savings request.' });
  }
});

apiRouter.post(
  '/contributions/:id/p2p-acknowledge',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const decision =
        req.body?.decision === 'acknowledge'
          ? 'acknowledge'
          : req.body?.decision === 'dispute'
            ? 'dispute'
            : null;
      const note = String(req.body?.note || '').trim();
      if (!decision) {
        res.status(400).json({ error: 'Decision must be "acknowledge" or "dispute".' });
        return;
      }
      if (decision === 'dispute' && note.length < 3) {
        res.status(400).json({
          error: 'Please enter a brief explanation when disputing a P2P transfer receipt.',
        });
        return;
      }

      const viewer = req.authUser!;
      let updated: Contribution | null = null;
      let batchUpdated: Contribution[] = [];

      const latestState = await updateDatabaseState((draft) => {
        const target = draft.contributions.find((c) => c.id === id);
        if (!target) return draft;

        if (target.settlementChannel !== 'p2p') {
          throw new Error('NOT_P2P_CONTRIBUTION');
        }
        if (target.p2pRecipientUserId !== viewer.id) {
          throw new Error('NOT_P2P_RECIPIENT');
        }
        if (target.status !== 'awaiting_recipient_ack') {
          throw new Error('ALREADY_ACKNOWLEDGED');
        }

        const targets =
          target.batchGroupId && target.p2pAssignmentId
            ? draft.contributions.filter(
                (c) =>
                  c.userId === target.userId &&
                  c.batchGroupId === target.batchGroupId &&
                  c.p2pAssignmentId === target.p2pAssignmentId &&
                  c.status === 'awaiting_recipient_ack'
              )
            : [target];

        const nowIso = new Date().toISOString();
        const resolvedNote =
          note ||
          (decision === 'acknowledge'
            ? 'P2P receipt acknowledged by borrower recipient.'
            : 'P2P receipt disputed by recipient.');

        for (const entry of targets) {
          entry.p2pRecipientConfirmedAt = nowIso;
          entry.p2pRecipientConfirmedBy = viewer.id;
          entry.p2pRecipientNote = resolvedNote;
          entry.reviewedAt = nowIso;
          entry.reviewedBy = viewer.id;
          entry.reviewerName = `${viewer.name} (P2P Recipient)`;
          entry.reviewNote = resolvedNote;
          entry.status = decision === 'acknowledge' ? 'approved' : 'rejected';
        }

        const totalBatchAmount = round2(targets.reduce((sum, entry) => sum + entry.amount, 0));
        const monthsLabel = targets
          .map((entry) => entry.billingMonth)
          .sort()
          .join(', ');

        if (decision === 'acknowledge' && target.p2pTargetLoanId) {
          const targetLoan = draft.loans.find((l) => l.id === target.p2pTargetLoanId);
          if (targetLoan) {
            targetLoan.p2pFundedAmount = round2(
              (targetLoan.p2pFundedAmount || 0) + totalBatchAmount
            );
            targetLoan.p2pFundedContributionsCount =
              (targetLoan.p2pFundedContributionsCount || 0) + targets.length;
          }
        }

        if (target.p2pAssignmentId) {
          const assignment = (draft.p2pAssignments || []).find(
            (a) => a.id === target.p2pAssignmentId
          );
          if (assignment && assignment.status !== 'cancelled') {
            assignment.status = decision === 'acknowledge' ? 'completed' : 'assigned';
            assignment.updatedAt = nowIso;
            if (decision === 'acknowledge') {
              assignment.completedAt = nowIso;
            } else {
              assignment.submittedAt = undefined;
              assignment.linkedTransactionId = undefined;
            }
          }
        }

        updated = target;
        batchUpdated = targets;

        const payer = draft.users.find((u) => u.id === target.userId);
        if (payer) {
          queueEmailNotification(draft, {
            type:
              decision === 'acknowledge'
                ? 'p2p_transfer_acknowledged'
                : 'p2p_transfer_disputed',
            recipientEmail: payer.email,
            recipientName: payer.name,
            recipientUserId: payer.id,
            subject:
              decision === 'acknowledge'
                ? `P2P Receipt Confirmed: ${totalBatchAmount} ${draft.fundConfig.currency} (${monthsLabel})`
                : `P2P Receipt Disputed (${monthsLabel})`,
            body:
              decision === 'acknowledge'
                ? `Assalamu Alaikum ${payer.name}, ${viewer.name} acknowledged receipt of your P2P contribution (${totalBatchAmount} ${draft.fundConfig.currency} for ${monthsLabel}). It is now officially recorded in the cooperative ledger.`
                : `Assalamu Alaikum ${payer.name}, ${viewer.name} disputed your P2P transfer (${totalBatchAmount} ${draft.fundConfig.currency} for ${monthsLabel}). Note: "${note}".`,
            relatedId: target.id,
          });
        }

        appendAuditLog(draft, {
          actor: viewer,
          action:
            decision === 'acknowledge'
              ? 'CONTRIBUTION_P2P_ACKNOWLEDGED'
              : 'CONTRIBUTION_P2P_DISPUTED',
          resourceType: 'contribution',
          resourceId: target.id,
          summary: `${viewer.name} ${decision === 'acknowledge' ? 'acknowledged receipt of' : 'disputed'} P2P savings (${totalBatchAmount}) from ${target.memberName}${targets.length > 1 ? ` covering ${monthsLabel}` : ''}`,
          payload: {
            contributionId: target.id,
            contributionIds: targets.map((entry) => entry.id),
            payerId: target.userId,
            recipientId: viewer.id,
            amount: totalBatchAmount,
            decision,
            note: target.p2pRecipientNote,
          },
        });

        return draft;
      });

      if (!updated) {
        res.status(404).json({ error: 'Savings record not found.' });
        return;
      }

      broadcastRealtimeEvent('contribution:reviewed', {
        contributionId: (updated as Contribution).id,
        decision: decision === 'acknowledge' ? 'approved' : 'rejected',
        settlementChannel: 'p2p',
      });
      broadcastRealtimeEvent('notification:created', {
        type:
          decision === 'acknowledge' ? 'p2p_transfer_acknowledged' : 'p2p_transfer_disputed',
      });
      broadcastRealtimeEvent('audit:updated', {
        action:
          decision === 'acknowledge'
            ? 'CONTRIBUTION_P2P_ACKNOWLEDGED'
            : 'CONTRIBUTION_P2P_DISPUTED',
        resourceType: 'contribution',
        resourceId: (updated as Contribution).id,
      });
      if ((updated as Contribution).p2pAssignmentId) {
        broadcastRealtimeEvent('p2p:assignment-updated', {
          assignmentId: (updated as Contribution).p2pAssignmentId,
          action: decision === 'acknowledge' ? 'completed' : 'assigned',
          payerUserId: (updated as Contribution).userId,
          recipientUserId: viewer.id,
        });
      }

      res.json({
        contribution: hydrateContributionForViewer(updated, viewer, latestState),
        contributions: batchUpdated.map((entry) =>
          hydrateContributionForViewer(entry, viewer, latestState)
        ),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_P2P_CONTRIBUTION') {
        res.status(409).json({
          error: 'Only P2P direct savings require recipient acknowledgement.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_P2P_RECIPIENT') {
        res.status(403).json({
          error: 'Only the designated recipient borrower can acknowledge or dispute this P2P transfer.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ALREADY_ACKNOWLEDGED') {
        res.status(409).json({ error: 'This P2P savings entry has already been settled or disputed.' });
        return;
      }
      console.error('P2P contribution acknowledge error:', err);
      res.status(500).json({ error: 'Failed to process P2P receipt confirmation.' });
    }
  }
);

apiRouter.patch(
  '/contributions/:id/review',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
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
        res.status(400).json({
          error:
            'A correction note is required when denying a contribution so the member can fix and resubmit.',
        });
        return;
      }

      const viewer = req.authUser!;
      let updated: Contribution | null = null;

      const latestState = await updateDatabaseState((draft) => {
        if (!hasCentralDepositVerifierAccess(draft, viewer)) {
          const access = getMemberCommitteeAccess(draft, viewer.id);
          throw new Error(
            access.hasDesignatedSmsReceiver
              ? 'NOT_SMS_RECEIVER_VERIFIER'
              : 'NOT_ACCOUNTS_COMMITTEE_MEMBER'
          );
        }

        const idx = draft.contributions.findIndex((c) => c.id === id);
        if (idx === -1) return draft;

        const target = draft.contributions[idx];
        const effectiveAccess = getEffectiveMemberCommitteeAccess(draft, viewer);
        const isSmsReceiverVerifier =
          effectiveAccess.hasDesignatedSmsReceiver && effectiveAccess.isSmsReceiver;
        const isSelfReview = target.userId === viewer.id;
        if (isSelfReview && !isSmsReceiverVerifier) {
          throw new Error('CANNOT_SELF_REVIEW');
        }
        if (target.settlementChannel === 'p2p') {
          throw new Error('P2P_REQUIRES_RECIPIENT_ACK');
        }
        if (target.status !== 'pending') {
          throw new Error('ALREADY_REVIEWED');
        }

        const verifierRoleLabel = effectiveAccess.hasDesignatedSmsReceiver
          ? 'Bank Account Holder (SMS Receiver)'
          : 'Accounts Committee';

        target.status = decision;
        target.reviewedAt = new Date().toISOString();
        target.reviewedBy = viewer.id;
        target.reviewerName = viewer.name;
        target.reviewNote =
          reviewNote ||
          (isSelfReview && isSmsReceiverVerifier
            ? `Self-confirmed against Central Account Bank/MFS SMS statement by ${verifierRoleLabel}.`
            : `Confirmed against Central Account Bank/MFS SMS statement by ${verifierRoleLabel}.`);

        updated = target;

        const member = draft.users.find((u) => u.id === target.userId);
        if (member) {
          if (decision === 'approved') {
            queueEmailNotification(draft, {
              type: 'contribution_accepted',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `Savings Accepted: ${target.amount} ${draft.fundConfig.currency} (${target.billingMonth})`,
              body: `Assalamu Alaikum ${member.name}, your Central Account savings of ${target.amount} ${draft.fundConfig.currency} via ${target.providerName} (${target.billingMonth}) has been confirmed by ${verifierRoleLabel} (${viewer.name}) and added to the cooperative fund balance.`,
              relatedId: target.id,
            });
          } else {
            queueEmailNotification(draft, {
              type: 'contribution_rejected',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `Savings Denied — Action Needed (${target.billingMonth})`,
              body: `Assalamu Alaikum ${member.name}, your savings submission (${target.amount} ${draft.fundConfig.currency} for ${target.billingMonth}) was denied by ${viewer.name}. Correction Note: "${target.reviewNote}". Please correct your transaction details and resubmit in Monthly Savings.`,
              relatedId: target.id,
            });
          }
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: decision === 'approved' ? 'CONTRIBUTION_APPROVED' : 'CONTRIBUTION_REJECTED',
          resourceType: 'contribution',
          resourceId: target.id,
          summary: `${viewer.name} (${verifierRoleLabel}) ${decision} ${target.memberName}'s ${target.billingMonth} Central savings (${target.amount})`,
          payload: {
            contributionId: target.id,
            memberId: target.userId,
            amount: target.amount,
            settlementChannel: target.settlementChannel || 'central_account',
            decision,
            verifierRole: verifierRoleLabel,
            smsReceiverSelfVerified: isSelfReview && isSmsReceiverVerifier ? true : undefined,
            reviewNote: target.reviewNote,
          },
        });

        return draft;
      });

      if (!updated) {
        res.status(404).json({ error: 'Savings request not found.' });
        return;
      }

      {
        const finalC = updated as Contribution;
        const member = latestState.users.find((u) => u.id === finalC.userId);
        if (member?.email) {
          dispatchTransactionEmails([
            {
              to: member.email,
              recipientName: member.name,
              fundName: latestState.fundConfig.fundName,
              currency: latestState.fundConfig.currency,
              eventTitle:
                decision === 'approved'
                  ? 'Monthly Savings Approved'
                  : 'Monthly Savings Denied — Action Needed',
              transactionType: 'Savings Verification',
              referenceId: finalC.id,
              amount: finalC.amount,
              statusLabel: decision === 'approved' ? 'Approved & Credited' : 'Rejected',
              summaryText:
                decision === 'approved'
                  ? `Your ${finalC.billingMonth} contribution via ${finalC.providerName} was verified by ${viewer.name} and added to the central cooperative fund balance.`
                  : `Your ${finalC.billingMonth} contribution was declined by ${viewer.name}. Correction Note: "${finalC.reviewNote || 'Review details'}".`,
              details: [
                { label: 'Billing Month', value: finalC.billingMonth },
                { label: 'Provider', value: finalC.providerName },
                { label: 'Confirmed By', value: viewer.name },
              ],
              timestampIso: finalC.reviewedAt,
            },
          ]);
        }
      }

      broadcastRealtimeEvent('contribution:reviewed', {
        contributionId: (updated as Contribution).id,
        decision,
      });
      broadcastRealtimeEvent('notification:created', {
        type: decision === 'approved' ? 'contribution_accepted' : 'contribution_rejected',
      });
      broadcastRealtimeEvent('audit:updated', {
        action: decision === 'approved' ? 'CONTRIBUTION_APPROVED' : 'CONTRIBUTION_REJECTED',
        resourceType: 'contribution',
        resourceId: (updated as Contribution).id,
      });
      res.json({ contribution: hydrateContributionForViewer(updated, viewer, latestState) });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_SMS_RECEIVER_VERIFIER') {
        res.status(403).json({
          error:
            'Only the designated Bank Account Holder (SMS Receiver) can approve or deny Central Account contributions.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_ACCOUNTS_COMMITTEE_MEMBER') {
        res.status(403).json({
          error: 'Only active Accounts Committee members can verify Central Account savings.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'P2P_REQUIRES_RECIPIENT_ACK') {
        res.status(409).json({
          error: 'P2P savings enter the ledger only after the designated recipient borrower acknowledges receipt.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'CANNOT_SELF_REVIEW') {
        res.status(403).json({
          error: 'Governance rule: Committee members cannot approve or decline their own savings.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ALREADY_REVIEWED') {
        res.status(409).json({ error: 'This savings entry has already been reviewed.' });
        return;
      }
      console.error('Review contribution error:', err);
      res.status(500).json({ error: 'Failed to review savings.' });
    }
  }
);

}

