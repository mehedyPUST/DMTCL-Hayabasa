# Jiran (جيران / জীরান) — Domain Naming & Glossary Note

Unified mapping between **user-facing domain language** (English, Bangla, Arabic) and **internal codebase / API / database identifiers** (renamed cleanly for a fresh database).

## Branding

| Context | Name |
| --- | --- |
| English UI / PDFs / Emails | `Jiran` |
| Bangla UI / Constitution | `জীরান` |
| Arabic Emblem / Subtitle | `جيران` |
| Full Title | `Jiran — Joint Capital & Housing Fund Group (2027–2031)` / `জীরান — যৌথ মূলধন ও আবাসন তহবিল গ্রুপ` |
| Legacy Infrastructure Keys (kept for runtime compatibility) | `amanah_session`, `amanah_theme`, `amanah_locale`, `X-Amanah-Session`, `data/amanah-database.json`, `AmanahLogo`, `MyAmanahView` |

## Core Financial Terms (Unified Frontend + Backend + DB)

| User-Facing (EN) | User-Facing (BN) | Database / Types / Code | API Routes / Nav / Query Keys |
| --- | --- | --- | --- |
| **Monthly Savings** | **মাসিক সঞ্চয়** | `savings`, `Saving`, `SavingRateReviewRecord`, `fundConfig.monthlySavingAmount`, `DATABASE_COLLECTIONS.savings` | `/api/savings`, `monthly-savings`, `verify-savings`, `pay-monthly-savings`, `queryKeys.dashboard.savings()` |
| **Qard Hasan (0% Loan)** | **কর্জে হাসানা** | `qardHasans`, `QardHasanRequest`, `SignedQardHasanApplicationDocument`, `fundConfig.maxQardHasanAmount`, `fundConfig.qardHasanSavingsCapPct`, `DATABASE_COLLECTIONS.qardHasans` | `/api/qard-hasan`, `qard-hasan`, `request-qard-hasan`, `queryKeys.dashboard.qardHasans()` |
| **Member Share / Cap** | **সদস্য / শেয়ার** | `users`, `maxMembersCap` (`18`) | `/api/members` |
| **Management Committee** | **পরিচালনা কমিটি** | `shuraMembers`, `shura_member` | — |
| **Accounts Committee** | **হিসাব কমিটি** | `accountsMembers`, `accounts_committee` | — |
| **Bank Account Holders** | **একাউন্ট ধারক** | `bankHolderMembers`, `bank_holder` | — |

## Notes

- **Clean DB rename completed:** `data/amanah-database.json`, MongoDB collection registry (`DATABASE_COLLECTIONS.savings`, `DATABASE_COLLECTIONS.qardHasans`), Express API routes (`/api/savings`, `/api/qard-hasan`), React Query keys, i18n keys (`Savings`, `QardHasans`), audit log actions (`SAVING_*`, `QARD_HASAN_*`), realtime SSE events (`saving:*`, `qardHasan:*`), upload filename categories (`saving-receipt-*`, `qard-hasan-repayment-slip-*`), and all 43 test suites use the unified semantic naming.
- **Stable file paths:** Existing `.ts`/`.tsx` filenames on disk (such as `contributionsAndP2p.ts`, `loans.ts`, `ContributionsView.tsx`, `LoansView.tsx`) were kept intact so module imports remain unchanged.
