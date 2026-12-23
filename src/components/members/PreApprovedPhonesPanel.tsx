'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronDown,
  Clock,
  Loader2,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import type { PreApprovedPhoneRecord, PublicUser } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatShortDate } from '../../utils/format.ts';
import { parseMultipleBdMobiles } from '../../utils/phoneWhitelist.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import { ActionModal } from '../forms/ActionModal.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface PreApprovedPhonesPanelProps {
  user: PublicUser;
}

export function PreApprovedPhonesPanel({ user }: PreApprovedPhonesPanelProps) {
  const t = useTranslations('Admin.preApprovedPhones');
  const toast = useToast();
  const isAdmin = user.role === 'admin';

  const [phones, setPhones] = useState<PreApprovedPhoneRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [rawInput, setRawInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<PreApprovedPhoneRecord | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const loadPhones = useCallback(
    async (silent = false) => {
      if (!isAdmin) return;
      if (!silent) setLoading(true);
      try {
        const res = await api.getPreApprovedPhones();
        setPhones(res.phones || []);
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : t('loadError'));
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [isAdmin, t, toast]
  );

  useEffect(() => {
    void loadPhones(false);
    const handleSync = () => {
      void loadPhones(true);
    };
    window.addEventListener('amanah:refresh', handleSync);
    window.addEventListener('amanah:preapproved-phones-updated', handleSync);
    const unsubscribe = subscribeRealtimeEvents({
      'preapproved-phones:updated': handleSync,
    });
    return () => {
      window.removeEventListener('amanah:refresh', handleSync);
      window.removeEventListener('amanah:preapproved-phones-updated', handleSync);
      unsubscribe();
    };
  }, [loadPhones]);

  const joinedCount = useMemo(
    () => phones.filter((item) => Boolean(item.joinedUserId || item.joinedMemberName)).length,
    [phones]
  );

  const filteredPhones = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return phones;
    return phones.filter(
      (item) =>
        item.phone.toLowerCase().includes(q) ||
        (item.label || '').toLowerCase().includes(q) ||
        (item.addedByName || '').toLowerCase().includes(q) ||
        (item.joinedMemberName || '').toLowerCase().includes(q) ||
        (item.joinedMemberCode || '').toLowerCase().includes(q)
    );
  }, [phones, searchQuery]);

  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const parsed = parseMultipleBdMobiles(rawInput);
    if (parsed.valid.length === 0) {
      setFormError(t('invalidInputError'));
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.addPreApprovedPhones({
        phones: rawInput,
        label: labelInput.trim() || undefined,
      });
      setPhones(res.phones || []);
      if (res.added.length > 0) {
        toast.success(t('addedSuccessToast', { count: res.added.length }));
        setRawInput('');
        setLabelInput('');
        window.dispatchEvent(new CustomEvent('amanah:preapproved-phones-updated'));
      }
      if (res.duplicates.length > 0) {
        toast.info(t('duplicatesToast', { phones: res.duplicates.join(', ') }));
      }
      if (res.invalid.length > 0) {
        toast.error(t('invalidSkippedToast', { phones: res.invalid.join(', ') }));
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('actionError'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmRemove() {
    if (!confirmTarget) return;
    setModalBusy(true);
    setRemovingId(confirmTarget.id);
    try {
      const res = await api.removePreApprovedPhone(confirmTarget.id);
      setPhones(res.phones || []);
      toast.success(t('removedToast', { phone: confirmTarget.phone }));
      setConfirmTarget(null);
      window.dispatchEvent(new CustomEvent('amanah:preapproved-phones-updated'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('actionError'));
    } finally {
      setModalBusy(false);
      setRemovingId(null);
    }
  }

  if (!isAdmin) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className="amanah-card-emerald backdrop-blur-xl border border-emerald-200/85 dark:border-emerald-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
    >
      {/* Header Row (Always visible, acts as expand/collapse summary bar) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-controls="pre-approved-phones-body"
          aria-label={t('toggleAria')}
          className="text-left flex-1 min-w-0 group cursor-pointer focus:outline-none rounded-xl"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('eyebrow')}</span>
          </div>
          <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white mt-1 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
            {t('heading', { count: phones.length })}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed mt-0.5">
            {t('subtitle')}
          </p>
          {phones.length > 0 && (
            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
              {t('summaryJoinedAvailable', {
                joined: joinedCount,
                available: Math.max(0, phones.length - joinedCount),
              })}
            </p>
          )}
        </button>

        <div className="flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-controls="pre-approved-phones-body"
            className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-950/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <span>{expanded ? t('collapseBtn') : t('expandBtn')}</span>
            <ChevronDown
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${
                expanded ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id="pre-approved-phones-body"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="pt-5 space-y-5">
              {/* Search & Refresh Toolbar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
                <div className="relative flex-1 sm:flex-none">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t('searchPlaceholder')}
                    aria-label={t('searchAria')}
                    className="w-full sm:w-56 min-h-[42px] sm:min-h-0 pl-8 pr-3 py-2 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadPhones()}
                  className="min-h-[42px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-950/80 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{t('refreshBtn')}</span>
                </button>
              </div>

      {/* Add Pre-Approved Numbers Form */}
      <form
        onSubmit={handleAddSubmit}
        className="p-3.5 sm:p-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/25 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-6">
            <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {t('inputLabel')} <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder={t('inputPlaceholder')}
              className="w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
            />
          </div>

          <div className="md:col-span-4">
            <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {t('labelInput')}
            </label>
            <input
              type="text"
              maxLength={80}
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder={t('labelPlaceholder')}
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-900/15 whitespace-nowrap cursor-pointer transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{submitting ? t('addingBtn') : t('addBtn')}</span>
            </button>
          </div>
        </div>

        {formError && (
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{formError}</p>
        )}
      </form>

      {/* Listed Numbers Table / Grid */}
      {loading ? (
        <div className="-mx-4 sm:-mx-6 border-t border-slate-100 dark:border-slate-800 px-4 sm:px-6 pt-4 space-y-2.5">
          {[1, 2, 3].map((row) => (
            <Skeleton key={row} height={36} borderRadius={10} />
          ))}
        </div>
      ) : phones.length === 0 ? (
        <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-1">
          <p className="text-sm font-medium text-slate-900 dark:text-white">{t('emptyTitle')}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('emptyDesc')}</p>
        </div>
      ) : filteredPhones.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          {t('noMatch')}
        </div>
      ) : (
        <div className="-mx-4 sm:-mx-6 border-t border-slate-100 dark:border-slate-800">
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredPhones.map((entry) => {
              const hasJoined = Boolean(entry.joinedUserId || entry.joinedMemberName);
              return (
                <div
                  key={entry.id}
                  className="px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs sm:text-[13px] hover:bg-slate-50/80 dark:hover:bg-slate-900/50 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                      <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-sm text-slate-900 dark:text-white tabular-nums">
                        <Phone
                          className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{entry.phone}</span>
                      </span>
                      <span className="text-slate-600 dark:text-slate-300 font-medium truncate">
                        {entry.label || t('defaultTag')}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {entry.addedByName} · {formatShortDate(entry.addedAt)}
                      </span>
                    </div>

                    {hasJoined ? (
                      <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200/80 dark:border-emerald-800/70 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                        <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {t('joinedByMember', {
                            name: entry.joinedMemberName || t('unknownMember'),
                            code: entry.joinedMemberCode || '—',
                          })}
                        </span>
                        {entry.joinedAt && (
                          <span className="text-emerald-700/80 dark:text-emerald-400/80 font-mono tabular-nums">
                            · {formatShortDate(entry.joinedAt)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700/70 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{t('availableStatus')}</span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={removingId === entry.id}
                    onClick={() => setConfirmTarget(entry)}
                    className="self-end sm:self-auto px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{removingId === entry.id ? t('removingBtn') : t('removeBtn')}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ActionModal
        open={confirmTarget !== null}
        mode="confirm"
        tone="red"
        title={t('removeConfirmTitle')}
        description={t('removeConfirmDesc', { phone: confirmTarget?.phone || '' })}
        confirmLabel={t('removeConfirmBtn')}
        busy={modalBusy}
        onConfirm={handleConfirmRemove}
        onClose={() => {
          if (!modalBusy) setConfirmTarget(null);
        }}
      />
    </motion.section>
  );
}
