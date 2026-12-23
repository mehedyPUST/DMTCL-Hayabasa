import { Router } from 'express';
import {
  type AuthenticatedRequest,
  dispatchPushForNewNotifications,
  enforceCsrfProtection,
  registerNotificationCommitHook,
  registerSseClient,
  requireAuth,
  runMeetingReminderSweep,
  syncOverdueInstallments,
} from './routes/shared.ts';
import { registerAuthAndProfileRoutes } from './routes/authAndProfile.ts';
import { registerDashboardAndAiRoutes } from './routes/dashboardAndAi.ts';
import { registerContributionsAndP2pRoutes } from './routes/contributionsAndP2p.ts';
import { registerLoanRoutes } from './routes/loans.ts';
import { registerHalalProjectRoutes } from './routes/halalProjects.ts';
import { registerAdminGovernanceRoutes } from './routes/adminGovernance.ts';
import { registerNotificationAndPushRoutes } from './routes/notificationsAndPush.ts';
import { registerIntegrationRoutes } from './routes/integrations.ts';
import { registerPollsAndMeetingsRoutes } from './routes/pollsAndMeetings.ts';
import { registerNoticesAndFaqsRoutes } from './routes/noticesAndFaqs.ts';
import { registerCronRoutes } from './routes/cron.ts';
import {
  registerReportsAndBackupRoutes,
  runMonthlyPdfSummaryJobIfDue,
} from './routes/reportsAndBackup.ts';

registerNotificationCommitHook(dispatchPushForNewNotifications);

export const apiRouter = Router();

apiRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// Mount secret-authenticated cron route before browser CSRF middleware
registerCronRoutes(apiRouter);

apiRouter.use(enforceCsrfProtection);

// Real-time Server-Sent Events stream for live voting and treasury synchronization
apiRouter.get('/events', requireAuth, (req: AuthenticatedRequest, res) => {
  registerSseClient(req.authUser!.id, res);
});

registerAuthAndProfileRoutes(apiRouter);
registerDashboardAndAiRoutes(apiRouter);
registerContributionsAndP2pRoutes(apiRouter);
registerLoanRoutes(apiRouter);
registerHalalProjectRoutes(apiRouter);
registerAdminGovernanceRoutes(apiRouter);
registerNotificationAndPushRoutes(apiRouter);
registerIntegrationRoutes(apiRouter);
registerPollsAndMeetingsRoutes(apiRouter);
registerNoticesAndFaqsRoutes(apiRouter);
registerReportsAndBackupRoutes(apiRouter);

apiRouter.use((_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

export {
  runMeetingReminderSweep,
  runMonthlyPdfSummaryJobIfDue,
  syncOverdueInstallments,
};
