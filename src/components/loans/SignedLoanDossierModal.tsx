'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Code2,
  Download,
  FileJson,
  FileText,
  Landmark,
  Printer,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import type { QardHasanRequest, SignedQardHasanApplicationDocument } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatDateOnly, formatDateTime, formatMoney } from '../../utils/format.ts';
import {
  buildQardHasanSignedDossierPdf,
  downloadQardHasanSignedDossierPdf,
  downloadQardHasanSignedJson,
} from '../../utils/loanDossierPdf.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { QardHasanApplicationPaperPreview } from './LoanApplicationPaperPreview.tsx';

interface SignedQardHasanDossierModalProps {
  open: boolean;
  onClose: () => void;
  qardHasan: QardHasanRequest | null;
  fundName?: string;
}

export function SignedQardHasanDossierModal({
  open,
  onClose,
  qardHasan,
  fundName,
}: SignedQardHasanDossierModalProps) {
  const t = useTranslations('QardHasans.dossier');
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<'pdf' | 'preview' | 'json'>('pdf');
  const [pdfMode, setPdfMode] = useState<'paper' | 'raw'>('paper');
  const [fetchedDoc, setFetchedDoc] = useState<SignedQardHasanApplicationDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfPreparing, setPdfPreparing] = useState(false);
  const [pdfPageCount, setPdfPageCount] = useState<number>(1);
  const pdfIframeRef = useRef<HTMLIFrameElement | null>(null);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('SignedQardHasanDossierModal');
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open || !qardHasan) {
      setFetchedDoc(null);
      setLoading(false);
      return;
    }
    setTab('pdf');
    setPdfMode('paper');
    if (qardHasan.signedApplicationJson) {
      setFetchedDoc(qardHasan.signedApplicationJson);
      setLoading(false);
      return;
    }
    setFetchedDoc(null);
    let cancelled = false;
    setLoading(true);
    api
      .getSignedQardHasanDocument(qardHasan.id)
      .then((res) => {
        if (!cancelled) setFetchedDoc(res.document);
      })
      .catch(() => {
        if (!cancelled) setFetchedDoc(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, qardHasan]);

  const rawDocData = fetchedDoc || qardHasan?.signedApplicationJson || null;
  const normalizedDocData = useMemo<SignedQardHasanApplicationDocument | null>(() => {
    if (!rawDocData) return null;
    const round = rawDocData.shuraReviewRound || qardHasan?.shuraReviewRound || 1;
    const requiredSigs = Math.max(5, rawDocData.shuraRequiredSignatures || 5);
    return {
      ...rawDocData,
      fundName: rawDocData.fundName || fundName,
      shuraReviewRound: round,
      shuraRequiredSignatures: requiredSigs,
      shuraAssignedMembers:
        rawDocData.shuraAssignedMembers && rawDocData.shuraAssignedMembers.length > 0
          ? rawDocData.shuraAssignedMembers
          : qardHasan?.shuraAssignedMembers,
      shuraReviews:
        rawDocData.shuraReviews && rawDocData.shuraReviews.length > 0
          ? rawDocData.shuraReviews
          : qardHasan?.shuraReviews || [],
      shuraDeclineSummary: rawDocData.shuraDeclineSummary || qardHasan?.shuraDeclineSummary,
      installments:
        rawDocData.installments && rawDocData.installments.length > 0
          ? rawDocData.installments
          : qardHasan?.installments,
    };
  }, [rawDocData, qardHasan, fundName]);

  useEffect(() => {
    if (!open || !normalizedDocData) {
      setPdfBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setPdfPreparing(false);
      return;
    }

    let cancelled = false;
    let activeUrl: string | null = null;
    setPdfPreparing(true);

    void buildQardHasanSignedDossierPdf({
      qardHasan,
      docData: normalizedDocData,
      fundName,
    })
      .then(({ pdf, totalPages }) => {
        if (cancelled) return;
        const blob = pdf.output('blob');
        activeUrl = URL.createObjectURL(blob);
        setPdfPageCount(totalPages);
        setPdfBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return activeUrl;
        });
      })
      .catch(() => {
        if (!cancelled) {
          setPdfBlobUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setPdfPreparing(false);
      });

    return () => {
      cancelled = true;
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [open, normalizedDocData, qardHasan, fundName]);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onClose]);

  if (!mounted || !qardHasan) return null;

  const docData = normalizedDocData;
  const ccy = docData?.request.currency || 'BDT';
  const activeRound = docData?.shuraReviewRound || qardHasan.shuraReviewRound || 1;
  const roundReviews = (docData?.shuraReviews || []).filter(
    (r) => (r.round || 1) === activeRound
  );
  const roundApprovals = roundReviews.filter((r) => r.decision === 'approve').length;
  const requiredSigs = Math.max(5, docData?.shuraRequiredSignatures || 5);

  const handleDownloadPdf = async () => {
    if (!docData) return;
    setDownloadingPdf(true);
    try {
      await downloadQardHasanSignedDossierPdf({ qardHasan, docData, fundName });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintPdf = () => {
    if (pdfMode === 'raw' && pdfIframeRef.current?.contentWindow) {
      try {
        pdfIframeRef.current.contentWindow.focus();
        pdfIframeRef.current.contentWindow.print();
        return;
      } catch {
        // Fallback to window.print below
      }
    }
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[75] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:pt-[max(1rem,env(safe-area-inset-top))] sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] overflow-y-auto print:static print:bg-white print:p-0"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="signed-dossier-title"
            className="w-full max-w-4xl bg-white dark:bg-[#041A24] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-auto print:border-0 print:shadow-none print:max-w-none"
          >
            {/* Header */}
            <div className="bg-[#021923] px-5 py-4 flex items-start justify-between gap-3 border-b border-slate-800 print:hidden">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('kicker')}</span>
                </div>
                <h2
                  id="signed-dossier-title"
                  className="text-white font-semibold text-base sm:text-lg mt-0.5 truncate"
                >
                  {docData?.applicationId || qardHasan.applicationId || qardHasan.id} · {qardHasan.borrowerName}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('close')}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer min-h-[44px] min-w-[44px] inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Action & Tab Strip */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 dark:bg-[#02141C] border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <div className="inline-flex flex-wrap rounded-xl bg-slate-200/75 dark:bg-slate-900 p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setTab('pdf')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    tab === 'pdf'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>{t('pdfTab')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('preview')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    tab === 'preview'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('previewTab')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('json')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    tab === 'json'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('jsonTab')}</span>
                </button>
              </div>

              {docData && (
                <div className="flex flex-wrap items-center gap-2">
                  {tab === 'pdf' && (
                    <button
                      type="button"
                      onClick={handlePrintPdf}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                      <span>{t('printPdf')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => downloadQardHasanSignedJson(qardHasan, docData)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileJson className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <span>{t('downloadJson')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadPdf()}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{downloadingPdf ? t('preparingPdf') : t('downloadPdf')}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Body */}
            <div className="p-3 sm:p-5 max-h-[75vh] overflow-y-auto space-y-4 bg-slate-100/70 dark:bg-slate-950/60 print:max-h-none print:overflow-visible print:bg-white print:p-0">
              {loading && (
                <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('loading')}
                </div>
              )}

              {!loading && !docData && (
                <div className="py-12 text-center text-sm text-rose-600 dark:text-rose-400">
                  {t('unavailable')}
                </div>
              )}

              {!loading && docData && tab === 'pdf' && (
                <div className="space-y-3">
                  {/* PDF View Mode Switcher */}
                  <div className="mx-auto max-w-[794px] flex flex-wrap items-center justify-between gap-2 px-1 print:hidden">
                    <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                      <button
                        type="button"
                        onClick={() => setPdfMode('paper')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                          pdfMode === 'paper'
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {t('officialFormMode')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPdfMode('raw')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                          pdfMode === 'raw'
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {t('rawPdfMode')}
                      </button>
                    </div>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      A4 · {pdfPageCount} {pdfPageCount === 1 ? 'page' : 'pages'}
                    </span>
                  </div>

                  {pdfMode === 'paper' ? (
                    <QardHasanApplicationPaperPreview
                      docData={docData}
                      qardHasan={qardHasan}
                      fundName={fundName}
                    />
                  ) : (
                    <div className="mx-auto max-w-[794px]">
                      {pdfPreparing && !pdfBlobUrl ? (
                        <div className="py-16 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-xs text-slate-500 dark:text-slate-400">
                          {t('preparingViewer')}
                        </div>
                      ) : pdfBlobUrl ? (
                        <iframe
                          ref={pdfIframeRef}
                          src={pdfBlobUrl}
                          title={`${docData.applicationId || qardHasan.id} Official PDF`}
                          className="w-full h-[64vh] rounded-xl border border-slate-300 dark:border-slate-700 bg-white shadow-sm"
                        />
                      ) : (
                        <div className="space-y-3">
                          <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                            <span>{t('viewerFallback')}</span>
                            <button
                              type="button"
                              onClick={() => void handleDownloadPdf()}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-medium cursor-pointer"
                            >
                              {t('downloadPdf')}
                            </button>
                          </div>
                          <QardHasanApplicationPaperPreview
                            docData={docData}
                            qardHasan={qardHasan}
                            fundName={fundName}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!loading && docData && tab === 'json' && (
                <div className="space-y-2 bg-white dark:bg-[#041A24] p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('shaLabel')}: <span className="font-mono break-all">{docData.documentSha256}</span>
                  </p>
                  <pre className="p-4 rounded-xl bg-slate-950 text-emerald-200 text-xs font-mono overflow-x-auto leading-relaxed border border-slate-800">
                    {JSON.stringify(docData, null, 2)}
                  </pre>
                </div>
              )}

              {!loading && docData && tab === 'preview' && (
                <div className="space-y-4">
                  {/* Decline Alert Banner if Shura declined */}
                  {(docData.status === 'shura_declined' || docData.shuraDeclineSummary) &&
                    docData.shuraDeclineSummary && (
                      <div className="p-4 rounded-xl border border-rose-300 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 space-y-1">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                          <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{t('declinedBannerTitle')}</span>
                        </div>
                        <p className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
                          <strong>Shura Committee (Confidential):</strong> “
                          {docData.shuraDeclineSummary.reason}”
                        </p>
                      </div>
                    )}

                  {/* Application & Eligibility Snapshot */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{t('appIdLabel')}</div>
                      <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                        {docData.applicationId}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {docData.applicant.name} ({docData.applicant.memberCode})
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{t('amountSchedule')}</div>
                      <div className="text-sm font-mono font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                        {formatMoney(docData.request.amount, ccy)}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {docData.request.installmentMonths} mo × {formatMoney(docData.request.monthlyInstallment, ccy)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{t('firstDueLabel')}</div>
                      <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                        {docData.request.firstInstallmentDueDate
                          ? formatDateOnly(docData.request.firstInstallmentDueDate)
                          : '—'}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {t('capSummary', {
                          cap: formatMoney(docData.eligibilitySnapshot.effectiveMaxQardHasanAmount, ccy),
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Applicant Signature */}
                  <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-emerald-950/20">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 uppercase tracking-wider">
                        {t('applicantSigTitle')}
                      </span>
                      <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                        {docData.applicantSignature.authMethod.toUpperCase()} · {formatDateTime(docData.applicantSignature.signedAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {docData.applicantSignature.statement}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        SHA-256: {docData.applicantSignature.signatureHash.slice(0, 22)}...
                      </span>
                      {docData.applicantSignature.signatureImageUrl && (
                        <img
                          src={docData.applicantSignature.signatureImageUrl}
                          alt={docData.applicant.name}
                          className="h-9 max-w-[140px] object-contain rounded border border-slate-200 dark:border-slate-700 bg-white px-2"
                        />
                      )}
                    </div>
                  </div>

                  {/* Shura Committee Signatures */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40">
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                        {t('shuraSigTitle')}
                      </span>
                      <span className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                        {roundApprovals} / {requiredSigs}
                      </span>
                    </div>
                    {roundReviews.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">{t('shuraPending')}</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {roundReviews.map((rev, idx) => (
                          <div
                            key={`${rev.memberId}-${rev.round}-${idx}`}
                            className={`p-3 rounded-xl border text-xs ${
                              rev.decision === 'approve'
                                ? 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/15'
                                : 'border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white truncate">
                                {rev.memberName} ({rev.memberCode})
                              </span>
                              {rev.decision === 'approve' ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              ) : (
                                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {rev.reviewedAt ? `${formatDateTime(rev.reviewedAt)} · ` : ''}R{rev.round}
                            </div>
                            {rev.reason && (
                              <p className="text-xs text-rose-700 dark:text-rose-300 mt-1">
                                “{rev.reason}”
                              </p>
                            )}
                            <div className="text-xs font-mono text-slate-400 mt-1 truncate">
                              {rev.signatureHash === 'sealed' ? 'SEALED' : rev.signatureHash}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Accounts Committee Disbursement */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40">
                    <div className="flex items-center gap-2 mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                      <Landmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>{t('accountsSigTitle')}</span>
                    </div>
                    {!docData.accountsDisbursement ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">{t('accountsPending')}</p>
                    ) : (
                      <div className="text-xs text-slate-700 dark:text-slate-300 space-y-1">
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            {t('disbursedBy')}: <strong>{docData.accountsDisbursement.disbursedByName}</strong>
                          </span>
                          <span className="font-mono">
                            {docData.accountsDisbursement.channel.toUpperCase()} · {docData.accountsDisbursement.provider}
                          </span>
                        </div>
                        <div className="flex flex-wrap justify-between gap-2 text-slate-500 dark:text-slate-400">
                          <span>TrxID: <span className="font-mono text-slate-800 dark:text-slate-200">{docData.accountsDisbursement.transactionNumber}</span></span>
                          <span>{formatDateTime(docData.accountsDisbursement.disbursedAt)}</span>
                        </div>
                        <div className="text-xs font-mono text-slate-400 truncate">
                          {docData.accountsDisbursement.signatureHash}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 break-all">
                    {t('shaLabel')}: {docData.documentSha256}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
