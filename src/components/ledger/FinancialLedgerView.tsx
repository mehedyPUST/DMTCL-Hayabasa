'use client';

import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, FileSpreadsheet, ReceiptText } from 'lucide-react';
import { motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import type {
  Contribution,
  DashboardSectionId,
  FundConfig,
  FundSourcePoolsSummary,
  LoanRequest,
  MonthlyLiquidityPlanSummary,
  PublicUser,
} from '../../types/cooperative.ts';
import type { WorkspaceSessionInfo } from '../../utils/googleWorkspace.ts';
import { BalanceSheetView } from './BalanceSheetView.tsx';
import { MonthlyPaymentOrdersView } from '../contributions/MonthlyPaymentOrdersView.tsx';
import { TransactionHistoryView } from './TransactionHistoryView.tsx';

export type FinancialLedgerTab = 'sheet' | 'transactions' | 'payment-orders';

interface FinancialLedgerViewProps {
  user: PublicUser;
  contributions: Contribution[];
  loans: LoanRequest[];
  config: FundConfig | null;
  fundSources?: FundSourcePoolsSummary | null;
  monthlyLiquidityPlan?: MonthlyLiquidityPlanSummary | null;
  contributionsLoading: boolean;
  loansLoading: boolean;
  isCommitteeStaff?: boolean;
  isGovernanceCommittee?: boolean;
  canViewTransactions: boolean;
  canNavigateToCommittees?: boolean;
  canNavigateToP2pDesk?: boolean;
  requestedTab?: { tab: FinancialLedgerTab; key: number } | null;
  onTabChange?: (tab: FinancialLedgerTab) => void;
  onNavigate?: (section: DashboardSectionId) => void;
  onNavigateToMyPayment?: () => void;
  onNavigateToCommittees?: () => void;
  onNavigateToNotifications?: () => void;
  onNavigateToP2pDesk?: () => void;
  onViewMemberProfile?: (memberId: string) => void;
  workspace?: WorkspaceSessionInfo;
  connectingGoogle?: boolean;
  googleAuthError?: string | null;
  onClearGoogleAuthError?: () => void;
  onConnectGoogle?: () => Promise<void>;
  onDisconnectGoogle?: () => Promise<void>;
  onConfigUpdated?: () => Promise<void>;
}

export function FinancialLedgerView({
  user,
  contributions,
  loans,
  config,
  fundSources,
  monthlyLiquidityPlan,
  contributionsLoading,
  loansLoading,
  isCommitteeStaff,
  isGovernanceCommittee,
  canViewTransactions,
  canNavigateToCommittees,
  canNavigateToP2pDesk,
  requestedTab,
  onTabChange,
  onNavigate,
  onNavigateToMyPayment,
  onNavigateToCommittees,
  onNavigateToNotifications,
  onNavigateToP2pDesk,
  onViewMemberProfile,
  workspace,
  connectingGoogle,
  googleAuthError,
  onClearGoogleAuthError,
  onConnectGoogle,
  onDisconnectGoogle,
  onConfigUpdated,
}: FinancialLedgerViewProps) {
  const tNav = useTranslations('Navigation');

  const resolveAllowedTab = (candidate?: FinancialLedgerTab | null): FinancialLedgerTab => {
    if (candidate === 'transactions' && canViewTransactions) return 'transactions';
    if (candidate === 'payment-orders') return 'payment-orders';
    return 'sheet';
  };

  const [activeTab, setActiveTab] = useState<FinancialLedgerTab>(() =>
    resolveAllowedTab(requestedTab?.tab)
  );

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(resolveAllowedTab(requestedTab.tab));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedTab?.tab, requestedTab?.key, canViewTransactions]);

  useEffect(() => {
    if (!canViewTransactions && activeTab === 'transactions') {
      setActiveTab('sheet');
    }
  }, [canViewTransactions, activeTab]);

  const tabs = useMemo(
    () => [
      {
        id: 'sheet' as const,
        label: tNav('ledgerTabs.sheet'),
        Icon: FileSpreadsheet,
      },
      ...(canViewTransactions
        ? [
            {
              id: 'transactions' as const,
              label: tNav('ledgerTabs.transactions'),
              Icon: ReceiptText,
            },
          ]
        : []),
      {
        id: 'payment-orders' as const,
        label: tNav('ledgerTabs.paymentOrders'),
        Icon: ClipboardList,
      },
    ],
    [canViewTransactions, tNav]
  );

  function handleSelectTab(tab: FinancialLedgerTab) {
    const allowed = resolveAllowedTab(tab);
    setActiveTab(allowed);
    onTabChange?.(allowed);
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label={tNav('ledgerTabs.tablistAria')}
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
              id={`financial-ledger-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`financial-ledger-panel-${tab.id}`}
              onClick={() => handleSelectTab(tab.id)}
              className={`relative flex-1 sm:flex-initial min-h-[40px] sm:min-h-[34px] px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="financial-ledger-subtab-pill"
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

      <div
        role="tabpanel"
        id={`financial-ledger-panel-${activeTab}`}
        aria-labelledby={`financial-ledger-tab-${activeTab}`}
      >
        {activeTab === 'sheet' && (
          <BalanceSheetView
            user={user}
            isCommitteeStaff={isGovernanceCommittee}
            config={config}
            fundSources={fundSources || null}
            monthlyLiquidityPlan={monthlyLiquidityPlan || null}
            onViewMemberProfile={onViewMemberProfile}
            workspace={workspace}
            connectingGoogle={connectingGoogle}
            googleAuthError={googleAuthError}
            onClearGoogleAuthError={onClearGoogleAuthError}
            onConnectGoogle={onConnectGoogle}
            onDisconnectGoogle={onDisconnectGoogle}
            onConfigUpdated={onConfigUpdated}
          />
        )}

        {activeTab === 'transactions' && canViewTransactions && (
          <TransactionHistoryView
            contributions={contributions}
            loans={loans}
            config={config}
            user={user}
            isCommitteeStaff={isCommitteeStaff}
            loading={contributionsLoading || loansLoading}
            onNavigate={onNavigate}
            onViewMemberProfile={onViewMemberProfile}
          />
        )}

        {activeTab === 'payment-orders' && (
          <MonthlyPaymentOrdersView
            user={user}
            config={config}
            isGovernanceCommittee={isGovernanceCommittee}
            onNavigateToMyPayment={onNavigateToMyPayment}
            onNavigateToCommittees={
              canNavigateToCommittees ? onNavigateToCommittees : undefined
            }
            onNavigateToNotifications={onNavigateToNotifications}
            onNavigateToP2pDesk={canNavigateToP2pDesk ? onNavigateToP2pDesk : undefined}
            onViewMemberProfile={onViewMemberProfile}
          />
        )}
      </div>
    </div>
  );
}
