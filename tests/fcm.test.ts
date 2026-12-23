import { describe, expect, it } from 'vitest';
import type { DatabaseState } from '../src/server/database.ts';
import {
  getPublicFirebaseWebConfig,
  pruneInvalidFcmTokensInState,
  removeFcmDeviceTokenInState,
  resolveNotificationTargetUrl,
  upsertFcmDeviceTokenInState,
} from '../src/server/pushNotificationService.ts';

function createMinimalVault(): DatabaseState {
  return {
    users: [],
    fundConfig: {
      id: 'default-config',
      fundName: 'Amanah',
      currency: 'BDT',
      monthlySavingAmount: 5000,
      maxQardHasanAmount: 50000,
      maxInstallmentMonths: 10,
      voteThresholdNumerator: 2,
      voteThresholdDenominator: 3,
      maturityDate: '2036-12-31',
      halalInvestmentThesis: 'Vision 36',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'System',
    },
    savings: [],
    qardHasans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
    fcmTokens: [],
  };
}

describe('Firebase Cloud Messaging (FCM) server service', () => {
  it('loads public Firebase web config from firebase-applet-config.json', () => {
    const cfg = getPublicFirebaseWebConfig();
    expect(cfg).not.toBeNull();
    expect(cfg?.projectId).toBeTruthy();
    expect(cfg?.messagingSenderId).toBeTruthy();
    expect(cfg?.appId).toBeTruthy();
  });

  it('upserts, deduplicates, re-binds across users, and caps FCM tokens per user', () => {
    const state = createMinimalVault();

    // Register 11 tokens for usr-1 -> capped at 10 newest
    for (let i = 1; i <= 11; i++) {
      upsertFcmDeviceTokenInState(state, {
        userId: 'usr-1',
        token: `token-device-${String(i).padStart(2, '0')}-abcdef1234567890`,
        platform: 'pwa',
        userAgentLabel: `Device ${i}`,
        nowIso: new Date(Date.UTC(2026, 0, i)).toISOString(),
      });
    }

    const usr1Tokens = (state.fcmTokens || []).filter((t) => t.userId === 'usr-1');
    expect(usr1Tokens.length).toBe(10);
    expect(usr1Tokens.some((t) => t.token.startsWith('token-device-01'))).toBe(false);
    expect(usr1Tokens.some((t) => t.token.startsWith('token-device-11'))).toBe(true);

    // Re-binding an existing token to usr-2 moves ownership cleanly without duplicating
    const rebound = upsertFcmDeviceTokenInState(state, {
      userId: 'usr-2',
      token: 'token-device-11-abcdef1234567890',
      platform: 'web',
    });
    expect(rebound.isNew).toBe(true);
    expect((state.fcmTokens || []).filter((t) => t.token === 'token-device-11-abcdef1234567890')).toHaveLength(1);
    expect((state.fcmTokens || []).find((t) => t.token === 'token-device-11-abcdef1234567890')?.userId).toBe('usr-2');
  });

  it('removes user tokens and prunes invalid tokens cleanly', () => {
    const state = createMinimalVault();
    upsertFcmDeviceTokenInState(state, {
      userId: 'usr-1',
      token: 'valid-token-usr1-00000000000001',
      platform: 'web',
    });
    upsertFcmDeviceTokenInState(state, {
      userId: 'usr-1',
      token: 'stale-token-usr1-00000000000002',
      platform: 'pwa',
    });
    upsertFcmDeviceTokenInState(state, {
      userId: 'usr-2',
      token: 'valid-token-usr2-00000000000003',
      platform: 'android',
    });

    const pruned = pruneInvalidFcmTokensInState(state, ['stale-token-usr1-00000000000002']);
    expect(pruned).toBe(1);
    expect(state.fcmTokens?.map((t) => t.token)).toEqual([
      'valid-token-usr2-00000000000003',
      'valid-token-usr1-00000000000001',
    ]);

    const removed = removeFcmDeviceTokenInState(state, 'usr-1', 'valid-token-usr1-00000000000001');
    expect(removed).toBe(1);
    expect(state.fcmTokens?.map((t) => t.userId)).toEqual(['usr-2']);
  });

  it('resolves deep-link dashboard URLs per notification type and recipient role', () => {
    expect(resolveNotificationTargetUrl('saving_accepted', 'member')).toBe(
      '/dashboard?page=monthly-savings'
    );
    expect(resolveNotificationTargetUrl('saving_placed_manager', 'admin')).toBe(
      '/dashboard?page=governance-desk'
    );
    expect(
      resolveNotificationTargetUrl('qard_hasan_vote_requested', 'admin', 'Loan Ready to Initiate Vote')
    ).toBe('/dashboard?page=governance-desk');
    expect(resolveNotificationTargetUrl('qard_hasan_vote_requested', 'member', 'Vote now on Qard Hasan')).toBe(
      '/dashboard?page=voting'
    );
    expect(resolveNotificationTargetUrl('p2p_payment_assigned', 'member', 'P2P Monthly Savings Assigned')).toBe(
      '/dashboard?page=monthly-savings'
    );
    expect(resolveNotificationTargetUrl('p2p_payment_assigned', 'member', 'P2P Loan Installment Assigned')).toBe(
      '/dashboard?page=qard-hasan'
    );
    expect(resolveNotificationTargetUrl('meeting_scheduled', 'member')).toBe(
      '/dashboard?page=notifications'
    );
    expect(resolveNotificationTargetUrl('member_code_updated', 'member')).toBe(
      '/dashboard?page=my-profile'
    );
  });

  it('includes committee desk tab and target session role for dual-role push deep links', () => {
    const shuraAccess = {
      isShuraMember: true,
      isAccountsMember: false,
      isBankHolderMember: false,
      isSmsReceiver: false,
    };
    const accountsAccess = {
      isShuraMember: false,
      isAccountsMember: true,
      isBankHolderMember: false,
      isSmsReceiver: false,
    };
    const bankSmsAccess = {
      isShuraMember: false,
      isAccountsMember: false,
      isBankHolderMember: true,
      isSmsReceiver: true,
    };
    const dualShuraAccounts = {
      isShuraMember: true,
      isAccountsMember: true,
      isBankHolderMember: false,
      isSmsReceiver: false,
    };

    expect(
      resolveNotificationTargetUrl('qard_hasan_shura_review_requested', 'member', 'Shura Verification Needed: Ali', {
        committeeAccess: shuraAccess,
        isAdmin: false,
        isMember: true,
      })
    ).toBe('/dashboard?page=shura-desk&tab=qard-hasan&role=shura_member');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_accounts_handover',
        'member',
        'Accounts Disbursement Required: Ali (QH-202612-0001)',
        { committeeAccess: accountsAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=accounts-desk&tab=qard-hasan&role=accounts_committee');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_accounts_handover',
        'member',
        'Forwarded to Accounts Committee (QH-202612-0001)',
        {
          committeeAccess: shuraAccess,
          isBorrowerOfRelatedQardHasan: true,
          isAdmin: false,
          isMember: true,
        }
      )
    ).toBe('/dashboard?page=qard-hasan&role=member');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_accounts_handover',
        'member',
        'Funding Plan Decided (Central Account): QH-202612-0001',
        {
          committeeAccess: accountsAccess,
          isBorrowerOfRelatedQardHasan: true,
          isAdmin: false,
          isMember: true,
        }
      )
    ).toBe('/dashboard?page=qard-hasan&role=member');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_accounts_handover',
        'member',
        'Cheque Disbursement Ready: QH-202612-0001 (50000 BDT)',
        { committeeAccess: bankSmsAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=bank-desk&tab=savings&role=bank_holder');

    expect(
      resolveNotificationTargetUrl(
        'saving_placed_manager',
        'member',
        'Central Account Savings Verification: Ali (2026-12)',
        { committeeAccess: bankSmsAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=bank-desk&tab=savings&role=bank_holder');

    expect(
      resolveNotificationTargetUrl(
        'saving_placed_manager',
        'member',
        'Central Account Savings Verification: Ali (2026-12)',
        { committeeAccess: accountsAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=accounts-desk&tab=savings&role=accounts_committee');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_repayment_notice',
        'member',
        'Central Account Kisti Verification: QH-202612-0001 Installment #1',
        { committeeAccess: bankSmsAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=bank-desk&tab=installments&role=bank_holder');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_repayment_notice',
        'member',
        'Loan Reschedule Request: QH-202612-0001 (Ali)',
        { committeeAccess: accountsAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=accounts-desk&tab=qard-hasan&role=accounts_committee');

    expect(
      resolveNotificationTargetUrl(
        'saving_accepted',
        'member',
        'Savings Accepted: 3000 BDT (2026-12)',
        { committeeAccess: shuraAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=monthly-savings&role=member');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_vote_requested',
        'member',
        'Opinion Ballot Open — Qard Hasan Vote: Ali',
        { committeeAccess: accountsAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=voting&role=member');

    expect(
      resolveNotificationTargetUrl(
        'qard_hasan_vote_requested',
        'member',
        'Opinion Ballot Open — Qard Hasan Vote: Ali',
        { committeeAccess: dualShuraAccounts, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=voting&role=shura_member');

    expect(
      resolveNotificationTargetUrl(
        'decision_vote_requested',
        'member',
        'New Poll Open',
        { committeeAccess: shuraAccess, isAdmin: false, isMember: true }
      )
    ).toBe('/dashboard?page=voting');

    expect(
      resolveNotificationTargetUrl('member_code_updated', 'member', 'Account ID Updated', {
        committeeAccess: shuraAccess,
        isAdmin: false,
        isMember: true,
      })
    ).toBe('/dashboard?page=my-profile&role=member');

    expect(
      resolveNotificationTargetUrl('member_code_updated', 'admin', 'Account ID Updated', {
        isAdmin: true,
        isMember: false,
      })
    ).toBe('/dashboard?page=my-profile');

    expect(
      resolveNotificationTargetUrl('signup_pending_admin', 'admin', 'New Member Signup Pending Approval', {
        isAdmin: true,
        isMember: false,
      })
    ).toBe('/dashboard?page=member-registry&role=admin');
  });
});
