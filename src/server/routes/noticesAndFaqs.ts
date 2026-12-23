import type { Router } from 'express';
import {
  appendAuditLog,
  broadcastRealtimeEvent,
  buildAdminOnlyIdSets,
  isAdminOnlyIdCode,
  loadDatabaseState,
  loadFaqsOnly,
  loadNoticesOnly,
  queueEmailNotification,
  redactAdminCodeForViewer,
  requireAuth,
  requireGovernanceAccess,
  requireRole,
  sortFaqItems,
  updateDatabaseState,
  type AuthenticatedRequest,
  type CoopNotice,
  type FaqCategory,
  type FaqItem,
  type NoticePriority,
} from './shared.ts';

export function registerNoticesAndFaqsRoutes(apiRouter: Router): void {
// 12. Cooperative Notice Board (Logged-In Only; Admin & Manager Write Access)
const VALID_NOTICE_PRIORITIES: ReadonlySet<NoticePriority> = new Set([
  'normal',
  'important',
  'urgent',
]);

apiRouter.get('/notices', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const viewerIsAdmin = req.authUser?.role === 'admin';
    const [rawNotices, adminSets] = await Promise.all([
      loadNoticesOnly(),
      viewerIsAdmin ? Promise.resolve(null) : loadDatabaseState().then((s) => buildAdminOnlyIdSets(s.users)),
    ]);
    const notices = [...rawNotices]
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return b.createdAt.localeCompare(a.createdAt);
      })
      .map((n) => {
        if (viewerIsAdmin) return n;
        const isHiddenAdminAuthor =
          adminSets!.userIds.has(n.authorId) || isAdminOnlyIdCode(n.authorCode);
        return {
          ...n,
          ...(isHiddenAdminAuthor
            ? { authorId: 'admin', authorName: 'Administration', authorCode: '' }
            : {
                authorCode: redactAdminCodeForViewer(
                  n.authorCode,
                  n.authorId,
                  adminSets!,
                  false
                ),
              }),
        };
      });
    res.json({ notices });
  } catch (err) {
    console.error('Fetch notices error:', err);
    res.status(500).json({ error: 'Failed to load cooperative notices.' });
  }
});

apiRouter.post(
  '/notices',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const title = String(req.body?.title || '').trim();
      const body = String(req.body?.body || '').trim();
      const rawPriority = String(req.body?.priority || 'normal').trim() as NoticePriority;
      const priority: NoticePriority = VALID_NOTICE_PRIORITIES.has(rawPriority)
        ? rawPriority
        : 'normal';
      const pinned = Boolean(req.body?.pinned);

      if (title.length < 3 || title.length > 160) {
        res.status(400).json({ error: 'Notice title must be between 3 and 160 characters.' });
        return;
      }
      if (body.length < 3 || body.length > 2000) {
        res.status(400).json({ error: 'Notice message must be between 3 and 2000 characters.' });
        return;
      }

      const now = new Date().toISOString();
      const notice: CoopNotice = {
        id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        body,
        priority,
        pinned,
        authorId: viewer.id,
        authorName: viewer.name,
        authorCode: viewer.memberCode,
        authorRole: viewer.role,
        createdAt: now,
        updatedAt: now,
      };

      await updateDatabaseState((draft) => {
        draft.notices = Array.isArray(draft.notices) ? draft.notices : [];
        draft.notices.unshift(notice);

        draft.users
          .filter((u) => u.status === 'active')
          .forEach((member) => {
            queueEmailNotification(draft, {
              type: 'cooperative_notice',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `Cooperative Notice: ${title}`,
              body: `${viewer.name} (${viewer.role}) posted a ${priority} cooperative notice: "${title}". ${body}`,
              relatedId: notice.id,
            });
          });

        appendAuditLog(draft, {
          actor: viewer,
          action: 'NOTICE_PUBLISHED',
          resourceType: 'notification',
          resourceId: notice.id,
          summary: `${viewer.name} published ${priority} notice "${title}"`,
          payload: { noticeId: notice.id, title, priority, pinned },
        });
        return draft;
      });

      broadcastRealtimeEvent('notice:updated', { action: 'created', noticeId: notice.id });
      broadcastRealtimeEvent('notification:created', { type: 'cooperative_notice' });
      broadcastRealtimeEvent('audit:updated', { action: 'NOTICE_PUBLISHED' });
      res.status(201).json({ notice });
    } catch (err) {
      console.error('Create notice error:', err);
      res.status(500).json({ error: 'Failed to publish notice.' });
    }
  }
);

apiRouter.patch(
  '/notices/:id',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const { id } = req.params;
      const hasTitle = req.body?.title !== undefined;
      const hasBody = req.body?.body !== undefined;
      const hasPriority = req.body?.priority !== undefined;
      const hasPinned = req.body?.pinned !== undefined;

      const title = hasTitle ? String(req.body.title || '').trim() : undefined;
      const body = hasBody ? String(req.body.body || '').trim() : undefined;
      const priority = hasPriority ? (String(req.body.priority || '').trim() as NoticePriority) : undefined;
      const pinned = hasPinned ? Boolean(req.body.pinned) : undefined;

      if (title !== undefined && (title.length < 3 || title.length > 160)) {
        res.status(400).json({ error: 'Notice title must be between 3 and 160 characters.' });
        return;
      }
      if (body !== undefined && (body.length < 3 || body.length > 2000)) {
        res.status(400).json({ error: 'Notice message must be between 3 and 2000 characters.' });
        return;
      }
      if (priority !== undefined && !VALID_NOTICE_PRIORITIES.has(priority)) {
        res.status(400).json({ error: 'Invalid notice priority.' });
        return;
      }

      let updated: CoopNotice | null = null;
      await updateDatabaseState((draft) => {
        draft.notices = Array.isArray(draft.notices) ? draft.notices : [];
        const target = draft.notices.find((n) => n.id === id);
        if (!target) return draft;

        if (title !== undefined) target.title = title;
        if (body !== undefined) target.body = body;
        if (priority !== undefined) target.priority = priority;
        if (pinned !== undefined) target.pinned = pinned;
        target.updatedAt = new Date().toISOString();
        updated = { ...target };

        appendAuditLog(draft, {
          actor: viewer,
          action: 'NOTICE_UPDATED',
          resourceType: 'notification',
          resourceId: target.id,
          summary: `${viewer.name} updated notice "${target.title}"`,
          payload: {
            noticeId: target.id,
            title: target.title,
            priority: target.priority,
            pinned: target.pinned,
          },
        });
        return draft;
      });

      if (!updated) {
        res.status(404).json({ error: 'Notice not found.' });
        return;
      }

      broadcastRealtimeEvent('notice:updated', { action: 'updated', noticeId: id });
      broadcastRealtimeEvent('audit:updated', { action: 'NOTICE_UPDATED' });
      res.json({ notice: updated });
    } catch (err) {
      console.error('Update notice error:', err);
      res.status(500).json({ error: 'Failed to update notice.' });
    }
  }
);

apiRouter.delete(
  '/notices/:id',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const { id } = req.params;
      let removed: CoopNotice | null = null;

      await updateDatabaseState((draft) => {
        draft.notices = Array.isArray(draft.notices) ? draft.notices : [];
        const idx = draft.notices.findIndex((n) => n.id === id);
        if (idx === -1) return draft;
        const [deleted] = draft.notices.splice(idx, 1);
        removed = deleted;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'NOTICE_DELETED',
          resourceType: 'notification',
          resourceId: deleted.id,
          summary: `${viewer.name} deleted notice "${deleted.title}"`,
          payload: { noticeId: deleted.id, title: deleted.title },
        });
        return draft;
      });

      if (!removed) {
        res.status(404).json({ error: 'Notice not found.' });
        return;
      }

      broadcastRealtimeEvent('notice:updated', { action: 'deleted', noticeId: id });
      broadcastRealtimeEvent('audit:updated', { action: 'NOTICE_DELETED' });
      res.json({ ok: true, id });
    } catch (err) {
      console.error('Delete notice error:', err);
      res.status(500).json({ error: 'Failed to delete notice.' });
    }
  }
);

// ---------------------------------------------------------------------------
// 10B. Frequently Asked Questions (Public read; Admin add/edit/delete)
// ---------------------------------------------------------------------------

const VALID_FAQ_CATEGORIES = new Set<FaqCategory>([
  'membership',
  'fund',
  'qardHasans',
  'governance',
]);

apiRouter.get('/faqs', async (_req, res) => {
  try {
    const faqs = await loadFaqsOnly();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({ faqs });
  } catch (err) {
    console.error('Fetch FAQs error:', err);
    res.status(500).json({ error: 'Failed to load frequently asked questions.' });
  }
});

apiRouter.post(
  '/faqs',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const question = String(req.body?.question || '').trim();
      const questionBn = String(req.body?.questionBn || '').trim();
      const answer = String(req.body?.answer || '').trim();
      const answerBn = String(req.body?.answerBn || '').trim();
      const articleRef = String(req.body?.articleRef || '').trim();
      const articleRefBn = String(req.body?.articleRefBn || '').trim();
      const rawCategory = String(req.body?.category || 'membership').trim() as FaqCategory;

      if (!VALID_FAQ_CATEGORIES.has(rawCategory)) {
        res.status(400).json({ error: 'Invalid FAQ category.' });
        return;
      }
      if (question.length < 5 || question.length > 300) {
        res.status(400).json({ error: 'FAQ question must be between 5 and 300 characters.' });
        return;
      }
      if (questionBn && (questionBn.length < 5 || questionBn.length > 300)) {
        res.status(400).json({ error: 'Bangla FAQ question must be between 5 and 300 characters.' });
        return;
      }
      if (answer.length < 5 || answer.length > 4000) {
        res.status(400).json({ error: 'FAQ answer must be between 5 and 4000 characters.' });
        return;
      }
      if (answerBn && (answerBn.length < 5 || answerBn.length > 4000)) {
        res.status(400).json({ error: 'Bangla FAQ answer must be between 5 and 4000 characters.' });
        return;
      }
      if (articleRef.length > 80 || articleRefBn.length > 80) {
        res.status(400).json({ error: 'Charter reference must be 80 characters or fewer.' });
        return;
      }

      const now = new Date().toISOString();
      let createdFaq = null as FaqItem | null;
      let sortedFaqs: FaqItem[] = [];

      await updateDatabaseState((draft) => {
        draft.faqs = Array.isArray(draft.faqs) ? draft.faqs : [];
        const maxOrder = draft.faqs.reduce(
          (max, item) => (typeof item.sortOrder === 'number' && item.sortOrder > max ? item.sortOrder : max),
          0
        );
        const faq: FaqItem = {
          id: `faq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          category: rawCategory,
          articleRef: articleRef || 'Charter Policy',
          ...(articleRefBn ? { articleRefBn } : {}),
          question,
          ...(questionBn ? { questionBn } : {}),
          answer,
          ...(answerBn ? { answerBn } : {}),
          sortOrder: maxOrder + 1,
          createdAt: now,
          updatedAt: now,
          updatedBy: viewer.name,
        };
        createdFaq = faq;
        draft.faqs.push(faq);
        draft.faqs = sortFaqItems(draft.faqs);
        sortedFaqs = draft.faqs;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'FAQ_CREATED',
          resourceType: 'config',
          resourceId: faq.id,
          summary: `${viewer.name} added FAQ "${question.slice(0, 80)}"`,
          payload: { faqId: faq.id, category: faq.category, articleRef: faq.articleRef, question },
        });
        return draft;
      });

      broadcastRealtimeEvent('faq:updated', { action: 'created', faqId: createdFaq?.id });
      broadcastRealtimeEvent('audit:updated', { action: 'FAQ_CREATED' });
      res.status(201).json({ faq: createdFaq, faqs: sortedFaqs });
    } catch (err) {
      console.error('Create FAQ error:', err);
      res.status(500).json({ error: 'Failed to add FAQ entry.' });
    }
  }
);

apiRouter.patch(
  '/faqs/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const { id } = req.params;
      const hasQuestion = req.body?.question !== undefined;
      const hasQuestionBn = req.body?.questionBn !== undefined;
      const hasAnswer = req.body?.answer !== undefined;
      const hasAnswerBn = req.body?.answerBn !== undefined;
      const hasCategory = req.body?.category !== undefined;
      const hasArticleRef = req.body?.articleRef !== undefined;
      const hasArticleRefBn = req.body?.articleRefBn !== undefined;
      const hasSortOrder = req.body?.sortOrder !== undefined;

      const question = hasQuestion ? String(req.body.question || '').trim() : undefined;
      const questionBn = hasQuestionBn ? String(req.body.questionBn || '').trim() : undefined;
      const answer = hasAnswer ? String(req.body.answer || '').trim() : undefined;
      const answerBn = hasAnswerBn ? String(req.body.answerBn || '').trim() : undefined;
      const category = hasCategory ? (String(req.body.category || '').trim() as FaqCategory) : undefined;
      const articleRef = hasArticleRef ? String(req.body.articleRef || '').trim() : undefined;
      const articleRefBn = hasArticleRefBn ? String(req.body.articleRefBn || '').trim() : undefined;
      const sortOrder = hasSortOrder ? Number(req.body.sortOrder) : undefined;

      if (category !== undefined && !VALID_FAQ_CATEGORIES.has(category)) {
        res.status(400).json({ error: 'Invalid FAQ category.' });
        return;
      }
      if (question !== undefined && (question.length < 5 || question.length > 300)) {
        res.status(400).json({ error: 'FAQ question must be between 5 and 300 characters.' });
        return;
      }
      if (questionBn !== undefined && questionBn.length > 0 && (questionBn.length < 5 || questionBn.length > 300)) {
        res.status(400).json({ error: 'Bangla FAQ question must be between 5 and 300 characters.' });
        return;
      }
      if (answer !== undefined && (answer.length < 5 || answer.length > 4000)) {
        res.status(400).json({ error: 'FAQ answer must be between 5 and 4000 characters.' });
        return;
      }
      if (answerBn !== undefined && answerBn.length > 0 && (answerBn.length < 5 || answerBn.length > 4000)) {
        res.status(400).json({ error: 'Bangla FAQ answer must be between 5 and 4000 characters.' });
        return;
      }
      if ((articleRef !== undefined && articleRef.length > 80) || (articleRefBn !== undefined && articleRefBn.length > 80)) {
        res.status(400).json({ error: 'Charter reference must be 80 characters or fewer.' });
        return;
      }
      if (sortOrder !== undefined && (!Number.isFinite(sortOrder) || sortOrder < 0)) {
        res.status(400).json({ error: 'Sort order must be a non-negative number.' });
        return;
      }

      let updatedFaq: FaqItem | null = null;
      let sortedFaqs: FaqItem[] = [];

      await updateDatabaseState((draft) => {
        draft.faqs = Array.isArray(draft.faqs) ? draft.faqs : [];
        const target = draft.faqs.find((item) => item.id === id);
        if (!target) return draft;

        if (question !== undefined) target.question = question;
        if (questionBn !== undefined) {
          if (questionBn) target.questionBn = questionBn;
          else delete target.questionBn;
        }
        if (answer !== undefined) target.answer = answer;
        if (answerBn !== undefined) {
          if (answerBn) target.answerBn = answerBn;
          else delete target.answerBn;
        }
        if (category !== undefined) target.category = category;
        if (articleRef !== undefined) target.articleRef = articleRef || 'Charter Policy';
        if (articleRefBn !== undefined) {
          if (articleRefBn) target.articleRefBn = articleRefBn;
          else delete target.articleRefBn;
        }
        if (sortOrder !== undefined) target.sortOrder = sortOrder;
        target.updatedAt = new Date().toISOString();
        target.updatedBy = viewer.name;

        draft.faqs = sortFaqItems(draft.faqs);
        updatedFaq = { ...target };
        sortedFaqs = draft.faqs;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'FAQ_UPDATED',
          resourceType: 'config',
          resourceId: target.id,
          summary: `${viewer.name} updated FAQ "${target.question.slice(0, 80)}"`,
          payload: { faqId: target.id, category: target.category, articleRef: target.articleRef },
        });
        return draft;
      });

      if (!updatedFaq) {
        res.status(404).json({ error: 'FAQ item not found.' });
        return;
      }

      broadcastRealtimeEvent('faq:updated', { action: 'updated', faqId: id });
      broadcastRealtimeEvent('audit:updated', { action: 'FAQ_UPDATED' });
      res.json({ faq: updatedFaq, faqs: sortedFaqs });
    } catch (err) {
      console.error('Update FAQ error:', err);
      res.status(500).json({ error: 'Failed to update FAQ entry.' });
    }
  }
);

apiRouter.delete(
  '/faqs/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const { id } = req.params;
      let removed: FaqItem | null = null;
      let sortedFaqs: FaqItem[] = [];

      await updateDatabaseState((draft) => {
        draft.faqs = Array.isArray(draft.faqs) ? draft.faqs : [];
        const idx = draft.faqs.findIndex((item) => item.id === id);
        if (idx === -1) return draft;
        const [deleted] = draft.faqs.splice(idx, 1);
        removed = deleted;
        draft.faqs = sortFaqItems(draft.faqs);
        sortedFaqs = draft.faqs;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'FAQ_DELETED',
          resourceType: 'config',
          resourceId: deleted.id,
          summary: `${viewer.name} deleted FAQ "${deleted.question.slice(0, 80)}"`,
          payload: { faqId: deleted.id, question: deleted.question },
        });
        return draft;
      });

      if (!removed) {
        res.status(404).json({ error: 'FAQ item not found.' });
        return;
      }

      broadcastRealtimeEvent('faq:updated', { action: 'deleted', faqId: id });
      broadcastRealtimeEvent('audit:updated', { action: 'FAQ_DELETED' });
      res.json({ ok: true, id, faqs: sortedFaqs });
    } catch (err) {
      console.error('Delete FAQ error:', err);
      res.status(500).json({ error: 'Failed to delete FAQ entry.' });
    }
  }
);

}

