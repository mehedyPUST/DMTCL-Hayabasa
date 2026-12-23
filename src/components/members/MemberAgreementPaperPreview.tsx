'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type {
  StructuredBdAddress,
  UserRegistrationDetails,
  UserStatus,
} from '../../types/cooperative.ts';
import { ExternalLink } from 'lucide-react';
import {
  buildDigitalAgreementQrPayload,
  generateAgreementQrDataUrl,
  resolveAgreementVerifyToken,
} from '../../utils/agreementQr.ts';
import { formatDateTime } from '../../utils/format.ts';
import {
  normalizeGenderToEnglish,
  normalizeMaritalStatusToEnglish,
  normalizeRelationToEnglish,
} from '../../utils/inputLanguage.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { AmanahLogo } from '../layout/AmanahLogo.tsx';

export interface MemberAgreementPaperPreviewProps {
  applicantName: string;
  email: string;
  memberCode?: string;
  status?: UserStatus;
  submittedAt?: string;
  fundName?: string;
  registrationDetails: UserRegistrationDetails;
  changedFields?: Set<string>;
  statusNote?: string;
  footerRightText?: string;
}

function formatStatusEnglish(status?: UserStatus): string {
  switch (status) {
    case 'active':
      return 'Active Member';
    case 'pending_activation':
      return 'Approved — Awaiting Activation';
    case 'suspended':
      return 'Suspended';
    case 'pending_approval':
    default:
      return 'Pending Admin Review';
  }
}

function buildAddressRows(
  details: StructuredBdAddress | undefined,
  fallback: string
): Array<{ label: string; value: string }> {
  if (details && (details.careOf || details.villageRoadHouse || details.district)) {
    return [
      { label: 'Care Of (C/O)', value: details.careOf || '—' },
      { label: 'Village / Road / House', value: details.villageRoadHouse || '—' },
      {
        label: 'Division / District',
        value: [details.division, details.district].filter(Boolean).join(' · ') || '—',
      },
      { label: 'Upazila / P.S.', value: details.upazila || '—' },
      {
        label: 'Post Office & Code',
        value: details.postOffice
          ? `${details.postOffice}${details.postCode ? ` (${details.postCode})` : ''}`
          : details.postCode || '—',
      },
    ];
  }
  return [{ label: 'Full Address', value: fallback || '—' }];
}

function SectionBar({ num, title }: { num: string; title: string }) {
  return (
    <div className="flex items-center gap-2 rounded border border-emerald-200 bg-gradient-to-r from-emerald-50 to-emerald-50/35 px-2.5 py-1.5">
      <span className="text-xs font-bold tracking-wide text-emerald-900 uppercase">
        {num}. {title}
      </span>
    </div>
  );
}

function PaperCell({
  label,
  value,
  subValue,
  mono = false,
  changed = false,
  allowBlank = false,
  className = '',
}: {
  label: string;
  value: string;
  subValue?: string;
  mono?: boolean;
  changed?: boolean;
  allowBlank?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`border border-slate-200 px-2.5 py-2 transition-colors ${
        changed ? 'bg-amber-50/85 ring-1 ring-inset ring-amber-300' : 'bg-white'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
          {label}
        </span>
        {changed && (
          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold uppercase tracking-wide">
            Updated
          </span>
        )}
      </div>
      <div
        className={`mt-0.5 text-[13px] font-semibold text-slate-900 break-words ${
          mono ? 'font-mono' : ''
        }`}
      >
        {allowBlank ? value || '\u00A0' : value || '—'}
      </div>
      {subValue ? (
        <div className="mt-0.5 text-xs font-medium text-slate-700 break-words">
          {subValue}
        </div>
      ) : null}
    </div>
  );
}

function PaperCardContainer({
  children,
  changed = false,
  className = '',
}: {
  children: ReactNode;
  changed?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`rounded-lg border overflow-hidden ${
        changed
          ? 'border-amber-300 ring-1 ring-amber-200 bg-amber-50/20'
          : 'border-slate-300 bg-white'
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function MemberAgreementPaperPreview({
  applicantName,
  email,
  memberCode,
  status,
  submittedAt,
  fundName = 'Amanah Cooperative',
  registrationDetails: reg,
  changedFields,
  statusNote,
  footerRightText,
}: MemberAgreementPaperPreviewProps) {
  const isChanged = (key: string) => Boolean(changedFields?.has(key));

  const nominees = reg.nominees || [];
  const hasIdentityAttachments = Boolean(
    reg.nidFrontUrl ||
      reg.nidBackUrl ||
      nominees.some((n) => Boolean(n.identityFrontUrl || n.identityBackUrl))
  );
  const social = reg.socialMedia;
  const bank = reg.primaryBankInfo;
  const hasBankInfo = Boolean(
    bank?.bankName || bank?.branchName || bank?.accountName || bank?.accountNo
  );
  const showSpouse = Boolean(
    reg.maritalStatus !== 'single' && (reg.spouseName || reg.spouseNameBn)
  );

  const presentRows = buildAddressRows(reg.presentAddressDetails, reg.presentAddress);
  const permanentRows = buildAddressRows(reg.permanentAddressDetails, reg.permanentAddress);

  const submittedLabel = submittedAt ? formatDateTime(submittedAt) : 'Pending';
  const agreement = reg.digitalAgreement;
  const declarationText =
    agreement?.declarationText ||
    `I hereby declare that all personal, address, employment, and nominee information provided in this membership application is true, accurate, and complete. By signing and submitting this application, I execute my official Digital Membership Agreement with ${fundName} and agree to abide by the Constitution Charter (Articles 1–22 · Rev. Dec 2026 · VISION-36) and governance policies, including monthly savings obligations and Shariah-compliant interest-free Qard Hasan principles.`;

  let sectionNum = 2;
  const bankSecNum = hasBankInfo ? `0${sectionNum++}` : null;
  const socialSecNum = `0${sectionNum++}`;
  const addressSecNum = `0${sectionNum++}`;
  const nomineeSecNum = `0${sectionNum++}`;
  const agreementSecNum = `0${sectionNum}`;

  const verifyToken = useMemo(
    () =>
      resolveAgreementVerifyToken({
        applicantName,
        memberCode,
        status,
        submittedAt,
        fundName,
        registrationDetails: reg,
      }),
    [applicantName, memberCode, status, submittedAt, fundName, reg]
  );

  const verifyPath = `/verify/${encodeURIComponent(verifyToken)}`;

  const qrPayload = useMemo(
    () =>
      buildDigitalAgreementQrPayload({
        applicantName,
        memberCode,
        status,
        submittedAt,
        fundName,
        registrationDetails: reg,
      }),
    [applicantName, memberCode, status, submittedAt, fundName, reg]
  );

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void generateAgreementQrDataUrl(qrPayload, 220).then((url) => {
      if (!cancelled) {
        setQrDataUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [qrPayload]);

  return (
    <div className="rounded-xl border border-slate-300 bg-white text-slate-900 shadow-sm overflow-hidden text-left">
      {/* Top Emerald Institutional Strip */}
      <div className="h-1.5 w-full bg-emerald-600" aria-hidden="true" />

      <div className="p-3.5 sm:p-5 space-y-4">
        {/* Institutional Header with Project Logo & Reference Box */}
        <div className="flex flex-col md:flex-row md:items-stretch justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-start gap-3 min-w-0">
            <AmanahLogo size="md" variant="mark" decorative className="mt-0.5 shrink-0" />
            <div className="space-y-1 min-w-0">
              <div className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                {fundName}
              </div>
              <div className="text-xs font-bold tracking-wide text-emerald-700 uppercase">
                OFFICIAL MEMBERSHIP APPLICATION &amp; DIGITAL AGREEMENT
              </div>
              <div className="text-xs text-slate-600">
                Shariah-Compliant · Interest-Free Qard Hasan · Constitution (Articles 1–22 · Rev. Dec 2026 · VISION-36)
              </div>
            </div>
          </div>

          <div className="shrink-0 w-full md:w-64 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Ref / Member ID:</span>
              <span className="font-mono font-bold text-slate-900">
                {memberCode || 'Pending'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Status:</span>
              <span className="font-bold text-slate-900 text-right">
                {statusNote || formatStatusEnglish(status)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Prepared:</span>
              <span className="font-mono font-semibold text-slate-900 text-right">
                {submittedLabel}
              </span>
            </div>
          </div>
        </div>

        {/* SECTION 01: Personal, Account & Employment Information + Passport Photo */}
        <div className="space-y-2.5">
          <SectionBar num="01" title="PERSONAL, ACCOUNT & EMPLOYMENT INFORMATION" />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div className="lg:col-span-9 rounded-lg overflow-hidden border border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2">
                <PaperCell
                  label="Full Legal Name"
                  value={applicantName}
                  subValue={reg.nameBn}
                  changed={isChanged('name') || isChanged('nameBn')}
                />
                <PaperCell
                  label="Gender"
                  value={normalizeGenderToEnglish(reg.gender)}
                  changed={isChanged('gender')}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2">
                <PaperCell
                  label="Father's Name"
                  value={reg.fatherName || '—'}
                  subValue={reg.fatherNameBn}
                  changed={isChanged('fatherName') || isChanged('fatherNameBn')}
                />
                <PaperCell
                  label="Mother's Name"
                  value={reg.motherName || '—'}
                  subValue={reg.motherNameBn}
                  changed={isChanged('motherName') || isChanged('motherNameBn')}
                />
              </div>
              <div
                className={`grid grid-cols-1 ${
                  showSpouse ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                }`}
              >
                <PaperCell
                  label="Date of Birth"
                  value={reg.dateOfBirth || '—'}
                  mono
                  changed={isChanged('dateOfBirth')}
                />
                <PaperCell
                  label="Marital Status"
                  value={normalizeMaritalStatusToEnglish(reg.maritalStatus)}
                  changed={isChanged('maritalStatus')}
                />
                {showSpouse && (
                  <PaperCell
                    label="Spouse Name"
                    value={reg.spouseName || '—'}
                    subValue={reg.spouseNameBn}
                    changed={isChanged('spouseName') || isChanged('spouseNameBn')}
                  />
                )}
              </div>
              <div
                className={`grid grid-cols-1 ${
                  reg.secondaryEmail ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                }`}
              >
                <PaperCell
                  label="Primary Email"
                  value={email}
                  mono
                  changed={isChanged('email')}
                />
                {reg.secondaryEmail && (
                  <PaperCell
                    label="Secondary Email (Optional)"
                    value={reg.secondaryEmail}
                    mono
                    changed={isChanged('secondaryEmail')}
                  />
                )}
                <PaperCell
                  label="Mobile Number"
                  value={reg.mobile || '—'}
                  mono
                  changed={isChanged('mobile')}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2">
                <PaperCell
                  label="National ID (NID)"
                  value={reg.nid || '—'}
                  mono
                  changed={isChanged('nid')}
                />
                <PaperCell
                  label="Reference (Existing Member)"
                  value={reg.referenceMemberName || '—'}
                  changed={isChanged('referenceMemberName')}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2">
                <PaperCell
                  label="Occupation"
                  value={reg.occupation || '—'}
                  changed={isChanged('occupation')}
                />
                <PaperCell
                  label="Company / Organization"
                  value={reg.companyOrganization || '—'}
                  changed={isChanged('companyOrganization')}
                />
              </div>
            </div>

            {/* Right Passport Photo Frame */}
            <div
              className={`lg:col-span-3 rounded-lg border p-2.5 flex flex-col items-center justify-between gap-2 ${
                isChanged('photoUrl')
                  ? 'border-amber-300 bg-amber-50/75 ring-1 ring-amber-200'
                  : 'border-slate-300 bg-slate-50'
              }`}
            >
              <div className="w-full flex items-center justify-between gap-1">
                <span className="text-xs font-bold tracking-wider uppercase text-slate-600">
                  APPLICANT PHOTO
                </span>
                {isChanged('photoUrl') && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold uppercase">
                    Updated
                  </span>
                )}
              </div>
              <div className="w-28 h-32 sm:w-32 sm:h-36 rounded-md border border-slate-200 bg-white overflow-hidden flex items-center justify-center">
                {reg.photoUrl ? (
                  <img
                    src={reg.photoUrl}
                    alt={`${applicantName} portrait`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : reg.gender === 'female' ? (
                  <span className="text-xs font-medium text-emerald-700 text-center px-2 leading-snug">
                    Female
                    <br />
                    Photo Exempt
                  </span>
                ) : (
                  <span className="text-xs text-slate-400 text-center px-2">
                    Applicant Photo
                  </span>
                )}
              </div>
              <span className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                KYC Portrait
              </span>
            </div>
          </div>
        </div>

        {/* PRIMARY TRANSACTION BANK INFORMATION */}
        {hasBankInfo && bankSecNum && (
          <div className="space-y-2.5">
            <SectionBar num={bankSecNum} title="PRIMARY TRANSACTION BANK INFORMATION" />
            <div className="rounded-lg overflow-hidden border border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2">
                <PaperCell
                  label="Bank Name"
                  value={bank?.bankName || '—'}
                  changed={isChanged('primaryBankInfo')}
                />
                <PaperCell
                  label="Branch Name"
                  value={bank?.branchName || '—'}
                  changed={isChanged('primaryBankInfo')}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2">
                <PaperCell
                  label="Account Name"
                  value={bank?.accountName || '—'}
                  changed={isChanged('primaryBankInfo')}
                />
                <PaperCell
                  label="Account No"
                  value={bank?.accountNo || '—'}
                  mono={Boolean(bank?.accountNo)}
                  changed={isChanged('primaryBankInfo')}
                />
              </div>
            </div>
          </div>
        )}

        {/* OPTIONAL SECTION: Social Media Profiles */}
        <div className="space-y-2.5">
          <SectionBar num={socialSecNum} title="SOCIAL MEDIA PROFILES (OPTIONAL)" />
          <div className="rounded-lg overflow-hidden border border-slate-200 grid grid-cols-1 sm:grid-cols-3">
            <PaperCell
              label="WhatsApp"
              value={social?.whatsapp?.trim() || ''}
              mono={Boolean(social?.whatsapp?.trim())}
              changed={isChanged('socialMedia')}
              allowBlank
            />
            <PaperCell
              label="Facebook Profile"
              value={social?.facebook?.trim() || ''}
              changed={isChanged('socialMedia')}
              allowBlank
            />
            <PaperCell
              label="LinkedIn Profile"
              value={social?.linkedin?.trim() || ''}
              changed={isChanged('socialMedia')}
              allowBlank
            />
          </div>
        </div>

        {/* RESIDENTIAL ADDRESSES */}
        <div className="space-y-2.5">
          <SectionBar num={addressSecNum} title="RESIDENTIAL ADDRESSES" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              {
                title: 'Present Address',
                rows: presentRows,
                changed: isChanged('presentAddress'),
              },
              {
                title: 'Permanent Address',
                rows: permanentRows,
                changed: isChanged('permanentAddress'),
              },
            ].map((card) => (
              <PaperCardContainer key={card.title} changed={card.changed}>
                <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">{card.title}</span>
                  {card.changed && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold uppercase">
                      Updated
                    </span>
                  )}
                </div>
                <div className="divide-y divide-slate-100 text-xs">
                  {card.rows.map((r) => (
                    <div key={r.label} className="px-3 py-1.5 grid grid-cols-12 gap-2">
                      <span className="col-span-5 text-xs font-bold text-slate-500">
                        {r.label}
                      </span>
                      <span className="col-span-7 text-xs font-medium text-slate-900 break-words">
                        {r.value}
                      </span>
                    </div>
                  ))}
                </div>
              </PaperCardContainer>
            ))}
          </div>
        </div>

        {/* NOMINEE INFORMATION */}
        <div className="space-y-2.5">
          <SectionBar num={nomineeSecNum} title="NOMINEE INFORMATION" />
          {nominees.length === 0 ? (
            <div className="px-3 py-2 text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No nominee details attached.
            </div>
          ) : (
            <div className="space-y-2.5">
              {nominees.map((nominee, idx) => (
                <PaperCardContainer
                  key={`${nominee.name}-${idx}`}
                  changed={isChanged('nominees')}
                >
                  {isChanged('nominees') && (
                    <div className="px-3 pt-2 flex items-center">
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold uppercase">
                        Updated
                      </span>
                    </div>
                  )}

                  <div className="p-3 flex flex-col sm:flex-row gap-3 items-start justify-between">
                    <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs w-full">
                      <div>
                        <span className="font-bold text-slate-500">Full Name: </span>
                        <span className="font-semibold text-slate-900">{nominee.name}</span>
                        {nominee.nameBn ? (
                          <div className="text-xs text-slate-700 font-medium">
                            {nominee.nameBn}
                          </div>
                        ) : null}
                      </div>
                      <div>
                        <span className="font-bold text-slate-500">Relation: </span>
                        <span className="text-slate-900">
                          {normalizeRelationToEnglish(nominee.relation)}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500">Date of Birth: </span>
                        <span className="font-mono text-slate-900">{nominee.dateOfBirth}</span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500">Gender: </span>
                        <span className="text-slate-900">
                          {normalizeGenderToEnglish(nominee.gender)}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500">Occupation: </span>
                        <span className="text-slate-900">{nominee.occupation}</span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500">NID / Birth Reg: </span>
                        <span className="font-mono text-slate-900">{nominee.nidOrBirthReg}</span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500">Mobile: </span>
                        <span className="font-mono text-slate-900">{nominee.mobile || '—'}</span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="font-bold text-slate-500">Address: </span>
                        <span className="text-slate-900">{nominee.address || '—'}</span>
                      </div>
                    </div>

                    <div className="shrink-0 w-20 h-20 rounded border border-slate-300 bg-slate-50 overflow-hidden flex items-center justify-center text-center p-1">
                      {nominee.gender === 'female' ? (
                        <span className="text-xs font-medium text-emerald-700 leading-tight">
                          Female
                          <br />
                          Photo Exempt
                        </span>
                      ) : nominee.photoUrl ? (
                        <img
                          src={nominee.photoUrl}
                          alt={nominee.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover rounded-xs"
                        />
                      ) : (
                        <span className="text-xs text-slate-400 leading-tight">
                          Nominee
                          <br />
                          Photo
                        </span>
                      )}
                    </div>
                  </div>
                </PaperCardContainer>
              ))}
            </div>
          )}
        </div>

        {/* DIGITAL AGREEMENT DECLARATION, VERIFICATION & SIGNATURES */}
        <div className="space-y-2.5">
          <SectionBar
            num={agreementSecNum}
            title="DIGITAL AGREEMENT DECLARATION, VERIFICATION & SIGNATURES"
          />

          <div className="rounded-lg overflow-hidden border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
            <PaperCell
              label="Member Portrait Photo"
              value={
                reg.photoUrl
                  ? 'Attached'
                  : reg.gender === 'female'
                    ? 'Exempt (Female)'
                    : 'Not Attached'
              }
              changed={isChanged('photoUrl')}
            />
            <PaperCell
              label="Applicant NID Scans"
              value={
                reg.nidFrontUrl && reg.nidBackUrl
                  ? 'Attached (Front & Back)'
                  : reg.nidFrontUrl || reg.nidBackUrl
                    ? 'Partial Upload'
                    : 'Not Attached'
              }
              changed={isChanged('nidFrontUrl') || isChanged('nidBackUrl')}
            />
            <PaperCell
              label="Signature (300 × 80 px)"
              value={reg.signatureUrl ? 'Attached (Verified)' : 'Not Attached'}
              changed={isChanged('signatureUrl')}
            />
            <PaperCell
              label="Digital Membership Agreement"
              value={
                agreement
                  ? `Saved · ${agreement.agreementId}`
                  : reg.agreementPhotoUrl
                    ? 'Attached (Legacy Upload)'
                    : 'Saved (Encrypted Record)'
              }
              mono={Boolean(agreement)}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
            <div className="flex-1 min-w-0 space-y-2">
              <p className="text-xs leading-relaxed text-slate-700">{declarationText}</p>
              {agreement && (
                <div className="pt-2 border-t border-slate-200 text-xs font-mono font-bold text-emerald-700 break-all">
                  Agreement ID: {agreement.agreementId} · Signed: {formatDateTime(agreement.signedAt)}
                  {agreement.activatedAt
                    ? ` · Activated: ${formatDateTime(agreement.activatedAt)}`
                    : ''}{' '}
                  · SHA-256: {agreement.sha256Hash.slice(0, 16).toUpperCase()}…
                </div>
              )}
            </div>

            <div className="shrink-0 sm:pl-3.5 sm:border-l border-slate-200 flex sm:flex-col items-center gap-2.5 sm:gap-1 self-start sm:self-center">
              <div className="w-[82px] h-[82px] rounded-lg border border-slate-300 bg-white p-1 flex items-center justify-center shadow-2xs">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`Verification QR code for ${agreement?.agreementId || applicantName}`}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="w-full h-full rounded bg-slate-100 animate-pulse" />
                )}
              </div>
              <div className="text-left sm:text-center leading-tight space-y-0.5">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Scan to Verify
                </div>
                <div className="text-xs font-mono text-slate-500">
                  {agreement?.agreementId ? agreement.agreementId.slice(0, 18) : memberCode || 'Digital Seal'}
                </div>
                <a
                  href={verifyPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                >
                  <span>Verify Link</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Applicant Signature Block */}
            <div
              className={`rounded-lg border p-3 flex flex-col items-center justify-between gap-2 ${
                isChanged('signatureUrl')
                  ? 'border-amber-300 bg-amber-50/75 ring-1 ring-amber-200'
                  : 'border-slate-300 bg-white'
              }`}
            >
              <div className="w-full max-w-[180px] aspect-[15/4] bg-white flex items-center justify-center overflow-hidden">
                {reg.signatureUrl ? (
                  <img
                    src={reg.signatureUrl}
                    alt={`${applicantName} signature`}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-slate-400">
                    Applicant Signature (300 × 80 px)
                  </span>
                )}
              </div>
              <div className="w-4/5 border-t border-slate-400 pt-1 text-center">
                <div className="text-xs font-bold text-slate-800">
                  Applicant Signature
                  {isChanged('signatureUrl') ? (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold uppercase">
                      Updated
                    </span>
                  ) : null}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {applicantName} · {submittedLabel}
                </div>
              </div>
            </div>

            {/* Office Use Only Block */}
            <div className="rounded-lg border border-slate-300 bg-white p-3 flex flex-col justify-between gap-2">
              <div className="text-center text-xs font-bold tracking-wider uppercase text-slate-500">
                FOR OFFICE USE ONLY
              </div>
              <div className="text-xs text-slate-500 space-y-1 font-mono px-2">
                <div>Official Member ID: {memberCode || '__________________'}</div>
                <div>Approval Date:      __________________</div>
              </div>
              <div className="w-4/5 mx-auto border-t border-slate-400 pt-1 text-center">
                <div className="text-xs font-bold text-slate-800">
                  Authorized Administrator Signature &amp; Seal
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {fundName} Administration
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* APPENDIX PAGE: OFFICIAL IDENTITY DOCUMENT ATTACHMENTS */}
        {hasIdentityAttachments && (
          <div className="pt-4 border-t-2 border-dashed border-slate-300 print:break-before-page space-y-3">
            <SectionBar num="APX" title="OFFICIAL IDENTITY DOCUMENT ATTACHMENTS" />

            {(reg.nidFrontUrl || reg.nidBackUrl) && (
              <PaperCardContainer changed={isChanged('nidFrontUrl') || isChanged('nidBackUrl')}>
                <div className="px-3 py-1.5 bg-emerald-50/70 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-900">
                    A. Applicant National ID (NID) — Front &amp; Back
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-800">
                    NID: {reg.nid || '—'}
                  </span>
                </div>

                <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      label: 'Applicant NID — Front Side',
                      url: reg.nidFrontUrl,
                      changed: isChanged('nidFrontUrl'),
                    },
                    {
                      label: 'Applicant NID — Back Side',
                      url: reg.nidBackUrl,
                      changed: isChanged('nidBackUrl'),
                    },
                  ].map((docSlot) => (
                    <div
                      key={docSlot.label}
                      className={`rounded-lg border p-2.5 flex flex-col gap-2 ${
                        docSlot.changed
                          ? 'border-amber-300 bg-amber-50/75'
                          : 'border-slate-200 bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                          {docSlot.label}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {docSlot.changed && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold uppercase">
                              Updated
                            </span>
                          )}
                          {toSafeHref(docSlot.url) && (
                            <a
                              href={toSafeHref(docSlot.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                            >
                              <span>Open</span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      </div>
                      <div className="aspect-[16/10] w-full rounded border border-slate-200 bg-white overflow-hidden flex items-center justify-center p-1">
                        {docSlot.url ? (
                          <img
                            src={docSlot.url}
                            alt={docSlot.label}
                            referrerPolicy="no-referrer"
                            className="max-w-full max-h-full object-contain"
                          />
                        ) : (
                          <span className="text-xs text-slate-400">Not uploaded</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </PaperCardContainer>
            )}

            {nominees.map((nominee, idx) => {
              if (!nominee.identityFrontUrl && !nominee.identityBackUrl) return null;
              const isBirthReg = nominee.identityDocType === 'birth_reg';
              const docLabel = isBirthReg ? 'Birth Registration Certificate' : 'National ID (NID)';

              return (
                <PaperCardContainer
                  key={`apx-nominee-${nominee.name}-${idx}`}
                  changed={isChanged('nominees')}
                >
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      {nominees.length > 1
                        ? `B.${idx + 1}. Nominee #${idx + 1}`
                        : 'B. Nominee'}
                      : {nominee.name} ({normalizeRelationToEnglish(nominee.relation)}) · {docLabel}
                    </span>
                    <span className="text-xs font-mono font-semibold text-slate-700">
                      ID: {nominee.nidOrBirthReg || '—'}
                    </span>
                  </div>

                  <div className="p-3 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        {
                          label: isBirthReg
                            ? 'Birth Registration — Front / Certificate'
                            : 'Nominee NID — Front Side',
                          url: nominee.identityFrontUrl,
                          emptyText: 'Front side not uploaded',
                        },
                        {
                          label: isBirthReg
                            ? 'Birth Registration — Back Side (Optional)'
                            : 'Nominee NID — Back Side',
                          url: nominee.identityBackUrl,
                          emptyText: isBirthReg
                            ? 'Optional (Birth Registration)'
                            : 'Back side not uploaded',
                        },
                      ].map((docSlot) => (
                        <div
                          key={docSlot.label}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex flex-col gap-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                              {docSlot.label}
                            </span>
                            {toSafeHref(docSlot.url) && (
                              <a
                                href={toSafeHref(docSlot.url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                              >
                                <span>Open</span>
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                          <div className="aspect-[16/10] w-full rounded border border-slate-200 bg-white overflow-hidden flex items-center justify-center p-1">
                            {docSlot.url ? (
                              <img
                                src={docSlot.url}
                                alt={`${nominee.name} — ${docSlot.label}`}
                                referrerPolicy="no-referrer"
                                className="max-w-full max-h-full object-contain"
                              />
                            ) : (
                              <span className="text-xs text-slate-400 text-center px-2">
                                {docSlot.emptyText}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {nominee.gender === 'female' && !isBirthReg && (
                      <p className="text-xs italic text-emerald-700">
                        Privacy Note: Photo on female nominee NID may be blurred by the applicant
                        prior to upload.
                      </p>
                    )}
                  </div>
                </PaperCardContainer>
              );
            })}
          </div>
        )}

        {/* Paper Footer */}
        <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {fundName} · Official Digital Membership Agreement · Confidential KYC Dossier
          </span>
          <span className="font-mono">
            {footerRightText || 'Preview · All Updates Included'}
          </span>
        </div>
      </div>
    </div>
  );
}
