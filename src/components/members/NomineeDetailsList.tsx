'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink, Users } from 'lucide-react';
import type { NomineeInfo } from '../../types/cooperative.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';

interface NomineeDetailsListProps {
  nominees?: NomineeInfo[];
  compact?: boolean;
}

export function NomineeDetailsList({ nominees, compact = false }: NomineeDetailsListProps) {
  const t = useTranslations('Common.nominees');
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  if (!nominees || nominees.length === 0) {
    return null;
  }

  function formatGenderLabel(gender: NomineeInfo['gender']): string {
    if (gender === 'male') return t('male');
    if (gender === 'female') return t('female');
    return t('other');
  }

  return (
    <div className="space-y-3 pt-5 border-t border-slate-200/80 dark:border-slate-800">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-200">
          <Users className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
          <span>{t('heading', { count: nominees.length })}</span>
        </div>
      </div>

      <div className="space-y-3">
        {nominees.map((nominee, idx) => {
          const safePhotoHref = toSafeHref(nominee.photoUrl);
          const safeIdFrontHref = toSafeHref(nominee.identityFrontUrl);
          const safeIdBackHref = toSafeHref(nominee.identityBackUrl);
          const photoKey = `photo-${idx}-${safePhotoHref}`;
          const idFrontKey = `idfront-${idx}-${safeIdFrontHref}`;
          const idBackKey = `idback-${idx}-${safeIdBackHref}`;
          const hasPhoto = Boolean(safePhotoHref) && !brokenImages[photoKey];
          const hasIdFront = Boolean(safeIdFrontHref) && !brokenImages[idFrontKey];
          const hasIdBack = Boolean(safeIdBackHref) && !brokenImages[idBackKey];
          const isBirthReg = nominee.identityDocType === 'birth_reg';
          const docTypeLabel = isBirthReg ? t('docTypeBirthReg') : t('docTypeNid');

          return (
            <div
              key={`${nominee.name}-${idx}`}
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 p-4 space-y-3.5 text-[13px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2.5">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {nominees.length > 1 ? t('nomineeNumber', { number: idx + 1 }) : ''}
                    {nominee.name}
                    {nominee.nameBn ? (
                      <span className="ml-1.5 font-normal text-slate-600 dark:text-slate-300">
                        ({nominee.nameBn})
                      </span>
                    ) : null}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">{nominee.relation}</span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    {formatGenderLabel(nominee.gender)}
                  </span>
                </div>
              </div>

              <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-3`}>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">{t('dob')}</div>
                  <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {nominee.dateOfBirth}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 dark:text-slate-400">{t('occupation')}</div>
                  <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {nominee.occupation}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 dark:text-slate-400">{t('nidBirthReg')}</div>
                  <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white break-all">
                    {nominee.nidOrBirthReg}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 dark:text-slate-400">{t('identityDocType')}</div>
                  <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {docTypeLabel}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 dark:text-slate-400">{t('mobile')}</div>
                  <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {nominee.mobile || t('notProvided')}
                  </div>
                </div>

                <div className={compact ? 'sm:col-span-2' : 'sm:col-span-3'}>
                  <div className="text-slate-500 dark:text-slate-400">{t('address')}</div>
                  <div className="mt-0.5 text-slate-900 dark:text-slate-100 leading-relaxed">
                    {nominee.address}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400">{t('photo')}</span>
                  {hasPhoto && safePhotoHref ? (
                    <a
                      href={safePhotoHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                    >
                      <img
                        src={nominee.photoUrl}
                        alt={`${nominee.name}`}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenImages((prev) => ({ ...prev, [photoKey]: true }))
                        }
                        className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <span>{t('openPhoto')}</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  ) : nominee.gender === 'female' ? (
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t('femaleExempt')}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {t('notProvided')}
                    </span>
                  )}
                </div>

                {(nominee.identityFrontUrl || nominee.identityBackUrl) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2 flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {t('identityFront')}
                      </span>
                      {hasIdFront && safeIdFrontHref ? (
                        <a
                          href={safeIdFrontHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
                        >
                          <img
                            src={nominee.identityFrontUrl}
                            alt={`${nominee.name} ${t('identityFront')}`}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [idFrontKey]: true }))
                            }
                            className="w-8 h-6 rounded object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <span>{t('openIdentityFront')}</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {t('notProvided')}
                        </span>
                      )}
                    </div>

                    <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2 flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {t('identityBack')}
                      </span>
                      {hasIdBack && safeIdBackHref ? (
                        <a
                          href={safeIdBackHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
                        >
                          <img
                            src={nominee.identityBackUrl}
                            alt={`${nominee.name} ${t('identityBack')}`}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [idBackKey]: true }))
                            }
                            className="w-8 h-6 rounded object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <span>{t('openIdentityBack')}</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {isBirthReg ? t('backOptionalBirthReg') : t('notProvided')}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
