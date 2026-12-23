'use client';

import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Landmark, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type {
  InstallmentItem,
  QardHasanRequest,
  SignedQardHasanApplicationDocument,
} from '../../types/cooperative.ts';
import { generateAgreementQrDataUrl } from '../../utils/agreementQr.ts';
import { formatDateOnly, formatDateTime, formatMoney } from '../../utils/format.ts';
import {
  buildOfficialShuraSeatRows,
  isShuraMatrixConfidential,
} from '../../utils/loanDossierPdf.ts';
import { AmanahLogo } from '../layout/AmanahLogo.tsx';

export interface QardHasanApplicationPaperPreviewProps {
  docData: SignedQardHasanApplicationDocument;
  qardHasan?: QardHasanRequest | null;
  fundName?: string;
}

function SectionBar({ num, title }: { num: string; title: string }) {
  return (
    <div className="flex items-center gap-2 rounded border border-emerald-200 bg-gradient-to-r from-emerald-50 to-emerald-50/40 px-2.5 py-1.5">
      <span className="h-3.5 w-1 rounded-xs bg-emerald-600 shrink-0" aria-hidden="true" />
      <span className="text-[11px] sm:text-xs font-bold tracking-wide text-emerald-900 uppercase">
        {num}. {title}
      </span>
    </div>
  );
}

function PaperCell({
  label,
  value,
  mono = false,
  tone = 'default',
  className = '',
}: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: 'default' | 'emerald' | 'rose' | 'slate';
  className?: string;
}) {
  const valueClass =
    tone === 'emerald'
      ? 'text-emerald-800'
      : tone === 'rose'
        ? 'text-rose-800'
        : tone === 'slate'
          ? 'text-slate-600'
          : 'text-slate-900';

  return (
    <div className={`border border-slate-200 bg-white px-2.5 py-2 ${className}`}>
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div
        className={`mt-0.5 text-[12.5px] sm:text-[13px] font-semibold break-words leading-snug ${valueClass} ${
          mono ? 'font-mono tabular-nums' : ''
        }`}
      >
        {value || '—'}
      </div>
    </div>
  );
}

function formatOfficialStatus(
  status: QardHasanRequest['status'],
  approveCount: number,
  requiredSigs: number
): string {
  switch (status) {
    case 'shura_declined':
      return 'DECLINED BY SHURA';
    case 'pending_shura_review':
      return `SHURA REVIEW (${approveCount}/${requiredSigs})`;
    case 'pending_accounts_decision':
      return 'SHURA CLEARED (5/5) · ACCOUNTS';
    case 'approved_pending_disbursement':
      return 'SHURA CLEARED (5/5) · PAYOUT';
    case 'deferred_next_month':
      return 'DEFERRED TO NEXT MONTH';
    case 'active':
      return 'DISBURSED & ACTIVE';
    case 'repaid':
      return 'FULLY REPAID';
    case 'rejected':
      return 'WITHDRAWN / REJECTED';
    default:
      return status.replace(/_/g, ' ').toUpperCase();
  }
}

export function QardHasanApplicationPaperPreview({
  docData,
  qardHasan,
  fundName: fundNameProp,
}: QardHasanApplicationPaperPreviewProps) {
  const fundName = docData.fundName || fundNameProp || 'Jiran Housing Fund';
  const ccy = docData.request.currency || 'BDT';
  const round = docData.shuraReviewRound || qardHasan?.shuraReviewRound || 1;
  const requiredSigs = Math.max(5, docData.shuraRequiredSignatures || 5);
  const approveCount = useMemo(
    () =>
      new Set(
        (docData.shuraReviews || [])
          .filter((r) => r.decision === 'approve' && (r.round || 1) === round)
          .map((r) => r.memberId)
      ).size,
    [docData.shuraReviews, round]
  );

  const isDeclined =
    docData.status === 'shura_declined' || Boolean(docData.shuraDeclineSummary);
  const isShuraCleared =
    !isDeclined &&
    approveCount >= requiredSigs &&
    (docData.status === 'approved_pending_disbursement' ||
      docData.status === 'pending_accounts_decision' ||
      docData.status === 'deferred_next_month' ||
      docData.status === 'active' ||
      docData.status === 'repaid');

  const isConfidentialBallot = useMemo(
    () => isShuraMatrixConfidential(docData, qardHasan),
    [docData, qardHasan]
  );

  const roundReviews = useMemo(() => {
    const allReviews =
      docData.shuraReviews && docData.shuraReviews.length > 0
        ? docData.shuraReviews
        : qardHasan?.shuraReviews || [];
    return allReviews.filter((r) => (r.round || 1) === round);
  }, [docData.shuraReviews, qardHasan?.shuraReviews, round]);

  const totalVotesCast = useMemo(
    () => Math.min(requiredSigs, new Set(roundReviews.map((r) => r.memberId)).size),
    [requiredSigs, roundReviews]
  );

  const hasSelfVote = useMemo(
    () => roundReviews.some((r) => r.isSelf),
    [roundReviews]
  );

  const declineReason =
    docData.shuraDeclineSummary?.reason ||
    qardHasan?.shuraDeclineSummary?.reason ||
    roundReviews.find((r) => r.decision === 'decline' && r.reason)?.reason;

  const seatRows = useMemo(
    () => (isConfidentialBallot ? [] : buildOfficialShuraSeatRows(docData, qardHasan)),
    [docData, isConfidentialBallot, qardHasan]
  );

  const installmentsList: Array<
    Pick<InstallmentItem, 'installmentNumber' | 'dueDate' | 'amount' | 'paidAmount' | 'status'>
  > =
    qardHasan?.installments && qardHasan.installments.length > 0
      ? qardHasan.installments
      : docData.installments || [];

  const firstDueDayMatch = /^\d{4}-\d{2}-(\d{2})/.exec(installmentsList[0]?.dueDate || '');
  const dueDay = firstDueDayMatch ? Math.min(31, Math.max(1, Number(firstDueDayMatch[1]))) : 10;

  const qrPayload = useMemo(
    () =>
      `AMANAH-QARD-HASAN|APP:${docData.applicationId}|QARD_HASAN:${docData.qardHasanId}|SHA256:${docData.documentSha256}`,
    [docData.applicationId, docData.qardHasanId, docData.documentSha256]
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void generateAgreementQrDataUrl(qrPayload, 200).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [qrPayload]);

  const sig = docData.applicantSignature;
  const signatureImg = sig.signatureImageUrl || docData.applicant.signatureUrl;
  const officialStatusLabel = formatOfficialStatus(docData.status, approveCount, requiredSigs);

  return (
    <div className="mx-auto w-full max-w-[794px] rounded-lg border border-slate-300 bg-white text-slate-900 shadow-md overflow-hidden text-left print:shadow-none print:border-slate-400">
      {/* Top Emerald Institutional Strip */}
      <div className="h-1.5 w-full bg-emerald-600" aria-hidden="true" />

      <div className="p-4 sm:p-6 space-y-4">
        {/* Institutional Header & Reference Card */}
        <div className="flex flex-col md:flex-row md:items-stretch justify-between gap-3 pb-3 border-b border-slate-300">
          <div className="flex items-start gap-3 min-w-0">
            <AmanahLogo size="md" variant="mark" decorative className="mt-0.5 shrink-0" />
            <div className="space-y-0.5 min-w-0">
              <div className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                {fundName}
              </div>
              <div className="text-[11px] sm:text-xs font-bold tracking-wide text-emerald-800 uppercase">
                OFFICIAL QARD HASAN APPLICATION &amp; SHURA CLEARANCE FORM
              </div>
              <div className="text-[11px] text-slate-600">
                Shariah-Compliant · 0% Interest · 5-of-5 Shura Signatures Required · 1 Decline Declines Application
              </div>
            </div>
          </div>

          <div className="shrink-0 w-full md:w-72 rounded border border-slate-300 bg-slate-50 px-3 py-2 text-[11px] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">App Ref:</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {docData.applicationId || docData.qardHasanId}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Qard Hasan ID:</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {docData.qardHasanId}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Status:</span>
              <span
                className={`font-mono font-bold text-right ${
                  isDeclined
                    ? 'text-rose-700'
                    : isShuraCleared
                      ? 'text-emerald-800'
                      : 'text-amber-800'
                }`}
              >
                {officialStatusLabel}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Applied:</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {formatDateOnly(docData.request.requestedAt)}
              </span>
            </div>
          </div>
        </div>

        {/* Governance Verdict Banner */}
        {isDeclined && docData.shuraDeclineSummary ? (
          <div className="rounded border border-rose-300 bg-rose-50 px-3.5 py-2.5 space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-rose-800">
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                APPLICATION DECLINED BY SHURA COMMITTEE (ROUND {docData.shuraDeclineSummary.round}) — HALTED BEFORE ACCOUNTS COMMITTEE
              </span>
            </div>
            <p className="text-xs text-rose-900 leading-relaxed">
              Declined by <strong>Shura Committee (Confidential)</strong> on{' '}
              <span className="font-mono">
                {formatDateTime(docData.shuraDeclineSummary.declinedAt)}
              </span>{' '}
              — Reason: “{docData.shuraDeclineSummary.reason}”
            </p>
          </div>
        ) : isShuraCleared ? (
          <div className="rounded border border-emerald-300 bg-emerald-50 px-3.5 py-2 flex items-center gap-2 text-xs font-bold text-emerald-900">
            <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>
              SHURA CLEARANCE GRANTED ({approveCount}/{requiredSigs} SIGNATURES VERIFIED) — FORWARDED TO ACCOUNTS COMMITTEE
            </span>
          </div>
        ) : (
          <div className="rounded border border-amber-300 bg-amber-50 px-3.5 py-2 flex items-center gap-2 text-xs font-bold text-amber-900">
            <Clock className="w-4 h-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              PENDING SHURA VERIFICATION ({approveCount}/{requiredSigs} SIGNED) — REQUIRES ALL 5 OF 5 SIGNATURES; 1 DECLINE DECLINES APPLICATION
            </span>
          </div>
        )}

        {/* SECTION 01: APPLICANT & PAYOUT DETAILS */}
        <div className="space-y-2">
          <SectionBar num="01" title="APPLICANT & PAYOUT DETAILS" />
          <div className="rounded border border-slate-300 overflow-hidden">
            <div className="grid grid-cols-1 sm:grid-cols-3">
              <PaperCell label="Applicant Full Name" value={docData.applicant.name} />
              <PaperCell label="Member Code" value={docData.applicant.memberCode} mono />
              <PaperCell
                label="Occupation / District"
                value={
                  [docData.applicant.occupation, docData.applicant.district]
                    .filter(Boolean)
                    .join(' · ') || 'Verified Cooperative Member'
                }
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3">
              <PaperCell label="Registered Email" value={docData.applicant.email || '—'} />
              <PaperCell label="Mobile Number" value={docData.applicant.mobile || '—'} mono />
              <PaperCell
                label="Priority / Urgency"
                value={(docData.request.urgencyLevel || 'normal').toUpperCase()}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3">
              <PaperCell label="Stated Loan Purpose" value={docData.request.purpose} />
              <PaperCell
                label="Payout Channel & Provider"
                value={`${(docData.request.channel || 'bank').toUpperCase()} · ${docData.request.provider || '—'}`}
              />
              <PaperCell
                label="Payout Account (Masked)"
                value={docData.request.disbursementAccountMasked || 'Encrypted Vault'}
                mono
              />
            </div>
            {docData.request.emergencyContext &&
              docData.request.emergencyContext.trim() !== docData.request.purpose.trim() && (
                <PaperCell
                  label="Supporting Context / Revision Notes"
                  value={docData.request.emergencyContext}
                />
              )}
          </div>
        </div>

        {/* SECTION 02: QARD HASAN TERMS & ELIGIBILITY VERIFICATION */}
        <div className="space-y-2">
          <SectionBar num="02" title="QARD HASAN TERMS & ELIGIBILITY VERIFICATION" />
          <div className="rounded border border-slate-300 overflow-hidden">
            <div className="grid grid-cols-1 sm:grid-cols-3">
              <PaperCell
                label="Requested Principal"
                value={formatMoney(docData.request.amount, ccy)}
                mono
                tone="emerald"
              />
              <PaperCell
                label="Repayment Plan (0% Fee)"
                value={`${docData.request.installmentMonths} mo × ${formatMoney(docData.request.monthlyInstallment, ccy)}`}
                mono
              />
              <PaperCell
                label="1st Installment Due"
                value={
                  docData.request.firstInstallmentDueDate
                    ? formatDateOnly(docData.request.firstInstallmentDueDate)
                    : '10th of next month'
                }
                mono
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3">
              <PaperCell
                label="Applicant Own Savings"
                value={formatMoney(docData.eligibilitySnapshot.memberTotalSavings, ccy)}
                mono
              />
              <PaperCell
                label="Approved Borrowing Limit"
                value={formatMoney(docData.eligibilitySnapshot.effectiveMaxQardHasanAmount, ccy)}
                mono
              />
              <PaperCell
                label="Cooperative Cap Rule"
                value={`${docData.eligibilitySnapshot.capRule} · ${docData.eligibilitySnapshot.eligible ? 'ELIGIBLE' : 'INELIGIBLE'}`}
              />
            </div>
          </div>
        </div>

        {/* SECTION 03: APPLICANT DIGITAL DECLARATION & SIGNATURE */}
        <div className="space-y-2">
          <SectionBar num="03" title="APPLICANT DIGITAL DECLARATION & SIGNATURE" />
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
            <div className="md:col-span-8 rounded border border-slate-300 bg-slate-50 p-3 flex flex-col justify-between gap-2">
              <p className="text-xs text-slate-800 leading-relaxed">{sig.statement}</p>
              <div className="space-y-0.5 text-[11px] font-mono text-slate-600 pt-1 border-t border-slate-200">
                <div>
                  Auth: {sig.authMethod.toUpperCase()} · Signed: {formatDateTime(sig.signedAt)}
                </div>
                <div className="break-all">Signature SHA-256: {sig.signatureHash}</div>
              </div>
            </div>

            <div className="md:col-span-4 rounded border border-emerald-300 bg-white p-3 flex flex-col items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-900">
                APPLICANT SIGNATURE
              </span>
              <div className="h-14 w-full rounded border border-slate-200 bg-slate-50/70 flex items-center justify-center px-2 overflow-hidden">
                {signatureImg ? (
                  <img
                    src={signatureImg}
                    alt={`${docData.applicant.name} signature`}
                    referrerPolicy="no-referrer"
                    className="max-h-12 max-w-full object-contain"
                  />
                ) : (
                  <div className="text-center">
                    <div className="text-[11px] font-bold text-emerald-700 tracking-wide">
                      DIGITALLY SIGNED
                    </div>
                    <div className="text-[10px] font-mono text-slate-600">
                      {sig.signedByCode}
                    </div>
                  </div>
                )}
              </div>
              <span className="text-[11px] text-slate-600 truncate max-w-full">
                {docData.applicant.name}
              </span>
            </div>
          </div>
        </div>

        {/* SECTION 04: SHURA COMMITTEE VERIFICATION */}
        <div className="space-y-2">
          <SectionBar
            num="04"
            title={
              isConfidentialBallot
                ? isDeclined
                  ? `SHURA COMMITTEE VERIFICATION (ROUND ${round} · CONFIDENTIAL BALLOT)`
                  : `SHURA COMMITTEE VERIFICATION (ROUND ${round} · ${approveCount}/${requiredSigs} SIGNED)`
                : `SHURA COMMITTEE 5-OF-5 SIGNATURES MATRIX (ROUND ${round} · ${approveCount}/${requiredSigs} SIGNED)`
            }
          />
          {isConfidentialBallot ? (
            isDeclined ? (
              <div className="rounded border border-rose-200 bg-rose-50/70 px-4 py-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-rose-800">
                    <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Declined — Confidential Objection Recorded</span>
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-700 tabular-nums">
                    Votes: {totalVotesCast} / {requiredSigs}
                  </span>
                </div>
                {declineReason && (
                  <p className="text-xs text-rose-900">
                    Reason: “{declineReason}”
                  </p>
                )}
                <p className="text-[11px] text-slate-600">
                  Voter identities, seat numbers, and voting order remain permanently sealed.
                </p>
              </div>
            ) : (
              <div className="rounded border border-slate-300 bg-slate-50/70 px-4 py-3.5 space-y-2.5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Signed Progress
                    </div>
                    <div className="text-lg font-bold text-emerald-800 tabular-nums leading-tight">
                      {approveCount} / {requiredSigs} signed
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Remaining
                    </div>
                    <div className="text-sm font-semibold text-slate-700 tabular-nums">
                      {Math.max(0, requiredSigs - approveCount)}
                    </div>
                  </div>
                </div>
                <div
                  className="grid gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${requiredSigs}, minmax(0, 1fr))` }}
                  role="progressbar"
                  aria-valuenow={approveCount}
                  aria-valuemin={0}
                  aria-valuemax={requiredSigs}
                  aria-label={`${approveCount} of ${requiredSigs} Shura signatures recorded`}
                >
                  {Array.from({ length: requiredSigs }).map((_, idx) => (
                    <span
                      key={`shura-progress-seg-${idx}`}
                      className={`h-2 rounded-sm border ${
                        idx < approveCount
                          ? 'bg-emerald-600 border-emerald-600'
                          : 'bg-slate-200 border-slate-300'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>
                    Individual Shura member identities, seat order, and timestamps remain sealed until unanimous {requiredSigs}-of-{requiredSigs} approval.
                  </span>
                  {hasSelfVote && (
                    <span className="font-medium text-emerald-800">
                      Your confidential vote is recorded.
                    </span>
                  )}
                </div>
              </div>
            )
          ) : (
            <div className="overflow-x-auto rounded border border-slate-300">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="py-2 px-2.5 border-r border-slate-200 w-14">Seat</th>
                    <th className="py-2 px-2.5 border-r border-slate-200">Shura Member</th>
                    <th className="py-2 px-2.5 border-r border-slate-200 w-28">Decision</th>
                    <th className="py-2 px-2.5 border-r border-slate-200">Timestamp &amp; Remark</th>
                    <th className="py-2 px-2.5 w-36">Signature Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {seatRows.map((row) => {
                    const rowBg =
                      row.status === 'decline'
                        ? 'bg-rose-50/80'
                        : row.status === 'approve'
                          ? 'bg-emerald-50/55'
                          : 'bg-white';
                    const statusLabel =
                      row.status === 'approve'
                        ? 'SIGNED'
                        : row.status === 'decline'
                          ? 'DECLINED'
                          : row.status === 'vacant'
                            ? 'VACANT'
                            : 'PENDING';

                    return (
                      <tr key={`shura-seat-${row.seatNumber}-${row.memberId || 'vacant'}`} className={rowBg}>
                        <td className="py-2 px-2.5 border-r border-slate-200 font-mono font-bold text-slate-700 tabular-nums">
                          #{row.seatNumber}
                        </td>
                        <td className="py-2 px-2.5 border-r border-slate-200 font-medium text-slate-900">
                          <div>{row.memberName}</div>
                          {row.memberCode !== '—' && (
                            <div className="text-[11px] font-mono text-slate-500">
                              {row.memberCode}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2.5 border-r border-slate-200">
                          <span
                            className={`inline-flex items-center gap-1 font-bold text-[11px] uppercase tracking-wide ${
                              row.status === 'approve'
                                ? 'text-emerald-800'
                                : row.status === 'decline'
                                  ? 'text-rose-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {row.status === 'approve' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            ) : row.status === 'decline' ? (
                              <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            )}
                            <span>{statusLabel}</span>
                          </span>
                        </td>
                        <td className="py-2 px-2.5 border-r border-slate-200 text-[11px] text-slate-700">
                          {row.review ? (
                            <div className="space-y-0.5">
                              <div className="font-mono text-slate-600 tabular-nums">
                                {row.review.reviewedAt
                                  ? formatDateTime(row.review.reviewedAt)
                                  : 'Confidential vote recorded'}
                              </div>
                              {row.review.reason && (
                                <div
                                  className={
                                    row.status === 'decline'
                                      ? 'font-semibold text-rose-800'
                                      : 'text-slate-700'
                                  }
                                >
                                  “{row.review.reason}”
                                </div>
                              )}
                            </div>
                          ) : row.status === 'vacant' ? (
                            <span className="text-slate-400">Committee seat vacant</span>
                          ) : isDeclined ? (
                            <span className="text-slate-500">Halted after Shura decline</span>
                          ) : (
                            <span className="text-slate-500">Awaiting signature</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600 tabular-nums">
                          {row.review?.signatureHash && row.review.signatureHash !== 'sealed'
                            ? `${row.review.signatureHash.slice(0, 16)}…`
                            : row.review
                              ? 'SEALED'
                              : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* SECTION 05: ACCOUNTS COMMITTEE ALLOCATION & DISBURSEMENT */}
        <div className="space-y-2">
          <SectionBar num="05" title="ACCOUNTS COMMITTEE ALLOCATION & DISBURSEMENT" />
          <div className="rounded border border-slate-300 overflow-hidden">
            {isDeclined ? (
              <PaperCell
                label="Accounts Committee Handover Status"
                value="LOCKED / NOT FORWARDED — Application was declined in Shura Committee review and cannot be processed or disbursed."
                tone="rose"
              />
            ) : !docData.accountsDecision && !docData.accountsDisbursement ? (
              <PaperCell
                label="Accounts Committee Status"
                value={
                  isShuraCleared
                    ? 'Cleared 5-of-5 Shura verification — Awaiting Accounts Committee fund allocation & Bank/MFS disbursement.'
                    : `Locked until all 5 of 5 Shura Committee signatures are completed (${approveCount}/${requiredSigs} signed).`
                }
                tone={isShuraCleared ? 'emerald' : 'slate'}
              />
            ) : (
              <>
                {docData.accountsDecision && (
                  <div className="grid grid-cols-1 sm:grid-cols-3">
                    <PaperCell
                      label="Accounts Decision"
                      value={`${docData.accountsDecision.action.replace(/_/g, ' ').toUpperCase()} (${docData.accountsDecision.decidedByName}${docData.accountsDecision.decidedByCode ? ` · ${docData.accountsDecision.decidedByCode}` : ''})`}
                    />
                    <PaperCell
                      label="Settlement & Funding Pool"
                      value={`${docData.accountsDecision.settlementChannel.toUpperCase()} · ${docData.accountsDecision.fundingSource.replace(/_/g, ' ').toUpperCase()}`}
                    />
                    <PaperCell
                      label="Decided At"
                      value={formatDateTime(docData.accountsDecision.decidedAt)}
                      mono
                    />
                  </div>
                )}
                {docData.accountsDisbursement && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3">
                      <PaperCell
                        label="Disbursed By (Accounts Officer)"
                        value={`${docData.accountsDisbursement.disbursedByName}${docData.accountsDisbursement.disbursedByCode ? ` (${docData.accountsDisbursement.disbursedByCode})` : ''}`}
                        tone="emerald"
                      />
                      <PaperCell
                        label="Disbursement Channel & TrxID"
                        value={`${docData.accountsDisbursement.channel.toUpperCase()} · ${docData.accountsDisbursement.provider} · Trx #${docData.accountsDisbursement.transactionNumber}`}
                        mono
                      />
                      <PaperCell
                        label="Disbursed Timestamp"
                        value={formatDateTime(docData.accountsDisbursement.disbursedAt)}
                        mono
                      />
                    </div>
                    <PaperCell
                      label="Disbursement Authorization Signature Hash"
                      value={docData.accountsDisbursement.signatureHash}
                      mono
                    />
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* SECTION 06: REPAYMENT INSTALLMENT SCHEDULE */}
        {installmentsList.length > 0 && (
          <div className="space-y-2">
            <SectionBar
              num="06"
              title={`0% QARD HASAN REPAYMENT SCHEDULE (${installmentsList.length} INSTALLMENTS · DUE ${dueDay}TH MONTHLY)`}
            />
            <div className="overflow-x-auto rounded border border-slate-300">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="py-1.5 px-2.5 border-r border-slate-200 w-16">Inst #</th>
                    <th className="py-1.5 px-2.5 border-r border-slate-200">Due Date</th>
                    <th className="py-1.5 px-2.5 border-r border-slate-200 text-right">Amount</th>
                    <th className="py-1.5 px-2.5 border-r border-slate-200 text-right">Paid</th>
                    <th className="py-1.5 px-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                  {installmentsList.map((inst) => (
                    <tr
                      key={`inst-${inst.installmentNumber}`}
                      className={inst.status === 'paid' ? 'bg-emerald-50/50' : 'bg-white'}
                    >
                      <td className="py-1.5 px-2.5 border-r border-slate-200 font-bold text-slate-800">
                        #{String(inst.installmentNumber).padStart(2, '0')}
                      </td>
                      <td className="py-1.5 px-2.5 border-r border-slate-200 text-slate-700">
                        {formatDateOnly(inst.dueDate)}
                      </td>
                      <td className="py-1.5 px-2.5 border-r border-slate-200 text-right font-semibold text-slate-900">
                        {formatMoney(inst.amount, ccy)}
                      </td>
                      <td className="py-1.5 px-2.5 border-r border-slate-200 text-right text-slate-700">
                        {formatMoney(inst.paidAmount || 0, ccy)}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 font-sans font-bold text-[11px] uppercase ${
                          inst.status === 'paid'
                            ? 'text-emerald-800'
                            : inst.status === 'overdue'
                              ? 'text-rose-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {inst.status.replace(/_/g, ' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 07: CRYPTOGRAPHIC INTEGRITY SEAL & QR CODE */}
        <div className="rounded border border-slate-300 bg-slate-50 p-3 flex flex-col sm:flex-row items-start sm:items-center gap-3">
          {qrDataUrl && (
            <div className="shrink-0 w-16 h-16 rounded border border-slate-300 bg-white p-1 flex items-center justify-center">
              <img
                src={qrDataUrl}
                alt={`QR verification seal for ${docData.applicationId}`}
                className="w-full h-full object-contain"
              />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-900">
              <Landmark className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>DOCUMENT CRYPTOGRAPHIC INTEGRITY SEAL</span>
            </div>
            <div className="text-[11px] font-mono text-slate-900 break-all">
              Document SHA-256: {docData.documentSha256}
            </div>
            <div className="text-[11px] text-slate-600">
              Generated: <span className="font-mono">{formatDateTime(docData.generatedAt)}</span> · Schema v
              {docData.schemaVersion} · Official Cooperative Record
            </div>
          </div>
        </div>

        {/* Paper Footer */}
        <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {fundName} · Official Qard Hasan Application ({docData.applicationId || docData.qardHasanId})
          </span>
          <span className="font-mono">A4 Official Format</span>
        </div>
      </div>
    </div>
  );
}
