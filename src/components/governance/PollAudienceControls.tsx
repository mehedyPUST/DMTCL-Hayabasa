'use client';

import { useEffect, useMemo, useState } from 'react';
import { Eye, Lock, Search, Users, Vote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PollAudience, PollBallotMode } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';

export interface PollDirectoryMember {
  id: string;
  name: string;
  memberCode: string;
}

export type VoterAudienceSelection = 'same_as_viewers' | PollAudience;

interface MemberPickerListProps {
  members: PollDirectoryMember[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  searchPlaceholder: string;
  selectAllLabel: string;
  clearLabel: string;
  emptyLabel: string;
  selectedCountLabel: (count: number) => string;
}

function MemberPickerList({
  members,
  selectedIds,
  onChange,
  searchPlaceholder,
  selectAllLabel,
  clearLabel,
  emptyLabel,
  selectedCountLabel,
}: MemberPickerListProps) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) || m.memberCode.toLowerCase().includes(q)
    );
  }, [members, search]);

  function toggleMember(id: string) {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((item) => item !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  }

  function selectAllVisible() {
    const next = new Set(selectedIds);
    for (const m of filtered) next.add(m.id);
    onChange(Array.from(next));
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#163948] overflow-hidden bg-white dark:bg-[#01131B]">
      <div className="px-3 py-2 border-b border-slate-100 dark:border-[#123342] flex items-center gap-2 bg-slate-50/80 dark:bg-[#021923]">
        <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={searchPlaceholder}
          className="flex-1 min-w-0 bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
        />
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={selectAllVisible}
            className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            {selectAllLabel}
          </button>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer"
            >
              {clearLabel}
            </button>
          )}
        </div>
      </div>
      <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-[#123342]/70">
        {filtered.length === 0 ? (
          <p className="px-3 py-4 text-xs text-slate-500 dark:text-slate-400 text-center">
            {emptyLabel}
          </p>
        ) : (
          filtered.map((m) => {
            const checked = selectedIds.includes(m.id);
            return (
              <label
                key={m.id}
                className={`flex items-center justify-between gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                  checked
                    ? 'bg-emerald-50/55 dark:bg-emerald-950/25'
                    : 'hover:bg-slate-50 dark:hover:bg-[#052735]/50'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleMember(m.id)}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                  />
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                    {m.name}
                  </span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                  {m.memberCode}
                </span>
              </label>
            );
          })
        )}
      </div>
      <div className="px-3 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-[#123342] bg-slate-50/60 dark:bg-[#021923] tabular-nums">
        {selectedCountLabel(selectedIds.length)}
      </div>
    </div>
  );
}

interface PollAudienceControlsProps {
  idPrefix: string;
  ballotMode: PollBallotMode;
  onBallotModeChange: (mode: PollBallotMode) => void;
  visibilityAudience: PollAudience;
  onVisibilityAudienceChange: (aud: PollAudience) => void;
  visibilityMemberIds: string[];
  onVisibilityMemberIdsChange: (ids: string[]) => void;
  voterSelection: VoterAudienceSelection;
  onVoterSelectionChange: (sel: VoterAudienceSelection) => void;
  voterMemberIds: string[];
  onVoterMemberIdsChange: (ids: string[]) => void;
  compact?: boolean;
}

export function PollAudienceControls({
  idPrefix,
  ballotMode,
  onBallotModeChange,
  visibilityAudience,
  onVisibilityAudienceChange,
  visibilityMemberIds,
  onVisibilityMemberIdsChange,
  voterSelection,
  onVoterSelectionChange,
  voterMemberIds,
  onVoterMemberIdsChange,
  compact = false,
}: PollAudienceControlsProps) {
  const t = useTranslations('Voting');
  const [directory, setDirectory] = useState<PollDirectoryMember[]>([]);
  const [loaded, setLoaded] = useState(false);

  const needsDirectory =
    visibilityAudience === 'selected_members' || voterSelection === 'selected_members';

  useEffect(() => {
    if (!needsDirectory || loaded) return;
    let active = true;
    api
      .getActiveMembers()
      .then((res) => {
        if (!active) return;
        setDirectory(
          (res.members || [])
            .map((m) => ({
              id: m.id,
              name: m.name,
              memberCode: m.memberCode,
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [needsDirectory, loaded]);

  return (
    <div
      className={`space-y-4 ${
        compact ? '' : 'md:col-span-2 pt-3 border-t border-slate-200/80 dark:border-[#123342]'
      }`}
    >
      {/* Ballot Privacy Mode */}
      <div className="space-y-1.5">
        <div className="text-[13px] font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
          {ballotMode === 'open' ? (
            <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          )}
          <span>{t('ballotPrivacyLabel')}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onBallotModeChange('secret')}
            aria-pressed={ballotMode === 'secret'}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
              ballotMode === 'secret'
                ? 'border-emerald-600 bg-emerald-50/75 dark:bg-emerald-950/35 ring-1 ring-emerald-500/20'
                : 'border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] hover:bg-slate-50 dark:hover:bg-[#052735]/60'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{t('secretPollModeTitle')}</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
              {t('secretPollModeDesc')}
            </p>
          </button>
          <button
            type="button"
            onClick={() => onBallotModeChange('open')}
            aria-pressed={ballotMode === 'open'}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
              ballotMode === 'open'
                ? 'border-emerald-600 bg-emerald-50/75 dark:bg-emerald-950/35 ring-1 ring-emerald-500/20'
                : 'border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] hover:bg-slate-50 dark:hover:bg-[#052735]/60'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{t('openPollModeTitle')}</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
              {t('openPollModeDesc')}
            </p>
          </button>
        </div>
      </div>

      {/* Visibility & Voter Eligibility */}
      <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-4`}>
        <div className="space-y-2">
          <label
            htmlFor={`${idPrefix}-visibility`}
            className="flex items-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300"
          >
            <Users className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>{t('whoCanSeePollLabel')}</span>
          </label>
          <select
            id={`${idPrefix}-visibility`}
            value={visibilityAudience}
            onChange={(e) => onVisibilityAudienceChange(e.target.value as PollAudience)}
            className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-[13px] rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
          >
            <option value="all_members">{t('pollAudienceAllMembers')}</option>
            <option value="shura_committee">{t('pollAudienceShura')}</option>
            <option value="accounts_committee">{t('pollAudienceAccounts')}</option>
            <option value="selected_members">{t('pollAudienceSelected')}</option>
          </select>
          {visibilityAudience === 'selected_members' && (
            <MemberPickerList
              members={directory}
              selectedIds={visibilityMemberIds}
              onChange={onVisibilityMemberIdsChange}
              searchPlaceholder={t('searchMembersPlaceholder')}
              selectAllLabel={t('selectAllMembers')}
              clearLabel={t('clearSelection')}
              emptyLabel={t('noMatchingMembers')}
              selectedCountLabel={(count) => t('selectedMembersCount', { count })}
            />
          )}
        </div>

        <div className="space-y-2">
          <label
            htmlFor={`${idPrefix}-voters`}
            className="flex items-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300"
          >
            <Vote className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>{t('whoCanVotePollLabel')}</span>
          </label>
          <select
            id={`${idPrefix}-voters`}
            value={voterSelection}
            onChange={(e) => onVoterSelectionChange(e.target.value as VoterAudienceSelection)}
            className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-[13px] rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
          >
            <option value="same_as_viewers">{t('pollAudienceSameAsViewers')}</option>
            <option value="all_members">{t('pollAudienceAllMembers')}</option>
            <option value="shura_committee">{t('pollAudienceShura')}</option>
            <option value="accounts_committee">{t('pollAudienceAccounts')}</option>
            <option value="selected_members">{t('pollAudienceSelected')}</option>
          </select>
          {voterSelection === 'selected_members' && (
            <MemberPickerList
              members={directory}
              selectedIds={voterMemberIds}
              onChange={onVoterMemberIdsChange}
              searchPlaceholder={t('searchMembersPlaceholder')}
              selectAllLabel={t('selectAllMembers')}
              clearLabel={t('clearSelection')}
              emptyLabel={t('noMatchingMembers')}
              selectedCountLabel={(count) => t('selectedMembersCount', { count })}
            />
          )}
          {voterSelection !== 'same_as_viewers' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('votersCanViewHint')}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
