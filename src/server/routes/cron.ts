import crypto from 'node:crypto';
import type { Router, Request } from 'express';
import {
  processDueEmailQueue,
  runMeetingReminderSweep,
  syncOverdueInstallments,
} from './shared.ts';
import { runMonthlyPdfSummaryJobIfDue } from './reportsAndBackup.ts';

function extractBearerToken(req: Request): string {
  const authHeader = req.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  const altHeader = req.get('x-cron-secret') || '';
  return altHeader.trim();
}

function constantTimeSecretMatches(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Scheduled maintenance endpoint designed for Vercel Cron or free external
 * schedulers (such as cron-job.org). Fails closed unless CRON_SECRET is set
 * and matched in constant time.
 */
export function registerCronRoutes(apiRouter: Router): void {
  apiRouter.get('/cron/sweep', async (req, res) => {
    const expectedSecret = (process.env.CRON_SECRET || '').trim();
    if (!expectedSecret) {
      return res.status(503).json({
        ok: false,
        error: 'Scheduled sweep is disabled until CRON_SECRET is configured.',
      });
    }

    const providedSecret = extractBearerToken(req);
    if (!constantTimeSecretMatches(providedSecret, expectedSecret)) {
      return res.status(401).json({
        ok: false,
        error: 'Unauthorized cron request.',
      });
    }

    const results = {
      ok: true,
      meetingsNotified: 0,
      emailQueue: {
        processed: 0,
        sent: 0,
        failed: 0,
      },
      overdueSynced: 0,
      monthlyPdfSent: false,
    };

    const errors: string[] = [];

    try {
      const reminder = await runMeetingReminderSweep();
      results.meetingsNotified = reminder.meetingsNotified;
    } catch (err) {
      console.error('[Cron] Meeting reminder sweep failed:', err);
      errors.push('meeting_reminders');
    }

    try {
      const emailRes = await processDueEmailQueue();
      results.emailQueue = {
        processed: emailRes.processed,
        sent: emailRes.sent,
        failed: emailRes.failed,
      };
    } catch (err) {
      console.error('[Cron] Email queue sweep failed:', err);
      errors.push('email_queue');
    }

    try {
      results.overdueSynced = await syncOverdueInstallments();
    } catch (err) {
      console.error('[Cron] Overdue installment sync failed:', err);
      errors.push('overdue_sync');
    }

    try {
      results.monthlyPdfSent = await runMonthlyPdfSummaryJobIfDue();
    } catch (err) {
      console.error('[Cron] Monthly PDF job check failed:', err);
      errors.push('monthly_pdf');
    }

    if (errors.length > 0) {
      return res.status(207).json({
        ...results,
        ok: false,
        partialErrors: errors,
      });
    }

    return res.status(200).json(results);
  });
}
