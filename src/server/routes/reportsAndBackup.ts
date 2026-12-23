import type { Router } from 'express';
import {
  appendAuditLog,
  broadcastRealtimeEvent,
  buildAdminOnlyIdSets,
  buildContentDispositionHeader,
  buildGoogleSheetsBlueprint,
  buildMonthlyPaymentOrdersReport,
  buildMonthlySheetData,
  buildSemanticDownloadFileName,
  formatBillingMonth,
  generateMonthlyFundSummaryPdfBuffer,
  getDhakaCurrentYearMonth,
  getPreviousMonthKey,
  getSmtpAuthCooldownStatus,
  hasAccountsCommitteeAccess,
  hasGovernanceCommitteeAccess,
  isAdminOnlyIdCode,
  isAdminOnlyUser,
  isMonthlyPdfScheduleDue,
  isSmtpConfigured,
  loadAndSyncOverdueState,
  loadDatabaseState,
  queueEmailNotification,
  redactAdminCodeForViewer,
  requireAuth,
  requireGovernanceAccess,
  sanitizeUser,
  sendMonthlyPdfSummaryEmail,
  updateDatabaseState,
  type AuthenticatedRequest,
  type MonthlyPaymentOrderBatch,
} from './shared.ts';

export function registerReportsAndBackupRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 11. Monthly PDF Summary Reports, Auto-Email Scheduler & JSON Backup
// ---------------------------------------------------------------------------

apiRouter.get(
  ['/reports/balance-sheet', '/reports/monthly-sheet'],
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const monthParam = String(req.query?.month || '').trim();
      if (monthParam && !/^\d{4}-\d{2}$/.test(monthParam)) {
        res.status(400).json({ error: 'Month parameter must use YYYY-MM format.' });
        return;
      }
      const state = await loadDatabaseState();
      const sheet = buildMonthlySheetData(state, monthParam || undefined);
      res.json({ sheet });
    } catch (err) {
      console.error('Balance sheet build error:', err);
      res.status(500).json({ error: 'Failed to load balance sheet.' });
    }
  }
);

apiRouter.get(
  '/reports/monthly-payment-orders',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser;
      if (!viewer) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const monthParam = String(req.query?.month || '').trim();
      if (monthParam && !/^\d{4}-\d{2}$/.test(monthParam)) {
        res.status(400).json({ error: 'Month parameter must use YYYY-MM format.' });
        return;
      }
      const state = await loadAndSyncOverdueState();
      const canIssue = hasAccountsCommitteeAccess(state, viewer) || viewer.role === 'admin';
      const includeDetails = hasGovernanceCommitteeAccess(state, viewer) || canIssue;
      const report = buildMonthlyPaymentOrdersReport(state, {
        requestedMonth: monthParam || undefined,
        viewerUserId: viewer.id,
        includeDetails,
        canIssue,
        issuedBatches: state.monthlyPaymentOrderBatches || [],
      });
      const viewerIsAdmin = viewer.role === 'admin';
      const adminSets = viewerIsAdmin ? null : buildAdminOnlyIdSets(state.users);
      const issuerIsHiddenAdmin =
        !viewerIsAdmin &&
        Boolean(
          report.issuedMeta &&
            (adminSets!.userIds.has(report.issuedMeta.issuedById) ||
              isAdminOnlyIdCode(report.issuedMeta.issuedByCode))
        );
      const safeReport =
        viewerIsAdmin || !report.issuedMeta
          ? report
          : {
              ...report,
              issuedMeta: {
                ...report.issuedMeta,
                ...(issuerIsHiddenAdmin
                  ? {
                      issuedById: 'admin',
                      issuedByName: 'Administration',
                      issuedByCode: '',
                    }
                  : {
                      issuedByCode: redactAdminCodeForViewer(
                        report.issuedMeta.issuedByCode,
                        report.issuedMeta.issuedById,
                        adminSets!,
                        false
                      ),
                    }),
                ...(report.issuedMeta.updatedByCode
                  ? {
                      updatedByCode: redactAdminCodeForViewer(
                        report.issuedMeta.updatedByCode,
                        undefined,
                        adminSets!,
                        false
                      ),
                    }
                  : {}),
              },
            };
      res.json({ report: safeReport });
    } catch (err) {
      console.error('Monthly payment orders build error:', err);
      res.status(500).json({ error: 'Failed to load monthly payment orders.' });
    }
  }
);

apiRouter.post(
  '/reports/monthly-payment-orders/issue',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser;
      if (!viewer) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const currentMonthKey = getDhakaCurrentYearMonth().monthKey;
      const requestedMonth = String(req.body?.month || currentMonthKey).trim();
      if (!/^\d{4}-\d{2}$/.test(requestedMonth)) {
        res.status(400).json({ error: 'Month must use YYYY-MM format.' });
        return;
      }
      if (requestedMonth > currentMonthKey) {
        res.status(400).json({
          error: 'Cannot issue a monthly payment order for a future month.',
          code: 'FUTURE_MONTH_FORBIDDEN',
        });
        return;
      }

      const rawNote = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
      const note = rawNote ? rawNote.slice(0, 400) : undefined;
      const notifyMembers = req.body?.notifyMembers !== false;

      const initialState = await loadAndSyncOverdueState();
      const canIssue =
        hasAccountsCommitteeAccess(initialState, viewer) || viewer.role === 'admin';
      if (!canIssue) {
        res.status(403).json({
          error:
            'Only seated Accounts Committee members or administrators can issue monthly payment orders.',
        });
        return;
      }

      let isReissue = false;
      let notifiedCount = 0;

      const updatedState = await updateDatabaseState((draft) => {
        draft.monthlyPaymentOrderBatches = Array.isArray(draft.monthlyPaymentOrderBatches)
          ? draft.monthlyPaymentOrderBatches
          : [];

        const nowIso = new Date().toISOString();
        const batchId = `mpo-${requestedMonth}`;
        const existingIdx = draft.monthlyPaymentOrderBatches.findIndex(
          (b) => b.month === requestedMonth || b.id === batchId
        );
        const existing = existingIdx >= 0 ? draft.monthlyPaymentOrderBatches[existingIdx] : null;
        isReissue = Boolean(existing);

        const draftReport = buildMonthlyPaymentOrdersReport(draft, {
          requestedMonth,
          viewerUserId: viewer.id,
          includeDetails: true,
          canIssue: true,
          issuedBatches: draft.monthlyPaymentOrderBatches,
        });

        const activeMembers = draft.users.filter(
          (u) => u.status === 'active' && !isAdminOnlyUser(u)
        );
        const rowByMemberId = new Map(draftReport.rows.map((r) => [r.memberId, r]));
        const ccy = draft.fundConfig.currency || 'BDT';
        const monthLabel = formatBillingMonth(requestedMonth);

        const nextBatch: MonthlyPaymentOrderBatch = {
          id: batchId,
          month: requestedMonth,
          version: existing ? existing.version + 1 : 1,
          status: 'issued',
          issuedAt: existing ? existing.issuedAt : nowIso,
          issuedById: existing ? existing.issuedById : viewer.id,
          issuedByName: existing ? existing.issuedByName : viewer.name,
          issuedByCode: existing ? existing.issuedByCode : viewer.memberCode,
          ...(note ? { note } : existing?.note ? { note: existing.note } : {}),
          notifiedMemberCount: existing ? existing.notifiedMemberCount : 0,
          updatedAt: nowIso,
          updatedById: viewer.id,
          updatedByName: viewer.name,
          updatedByCode: viewer.memberCode,
          snapshotSummary: draftReport.summary,
        };

        if (notifyMembers) {
          for (const member of activeMembers) {
            const row = rowByMemberId.get(member.id);
            let detailText: string;
            if (!row || row.status === 'settled') {
              detailText = `Your account has no outstanding payment due for ${monthLabel}.`;
            } else if (row.status === 'in_review') {
              detailText = `Your payment order (${row.orderRef}) is currently under review.`;
            } else if (row.route === 'p2p') {
              detailText = `Order ${row.orderRef}: Total ${row.totalOrderBeforeP2p} ${ccy} assigned via P2P (${row.totalP2pAssigned} ${ccy}). Please check your P2P Assignments tab for recipient details.`;
            } else if (row.route === 'split') {
              detailText = `Order ${row.orderRef}: Total ${row.totalOrderBeforeP2p} ${ccy} — ${row.totalP2pAssigned} ${ccy} via P2P and ${row.totalCentralDue} ${ccy} to the Central Bank Account.`;
            } else {
              detailText = `Order ${row.orderRef}: No P2P assignment this month. Please send ${row.totalCentralDue} ${ccy} to the Central Bank Account.`;
            }

            queueEmailNotification(draft, {
              type: 'monthly_payment_order_issued',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: isReissue
                ? `Updated Payment Order Issued (${monthLabel} · Rev ${nextBatch.version})`
                : `Monthly Payment Order Issued (${monthLabel})`,
              body: `Assalamu Alaikum ${member.name}, Accounts Committee (${viewer.memberCode}) has ${isReissue ? 'updated and re-issued' : 'officially issued'} the Monthly Payment Order list for ${monthLabel}. ${detailText}${nextBatch.note ? ` Note: "${nextBatch.note}"` : ''} Open Monthly Payment Orders in your dashboard to view details or download the PDF.`,
              relatedId: requestedMonth,
            });
            notifiedCount += 1;
          }
          nextBatch.notifiedMemberCount = notifiedCount;
        }

        if (existingIdx >= 0) {
          draft.monthlyPaymentOrderBatches[existingIdx] = nextBatch;
        } else {
          draft.monthlyPaymentOrderBatches.unshift(nextBatch);
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: isReissue ? 'MONTHLY_PAYMENT_ORDER_REISSUED' : 'MONTHLY_PAYMENT_ORDER_ISSUED',
          resourceType: 'report',
          resourceId: nextBatch.id,
          summary: `${viewer.memberCode} ${isReissue ? 're-issued' : 'issued'} Monthly Payment Orders for ${requestedMonth} (Rev ${nextBatch.version}, ${draftReport.summary.totalMembers} members, ${notifiedCount} notified)`,
          payload: {
            month: requestedMonth,
            version: nextBatch.version,
            isReissue,
            notifyMembers,
            notifiedCount,
            totalOrderBeforeP2p: draftReport.summary.totalOrderBeforeP2p,
            totalP2pAssigned: draftReport.summary.totalP2pAssigned,
            totalCentralDue: draftReport.summary.totalCentralDue,
            ...(nextBatch.note ? { note: nextBatch.note } : {}),
          },
        });

        return draft;
      });

      const savedBatch =
        (updatedState.monthlyPaymentOrderBatches || []).find(
          (b) => b.month === requestedMonth || b.id === `mpo-${requestedMonth}`
        ) ?? null;

      broadcastRealtimeEvent('payment-order:issued', {
        month: requestedMonth,
        version: savedBatch?.version ?? 1,
        isReissue,
        senderId: viewer.id,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: isReissue ? 'MONTHLY_PAYMENT_ORDER_REISSUED' : 'MONTHLY_PAYMENT_ORDER_ISSUED',
        resourceType: 'report',
        resourceId: `mpo-${requestedMonth}`,
      });
      if (notifiedCount > 0) {
        broadcastRealtimeEvent('notification:created', {
          type: 'monthly_payment_order_issued',
          month: requestedMonth,
        });
      }

      const finalReport = buildMonthlyPaymentOrdersReport(updatedState, {
        requestedMonth,
        viewerUserId: viewer.id,
        includeDetails: true,
        canIssue: true,
        issuedBatches: updatedState.monthlyPaymentOrderBatches || [],
      });

      res.status(isReissue ? 200 : 201).json({
        ok: true,
        batch: savedBatch,
        notifiedCount,
        report: finalReport,
      });
    } catch (err) {
      console.error('Issue monthly payment order error:', err);
      res.status(500).json({ error: 'Failed to issue monthly payment order.' });
    }
  }
);

apiRouter.get('/reports/monthly-pdf/download', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const monthParam = String(req.query?.month || req.query?.monthKey || '').trim();
    const monthKey = /^\d{4}-\d{2}$/.test(monthParam)
      ? monthParam
      : getDhakaCurrentYearMonth().monthKey;

    const state = await loadDatabaseState();
    const { buffer, filename } = generateMonthlyFundSummaryPdfBuffer(state, monthKey);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', buildContentDispositionHeader('attachment', filename));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  } catch (err) {
    console.error('Monthly PDF download error:', err);
    res.status(500).json({ error: 'Failed to generate monthly PDF summary.' });
  }
});

apiRouter.post(
  '/reports/monthly-pdf/email',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const monthParam = String(req.body?.month || '').trim();
      const monthKey = /^\d{4}-\d{2}$/.test(monthParam)
        ? monthParam
        : getDhakaCurrentYearMonth().monthKey;

      const { summary, emailStats } = await dispatchMonthlyPdfReport({
        monthKey,
        actor: viewer,
        isAutomated: false,
      });

      broadcastRealtimeEvent('audit:updated', {
        action: 'MONTHLY_PDF_SUMMARY_EMAILED',
        resourceType: 'config',
        resourceId: summary.monthKey,
      });

      const smtpConfigured = isSmtpConfigured();
      res.json({
        ok: emailStats.sentCount > 0,
        smtpConfigured,
        skipped: !smtpConfigured,
        reason: !smtpConfigured
          ? 'SMTP is not configured on the server.'
          : emailStats.errors[0] || undefined,
        monthKey: summary.monthKey,
        totalRecipients: emailStats.totalRecipients,
        totalMembers: emailStats.totalRecipients,
        sentCount: emailStats.sentCount,
        failedCount: emailStats.failedCount,
        errors: emailStats.errors,
      });
    } catch (err) {
      console.error('Monthly PDF email error:', err);
      res.status(500).json({ error: 'Failed to email monthly PDF summary.' });
    }
  }
);

apiRouter.get(
  '/reports/backup-json',
  requireAuth,
  requireGovernanceAccess,
  async (_req, res) => {
    try {
      const state = await loadDatabaseState();
      const tabs = buildGoogleSheetsBlueprint(state);
      const dateStr = new Date().toISOString().slice(0, 10);
      const backupPayload = {
        exportedAt: new Date().toISOString(),
        fundConfig: state.fundConfig,
        tabs,
      };
      const backupFilename = buildSemanticDownloadFileName({
        category: 'fund-backup',
        dateStamp: dateStr,
        ext: 'json',
      });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        buildContentDispositionHeader('attachment', backupFilename)
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(JSON.stringify(backupPayload, null, 2));
    } catch (err) {
      console.error('Fund JSON backup error:', err);
      res.status(500).json({ error: 'Failed to generate fund JSON backup.' });
    }
  }
);

}

async function dispatchMonthlyPdfReport(options: {
  monthKey: string;
  actor: ReturnType<typeof sanitizeUser> | null;
  isAutomated: boolean;
}) {
  const state = await loadDatabaseState();
  const recipients = state.users
    .filter((u) => u.status === 'active' && Boolean(u.email))
    .map((u) => ({ email: u.email, name: u.name }));

  const { buffer, summary } = generateMonthlyFundSummaryPdfBuffer(state, options.monthKey);
  const emailStats = await sendMonthlyPdfSummaryEmail({
    recipients,
    monthKey: summary.monthKey,
    fundName: summary.fundName,
    currency: summary.currency,
    jiranHeight: summary.jiranHeight,
    currentBalance: summary.currentBalance,
    monthlyCollected: summary.monthSavingsCollected,
    activeQardHasanTotal: summary.activeQardHasanTotal,
    pdfBuffer: buffer,
    templateOverrides: state.fundConfig?.emailTemplates,
  });

  if (emailStats.sentCount > 0 || !options.isAutomated) {
    await updateDatabaseState((draft) => {
      if (emailStats.sentCount > 0) {
        draft.fundConfig.lastMonthlyPdfSentMonth = summary.monthKey;
      }
      if (options.actor) {
        appendAuditLog(draft, {
          actor: options.actor,
          action: 'MONTHLY_PDF_SUMMARY_EMAILED',
          resourceType: 'config',
          resourceId: summary.monthKey,
          summary: `${options.actor.name} emailed ${summary.monthKey} PDF summary to ${emailStats.sentCount}/${emailStats.totalRecipients} active member(s)`,
          payload: {
            monthKey: summary.monthKey,
            sentCount: emailStats.sentCount,
            failedCount: emailStats.failedCount,
            errors: emailStats.errors,
          },
        });
      }
      return draft;
    });
  }

  return { summary, emailStats };
}

export async function runMonthlyPdfSummaryJobIfDue(now = new Date()): Promise<boolean> {
  if (!isMonthlyPdfScheduleDue(now)) {
    return false;
  }
  if (String(process.env.MONTHLY_REPORT_AUTO_EMAIL || 'true').trim().toLowerCase() === 'false') {
    return false;
  }
  if (!isSmtpConfigured()) {
    return false;
  }
  if (getSmtpAuthCooldownStatus().blocked) {
    return false;
  }

  const state = await loadDatabaseState();
  if (state.fundConfig.monthlyReportAutoEmail === false) {
    return false;
  }

  const prevMonthKey = getPreviousMonthKey(now);
  if (state.fundConfig.lastMonthlyPdfSentMonth === prevMonthKey) {
    return false;
  }

  const alreadyQueuedForMonth = (state.emailQueue || []).some(
    (item) =>
      item.category === 'monthly_pdf' &&
      item.status !== 'sent' &&
      item.subject.includes(prevMonthKey)
  );
  if (alreadyQueuedForMonth) {
    return false;
  }

  const activeUsersCount = state.users.filter((u) => u.status === 'active').length;
  if (activeUsersCount === 0) {
    return false;
  }

  const { emailStats } = await dispatchMonthlyPdfReport({
    monthKey: prevMonthKey,
    actor: null,
    isAutomated: true,
  });

  if (emailStats.sentCount > 0) {
    console.log(
      `[Scheduler] Auto-emailed ${prevMonthKey} Monthly PDF summary to ${emailStats.sentCount}/${emailStats.totalRecipients} active members.`
    );
    return true;
  }
  return false;
}

