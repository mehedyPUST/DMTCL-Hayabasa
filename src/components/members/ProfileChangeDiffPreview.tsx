'use client';

import { useState } from 'react';
import { ArrowRight, ExternalLink, FileCheck2 } from 'lucide-react';
import type { NomineeInfo, ProfileChangeRequest } from '../../types/cooperative.ts';
import { formatDateTime } from '../../utils/format.ts';
import { normalizeGenderToEnglish, normalizeRelationToEnglish } from '../../utils/inputLanguage.ts';
import { buildProfileDiffEntries } from '../../utils/profileChanges.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';

export interface ProfileChangeDiffPreviewProps {
  request: ProfileChangeRequest;
}

function NomineeMediaThumbnail({
  label,
  url,
  emptyLabel,
  changed,
  variant,
  isPortrait,
  brokenUrls,
  onImageError,
}: {
  label: string;
  url?: string;
  emptyLabel: string;
  changed?: boolean;
  variant: 'previous' | 'updated';
  isPortrait?: boolean;
  brokenUrls: Record<string, boolean>;
  onImageError: (url: string) => void;
}) {
  const safeHref = toSafeHref(url);
  const showImage = safeHref !== undefined && !brokenUrls[safeHref];
  const borderClass = changed
    ? variant === 'updated'
      ? 'border-emerald-400 dark:border-emerald-500 ring-1 ring-emerald-300/70 dark:ring-emerald-700/70'
      : 'border-rose-300 dark:border-rose-700 ring-1 ring-rose-200/70 dark:ring-rose-900/60'
    : 'border-slate-200/80 dark:border-slate-700/80';

  return (
    <div className={`rounded border bg-white dark:bg-slate-950/70 p-1.5 space-y-1 ${borderClass}`}>
      <div className="flex items-center justify-between gap-1 text-[11px] leading-tight">
        <span className="font-medium text-slate-600 dark:text-slate-300 truncate">{label}</span>
        {changed && (
          <span
            className={`font-mono uppercase text-[10px] font-semibold shrink-0 ${
              variant === 'updated'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-700 dark:text-rose-400'
            }`}
          >
            {variant === 'updated' ? 'New' : 'Old'}
          </span>
        )}
      </div>

      {showImage && safeHref ? (
        <div className="space-y-1">
          <div className="flex items-center justify-center rounded border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 overflow-hidden p-0.5">
            <img
              src={url}
              alt={`${variant === 'updated' ? 'Updated' : 'Previous'} ${label}`}
              referrerPolicy="no-referrer"
              onError={() => onImageError(safeHref)}
              className={
                isPortrait
                  ? 'w-12 h-12 rounded object-cover'
                  : 'w-full h-16 rounded object-contain'
              }
            />
          </div>
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            <span>Open</span>
            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
          </a>
        </div>
      ) : (
        <div className="text-[11px] italic text-slate-500 dark:text-slate-400 py-2 text-center">
          {safeHref ? 'Preview unavailable' : emptyLabel}
        </div>
      )}
    </div>
  );
}

function NomineeDiffCard({
  nom,
  other,
  variant,
  brokenUrls,
  onImageError,
}: {
  nom: NomineeInfo;
  other?: NomineeInfo;
  variant: 'previous' | 'updated';
  brokenUrls: Record<string, boolean>;
  onImageError: (url: string) => void;
}) {
  const isBirthReg = nom.identityDocType === 'birth_reg';
  const docTypeLabel = isBirthReg ? 'Birth Reg' : 'NID';
  const docTypeChanged = Boolean(
    other && (nom.identityDocType || 'nid') !== (other.identityDocType || 'nid')
  );
  const photoChanged = Boolean(other && (nom.photoUrl || '').trim() !== (other.photoUrl || '').trim());
  const frontChanged = Boolean(
    other && (nom.identityFrontUrl || '').trim() !== (other.identityFrontUrl || '').trim()
  );
  const backChanged = Boolean(
    other && (nom.identityBackUrl || '').trim() !== (other.identityBackUrl || '').trim()
  );
  const hasAnyMedia = Boolean(
    nom.photoUrl ||
      nom.identityFrontUrl ||
      nom.identityBackUrl ||
      other?.photoUrl ||
      other?.identityFrontUrl ||
      other?.identityBackUrl
  );
  const cardBorder =
    variant === 'updated'
      ? 'border-emerald-200/80 dark:border-emerald-800/70 bg-white dark:bg-slate-900/90'
      : 'border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/70';

  return (
    <div className={`rounded border p-2 text-xs space-y-1.5 ${cardBorder}`}>
      <div className="space-y-0.5">
        <div
          className={
            variant === 'updated'
              ? 'font-semibold text-slate-900 dark:text-white'
              : 'font-semibold text-slate-800 dark:text-slate-200'
          }
        >
          {nom.name}
          {nom.nameBn ? ` (${nom.nameBn})` : ''}
        </div>
        <div
          className={
            variant === 'updated'
              ? 'text-slate-700 dark:text-slate-300'
              : 'text-slate-600 dark:text-slate-400'
          }
        >
          {normalizeRelationToEnglish(nom.relation)} · {normalizeGenderToEnglish(nom.gender)} · DOB:{' '}
          {nom.dateOfBirth}
        </div>
        <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
          {docTypeLabel}
          {docTypeChanged ? (variant === 'updated' ? ' (Updated)' : ' (Previous)') : ''}:{' '}
          {nom.nidOrBirthReg}
          {nom.mobile ? ` · ${nom.mobile}` : ''}
        </div>
        <div
          className={`break-words ${
            variant === 'updated'
              ? 'text-slate-700 dark:text-slate-300'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {nom.address}
        </div>
      </div>

      {hasAnyMedia && (
        <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-2 gap-1.5">
          <NomineeMediaThumbnail
            label={isBirthReg ? 'Birth Reg Front' : 'NID Front'}
            url={nom.identityFrontUrl}
            emptyLabel="Not provided"
            changed={frontChanged}
            variant={variant}
            brokenUrls={brokenUrls}
            onImageError={onImageError}
          />
          <NomineeMediaThumbnail
            label={isBirthReg ? 'Birth Reg Back' : 'NID Back'}
            url={nom.identityBackUrl}
            emptyLabel={isBirthReg ? 'Optional' : 'Not provided'}
            changed={backChanged}
            variant={variant}
            brokenUrls={brokenUrls}
            onImageError={onImageError}
          />
          {(nom.gender !== 'female' || nom.photoUrl || other?.photoUrl) && (
            <div className="col-span-2">
              <NomineeMediaThumbnail
                label="Nominee Photo"
                url={nom.gender === 'female' ? undefined : nom.photoUrl}
                emptyLabel={nom.gender === 'female' ? 'Exempt (Female)' : 'Not provided'}
                changed={photoChanged}
                variant={variant}
                isPortrait
                brokenUrls={brokenUrls}
                onImageError={onImageError}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ProfileChangeDiffPreview({ request }: ProfileChangeDiffPreviewProps) {
  const entries = buildProfileDiffEntries(request.requestedChanges, request.previousValues);
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});
  const markBrokenUrl = (url: string) => {
    setBrokenUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  };

  return (
    <div className="space-y-3 text-left">
      {/* Header summary bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-[13px]">
        <div className="space-y-0.5 min-w-0">
          <div className="font-semibold text-slate-900 dark:text-white truncate">
            {request.memberName} ({request.memberCode})
          </div>
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Requested {formatDateTime(request.requestedAt)}
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/90 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-xs font-semibold text-emerald-800 dark:text-emerald-300 shrink-0">
          <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            {entries.length} {entries.length === 1 ? 'field' : 'fields'} changed
          </span>
        </span>
      </div>

      {/* Column Legend (Desktop) */}
      <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        <div className="sm:col-span-5">Previous Saved Info</div>
        <div className="sm:col-span-2 text-center" aria-hidden="true" />
        <div className="sm:col-span-5 text-emerald-700 dark:text-emerald-400">
          Updated Info
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 text-center">
          No modified fields recorded for this request.
        </div>
      ) : (
        <div className="space-y-2.5">
          {entries.map((item) => (
            <div
              key={item.key}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-2xs"
            >
              <div className="px-3.5 py-1.5 bg-slate-50/90 dark:bg-slate-950/80 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {item.label}
                </span>
                <span className="text-xs font-mono uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  Modified
                </span>
              </div>

              {item.kind === 'image' ? (
                <div className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-2.5 space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                      Previous
                    </div>
                    {item.previousImageUrl ? (
                      <div className="flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 bg-white p-1.5">
                        <img
                          src={item.previousImageUrl}
                          alt={`Previous ${item.label}`}
                          referrerPolicy="no-referrer"
                          className={
                            item.key === 'signatureUrl'
                              ? 'max-w-[180px] aspect-[15/4] object-contain'
                              : 'w-20 h-20 rounded object-cover'
                          }
                        />
                      </div>
                    ) : (
                      <div className="text-xs italic text-slate-500 dark:text-slate-400">
                        Not provided
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-2 flex justify-center">
                    <ArrowRight
                      className="w-4 h-4 text-slate-400 dark:text-slate-500 rotate-90 sm:rotate-0"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="sm:col-span-5 rounded-lg border border-emerald-200/90 dark:border-emerald-900/60 bg-emerald-50/55 dark:bg-emerald-950/25 p-2.5 space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Updated
                    </div>
                    {item.updatedImageUrl ? (
                      <div className="flex items-center justify-center rounded border border-emerald-200 dark:border-emerald-800 bg-white p-1.5">
                        <img
                          src={item.updatedImageUrl}
                          alt={`Updated ${item.label}`}
                          referrerPolicy="no-referrer"
                          className={
                            item.key === 'signatureUrl'
                              ? 'max-w-[180px] aspect-[15/4] object-contain'
                              : 'w-20 h-20 rounded object-cover'
                          }
                        />
                      </div>
                    ) : (
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {item.updatedValue}
                      </div>
                    )}
                  </div>
                </div>
              ) : item.kind === 'nominees' ? (
                <div className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                  <div className="sm:col-span-5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-2.5 space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                      Previous ({item.previousNominees?.length || 0})
                    </div>
                    {!item.previousNominees || item.previousNominees.length === 0 ? (
                      <div className="text-xs italic text-slate-500 dark:text-slate-400">
                        No nominees saved
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {item.previousNominees.map((nom, idx) => (
                          <NomineeDiffCard
                            key={`prev-nom-${idx}`}
                            nom={nom}
                            other={item.updatedNominees?.[idx]}
                            variant="previous"
                            brokenUrls={brokenUrls}
                            onImageError={markBrokenUrl}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-2 flex justify-center sm:pt-6">
                    <ArrowRight
                      className="w-4 h-4 text-slate-400 dark:text-slate-500 rotate-90 sm:rotate-0"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="sm:col-span-5 rounded-lg border border-emerald-200/90 dark:border-emerald-900/60 bg-emerald-50/55 dark:bg-emerald-950/25 p-2.5 space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Updated ({item.updatedNominees?.length || 0})
                    </div>
                    {!item.updatedNominees || item.updatedNominees.length === 0 ? (
                      <div className="text-xs italic text-slate-500 dark:text-slate-400">
                        Cleared
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {item.updatedNominees.map((nom, idx) => (
                          <NomineeDiffCard
                            key={`next-nom-${idx}`}
                            nom={nom}
                            other={item.previousNominees?.[idx]}
                            variant="updated"
                            brokenUrls={brokenUrls}
                            onImageError={markBrokenUrl}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <div className="sm:col-span-5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 px-3 py-2 space-y-0.5">
                    <div className="sm:hidden text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                      Previous
                    </div>
                    <div className="text-[13px] text-slate-700 dark:text-slate-300 break-words">
                      {item.previousValue}
                    </div>
                  </div>

                  <div className="sm:col-span-2 flex justify-center">
                    <ArrowRight
                      className="w-4 h-4 text-slate-400 dark:text-slate-500 rotate-90 sm:rotate-0"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="sm:col-span-5 rounded-lg border border-emerald-200/90 dark:border-emerald-900/60 bg-emerald-50/55 dark:bg-emerald-950/25 px-3 py-2 space-y-0.5">
                    <div className="sm:hidden text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Updated
                    </div>
                    <div className="text-[13px] font-semibold text-slate-900 dark:text-white break-words">
                      {item.updatedValue}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
