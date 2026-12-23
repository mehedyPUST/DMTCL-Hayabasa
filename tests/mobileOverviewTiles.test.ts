import { describe, expect, it } from 'vitest';
import enMessages from '../src/i18n/messages/en.json' with { type: 'json' };
import bnMessages from '../src/i18n/messages/bn.json' with { type: 'json' };
import {
  areMobileOverviewConfigsEqual,
  DEFAULT_MOBILE_ADMIN_OVERVIEW_ICONS,
  DEFAULT_MOBILE_MEMBER_OVERVIEW_ICONS,
  filterMobileTileCatalog,
  MOBILE_MEMBER_TILE_CATALOG,
  resolveMemberMobileOverviewIcons,
  sanitizeMobileMemberOverviewIcons,
  shouldShowManagerTileBadge,
} from '../src/utils/mobileOverviewTiles.ts';

describe('mobileOverviewTiles sanitization & resolution', () => {
  it('filters unknown IDs, enforces uniqueness across sections, and strips manager-only icons unless permitted', () => {
    const cleanedMember = sanitizeMobileMemberOverviewIcons(
      {
        services: ['my-amanah', 'unknown-tile', 'qard-hasan', 'committee-desk', 'my-amanah'],
        more: ['qard-hasan', 'notifications', 'member-registry', 'voting'],
      },
      { allowManagerTiles: false }
    );

    expect(cleanedMember).toEqual({
      services: ['my-amanah', 'qard-hasan'],
      more: ['notifications', 'voting'],
    });

    const cleanedManager = sanitizeMobileMemberOverviewIcons(
      {
        services: ['committee-desk', 'qard-hasan'],
        more: ['member-registry', 'committee-desk'],
      },
      { allowManagerTiles: true }
    );

    expect(cleanedManager).toEqual({
      services: ['committee-desk', 'qard-hasan'],
      more: ['member-registry'],
    });

    const migratedLegacy = sanitizeMobileMemberOverviewIcons(
      {
        services: ['quard-hasan', 'manager-desk'],
        more: ['notification', 'manager-contributions', 'manager-loans', 'manager-installments'],
      },
      { allowManagerTiles: true }
    );

    expect(migratedLegacy).toEqual({
      services: ['qard-hasan', 'committee-desk'],
      more: ['notifications', 'verify-contributions', 'review-qard-hasan', 'verify-installments'],
    });
  });

  it('allows all extended action, sheet, and public portal icons for members and manager desk shortcuts for managers', () => {
    const nonManagerIds = MOBILE_MEMBER_TILE_CATALOG.filter((item) => !item.managerOnly).map(
      (item) => item.id
    );
    const managerIds = MOBILE_MEMBER_TILE_CATALOG.filter((item) => item.managerOnly).map(
      (item) => item.id
    );

    expect(nonManagerIds).toContain('request-loan');
    expect(nonManagerIds).toContain('meetings');
    expect(nonManagerIds).toContain('monthly-pulse');
    expect(nonManagerIds).toContain('active-borrowers');
    expect(nonManagerIds).toContain('approval-queues');
    expect(nonManagerIds).toContain('how-it-works');
    expect(nonManagerIds).toContain('about');
    expect(nonManagerIds).toContain('faq');
    expect(nonManagerIds).toContain('public-website');
    expect(managerIds).toContain('verify-contributions');
    expect(managerIds).toContain('review-qard-hasan');
    expect(managerIds).toContain('verify-installments');

    const memberAttemptWithAll = sanitizeMobileMemberOverviewIcons(
      {
        services: ['request-loan', 'meetings', 'monthly-pulse', 'verify-contributions'],
        more: ['how-it-works', 'about', 'faq', 'public-website', 'active-borrowers', 'approval-queues'],
      },
      { allowManagerTiles: false }
    );
    expect(memberAttemptWithAll).toEqual({
      services: ['request-loan', 'meetings', 'monthly-pulse'],
      more: ['how-it-works', 'about', 'faq', 'public-website', 'active-borrowers', 'approval-queues'],
    });

    const managerAttemptWithAll = sanitizeMobileMemberOverviewIcons(
      {
        services: ['verify-contributions', 'review-qard-hasan'],
        more: ['verify-installments', 'request-loan'],
      },
      { allowManagerTiles: true }
    );
    expect(managerAttemptWithAll).toEqual({
      services: ['verify-contributions', 'review-qard-hasan'],
      more: ['verify-installments', 'request-loan'],
    });
  });

  it('rejects non-object or malformed payloads cleanly', () => {
    expect(sanitizeMobileMemberOverviewIcons(null)).toBeNull();
    expect(sanitizeMobileMemberOverviewIcons([])).toBeNull();
    expect(sanitizeMobileMemberOverviewIcons({ services: 'voting', more: [] })).toBeNull();
  });

  it('resolves priority user > coop > default and auto-attaches manager tiles only until manager customizes personally', () => {
    const builtInMember = resolveMemberMobileOverviewIcons({
      userIcons: null,
      coopIcons: null,
      isManager: false,
    });
    expect(builtInMember).toEqual(DEFAULT_MOBILE_MEMBER_OVERVIEW_ICONS);

    const builtInManager = resolveMemberMobileOverviewIcons({
      userIcons: null,
      coopIcons: null,
      isManager: true,
    });
    expect(builtInManager.more).toContain('committee-desk');
    expect(builtInManager.more).toContain('member-registry');

    const coopOverride = resolveMemberMobileOverviewIcons({
      userIcons: null,
      coopIcons: {
        services: ['my-amanah', 'pay-monthly-contribution'],
        more: ['voting', 'notifications'],
      },
      isManager: false,
    });
    expect(coopOverride).toEqual({
      services: ['my-amanah', 'pay-monthly-contribution'],
      more: ['voting', 'notifications'],
    });

    const personalOverride = resolveMemberMobileOverviewIcons({
      userIcons: {
        services: ['voting'],
        more: ['my-profile'],
      },
      coopIcons: {
        services: ['my-amanah', 'pay-monthly-contribution'],
        more: ['voting', 'notifications'],
      },
      isManager: true,
    });
    expect(personalOverride).toEqual({
      services: ['voting'],
      more: ['my-profile'],
    });
  });

  it('compares configurations accurately', () => {
    expect(
      areMobileOverviewConfigsEqual(
        DEFAULT_MOBILE_MEMBER_OVERVIEW_ICONS,
        {
          services: [...DEFAULT_MOBILE_MEMBER_OVERVIEW_ICONS.services],
          more: [...DEFAULT_MOBILE_MEMBER_OVERVIEW_ICONS.more],
        }
      )
    ).toBe(true);

    expect(
      areMobileOverviewConfigsEqual(DEFAULT_MOBILE_MEMBER_OVERVIEW_ICONS, {
        services: ['voting'],
        more: ['charter'],
      })
    ).toBe(false);
  });

  it('supports admin tile sanitization while filtering member-only and admin-only permissions accurately', () => {
    const cleanedForAdmin = sanitizeMobileMemberOverviewIcons(
      {
        services: ['site-settings', 'pay-monthly-contribution', 'committee-desk', 'qard-hasan'],
        more: ['site-activity', 'request-loan', 'my-amanah', 'verify-contributions'],
      },
      { allowManagerTiles: true, allowAdminTiles: true }
    );

    expect(cleanedForAdmin).toEqual({
      services: ['site-settings', 'committee-desk'],
      more: ['site-activity', 'verify-contributions'],
    });

    const cleanedForManager = sanitizeMobileMemberOverviewIcons(
      {
        services: ['site-settings', 'committee-desk', 'pay-monthly-contribution'],
        more: ['site-activity', 'review-qard-hasan'],
      },
      { allowManagerTiles: true, allowAdminTiles: false }
    );

    expect(cleanedForManager).toEqual({
      services: ['committee-desk', 'pay-monthly-contribution'],
      more: ['review-qard-hasan'],
    });
  });

  it('resolves admin defaults independently of member coop overrides and honors personal admin customizations', () => {
    const adminDefault = resolveMemberMobileOverviewIcons({
      userIcons: null,
      coopIcons: {
        services: ['pay-monthly-contribution', 'qard-hasan'],
        more: ['my-amanah'],
      },
      isManager: false,
      isAdmin: true,
    });
    expect(adminDefault).toEqual(DEFAULT_MOBILE_ADMIN_OVERVIEW_ICONS);

    const adminPersonal = resolveMemberMobileOverviewIcons({
      userIcons: {
        services: ['site-settings', 'member-registry', 'committee-desk'],
        more: ['site-activity', 'voting'],
      },
      coopIcons: null,
      isManager: false,
      isAdmin: true,
    });
    expect(adminPersonal).toEqual({
      services: ['site-settings', 'member-registry', 'committee-desk'],
      more: ['site-activity', 'voting'],
    });
  });

  it('filters catalog accurately per role and suppresses misleading Manager badge for Admin governance tiles', () => {
    const memberIds = filterMobileTileCatalog({ allowManagerTiles: false, allowAdminTiles: false }).map(
      (i) => i.id
    );
    expect(memberIds).toContain('pay-monthly-contribution');
    expect(memberIds).not.toContain('committee-desk');
    expect(memberIds).not.toContain('site-settings');

    const adminIds = filterMobileTileCatalog({ allowManagerTiles: true, allowAdminTiles: true }).map(
      (i) => i.id
    );
    expect(adminIds).toContain('site-settings');
    expect(adminIds).toContain('committee-desk');
    expect(adminIds).not.toContain('pay-monthly-contribution');
    expect(adminIds).not.toContain('request-loan');

    expect(
      shouldShowManagerTileBadge({ id: 'member-registry', managerOnly: true }, { allowAdminTiles: true })
    ).toBe(false);
    expect(
      shouldShowManagerTileBadge({ id: 'committee-desk', managerOnly: true }, { allowAdminTiles: true })
    ).toBe(false);
    expect(
      shouldShowManagerTileBadge(
        { id: 'verify-contributions', managerOnly: true },
        { allowAdminTiles: true }
      )
    ).toBe(true);
    expect(
      shouldShowManagerTileBadge({ id: 'committee-desk', managerOnly: true }, { allowAdminTiles: false })
    ).toBe(true);
  });

  it('maintains MobileIconEditor translation key parity between en and bn', () => {
    const enKeys = Object.keys(enMessages.MobileIconEditor).sort();
    const bnKeys = Object.keys(bnMessages.MobileIconEditor).sort();
    expect(enKeys).toEqual(bnKeys);
    expect(enKeys).toContain('clearSearch');
  });
});
