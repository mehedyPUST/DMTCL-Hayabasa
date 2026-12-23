import type { Router } from 'express';
import {
  buildDashboardOverview,
  geminiRateLimiter,
  groqAiRateLimiter,
  hasGovernanceCommitteeAccess,
  loadAndSyncOverdueState,
  loadDatabaseState,
  loadFundConfigOnly,
  requireAuth,
  rewriteCooperativeText,
  verifyPaymentReceiptImage,
  type AiRewriteContext,
  type AiRewriteTone,
  type AuthenticatedRequest,
} from './shared.ts';

export function registerDashboardAndAiRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 2. Real-time Dashboard Overview & Gemini Slip Verification
// ---------------------------------------------------------------------------

apiRouter.post(
  ['/receipts/verify', '/gemini/verify-receipt'],
  requireAuth,
  geminiRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      if (!imageBase64) {
        res.status(400).json({ error: 'Receipt image payload is required.' });
        return;
      }
      const fundConfig = await loadFundConfigOnly();
      const result = await verifyPaymentReceiptImage({
        imageBase64,
        currency: fundConfig.currency,
      });
      res.json({ extraction: result });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to analyze payment receipt with Gemini AI.';
      const status = message.startsWith('INVALID_RECEIPT_PAYLOAD:')
        ? 400
        : message.includes('GEMINI_API_KEY')
          ? 503
          : 500;
      res.status(status).json({
        error: message.replace(/^INVALID_RECEIPT_PAYLOAD:\s*/, ''),
      });
    }
  }
);

const ALLOWED_AI_REWRITE_CONTEXTS = new Set<AiRewriteContext>([
  'meeting_schedule',
  'notice',
  'qard_hasan_purpose',
  'poll',
  'investment_thesis',
  'faq',
  'general',
]);

apiRouter.post(
  ['/assistant/rewrite', '/ai/rewrite'],
  requireAuth,
  groqAiRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const rawContext = String(req.body?.context || 'general').trim() as AiRewriteContext;
      const context: AiRewriteContext = ALLOWED_AI_REWRITE_CONTEXTS.has(rawContext)
        ? rawContext
        : 'general';

      if (
        context === 'meeting_schedule' ||
        context === 'notice' ||
        context === 'poll'
      ) {
        const currentState = await loadDatabaseState();
        if (!hasGovernanceCommitteeAccess(currentState, viewer)) {
          res.status(403).json({
            error:
              'Only administrators or seated committee members can rewrite governance communications.',
          });
          return;
        }
      }

      if (
        (context === 'investment_thesis' || context === 'faq') &&
        viewer.role !== 'admin'
      ) {
        res.status(403).json({
          error: 'Only administrators can rewrite site settings or FAQ entries.',
        });
        return;
      }

      const text = String(req.body?.text || '').trim();
      const title =
        req.body?.title !== undefined ? String(req.body.title || '').trim() : undefined;
      const toneRaw = String(req.body?.tone || 'clear').trim();
      const tone: AiRewriteTone =
        toneRaw === 'concise' || toneRaw === 'formal' ? toneRaw : 'clear';

      if (!text && !title) {
        res.status(400).json({ error: 'Enter text or a headline before requesting an AI rewrite.' });
        return;
      }
      if (text.length > 6000 || (title && title.length > 400)) {
        res.status(400).json({ error: 'Input exceeds maximum rewrite length.' });
        return;
      }

      const result = await rewriteCooperativeText({
        text,
        title,
        context,
        tone,
      });

      res.json({ result });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to rewrite text with Groq AI.';
      const status = message.includes('GROQ_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  }
);

apiRouter.get('/dashboard', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadAndSyncOverdueState();
    const overview = buildDashboardOverview(state, req.authUser!);
    res.json(overview);
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Failed to load treasury overview.' });
  }
});

}

