import type { Router } from 'express';
import {
  appendAuditLog,
  broadcastRealtimeEvent,
  filterNotificationsForViewer,
  getDhakaCurrentYearMonth,
  getFirebaseVapidPublicKey,
  getPublicFirebaseWebConfig,
  hasGovernanceCommitteeAccess,
  isPushServerConfigured,
  loadDatabaseState,
  queueEmailNotification,
  removeFcmDeviceTokenInState,
  requireAuth,
  requireGovernanceAccess,
  resolveMonthlySavingTarget,
  sanitizeFcmPlatform,
  sendTestPushToUser,
  updateDatabaseState,
  upsertFcmDeviceTokenInState,
  type AuthenticatedRequest,
} from './shared.ts';

export function registerNotificationAndPushRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 7. Email Notifications & Automated Monthly/Repayment Reminders
// ---------------------------------------------------------------------------

apiRouter.get('/notifications', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewer = req.authUser!;
    const notifications = filterNotificationsForViewer(state, viewer);

    res.json({ notifications });
  } catch (err) {
    console.error('Notifications load error:', err);
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

apiRouter.patch('/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    let found = false;

    await updateDatabaseState((draft) => {
      const isStaff = hasGovernanceCommitteeAccess(draft, viewer);
      const notif = draft.emailNotifications.find((n) => n.id === id);
      if (!notif) return draft;
      const isDirectRecipient =
        notif.recipientUserId === viewer.id ||
        (Boolean(notif.recipientEmail) &&
          Boolean(viewer.email) &&
          notif.recipientEmail.trim().toLowerCase() === viewer.email.trim().toLowerCase());
      const isUnaddressedForStaff =
        isStaff && !notif.recipientUserId && !notif.recipientEmail;
      if (!isDirectRecipient && !isUnaddressedForStaff) {
        throw new Error('FORBIDDEN');
      }
      notif.readByRecipient = true;
      found = true;
      return draft;
    });

    if (!found) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === 'FORBIDDEN') {
      res.status(403).json({ error: 'Not authorized to mark this notification read.' });
      return;
    }
    console.error('Mark notification read error:', err);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

apiRouter.post(
  '/notifications/reminders',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const rawBillingMonth = String(req.body?.billingMonth || '').trim();
      if (rawBillingMonth && !/^\d{4}-\d{2}$/.test(rawBillingMonth)) {
        res.status(400).json({ error: 'Billing month must use YYYY-MM format.' });
        return;
      }
      const billingMonth = rawBillingMonth || getDhakaCurrentYearMonth().monthKey;
      let createdCount = 0;

      const nextState = await updateDatabaseState((draft) => {
        const activeMembers = draft.users.filter((u) => u.status === 'active');

        // Monthly contribution reminders for active members without approved/pending contribution this month
        activeMembers.forEach((member) => {
          const alreadyPaidOrPending = draft.savings.some(
            (c) =>
              c.userId === member.id &&
              c.billingMonth === billingMonth &&
              c.status !== 'rejected'
          );
          if (!alreadyPaidOrPending) {
            const targetAmountForMonth = resolveMonthlySavingTarget(
              draft.fundConfig,
              billingMonth
            );
            queueEmailNotification(draft, {
              type: 'monthly_saving_reminder',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `Monthly Savings Reminder (${billingMonth}): ${targetAmountForMonth} ${draft.fundConfig.currency}`,
              body: `Assalamu Alaikum ${member.name}, your monthly cooperative savings of ${targetAmountForMonth} ${draft.fundConfig.currency} for ${billingMonth} is due. Please transfer via Bank or MFS and submit your TrxID in the Savings tab for Accounts Committee verification.`,
              relatedId: billingMonth,
            });
            createdCount += 1;
          }
        });

        // Loan repayment reminders for active borrowers with next scheduled installment
        draft.qardHasans
          .filter((l) => l.status === 'active')
          .forEach((qardHasan) => {
            const nextScheduled = qardHasan.installments.find((i) => i.status === 'scheduled');
            const borrower = draft.users.find((u) => u.id === qardHasan.borrowerId);
            if (nextScheduled && borrower) {
              queueEmailNotification(draft, {
                type: 'qard_hasan_repayment_notice',
                recipientEmail: borrower.email,
                recipientName: borrower.name,
                recipientUserId: borrower.id,
                subject: `Upcoming Loan Repayment Reminder: ${qardHasan.applicationId || qardHasan.id} Installment #${nextScheduled.installmentNumber}`,
                body: `Assalamu Alaikum ${borrower.name}, installment #${nextScheduled.installmentNumber} (${nextScheduled.amount} ${draft.fundConfig.currency}) for Qard Hasan loan ${qardHasan.applicationId || qardHasan.id} is scheduled for ${nextScheduled.dueDate}. Verified repayments restore the central fund balance.`,
                relatedId: `${qardHasan.id}#${nextScheduled.installmentNumber}`,
              });
              createdCount += 1;
            }
          });

        appendAuditLog(draft, {
          actor: viewer,
          action: 'REMINDER_BATCH_GENERATED',
          resourceType: 'notification',
          resourceId: billingMonth,
          summary: `${viewer.name} generated ${createdCount} monthly savings and loan repayment reminders for ${billingMonth}`,
          payload: { billingMonth, createdCount },
        });

        return draft;
      });

      broadcastRealtimeEvent('notification:created', { type: 'monthly_saving_reminder' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'REMINDER_BATCH_GENERATED',
        resourceType: 'notification',
        resourceId: billingMonth,
      });
      res.json({
        createdCount,
        notifications: filterNotificationsForViewer(nextState, viewer),
      });
    } catch (err) {
      console.error('Reminders error:', err);
      res.status(500).json({ error: 'Failed to generate monthly reminders.' });
    }
  }
);

apiRouter.get('/notifications/push/status', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const state = await loadDatabaseState();
    const storedUser = state.users.find((u) => u.id === viewer.id);
    const firebaseConfig = getPublicFirebaseWebConfig();
    const vapidPublicKey = getFirebaseVapidPublicKey();
    const userDevices = (state.fcmTokens || [])
      .filter((t) => t.userId === viewer.id)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .map((d) => ({
        id: d.id,
        platform: d.platform,
        userAgentLabel: d.userAgentLabel,
        updatedAt: d.updatedAt,
        lastSuccessAt: d.lastSuccessAt,
      }));

    res.json({
      configuredServer: isPushServerConfigured(),
      configuredClient: Boolean(firebaseConfig && vapidPublicKey),
      vapidPublicKey,
      firebaseConfig,
      devicesCount: userDevices.length,
      devices: userDevices,
      pushAlertsEnabled: storedUser?.notificationPreferences?.pushAlerts !== false,
    });
  } catch (err) {
    console.error('Push status error:', err);
    res.status(500).json({ error: 'Failed to load push notification status.' });
  }
});

apiRouter.post('/notifications/push/subscribe', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const platform = sanitizeFcmPlatform(req.body?.platform);
    const userAgentLabel =
      typeof req.body?.userAgentLabel === 'string' ? req.body.userAgentLabel.trim() : undefined;

    if (!token || token.length < 20 || token.length > 4096 || /\s/.test(token)) {
      res.status(400).json({ error: 'Valid FCM registration token is required.' });
      return;
    }

    let deviceId = '';
    let devicesCount = 0;
    await updateDatabaseState((draft) => {
      const target = draft.users.find((u) => u.id === viewer.id && u.status === 'active');
      if (!target) {
        throw new Error('ACTIVE_USER_NOT_FOUND');
      }
      const { record } = upsertFcmDeviceTokenInState(draft, {
        userId: viewer.id,
        token,
        platform,
        userAgentLabel,
      });
      deviceId = record.id;
      devicesCount = (draft.fcmTokens || []).filter((t) => t.userId === viewer.id).length;
      return draft;
    });

    res.json({
      ok: true,
      deviceId,
      devicesCount,
      configuredServer: isPushServerConfigured(),
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'ACTIVE_USER_NOT_FOUND') {
      res.status(403).json({ error: 'Only active cooperative members can subscribe to push notifications.' });
      return;
    }
    console.error('Push subscribe error:', err);
    res.status(500).json({ error: 'Failed to register push notification device.' });
  }
});

apiRouter.delete('/notifications/push/subscribe', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const rawToken =
      typeof req.body?.token === 'string'
        ? req.body.token.trim()
        : typeof req.query?.token === 'string'
          ? req.query.token.trim()
          : '';

    let removedCount = 0;
    let devicesCount = 0;
    await updateDatabaseState((draft) => {
      removedCount = removeFcmDeviceTokenInState(draft, viewer.id, rawToken || undefined);
      devicesCount = (draft.fcmTokens || []).filter((t) => t.userId === viewer.id).length;
      return draft;
    });

    res.json({ ok: true, removedCount, devicesCount });
  } catch (err) {
    console.error('Push unsubscribe error:', err);
    res.status(500).json({ error: 'Failed to remove push notification subscription.' });
  }
});

apiRouter.post('/notifications/push/test', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewer = req.authUser!;
    const state = await loadDatabaseState();
    const result = await sendTestPushToUser(state, viewer.id);
    res.json(result);
  } catch (err) {
    console.error('Push test error:', err);
    res.status(500).json({ error: 'Failed to send test push notification.' });
  }
});

}

