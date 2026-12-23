'use client';

import { useEffect, useState } from 'react';
import { Landmark, UsersRound } from 'lucide-react';
import { motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import type { DashboardSectionId, FundConfig, PublicUser } from '../../types/cooperative.ts';
import { ActiveMembersView } from '../members/ActiveMembersView.tsx';
import { CommitteesView } from '../governance/CommitteesView.tsx';

export type DirectoryTab = 'members' | 'committees';

interface DirectoryViewProps {
  user: PublicUser;
  config: FundConfig | null;
  canViewCommittees: boolean;
  requestedTab?: { tab: DirectoryTab; key: number } | null;
  onTabChange?: (tab: DirectoryTab) => void;
  onViewMemberProfile?: (memberId: string) => void;
  onNavigate?: (section: DashboardSectionId) => void;
  onRefresh?: () => Promise<void>;
}

export function DirectoryView({
  user,
  config,
  canViewCommittees,
  requestedTab,
  onTabChange,
  onViewMemberProfile,
  onNavigate,
  onRefresh,
}: DirectoryViewProps) {
  const tNav = useTranslations('Navigation');

  const resolveAllowedTab = (candidate?: DirectoryTab | null): DirectoryTab =>
    candidate === 'committees' && canViewCommittees ? 'committees' : 'members';

  const [activeTab, setActiveTab] = useState<DirectoryTab>(() =>
    resolveAllowedTab(requestedTab?.tab)
  );

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(resolveAllowedTab(requestedTab.tab));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedTab?.tab, requestedTab?.key, canViewCommittees]);

  useEffect(() => {
    if (!canViewCommittees && activeTab === 'committees') {
      setActiveTab('members');
    }
  }, [canViewCommittees, activeTab]);

  function handleSelectTab(tab: DirectoryTab) {
    const allowed = resolveAllowedTab(tab);
    setActiveTab(allowed);
    onTabChange?.(allowed);
  }

  const tabs = [
    {
      id: 'members' as const,
      label: tNav('directoryTabs.members'),
      Icon: UsersRound,
    },
    ...(canViewCommittees
      ? [
          {
            id: 'committees' as const,
            label: tNav('directoryTabs.committees'),
            Icon: Landmark,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {canViewCommittees && (
        <div
          role="tablist"
          aria-label={tNav('directoryTabs.tablistAria')}
          className="flex items-center overflow-x-auto no-scrollbar sm:overflow-visible sm:inline-flex gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-[#01141C]/90 border border-slate-200/80 dark:border-[#123342]/90 w-full sm:w-auto"
        >
          {tabs.map((tab) => {
            const Icon = tab.Icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`directory-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`directory-panel-${tab.id}`}
                onClick={() => handleSelectTab(tab.id)}
                className={`relative flex-1 sm:flex-initial min-h-[40px] sm:min-h-[34px] px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="directory-subtab-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ring-emerald-500/25"
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`relative z-10 w-3.5 h-3.5 shrink-0 ${
                    active ? 'text-emerald-600 dark:text-[#00ED64]' : ''
                  }`}
                  aria-hidden="true"
                />
                <span className="relative z-10 truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      <div
        role={canViewCommittees ? 'tabpanel' : undefined}
        id={`directory-panel-${activeTab}`}
        aria-labelledby={canViewCommittees ? `directory-tab-${activeTab}` : undefined}
      >
        {activeTab === 'members' && (
          <ActiveMembersView
            user={user}
            config={config}
            onViewMemberProfile={onViewMemberProfile}
            onNavigate={onNavigate}
          />
        )}

        {activeTab === 'committees' && canViewCommittees && (
          <CommitteesView
            user={user}
            onViewMemberProfile={onViewMemberProfile}
            onRefresh={onRefresh}
          />
        )}
      </div>
    </div>
  );
}
