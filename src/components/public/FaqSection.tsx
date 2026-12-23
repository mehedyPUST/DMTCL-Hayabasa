'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  ChevronDown,
  Edit3,
  HelpCircle,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import { queryKeys } from '../../lib/queryKeys.ts';
import type { FaqCategory, FaqItem } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import {
  FAQ_CATEGORIES,
  FAQ_CATEGORY_META,
  getLocalizedFaqText,
  sortFaqItems,
  type FaqFilterCategory,
} from '../../utils/faqDefaults.ts';
import { ActionModal } from '../forms/ActionModal.tsx';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { MotionCard } from '../layout/MotionCard.tsx';

export function FaqSection({ embedded = true }: { embedded?: boolean }) {
  const { user, authChecking, locale } = useCoopSession();
  const tFaq = useTranslations('Public.faq');
  const tCommon = useTranslations('Common');
  const tNav = useTranslations('Navigation');
  const isActiveMember = !authChecking && Boolean(user && user.status === 'active');
  const isAdmin = isActiveMember && user?.role === 'admin';

  const getCategoryLabel = useCallback(
    (key: string) => {
      const msgKey = `categories.${key}`;
      if (tFaq.has(msgKey)) {
        return tFaq(msgKey);
      }
      if (key in FAQ_CATEGORY_META) {
        return FAQ_CATEGORY_META[key as FaqCategory].label;
      }
      return key;
    },
    [tFaq]
  );

  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const faqsQuery = useQuery({
    queryKey: queryKeys.public.faqs(),
    queryFn: () => api.getFaqs(),
  });

  const faqs = useMemo(() => {
    const raw = faqsQuery.data?.faqs;
    if (Array.isArray(raw)) {
      return sortFaqItems(raw);
    }
    return [];
  }, [faqsQuery.data]);

  const loading = faqsQuery.isPending && faqs.length === 0;
  const loadError =
    actionError ??
    (faqsQuery.isError
      ? faqsQuery.error instanceof Error
        ? faqsQuery.error.message
        : tFaq('loadFailed')
      : null);

  const [activeCategory, setActiveCategory] = useState<FaqFilterCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  // Always start with zero opened answers; questions open only on explicit user action.
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  // Admin add/edit/delete state
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingFaq, setEditingFaq] = useState<FaqItem | null>(null);
  const [categoryInput, setCategoryInput] = useState<FaqCategory>('membership');
  const [articleRefInput, setArticleRefInput] = useState('');
  const [articleRefBnInput, setArticleRefBnInput] = useState('');
  const [questionInput, setQuestionInput] = useState('');
  const [questionBnInput, setQuestionBnInput] = useState('');
  const [answerInput, setAnswerInput] = useState('');
  const [answerBnInput, setAnswerBnInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<FaqItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const handleLocalRefresh = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.public.faqs() });
    };
    window.addEventListener('amanah:faq-updated', handleLocalRefresh);
    window.addEventListener('amanah:refresh', handleLocalRefresh);
    const unsubscribe = isActiveMember
      ? subscribeRealtimeEvents({
          'faq:updated': handleLocalRefresh,
        })
      : () => {};

    return () => {
      window.removeEventListener('amanah:faq-updated', handleLocalRefresh);
      window.removeEventListener('amanah:refresh', handleLocalRefresh);
      unsubscribe();
    };
  }, [isActiveMember, queryClient]);

  const faqNumberMap = useMemo(() => {
    const map = new Map<string, string>();
    faqs.forEach((item, index) => {
      map.set(item.id, `${String(index + 1).padStart(2, '0')}.`);
    });
    return map;
  }, [faqs]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return faqs.filter((item) => {
      const meta = FAQ_CATEGORY_META[item.category] || FAQ_CATEGORY_META.membership;
      const localizedCat = getCategoryLabel(item.category);
      const bnCopy = getLocalizedFaqText(item, 'bn');
      const matchesCat = activeCategory === 'all' || item.category === activeCategory;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q) ||
        bnCopy.question.toLowerCase().includes(q) ||
        bnCopy.answer.toLowerCase().includes(q) ||
        meta.label.toLowerCase().includes(q) ||
        localizedCat.toLowerCase().includes(q) ||
        (item.articleRef || '').toLowerCase().includes(q) ||
        bnCopy.articleRef.toLowerCase().includes(q)
      );
    });
  }, [faqs, activeCategory, searchQuery, getCategoryLabel]);

  const allVisibleExpanded =
    filteredItems.length > 0 && filteredItems.every((item) => Boolean(openIds[item.id]));

  function toggleItem(id: string) {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function toggleExpandAll() {
    if (allVisibleExpanded) {
      setOpenIds((prev) => {
        const next = { ...prev };
        for (const item of filteredItems) next[item.id] = false;
        return next;
      });
    } else {
      setOpenIds((prev) => {
        const next = { ...prev };
        for (const item of filteredItems) next[item.id] = true;
        return next;
      });
    }
  }

  function openCreateComposer() {
    setEditingFaq(null);
    setCategoryInput(activeCategory === 'all' ? 'membership' : activeCategory);
    setArticleRefInput('');
    setArticleRefBnInput('');
    setQuestionInput('');
    setQuestionBnInput('');
    setAnswerInput('');
    setAnswerBnInput('');
    setFormError(null);
    setComposerOpen(true);
  }

  function openEditComposer(item: FaqItem) {
    setEditingFaq(item);
    setCategoryInput(item.category);
    setArticleRefInput(item.articleRef || '');
    setArticleRefBnInput(item.articleRefBn || '');
    setQuestionInput(item.question);
    setQuestionBnInput(item.questionBn || '');
    setAnswerInput(item.answer);
    setAnswerBnInput(item.answerBn || '');
    setFormError(null);
    setComposerOpen(true);
  }

  function closeComposer() {
    if (submitting) return;
    setComposerOpen(false);
    setEditingFaq(null);
    setFormError(null);
  }

  async function handleSaveFaq(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || submitting) return;

    const cleanQuestion = questionInput.trim();
    const cleanQuestionBn = questionBnInput.trim();
    const cleanAnswer = answerInput.trim();
    const cleanAnswerBn = answerBnInput.trim();
    const cleanArticleRef = articleRefInput.trim();
    const cleanArticleRefBn = articleRefBnInput.trim();

    if (cleanQuestion.length < 5 || cleanQuestion.length > 300) {
      setFormError(tFaq('questionLengthError'));
      return;
    }
    if (cleanQuestionBn && (cleanQuestionBn.length < 5 || cleanQuestionBn.length > 300)) {
      setFormError(tFaq('questionBnLengthError'));
      return;
    }
    if (cleanAnswer.length < 5 || cleanAnswer.length > 4000) {
      setFormError(tFaq('answerLengthError'));
      return;
    }
    if (cleanAnswerBn && (cleanAnswerBn.length < 5 || cleanAnswerBn.length > 4000)) {
      setFormError(tFaq('answerBnLengthError'));
      return;
    }
    if (cleanArticleRef.length > 80 || cleanArticleRefBn.length > 80) {
      setFormError(tFaq('articleRefLengthError'));
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      if (editingFaq) {
        const res = await api.updateFaq(editingFaq.id, {
          category: categoryInput,
          articleRef: cleanArticleRef || tFaq('charterPolicyFallback'),
          articleRefBn: cleanArticleRefBn,
          question: cleanQuestion,
          questionBn: cleanQuestionBn,
          answer: cleanAnswer,
          answerBn: cleanAnswerBn,
        });
        queryClient.setQueryData(queryKeys.public.faqs(), { faqs: sortFaqItems(res.faqs) });
      } else {
        const res = await api.createFaq({
          category: categoryInput,
          articleRef: cleanArticleRef || tFaq('charterPolicyFallback'),
          ...(cleanArticleRefBn ? { articleRefBn: cleanArticleRefBn } : {}),
          question: cleanQuestion,
          ...(cleanQuestionBn ? { questionBn: cleanQuestionBn } : {}),
          answer: cleanAnswer,
          ...(cleanAnswerBn ? { answerBn: cleanAnswerBn } : {}),
        });
        queryClient.setQueryData(queryKeys.public.faqs(), { faqs: sortFaqItems(res.faqs) });
      }
      setActionError(null);
      setComposerOpen(false);
      setEditingFaq(null);
      window.dispatchEvent(new CustomEvent('amanah:faq-updated'));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : tFaq('saveFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDeleteFaq() {
    if (!isAdmin || !deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const targetId = deleteTarget.id;
      const res = await api.deleteFaq(targetId);
      queryClient.setQueryData(queryKeys.public.faqs(), { faqs: sortFaqItems(res.faqs) });
      setActionError(null);
      setOpenIds((prev) => {
        if (!(targetId in prev)) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      if (editingFaq?.id === targetId) {
        setComposerOpen(false);
        setEditingFaq(null);
      }
      setDeleteTarget(null);
      window.dispatchEvent(new CustomEvent('amanah:faq-updated'));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : tFaq('deleteFailed'));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const HeadingTag = embedded ? 'h2' : 'h1';

  return (
    <section
      id="faq"
      aria-labelledby="faq-section-heading"
      className={`scroll-mt-4 w-full space-y-6 sm:space-y-7 text-slate-900 dark:text-slate-100 ${
        embedded
          ? 'pt-6 sm:pt-8 border-t border-slate-200/80 dark:border-[#163948]'
          : ''
      }`}
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/75 dark:border-[#163948]">
        <div className="max-w-2xl space-y-1.5 animate__animated animate__fadeInUp animate__faster">
          <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
            <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{tFaq('eyebrow')}</span>
          </div>
          <HeadingTag
            id="faq-section-heading"
            className={
              embedded
                ? 'text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance'
                : 'text-2xl sm:text-3xl lg:text-4xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white text-balance'
            }
          >
            {tFaq('heading')}
          </HeadingTag>
          <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
            {tFaq('subheading')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={openCreateComposer}
              className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xs shadow-emerald-900/15 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tFaq('addFaq')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleExpandAll}
            disabled={loading || filteredItems.length === 0}
            className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-[13px] font-medium text-slate-800 dark:text-slate-100 shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {allVisibleExpanded ? tFaq('collapseAll') : tFaq('expandAll')}
          </button>
        </div>
      </div>

      {/* Admin Add / Edit FAQ Composer */}
      <AnimatePresence initial={false}>
        {isAdmin && composerOpen && (
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            onSubmit={handleSaveFaq}
            className="amanah-card-emerald border rounded-xl p-4 sm:p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingFaq ? tFaq('editTitle') : tFaq('addTitle')}
                </h3>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">
                  {tFaq('editorDesc')}
                </p>
              </div>
              <button
                type="button"
                onClick={closeComposer}
                disabled={submitting}
                aria-label={tCommon('closeDialog')}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="faq-editor-category"
                  className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {tFaq('topicCategory')}
                </label>
                <select
                  id="faq-editor-category"
                  value={categoryInput}
                  onChange={(e) => setCategoryInput(e.target.value as FaqCategory)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F]"
                >
                  {FAQ_CATEGORIES.filter((c) => c.key !== 'all').map((cat) => (
                    <option key={cat.key} value={cat.key}>
                      {getCategoryLabel(cat.key)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="faq-editor-ref"
                  className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {tFaq('policyRef')}
                </label>
                <input
                  id="faq-editor-ref"
                  type="text"
                  maxLength={80}
                  value={articleRefInput}
                  onChange={(e) => setArticleRefInput(e.target.value)}
                  placeholder={tFaq('policyRefPlaceholder')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F]"
                />
              </div>

              <div>
                <label
                  htmlFor="faq-editor-ref-bn"
                  className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {tFaq('policyRefBn')}
                </label>
                <input
                  id="faq-editor-ref-bn"
                  type="text"
                  maxLength={80}
                  value={articleRefBnInput}
                  onChange={(e) => setArticleRefBnInput(e.target.value)}
                  placeholder={tFaq('policyRefBnPlaceholder')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="faq-editor-question"
                  className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {tFaq('question')}
                </label>
                <input
                  id="faq-editor-question"
                  type="text"
                  required
                  maxLength={300}
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  placeholder={tFaq('questionPlaceholder')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F]"
                />
              </div>

              <div>
                <label
                  htmlFor="faq-editor-question-bn"
                  className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {tFaq('questionBn')}
                </label>
                <input
                  id="faq-editor-question-bn"
                  type="text"
                  maxLength={300}
                  value={questionBnInput}
                  onChange={(e) => setQuestionBnInput(e.target.value)}
                  placeholder={tFaq('questionBnPlaceholder')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="faq-editor-answer"
                  className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {tFaq('answer')}
                </label>
                <textarea
                  id="faq-editor-answer"
                  rows={4}
                  required
                  maxLength={4000}
                  value={answerInput}
                  onChange={(e) => setAnswerInput(e.target.value)}
                  placeholder={tFaq('answerPlaceholder')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] leading-relaxed"
                />
              </div>

              <div>
                <label
                  htmlFor="faq-editor-answer-bn"
                  className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {tFaq('answerBn')}
                </label>
                <textarea
                  id="faq-editor-answer-bn"
                  rows={4}
                  maxLength={4000}
                  value={answerBnInput}
                  onChange={(e) => setAnswerBnInput(e.target.value)}
                  placeholder={tFaq('answerBnPlaceholder')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] leading-relaxed"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeComposer}
                disabled={submitting}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#02232D] text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] cursor-pointer"
              >
                {tCommon('cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-[13px] font-medium shadow-xs cursor-pointer disabled:opacity-50"
              >
                {submitting ? tCommon('saving') : editingFaq ? tCommon('saveChanges') : tFaq('publishFaq')}
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Category Filter Tabs & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={tFaq('topicCategory')}
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-slate-200/85 dark:border-[#163948] bg-slate-100/80 dark:bg-[#00151F]/80 self-start"
        >
          {FAQ_CATEGORIES.map((cat) => {
            const selected = cat.key === activeCategory;
            return (
              <button
                key={cat.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveCategory(cat.key)}
                className={`relative px-3 py-1.5 rounded-lg text-[13px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
                  selected
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="faq-category-tab"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#082B39] shadow-xs border border-slate-200/70 dark:border-[#1c4b5e]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{getCategoryLabel(cat.key)}</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72 shrink-0">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={tFaq('searchPlaceholder')}
            aria-label={tFaq('searchAria')}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-white/90 dark:bg-[#02232D] text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-500"
          />
        </div>
      </div>

      {loadError && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              void faqsQuery.refetch();
            }}
            className="underline font-medium cursor-pointer shrink-0"
          >
            {tCommon('retry')}
          </button>
        </div>
      )}

      {/* Accordion Cards Grid */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 space-y-2.5"
            >
              <Skeleton width={160} height={12} />
              <Skeleton width="90%" height={18} />
            </div>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="amanah-card-emerald border rounded-xl p-8 text-center space-y-3">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            {faqs.length === 0 ? tFaq('emptyNone') : tFaq('emptyFiltered')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {(activeCategory !== 'all' || searchQuery.trim() !== '') && (
              <button
                type="button"
                onClick={() => {
                  setActiveCategory('all');
                  setSearchQuery('');
                }}
                className="px-3.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {tCommon('resetFilters')}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={openCreateComposer}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tFaq('addFirstFaq')}</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          key={activeCategory}
          className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start animate__animated animate__fadeIn animate__faster"
        >
          {filteredItems.map((item, idx) => {
            const isOpen = Boolean(openIds[item.id]);
            const panelId = `${item.id}-panel`;
            const itemNumber = faqNumberMap.get(item.id) || `${String(idx + 1).padStart(2, '0')}.`;
            const localizedFaq = getLocalizedFaqText(item, locale);

            return (
              <MotionCard
                as="article"
                key={item.id}
                hue="slate"
                delay={Math.min(idx * 0.025, 0.16)}
                inView
                className="backdrop-blur-xl border rounded-2xl transition-all duration-200"
              >
                <div className="p-5 flex items-start justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id)}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    className="flex-1 min-w-0 text-left flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {itemNumber}
                        </span>
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {getCategoryLabel(item.category)}
                        </span>
                        {localizedFaq.articleRef && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{localizedFaq.articleRef}</span>
                          </>
                        )}
                      </div>
                      <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white leading-snug">
                        {localizedFaq.question}
                      </h3>
                    </div>

                    <span
                      className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                        isOpen
                          ? 'border-emerald-300/80 dark:border-emerald-700/70 bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-700 dark:text-[#00ED64]'
                          : 'border-slate-200/80 dark:border-[#1c4b5e] bg-white/80 dark:bg-[#02232D] text-slate-500 dark:text-slate-400'
                      }`}
                      aria-hidden="true"
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                      />
                    </span>
                  </button>

                  {isAdmin && (
                    <div className="flex items-center gap-1 shrink-0 mt-0.5">
                      <button
                        type="button"
                        onClick={() => openEditComposer(item)}
                        title={tFaq('editTitle')}
                        aria-label={tFaq('editAria', { question: localizedFaq.question })}
                        className="w-7 h-7 rounded-lg border border-slate-200/80 dark:border-[#1c4b5e] bg-white/85 dark:bg-[#02232D] hover:border-emerald-400 dark:hover:border-emerald-600 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-[#00ED64] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        title={tFaq('deleteTitle')}
                        aria-label={tFaq('deleteAria', { question: localizedFaq.question })}
                        className="w-7 h-7 rounded-lg border border-rose-200/80 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/40 hover:bg-rose-600 hover:border-rose-600 text-rose-600 dark:text-rose-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      id={panelId}
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.18 }}
                      className="overflow-hidden"
                    >
                      <div className="px-5 pb-5 pt-3 border-t border-slate-200/70 dark:border-[#163948]">
                        <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                          {localizedFaq.answer}
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </MotionCard>
            );
          })}
        </div>
      )}

      {/* Footer CTA Row */}
      <div className="pt-4 border-t border-slate-200/75 dark:border-[#163948] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-[13px] text-slate-600 dark:text-slate-400">
          {tFaq('footerNote')}
        </p>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            href="/rules"
            className="min-h-[40px] inline-flex items-center px-4 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
          >
            {tFaq('readFullCharter')}
          </Link>
          <Link
            href={user ? '/dashboard' : '/signup-and-agreement'}
            className="group min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00684A] dark:to-[#05875C] dark:hover:from-[#05875C] dark:hover:to-[#13AA52] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xs shadow-emerald-600/20 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
          >
            <span>{user ? tNav('dashboard') : tNav('joinAmanah')}</span>
            <ArrowRight
              className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      </div>

      <ActionModal
        open={Boolean(deleteTarget)}
        mode="confirm"
        tone="red"
        title={tFaq('deleteTitle')}
        description={tFaq('deleteDesc')}
        details={
          deleteTarget
            ? [
                {
                  label: tFaq('topicCategory'),
                  value: getCategoryLabel(deleteTarget.category),
                },
                {
                  label: tFaq('question'),
                  value: getLocalizedFaqText(deleteTarget, locale).question,
                },
              ]
            : undefined
        }
        confirmLabel={tFaq('deleteConfirm')}
        busy={deleting}
        onConfirm={confirmDeleteFaq}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </section>
  );
}
