'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Inbox,
  MailWarning,
  Paperclip,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import type {
  EmailQueueStats,
  EmailQueueStatus,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatDateTime } from '../../utils/format.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';

interface AdminEmailQueueViewProps {
  onRefreshWorkspace: () => Promise<unknown>;
}

type MonitorItem = Awaited<ReturnType<typeof api.getEmailQueue>>['items'][number];
type StatusFilter = 'attention' | 'failed' | 'pending' | 'retrying' | 'sent' | 'all';

type QueueModalState =
  | {
      mode: 'confirm';
      tone: 'emerald' | 'red';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
      confirmLabel: string;
      run: () => Promise<void>;
    }
  | {
      mode: 'notice';
      tone: 'emerald' | 'amber' | 'red';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
    };

export function AdminEmailQueueView({ onRefreshWorkspace }: AdminEmailQueueViewProps) {
  const t = useTranslations('Admin.emailQueue');

  const formatCountdown = (nextAttemptAt: string, status: EmailQueueStatus): string => {
    if (status === 'sent') return t('countdown.delivered');
    if (status === 'failed') return t('countdown.maxRetries');
    const targetMs = Date.parse(nextAttemptAt);
    if (Number.isNaN(targetMs)) return t('countdown.scheduled');
    const diffMs = targetMs - Date.now();
    if (diffMs <= 5_000) return t('countdown.dueNextCycle');
    const totalSec = Math.ceil(diffMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins >= 60) {
      const hrs = Math.floor(mins / 60);
      const remMins = mins % 60;
      return t('countdown.nextRetryHoursMins', { hrs, mins: remMins });
    }
    return mins > 0
      ? t('countdown.nextRetryMinsSecs', { mins, secs })
      : t('countdown.nextRetrySecs', { secs });
  };

  const [items, setItems] = useState<MonitorItem[]>([]);
  const [stats, setStats] = useState<EmailQueueStats>({
    total: 0,
    pending: 0,
    retrying: 0,
    failed: 0,
    sent: 0,
  });
  const [smtpConfigured, setSmtpConfigured] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('attention');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState<boolean>(false);
  const [modal, setModal] = useState<QueueModalState | null>(null);
  const [modalBusy, setModalBusy] = useState<boolean>(false);

  const loadQueue = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getEmailQueue('all');
      setItems(res.items);
      setStats(res.stats);
      setSmtpConfigured(res.smtpConfigured);
    } catch (err) {
      console.error('Failed to load email queue:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue(false);

    const onQueueUpdated = () => {
      void loadQueue(true);
    };
    const unsubscribe = subscribeRealtimeEvents({
      'email-queue:updated': onQueueUpdated,
    });

    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void loadQueue(true);
    }, 60_000);

    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [loadQueue]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'attention') {
        if (item.status !== 'failed' && item.status !== 'retrying' && item.status !== 'pending') {
          return false;
        }
      } else if (statusFilter !== 'all' && item.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.subject.toLowerCase().includes(q) ||
        item.to.some((addr) => addr.toLowerCase().includes(q)) ||
        (item.lastError || '').toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [items, statusFilter, searchQuery]);

  const attentionCount = stats.pending + stats.retrying + stats.failed;

  const handleProcessDue = async () => {
    setBatchBusy(true);
    try {
      const res = await api.processEmailQueue();
      setStats(res.stats);
      setSmtpConfigured(res.smtpConfigured);
      await Promise.all([loadQueue(true), onRefreshWorkspace()]);
      setModal({
        mode: 'notice',
        tone: res.sent > 0 ? 'emerald' : res.processed === 0 ? 'amber' : 'red',
        title:
          res.processed === 0
            ? t('processEmptyTitle')
            : res.failed === 0
            ? t('processSuccessTitle')
            : t('processWarningTitle'),
        description:
          res.processed === 0
            ? t('processEmptyDesc')
            : t('processResultDesc', {
                processed: res.processed,
                sent: res.sent,
                failed: res.failed,
              }),
        details: [
          { label: t('detailDelivered'), value: String(res.sent) },
          { label: t('detailStillFailing'), value: String(res.failed) },
          {
            label: t('detailSmtpStatus'),
            value: res.smtpConfigured ? t('smtpConfigured') : t('smtpNotConfigured'),
          },
        ],
      });
    } catch (err) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('processFailedTitle'),
        description: err instanceof Error ? err.message : t('processFailedDesc'),
      });
    } finally {
      setBatchBusy(false);
    }
  };

  const confirmRetryAll = () => {
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('retryAllTitle'),
      description: t('retryAllDesc'),
      details: [
        { label: t('detailEmailsToRetry'), value: String(attentionCount) },
        {
          label: t('detailSmtpConfig'),
          value: smtpConfigured ? t('smtpReady') : t('smtpNotConfigured'),
        },
      ],
      confirmLabel: t('retryAllConfirm'),
      run: async () => {
        const res = await api.retryAllEmailQueue();
        await Promise.all([loadQueue(true), onRefreshWorkspace()]);
        setModal({
          mode: 'notice',
          tone: res.sent > 0 && res.failed === 0 ? 'emerald' : res.failed > 0 ? 'amber' : 'emerald',
          title: t('retryAllDoneTitle'),
          description: t('retryAllDoneDesc', {
            queued: res.queuedCount,
            sent: res.sent,
            failed: res.failed,
          }),
          details: [
            { label: t('detailDelivered'), value: String(res.sent) },
            { label: t('detailFailed'), value: String(res.failed) },
          ],
        });
      },
    });
  };

  const handleSingleRetry = async (item: MonitorItem) => {
    setBusyId(item.id);
    try {
      const res = await api.retryEmailQueueItem(item.id);
      await Promise.all([loadQueue(true), onRefreshWorkspace()]);
      setModal({
        mode: 'notice',
        tone: res.sent ? 'emerald' : 'red',
        title: res.sent ? t('singleRetrySuccessTitle') : t('singleRetryFailTitle'),
        description: res.sent
          ? t('singleRetrySuccessDesc', { subject: item.subject, recipients: item.to.join(', ') })
          : t('singleRetryFailDesc', { recipients: item.to.join(', ') }),
        details: [
          { label: t('detailRecipients'), value: item.to.join(', ') },
          ...(res.reason ? [{ label: t('detailSmtpResponse'), value: res.reason }] : []),
        ],
      });
    } catch (err) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('retryErrorTitle'),
        description: err instanceof Error ? err.message : t('retryErrorDesc'),
      });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDeleteItem = (item: MonitorItem) => {
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('discardTitle'),
      description: t('discardDesc'),
      details: [
        { label: t('detailSubject'), value: item.subject },
        { label: t('detailRecipients'), value: item.to.join(', ') },
        { label: t('detailAttempts'), value: `${item.attempts}/${item.maxAttempts}` },
      ],
      confirmLabel: t('discardConfirm'),
      run: async () => {
        await api.deleteEmailQueueItem(item.id);
        await Promise.all([loadQueue(true), onRefreshWorkspace()]);
        setModal({
          mode: 'notice',
          tone: 'emerald',
          title: t('discardedTitle'),
          description: t('discardedDesc'),
        });
      },
    });
  };

  const confirmClearSent = () => {
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('clearSentTitle'),
      description: t('clearSentDesc'),
      details: [{ label: t('detailDeliveredLogs'), value: String(stats.sent) }],
      confirmLabel: t('clearSentConfirm'),
      run: async () => {
        const res = await api.clearSentEmailQueue();
        await loadQueue(true);
        setModal({
          mode: 'notice',
          tone: 'emerald',
          title: t('clearedTitle'),
          description: t('clearedDesc', { count: res.removedCount }),
        });
      },
    });
  };

  const openPayloadPreview = (item: MonitorItem) => {
    setModal({
      mode: 'notice',
      tone: item.status === 'failed' ? 'red' : item.status === 'sent' ? 'emerald' : 'amber',
      title: item.subject,
      description: item.textPreview || t('emptyMessageBody'),
      details: [
        { label: t('detailQueueId'), value: item.id },
        { label: t('detailStatus'), value: t(`statuses.${item.status}` as const) },
        { label: t('detailCategory'), value: t(`categories.${item.category}` as const) },
        { label: t('detailRecipients'), value: item.to.join(', ') },
        { label: t('detailAttempts'), value: `${item.attempts} / ${item.maxAttempts}` },
        ...(item.attachmentFilenames.length > 0
          ? [{ label: t('detailAttachments'), value: item.attachmentFilenames.join(', ') }]
          : []),
        ...(item.lastError ? [{ label: t('detailLastError'), value: item.lastError }] : []),
      ],
    });
  };

  const runConfirmedModal = async () => {
    if (!modal || modal.mode !== 'confirm') return;
    setModalBusy(true);
    try {
      await modal.run();
    } catch (err) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('actionFailedTitle'),
        description: err instanceof Error ? err.message : t('actionFailedDesc'),
      });
    } finally {
      setModalBusy(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header Banner */}
      <section className="border-0 bg-transparent p-0 shadow-none ring-0 backdrop-blur-none rounded-none lg:amanah-card-emerald lg:backdrop-blur-xl lg:border lg:ring-1 lg:ring-inset lg:ring-white/75 lg:dark:ring-white/5 lg:rounded-2xl lg:p-6 lg:shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] lg:dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
              <MailWarning className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              {t('title')}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
              {t('subtitle')}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => void loadQueue(false)}
              className="px-3 py-2 min-h-[44px] sm:min-h-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{t('refresh')}</span>
            </button>
            <button
              type="button"
              disabled={batchBusy || stats.pending + stats.retrying === 0}
              onClick={handleProcessDue}
              className="px-3.5 py-2 min-h-[44px] sm:min-h-0 rounded-xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/80 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-xs font-medium text-emerald-800 dark:text-emerald-300 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('processPending')}</span>
            </button>
            <button
              type="button"
              disabled={batchBusy || attentionCount === 0}
              onClick={confirmRetryAll}
              className="col-span-2 sm:col-span-1 px-4 py-2 min-h-[44px] sm:min-h-0 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-700/20 hover:shadow-md cursor-pointer disabled:opacity-50 transition-all duration-150 active:scale-[0.98] whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('retryAllBtn', { count: attentionCount })}</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 pt-1">
          <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl ring-1 ring-inset ring-white/70 dark:ring-white/5 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.42)] p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>{t('kpiSmtp')}</span>
              <Server className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              {smtpConfigured ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span className="text-xs sm:text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                    {t('smtpConfigured')}
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                  <span className="text-xs sm:text-sm font-semibold text-amber-700 dark:text-amber-400">
                    {t('smtpNotConfigured')}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="rounded-2xl border backdrop-blur-xl ring-1 ring-inset ring-white/70 dark:ring-white/5 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.42)] amanah-card-amber p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs font-medium text-amber-800/80 dark:text-amber-300/80">
              <span>{t('kpiPendingRetrying')}</span>
              <Clock className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
            </div>
            <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-amber-900 dark:text-amber-200">
              {stats.pending + stats.retrying}
            </div>
          </div>

          <div className="rounded-2xl border backdrop-blur-xl ring-1 ring-inset ring-white/70 dark:ring-white/5 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.42)] amanah-card-rose p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs font-medium text-rose-800/80 dark:text-rose-300/80">
              <span>{t('kpiFailed')}</span>
              <XCircle className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
            </div>
            <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-rose-900 dark:text-rose-200">
              {stats.failed}
            </div>
          </div>

          <div className="rounded-2xl border backdrop-blur-xl ring-1 ring-inset ring-white/70 dark:ring-white/5 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.42)] amanah-card-emerald p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-800/80 dark:text-emerald-300/80">
              <span>{t('kpiRecovered')}</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            </div>
            <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-900 dark:text-emerald-200">
              {stats.sent}
            </div>
          </div>
        </div>
      </section>

      {/* Queue Filter & List */}
      <section className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-nowrap md:flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/75 dark:border-slate-700/75 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'attention', label: t('tabAttention', { count: attentionCount }) },
                { id: 'failed', label: t('tabFailed', { count: stats.failed }) },
                { id: 'retrying', label: t('tabRetrying', { count: stats.retrying }) },
                { id: 'pending', label: t('tabPending', { count: stats.pending }) },
                { id: 'sent', label: t('tabSent', { count: stats.sent }) },
                { id: 'all', label: t('tabAll', { count: stats.total }) },
              ] as Array<{ id: StatusFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs ring-1 ring-emerald-500/20'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1 md:w-64">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('searchPlaceholder')}
                className="w-full pl-8 pr-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
              />
            </div>
            {stats.sent > 0 && (
              <button
                type="button"
                onClick={confirmClearSent}
                className="px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('clearSentBtn')}</span>
              </button>
            )}
          </div>
        </div>

        {loading && items.length === 0 ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={92} borderRadius={10} />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/55 dark:bg-slate-950/35 p-8 text-center space-y-2">
            <Inbox className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {statusFilter === 'attention'
                ? t('emptyAttentionTitle')
                : t('emptyFilteredTitle')}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {statusFilter === 'attention'
                ? t('emptyAttentionDesc')
                : t('emptyFilteredDesc')}
            </p>
          </div>
        ) : (
          <div className="-mx-4 sm:-mx-6 border-t border-slate-200/80 dark:border-slate-800 divide-y divide-slate-200/80 dark:divide-slate-800">
            {filteredItems.map((item) => {
              const isBusy = busyId === item.id;
              const statusBadgeClass =
                item.status === 'sent'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/70'
                  : item.status === 'failed'
                  ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/70'
                  : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/70';

              return (
                <div
                  key={item.id}
                  className="px-4 py-3.5 sm:px-6 sm:py-4 hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors flex flex-col lg:flex-row lg:items-start justify-between gap-3 sm:gap-4"
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md border text-xs font-semibold uppercase tracking-wide ${statusBadgeClass}`}
                      >
                        {t(`statuses.${item.status}` as const)}
                      </span>
                      <span className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {t(`categories.${item.category}` as const)}
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {t('attemptBadge', { attempts: item.attempts, max: item.maxAttempts })}
                      </span>
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        · {formatCountdown(item.nextAttemptAt, item.status)}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-slate-900 dark:text-white break-words">
                      {item.subject}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                      <span>
                        <strong className="font-medium text-slate-700 dark:text-slate-300">
                          {t('toLabel')}
                        </strong>{' '}
                        <span className="font-mono">{item.to.join(', ')}</span>
                      </span>
                      <span>
                        {t('queuedLabel', { date: formatDateTime(item.createdAt) })}
                      </span>
                      {item.sentAt && (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {t('sentLabel', { date: formatDateTime(item.sentAt) })}
                        </span>
                      )}
                      {item.attachmentFilenames.length > 0 && (
                        <span className="inline-flex items-center gap-1 font-mono text-xs text-teal-700 dark:text-teal-400">
                          <Paperclip className="w-3 h-3" aria-hidden="true" />
                          <span>{item.attachmentFilenames.join(', ')}</span>
                        </span>
                      )}
                    </div>

                    {item.lastError && (
                      <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/75 dark:bg-rose-950/30 px-3 py-2 text-xs font-mono text-rose-800 dark:text-rose-300 break-words">
                        {t('errorLabel', { error: item.lastError })}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => openPayloadPreview(item)}
                      className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('detailsBtn')}</span>
                    </button>
                    {item.status !== 'sent' && (
                      <button
                        type="button"
                        disabled={isBusy || batchBusy}
                        onClick={() => void handleSingleRetry(item)}
                        className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shadow-sm shadow-emerald-700/20 transition-all duration-150"
                      >
                        <RotateCcw
                          className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{isBusy ? t('retryingBtn') : t('retryNowBtn')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy || batchBusy}
                      onClick={() => confirmDeleteItem(item)}
                      className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-0 px-2.5 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-600 hover:text-white text-xs font-medium text-rose-700 dark:text-rose-400 inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('discardBtn')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ActionModal
        open={Boolean(modal)}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        confirmLabel={modal?.mode === 'confirm' ? modal.confirmLabel : t('okGotIt')}
        busy={modalBusy}
        onConfirm={modal?.mode === 'confirm' ? runConfirmedModal : undefined}
        onClose={() => {
          if (!modalBusy) setModal(null);
        }}
      />
    </div>
  );
}
