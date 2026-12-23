'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  LayoutGrid,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import { queryKeys } from '../../lib/queryKeys.ts';
import { api } from '../../utils/api.ts';
import { formatShortDate } from '../../utils/format.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { MotionCard, type CardHue } from '../layout/MotionCard.tsx';

type CharterLanguage = 'en' | 'bn';

interface CharterSection {
  code: string;
  title: string;
  summary: string;
  points: string[];
}

const DEFAULT_CONSTITUTION_PDF_URL = '/documents/amanah-cooperative-constitution.pdf';
const DEFAULT_CONSTITUTION_PDF_NAME =
  'amanah-cooperative-constitution.pdf';

const CHARTER_SECTIONS_EN: CharterSection[] = [
  {
    code: 'Articles 01–04',
    title: 'Identity, Core Objectives, Membership & Term (2027–2036)',
    summary:
      'Operates as the Savings, Investment and Interest-Free Loan Fund Group (Platform) from Jan 2027 to Dec 2036, capped strictly at 20 members and 20 shares.',
    points: [
      'Article 1 — Name & Identity: Officially named the Savings, Investment and Interest-Free Loan Fund Group (referred to as the "Platform"), operating from January 2027 through December 2036.',
      'Article 2 — Aim & Objectives: Pool joint capital through monthly savings for Halal investment while using accumulated funds for interest-free Qard Hasan loans. Objectives include building a strong member community, serving vital avenues of Deen, fostering shared economic prosperity, and saving/investing strictly along interest-free Halal paths.',
      'Article 3 — Membership & Conduct: Applicants submit the designated form with 1 photo, National ID copies (member & nominee), and a non-refundable BDT 200 fee into the Misc Expense Fund (Art. 6). Members must observe regular Salah, stay vigilant on Halal/Haram, love respected Islamic scholars, and be eager to serve Islam. Primarily campus members join; external acquaintances require 75% total member consent plus Art. 3.3 qualifications.',
      'Article 4 — Term & Share Cap: Operations start January 2027, capped at maximum 20 members and 20 shares. New enrollment closes July 2027; late joiners up to July 2027 must settle all prior months’ arrears in full. Term ends December 2036, with renewal decided unanimously by all members.',
    ],
  },
  {
    code: 'Articles 05–07',
    title: 'Monthly Savings (৳3,000), Joint Accounts & Halal Income',
    summary:
      'Sets BDT 3,000 monthly savings per share due by the 10th, chequebook-only 3-holder joint banking custody, member-borne MFS fees, and personal Zakat responsibility.',
    points: [
      'Article 5 — Monthly Savings: Monthly savings are BDT 3,000 per share due by the 10th of each month. One deposit slip copy goes to the Accounting Committee while members keep originals; inability to pay on time requires prior notice to Management. Every 6 months (June & December policy meetings), the monthly savings rate is reviewed—and may remain unchanged or be adjusted with 75% total member consent.',
      'Article 6 — Joint Accounts & Misc Fund: Members deposit savings into a mutually chosen bank joint account (Current Account preferred) held by 3 Account Holders; extra joint accounts may open as balances grow. Withdrawals follow Shura/Board decisions via chequebook only — no bank apps or ATM/debit cards. Bank service/maintenance charges are borne equally from the main account. Separate Misc Expense Fund (BDT 200 entry fees + meeting levies) covers operations. Banking is the primary rail; members using MFS (bKash/Nagad/Rocket) bear extra transfer charges personally.',
      'Article 7 — Halal Income & Zakat: Any Haram loss linked to an individual follows a final Shariah ruling. Any incidental bank interest is spent per Islamic Scholars’ advice. Zakat on accumulated savings is each member’s personal responsibility.',
    ],
  },
  {
    code: 'Articles 08–09',
    title: '75% Investment Policy & Interest-Free Qard Hasan',
    summary:
      'Requires 75% total member approval for investments and property decisions, caps Qard Hasan at ৳50,000 or 75% savings (max 1 active loan), and allows unanimous Shura emergency fast-track.',
    points: [
      'Article 8 — Investment Policy: Any investment, land buy/sell, or construction start requires 75% approval of total members (15 of 20). Ventures must be strictly Halal and interest-free, vetted for Shariah compliance, backed by legal stamps/caution, and circulated in writing (sector, amount, risk, timeline). General meeting decides when the first investment begins. Investment Committee TA/DA allowances are borne proportionally by member share.',
      'Article 9 — Qard Hasan (0% Interest Loan): From Jan 2027, per share members may borrow interest-free up to BDT 50,000 or 75% of savings, whichever is lower, repayable over max 10 months (scaled within the final 10 months of 2036). Only 1 active Qard Hasan per member at a time (apply again only after settling the active loan).',
      'Article 9 (Dispatch & Fast-Track): Disbursed subject to uncommitted cash liquidity following application queue order (Shura may prioritize emergencies) upon written application to Shura. In extreme emergencies, if all 5 Shura members unanimously agree, Qard Hasan within Art. 9.1 limits may be issued via cheque signed by 2 Account Holders.',
    ],
  },
  {
    code: 'Articles 10–12',
    title: 'Exit, Arrears Cancellation, Share Transfer & Inheritance',
    summary:
      'Defines 12-month exit waiting period prior to first investment, 3/7-month arrears reinstatement, 6-monthly share valuation, and Shariah Faraiz inheritance custody.',
    points: [
      'Article 10 — Voluntary Exit & Arrears: Exiting before the first investment requires Shura review of reasonable cause, with savings refunded at least 12 months after application. Post-first-investment exit settles from liquidity or upon accumulation, deducting dues/loans. Once voluntarily exited, rejoining is not permitted. 3 unpaid months cancel membership (2-month reinstatement window via BDT 200 fee, Re-joining form, and full arrears); 7 consecutive unpaid months mean permanent cancellation unless written pledge, full arrears settlement, and Shura approval are granted.',
      'Article 10 (Misconduct & Capital Protection): Misconduct or disruption against platform principles leads to cancellation after at least 3 written warnings via Shura (or verified 75% written complaint plus 3 written chances to reform). Member capital and profit can never be confiscated; verified dues are deducted only upon formal Board notice.',
      'Articles 11–12 — Share Transfer (6-Month Valuation) & Inheritance: Departing members after the first investment transfer shares to qualified acquaintances (Art. 3.3 + form + BDT 200), existing members (prioritizing fewer shares), or settle via fund payout (Art. 10.1) at the 6-monthly Board share valuation. Upon death, savings, profit, and shares pass per Shariah Faraiz via the Nominee as trustee (Ameen); heirs may nominate one person with Shura approval to continue or settle per Art. 10.1/11, offsetting any Qard Hasan balance.',
    ],
  },
  {
    code: 'Articles 13–14',
    title: '5-Member Shura & 4-Member Savings Committees + Rotation',
    summary:
      'Elects 5 Shura Committee members and a 4-member Savings Accounts Committee for 1-year terms with December rotation, 6th-of-month loan reporting, and 15th-of-month bank statements.',
    points: [
      'Article 13 — Management / Shura Committee (5 Members): Members select 5 Shura members via consultation (Mashwara) who are active, diligent in management, land/flat affairs, and non-profit work, plus the SMS-receiving Account Holder ex officio. Duties include monthly meetings with written Meeting Minutes distributed to all, Qard Hasan processing, publishing active/pending/approved Qard Hasan counts by the 6th monthly, resolving disputes, and steering platform operations.',
      'Article 13.5 — 1-Year Term & Rotation: Shura & Accounting Committees serve 1-year terms reshuffled each December. 4 ordinary Shura members and 3 ordinary Accounting members rotate out; Account Holders do not rotate automatically (changed only by 75% General Meeting vote). Outgoing members may join the other committee next term, or wait 1 full year to return to the same committee. No member (except the SMS Account Holder) sits on both committees simultaneously.',
      'Article 14 — Savings Accounts Committee (4 Members): Includes the SMS-receiving Account Holder permanently plus 3 ordinary members. They maintain per-member Excel ledgers, log Qard Hasan flows separately, and share bank statements and full account lists in the member group by the 15th of every month.',
    ],
  },
  {
    code: 'Articles 15–16',
    title: 'General Meeting (18th Monthly), 75% Decisions & Annual Audit',
    summary:
      'Holds General Meetings every 18th (policy reviews in June & December), enforces >50% quorum and 75% major-decision consensus, and mandates an independent December audit.',
    points: [
      'Article 15 — General Assembly & Voting: Maximum 20 members (1 vote each). Ordinary meetings convene on the 18th of each English month; policy matters are reviewed only in June & December. Special meetings convene on 7 days notice (3 days urgent) by committee call or 5 members’ written request. Amendment proposals require 7 days prior notice.',
      'Article 15 (Quorum & Approval Thresholds): Meeting quorum is >50% (11 of 20). Routine decisions pass by simple majority of attendees when quorum holds. Major financial/structural decisions (investments, land buy/sell, construction start, savings increases, constitution amendments) require at least 75% of total members (15 of 20; written or verifiable digital absentee consent permitted). Interest-free and Shariah compliance policies are unchangeable.',
      'Article 16 — Transparency & Annual Audit: Platform remains free from personal or institutional influence, keeping hard and soft copies of all records. Two members outside both Shura and Accounting Committees audit accounts every December. Members with personal interest in any Qard Hasan or investment vote recuse themselves.',
    ],
  },
  {
    code: 'Articles 17–20',
    title: 'Member Duty, Property Title, VISION-36 & Long-Term Goals',
    summary:
      'Mandates joint share-based property registration with nominee agreements, 1 land share per share under VISION-36, and non-binding long-term educational and housing aspirations.',
    points: [
      'Articles 17–18 — Stewardship & Property Registration: Members support local investments/social projects physically or by phone. Land/property is registered in all members’ names proportionally to shares with a written nominee/sale/inheritance/mutation agreement; mutation and property expenses are shared proportionally; buying/selling/construction requires 75% consent (Art. 15.3).',
      'Article 19 — VISION-36: Achieve 1 land share per member share within 10 years (extended by Shura/Board if needed, or distributed early with surplus reinvested into a new vision).',
      'Article 20 — Long-Term Aspirations (Non-Binding): Subject to capacity and Shura decision (not compulsory): Islamic schools in at least 3 districts, Maktabs in northern and hill-tract districts, and a residential housing society in each City Corporation with a Masjid/Hifzkhana complex, Islamic school, Qawmi madrasah (Madani + General), 100% prayer-observant modest community, play area, park, and swimming pond.',
    ],
  },
  {
    code: 'Articles 21–22',
    title: 'Dispute Resolution, 75% Amendments & Orderly Wind-Down',
    summary:
      'Refers Shariah questions to majority Islamic scholars, requires 75% total member approval to amend the constitution, and defines 3–4 month wind-down and 2036 settlement rules.',
    points: [
      'Article 21 — Dispute Resolution & Amendments: Unforeseen issues are resolved by Shura consultation or a member advisory assembly. Shariah differences follow consensus of mainstream scholars (Jamhur Ulama-e-Kiram). Amending, adding, or removing any constitutional clause requires 75% consent of total members.',
      'Article 22 — Force Majeure & Project Completion: If severe disruption occurs due to lack of stable leadership, Shura/Board must wind down operations within 3–4 months and refund shareholders (or disburse phased payouts proportionally as invested land/assets are sold). At term end (December 2036), unless unanimously extended, final accounts settle and assets/funds distribute per share.',
    ],
  },
];

const CHARTER_SECTIONS_BN: CharterSection[] = [
  {
    code: 'ধারা ০১–০৪',
    title: 'পরিচিতি, লক্ষ্য-উদ্দেশ্য, সদস্যপদ ও মেয়াদ (২০২৭–২০৩৬)',
    summary:
      'Savings, Investment and Interest-Free Loan Fund Group (প্ল্যাটফর্ম) নামে জানুয়ারি ২০২৭ থেকে ডিসেম্বর ২০৩৬ পর্যন্ত সর্বোচ্চ ২০ জন সদস্য ও ২০টি শেয়ার নিয়ে পরিচালিত।',
    points: [
      'ধারা ১ — নাম ও পরিচিতি: সংগঠনের নাম Savings, Investment and Interest-Free Loan Fund Group (সঞ্চয়, বিনিয়োগ ও সুদমুক্ত ঋণ তহবিল গ্রুপ); গঠনতন্ত্রে একে "প্ল্যাটফর্ম" বলা হবে। কার্যক্রম জানুয়ারি ২০২৭ থেকে ডিসেম্বর ২০৩৬ পর্যন্ত চলবে।',
      'ধারা ২ — লক্ষ্য ও উদ্দেশ্য: ভবিষ্যৎ বিনিয়োগের জন্য সঞ্চয়ের মাধ্যমে যৌথ মূলধন গঠন এবং জমাকৃত মূলধন সদস্যদের প্রয়োজনে কর্জে হাসানা হিসেবে ব্যবহার। উদ্দেশ্য: শক্তিশালী কমিউনিটি গড়া, দ্বীনের গুরুত্বপূর্ণ শাখায় খিদমত, অর্থনৈতিকভাবে সমৃদ্ধ হওয়া এবং সুদমুক্ত ও হালাল পথে সঞ্চয় ও বিনিয়োগ করা।',
      'ধারা ৩ — সদস্যপদ ও যোগ্যতা: নির্ধারিত ফরমের সাথে ১ কপি ছবি, সদস্য ও নমিনি উভয়ের জাতীয় পরিচয়পত্রের কপি এবং ২০০ টাকা (অফেরতযোগ্য, ধারা ৬-এর বিবিধ খরচ তহবিলে জমা) দিতে হবে। সদস্যকে অবশ্যই নামাজী, হালাল-হারামে সর্বদা সতর্ক, দেশের শ্রেষ্ঠ ওলামায়ে কেরামকে মহব্বতকারী এবং দ্বীন-ইসলামের খিদমতে আগ্রহী হতে হবে। প্রাথমিকভাবে ক্যাম্পাসের সদস্যরা যুক্ত হবেন; ক্যাম্পাসের বাইরের পরিচিত কেউ হতে চাইলে মোট সদস্যের ৭৫% সম্মতি ও ধারা ৩.৩-এর বৈশিষ্ট্য পূরণ করতে হবে।',
      'ধারা ৪ — মেয়াদ ও সদস্যসংখ্যা: কার্যক্রম জানুয়ারি ২০২৭ থেকে শুরু; মোট সদস্য ও শেয়ার সংখ্যা সর্বোচ্চ ২০। নতুন সদস্য নেওয়ার শেষ সময় জুলাই ২০২৭ (এরপর আর নেওয়া হবে না); জুলাই ২০২৭-এর মধ্যে যোগ দিলে আগের সব মাসের বকেয়া সঞ্চয় একসাথে পরিশোধ করতে হবে। প্রকল্পের মেয়াদ ডিসেম্বর ২০৩৬ পর্যন্ত, শেষে সর্বসম্মত আলোচনায় মেয়াদ পুনর্নির্ধারণ হবে।',
    ],
  },
  {
    code: 'ধারা ০৫–০৭',
    title: 'মাসিক সঞ্চয় (৩,০০০ টাকা), যৌথ হিসাব ও হালাল আয়',
    summary:
      'প্রতি শেয়ারে মাসিক ৩,০০০ টাকা সঞ্চয় (১০ তারিখের মধ্যে), ৩ জন অ্যাকাউন্ট হোল্ডারের শুধু চেকবইভিত্তিক যৌথ ব্যাংক হিসাব, সদস্যের নিজস্ব এমএফএস চার্জ ও যাকাত বিধান।',
    points: [
      'ধারা ৫ — মাসিক সঞ্চয়: প্রতি শেয়ারে ৩,০০০ টাকা, প্রতি মাসের ১০ তারিখের মধ্যে পরিশোধযোগ্য। জমার স্লিপের ১ কপি হিসাব কমিটিতে পাঠাতে হবে এবং মূল কপি সদস্য নিজ সংরক্ষণ করবেন। নির্ধারিত সময়ে না পারলে পরিচালনা কমিটির সদস্যকে আগে জানাতে হবে। প্রতি ৬ মাস পরপর (জুন ও ডিসেম্বরের নীতি-নির্ধারণী সভায়) মাসিক সঞ্চয়ের হার পর্যালোচনা করা হবে—যা অপরিবর্তিত থাকতে পারে অথবা মোট সদস্যের ৭৫% সম্মতিতে পরিবর্তন করা যাবে।',
      'ধারা ৬ — যৌথ হিসাব, বিবিধ খরচ তহবিল ও লেনদেন মাধ্যম: সদস্যদের ঠিক করা ব্যাংকে (সম্ভব হলে চলতি হিসাব) ৩ জন অ্যাকাউন্ট হোল্ডারের নামে যৌথ অ্যাকাউন্ট খোলা হবে (টাকা বেশি হলে পরামর্শে আরেকটি খোলা যাবে)। শুধু চেক বই থাকবে; অ্যাপ বা কার্ড থাকবে না; শূরা/বোর্ডের সিদ্ধান্তে উত্তোলন হবে। ব্যাংক সার্ভিস/মেইনটেন্যান্স চার্জ মূল যৌথ অ্যাকাউন্ট থেকে কাটা হবে এবং সবাই সমানভাবে বহন করবেন। ভর্তি ফি (২০০ টাকা) ও সভার খরচের জন্য আলাদা বিবিধ খরচ তহবিল থাকবে। মূল কাঠামো ব্যাংকিং ব্যবস্থা; এমএফএস (বিকাশ/নগদ/রকেট) ব্যবহারে অতিরিক্ত খরচ ওই সদস্য নিজে বহন করবেন।',
      'ধারা ৭ — হালাল আয় ও যাকাত: কারো মাধ্যমে ফান্ডের টাকা হারাম সাব্যস্ত হলে শরঈ সিদ্ধান্তই চূড়ান্ত। ব্যাংক থেকে সুদজাতীয় কোনো অর্থ এলে আলেমদের পরামর্শ অনুযায়ী ব্যয় করা হবে। সঞ্চয়ের যাকাত প্রত্যেক সদস্যের নিজের দায়িত্ব।',
    ],
  },
  {
    code: 'ধারা ০৮–০৯',
    title: '৭৫% বিনিয়োগ নীতি ও সুদমুক্ত কর্জে হাসানা',
    summary:
      'বিনিয়োগ ও জমি ক্রয়-বিক্রয়ে মোট সদস্যের ৭৫% সম্মতি, একসাথে সর্বোচ্চ ১টি কর্জে হাসানা (৫০,০০০ টাকা বা সঞ্চয়ের ৭৫%), এবং শূরার সর্বসম্মতিতে জরুরি ঋণ অনুমোদন।',
    points: [
      'ধারা ৮ — বিনিয়োগ নীতি: অর্থ-বিনিয়োগ, জমি ক্রয়-বিক্রয় ও নির্মাণ শুরুতে মোট সদস্যের ৭৫% (২০ জনে ১৫ জন) অনুমোদন লাগবে। বিনিয়োগ শুধু হালাল ও সুদমুক্ত খাতে শরঈ দিক যাচাই ও স্ট্যাম্পসহ সর্বোচ্চ সতর্কতায় হবে; আগে লিখিত প্রস্তাব (খাত, পরিমাণ, ঝুঁকি, সময়) সবাইকে জানাতে হবে। প্রথম বিনিয়োগ কবে শুরু হবে তা সাধারণ সভায় ঠিক হবে। বিনিয়োগ কমিটির টিএ/ডিএ সব সদস্য নিজ শেয়ার অনুপাতে বহন করবেন।',
      'ধারা ৯ — কর্জে হাসানা (সুদমুক্ত ঋণ): জানুয়ারি ২০২৭ থেকে প্রতি শেয়ারে বিনা সুদে সর্বোচ্চ ৫০,০০০ টাকা বা সঞ্চয়ের সর্বোচ্চ ৭৫% (যেটি কম) নেওয়া যাবে; পরিশোধ সর্বোচ্চ ১০ মাস (প্রকল্প শেষের ১০ মাস আগে থেকে অবশিষ্ট মাসের ওপর কিস্তি নির্ধারিত হবে)। একজন সদস্যের একসাথে একটির বেশি কর্জে হাসানা চলবে না; আগেরটি শোধ হলে নতুন আবেদন করা যাবে।',
      'ধারা ৯ (বিতরণ ও জরুরি বিধান): বিনিয়োগে আটকে নেই এমন নগদ অর্থ সাপেক্ষে আবেদনের ক্রম অনুযায়ী শূরা কমিটিতে লিখিত আবেদনে মঞ্জুর হবে (জরুরি প্রয়োজনে শূরা ভিন্ন সিদ্ধান্ত নিতে পারবে)। খুব জরুরি প্রয়োজনে শূরা কমিটির ৫ জন সবাই একমত হলে ২ জন অ্যাকাউন্ট হোল্ডারের সইসহ চেকের মাধ্যমে সীমা মেনে কর্জে হাসানা দেওয়া যাবে।',
    ],
  },
  {
    code: 'ধারা ১০–১২',
    title: 'সদস্যপদ বাতিল, প্রস্থান, শেয়ার হস্তান্তর ও উত্তরাধিকার',
    summary:
      'প্রথম বিনিয়োগের আগে প্রস্থানে কমপক্ষে ১২ মাস পর ফেরত, ৩/৭ মাসের বকেয়া নিয়ম, প্রতি ৬ মাস পর শেয়ার মূল্য নির্ধারণ এবং ফারায়েজ অনুযায়ী উত্তরাধিকার বণ্টন।',
    points: [
      'ধারা ১০ — স্বেচ্ছায় প্রস্থান ও বকেয়া নীতি: প্রথম বিনিয়োগের আগে বের হতে চাইলে শূরা যৌক্তিক কারণ বিবেচনা করবে এবং আবেদনের তারিখ থেকে কমপক্ষে ১২ মাস পর সঞ্চয় ফেরত দেবে; পরে যেকোনো সময় অব্যাহতি নিলে ফান্ডে জমা সাপেক্ষে বকেয়া/ঋণ কেটে ফেরত দেওয়া হবে। একবার স্বেচ্ছায় বের হলে দ্বিতীয়বার যুক্ত হওয়ার সুযোগ নেই। ৩ মাসের বকেয়ায় বাতিল (২ মাসে ২০০ টাকা + সব বকেয়া + Re-joining ফরমে পুনর্বহাল); ধারাবাহিক ৭ মাসে স্থায়ী বাতিল (লিখিত দরখাস্ত + শূরার সম্মতি + সব বকেয়া পরিশোধে পুনর্বহাল)।',
      'ধারা ১০ (আচরণগত বাতিল ও মূলধন সুরক্ষা): মূলনীতি বিরুদ্ধ কাজ, বিশৃঙ্খলা বা শূরার সিদ্ধান্তে অনাস্থায় অরাজকতা করলে কমপক্ষে ৩টি লিখিত সতর্কতার পরও না শোধরালে শূরা বাতিল করবে; অথবা ৭৫% সদস্যের লিখিত অভিযোগ সত্য প্রমাণিত হলে ৩টি লিখিত সুযোগ দেওয়ার পর বাতিল হবে। মূলধন ও লভ্যাংশ কখনোই বাজেয়াপ্ত/ক্রোক করা যাবে না; পাওনা থাকলে নোটিশ দিয়ে কাটা হবে।',
      'ধারা ১১–১২ — শেয়ার হস্তান্তর ও উত্তরাধিকার: প্রথম বিনিয়োগের পর ধারা ৩.৩-এর উপযুক্ত পরিচিতের কাছে (ধারা ৩-এর ফরম ও ২০০ টাকায়), নতুবা কম শেয়ারধারীকে অগ্রাধিকার দিয়ে সদস্যের কাছে বা ফান্ডের মাধ্যমে (ধারা ১০.১) প্রতি ৬ মাস পরপর বোর্ড সভায় নির্ধারিত মূল্যে শেয়ার হস্তান্তরযোগ্য। মৃত্যুর পর সঞ্চয়, লভ্যাংশ ও শেয়ার ফারায়েজ অনুযায়ী ওয়ারিশদের প্রাপ্য (নমিনি আমানতদার হিসেবে গ্রহণ করবেন); ওয়ারিশদের ১ জন শূরার সম্মতিতে সদস্যপদ চালাতে পারেন বা ধারা ১০.১ ও ১১ অনুযায়ী হস্তান্তর/ফেরত নিতে পারেন।',
    ],
  },
  {
    code: 'ধারা ১৩–১৪',
    title: '৫ সদস্যের শূরা ও ৪ সদস্যের সঞ্চয়ী হিসাব কমিটি ও আবর্তন',
    summary:
      'মাশওয়ারায় ৫ সদস্যের শূরা ও ৪ সদস্যের হিসাব কমিটি নির্বাচন, ১ বছর মেয়াদে প্রতি ডিসেম্বরে আবর্তন, ৬ তারিখে ঋণ তালিকা ও ১৫ তারিখে ব্যাংক স্টেটমেন্ট প্রকাশ।',
    points: [
      'ধারা ১৩ — পরিচালনা/শূরা কমিটি (৫ জন): বেশি অ্যাক্টিভ, ম্যানেজমেন্ট ও জমি/ফ্ল্যাট/অলাভজনক কাজে সময় দিতে আগ্রহী সদস্য এবং পদাধিকারবলে এসএমএস অ্যাকাউন্ট হোল্ডারকে নিয়ে ৫ জন। প্রথমে সদস্যরা মাশওয়ারার মাধ্যমে শূরা নির্বাচন করবেন; এরপর শূরা হিসাব কমিটি, অ্যাকাউন্ট হোল্ডার ও অন্যান্য কমিটি নির্বাচন করবে। দায়িত্ব: প্রতি মাসের সাধারণ সভা আহ্বান ও লিখিত মিটিং মিনিটস বিতরণ, ঋণ আবেদন পর্যালোচনা/অনুমোদন, প্রতি মাসের ০৬ তারিখের মধ্যে চলমান/জমা পড়া/মঞ্জুরকৃত কর্জে হাসানার তালিকা প্রকাশ এবং বিরোধ মীমাংসা।',
      'ধারা ১৩.৫ — কমিটির মেয়াদ ও আবর্তন: উভয় কমিটির মেয়াদ ১ বছর, প্রতি ডিসেম্বরের সভায় পুনর্বিন্যাস। শূরার ৪ সাধারণ সদস্য ও হিসাবের ৩ সাধারণ সদস্য বদলাবেন; অ্যাকাউন্ট হোল্ডাররা মেয়াদভিত্তিক বদলাবেন না (বদলাতে ৭৫% সাধারণ সভা ভোট লাগবে)। বিদায়ী সদস্য পরের মেয়াদে অন্য কমিটিতে যেতে পারবেন; একই কমিটিতে ফিরতে ১ বছর বিরতি লাগবে। এসএমএস অ্যাকাউন্ট হোল্ডার ছাড়া কেউ একই সময়ে দুই কমিটিতে থাকবেন না।',
      'ধারা ১৪ — সঞ্চয়ী হিসাব কমিটি (৪ জন): ৩ জন অ্যাকাউন্ট হোল্ডারের মধ্যে যার মোবাইলে ব্যাংকের এসএমএস আসে তিনি সবসময় থাকবেন এবং সাথে ৩ জন সাধারণ সদস্য। প্রতিটি সদস্যের হিসাব আলাদা এক্সেল ফাইলে ও কর্জে হাসানার হিসাব আলাদাভাবে রেখে প্রতি মাসের ১৫ তারিখের মধ্যে ব্যাংক স্টেটমেন্ট ও সব হিসাবের তালিকা সদস্য গ্রুপে শেয়ার করবেন।',
    ],
  },
  {
    code: 'ধারা ১৫–১৬',
    title: 'সাধারণ সভা (মাসের ১৮ তারিখ), ৭৫% সিদ্ধান্ত ও বার্ষিক নিরীক্ষা',
    summary:
      'প্রতি মাসের ১৮ তারিখে সাধারণ সভা (জুন ও ডিসেম্বরে নীতি-নির্ধারণী আলোচনা), >৫০% কোরাম, গুরুত্বপূর্ণ বিষয়ে ৭৫% সম্মতি এবং ডিসেম্বরে বাইরের ২ সদস্যের নিরীক্ষা।',
    points: [
      'ধারা ১৫ — সাধারণ সভা ও সিদ্ধান্ত গ্রহণ: সর্বোচ্চ ২০ সদস্য, প্রত্যেকের ১ ভোট। প্রতি ইংরেজি মাসের ১৮ তারিখে সাধারণ সভা; নীতি নির্ধারণী বিষয় শুধু জুন ও ডিসেম্বরে। জরুরি প্রয়োজনে কমিটির ডাকে বা অন্তত ৫ সদস্যের লিখিত অনুরোধে বিশেষ সভা (৭ দিন আগে নোটিশ, জরুরিতে ৩ দিন; সংশোধনের প্রস্তাব ৭ দিন আগে)। কোরাম অর্ধেকের বেশি (২০ জনে ১১ জন)। সাধারণ সিদ্ধান্ত উপস্থিতদের সংখ্যাগরিষ্ঠতায়; বিনিয়োগ, জমি ক্রয়-বিক্রয়, নির্মাণ শুরু, গঠনতন্ত্র সংশোধন ও মাসিক সঞ্চয় বাড়ানোয় মোট সদস্যের ৭৫% সম্মতি (২০ জনে ১৫ জন; অনুপস্থিতের লিখিত/যাচাইযোগ্য ডিজিটাল সম্মতি গ্রহণযোগ্য)। সুদমুক্ত থাকা ও শরীয়াহ নীতি অপরিবর্তনীয়।',
      'ধারা ১৬ — স্বচ্ছতা, রেকর্ড ও নিরীক্ষা: প্ল্যাটফর্ম ব্যক্তিগত ও প্রাতিষ্ঠানিক প্রভাবমুক্ত থাকবে; যাবতীয় ডাটা হার্ড ও সফট কপিতে সংরক্ষিত হবে। প্রতি বছর ডিসেম্বরের সভায় শূরা ও হিসাব কমিটির বাইরের দুইজন সদস্য হিসাব নিরীক্ষা করবেন। কর্জে হাসানা বা বিনিয়োগ প্রস্তাবে যার ব্যক্তিগত স্বার্থ আছে, তিনি ওই সিদ্ধান্তে ভোট দেবেন না।',
    ],
  },
  {
    code: 'ধারা ১৭–২০',
    title: 'সদস্যের দায়িত্ব, জমির মালিকানা, VISION-36 ও দীর্ঘমেয়াদি লক্ষ্য',
    summary:
      'সব সদস্যের নামে শেয়ার অনুযায়ী জমি রেজিস্ট্রি ও নমিনি চুক্তি, ১০ বছরে প্রতি শেয়ারে ১টি জমির শেয়ার (VISION-36) এবং সামর্থ্য সাপেক্ষে স্কুল, মক্তব ও আবাসন পরিকল্পনা।',
    points: [
      'ধারা ১৭–১৮ — সদস্যের দায়িত্ব ও জমি-সম্পত্তি মালিকানা: এলাকার সামাজিক বা বিনিয়োগ প্রকল্পে উপস্থিত থেকে বা ফোনে সহযোগিতা করা প্রত্যেক সদস্যের কর্তব্য। জমি/সম্পত্তি সব সদস্যের নামে শেয়ার অনুযায়ী রেজিস্ট্রি হবে এবং নমিনি উল্লেখ করে লিখিত চুক্তিপত্রে মালিকানা, বিক্রি, উত্তরাধিকার, নামজারি ও খরচ বণ্টনের নিয়ম স্পষ্ট থাকবে; নামজারি ও জমি সংক্রান্ত খরচ সবাই শেয়ার অনুযায়ী বহন করবেন এবং ক্রয়-বিক্রয় ও নির্মাণ শুরুতে ৭৫% সম্মতি লাগবে।',
      'ধারা ১৯ — VISION-36: ১০ বছর (১ দশক) পর প্রতি শেয়ারের বিপরীতে ১টি করে জমির শেয়ার অর্জন। সময়মতো না হলে শূরা/বোর্ড সভায় সময় বাড়ানো হবে; সময়ের আগে পূরণ হলে বণ্টন করে নতুন ভিশন শুরু হবে।',
      'ধারা ২০ — ভবিষ্যৎ পরিকল্পনা (বাধ্যবাধকতা নয়): সামর্থ্য ও শূরার সিদ্ধান্ত অনুযায়ী দীর্ঘমেয়াদি লক্ষ্য—কমপক্ষে ৩টি জেলায় ইসলামিক স্কুল, উত্তরবঙ্গ ও পার্বত্য জেলাসমূহে একটি করে মক্তব এবং প্রতিটি সিটি কর্পোরেশনে ১টি আবাসিক হাউজিং সোসাইটি (মসজিদ ও হেফজখানা কমপ্লেক্স, ইসলামিক স্কুল, মাদানী নেসাব ও জেনারেল সমন্বয়ে কওমি মাদ্রাসা, পর্দাশীল ও ১০০% নামাজী পরিবেশ, ছোট খেলার মাঠ, পার্ক ও সাঁতার শেখার পুকুর)।',
    ],
  },
  {
    code: 'ধারা ২১–২২',
    title: 'বিরোধ নিষ্পত্তি, ৭৫% গঠনতন্ত্র সংশোধন ও প্রকল্প সমাপ্তি',
    summary:
      'শরঈ মতভেদে জমহুর ওলামায়ে কেরামের মতামত, গঠনতন্ত্র সংশোধনে মোট সদস্যের ৭৫% সম্মতি এবং জরুরি ও মেয়াদান্তে সম্পদ বণ্টনের নিয়ম।',
    points: [
      'ধারা ২১ — বিরোধ নিষ্পত্তি ও গঠনতন্ত্র সংশোধন: কোনো সমস্যা গঠনতন্ত্রের ধারায় সমাধান না হলে শূরা পরামর্শক্রমে বা পরামর্শসভা গঠন করে সমাধান করবে। শরঈ বিষয়ে মতভেদে জমহুর ওলামায়ে কেরামের মতামত গৃহীত হবে। গঠনতন্ত্র সংশোধন, সংযোজন বা বিয়োজনে মোট সদস্যের ৭৫% সম্মতি লাগবে।',
      'ধারা ২২ — অ-স্বাভাবিক পরিস্থিতি ও প্রকল্প সমাপ্তি: বলিষ্ঠ নেতৃত্বের অভাবে অ-স্বাভাবিক পরিস্থিতি তৈরি হলে ৩–৪ মাসের মধ্যে কার্যক্রম সমাপ্ত করে টাকা ফেরত দেওয়ার দায়িত্ব শূরা/বোর্ড কমিটির ওপর ন্যস্ত থাকবে (জমি/সম্পদে বিনিয়োগ থাকলে বিক্রির অগ্রগতি অনুযায়ী ধাপে ধাপে ফেরত)। ডিসেম্বর ২০৩৬ শেষে সর্বসম্মত আলোচনায় মেয়াদ না বাড়ালে হিসাব চূড়ান্ত করে শেয়ার অনুযায়ী সম্পদ ও অর্থ বণ্টন করা হবে।',
    ],
  },
];

export function Rules({ embedded = false }: { embedded?: boolean }) {
  const { locale } = useCoopSession();
  const tRules = useTranslations('Public.rules');
  const tNav = useTranslations('Navigation');
  const HeadingTag = embedded ? 'h2' : 'h1';
  const PdfHeadingTag = embedded ? 'h3' : 'h2';
  const ArticleHeadingTag = embedded ? 'h3' : 'h2';
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [expandedCodes, setExpandedCodes] = useState<Record<string, boolean>>({});
  /** Card layout for better readability: single column (comfortable) vs two-column grid. */
  const [cardLayout, setCardLayout] = useState<'single' | 'grid'>('grid');

  const { data: constitution = null, isPending: constitutionLoading } = useQuery({
    queryKey: queryKeys.public.constitution(),
    queryFn: () => api.getConstitution(),
  });

  // Charter language follows global locale across both embedded and standalone views
  const activeLang: CharterLanguage = locale;
  const isBn = activeLang === 'bn';
  const sections = isBn ? CHARTER_SECTIONS_BN : CHARTER_SECTIONS_EN;

  const allExpanded = sections.every((section) => Boolean(expandedCodes[section.code]));

  function toggleSectionCode(code: string) {
    setExpandedCodes((prev) => ({ ...prev, [code]: !prev[code] }));
  }

  function toggleExpandAll() {
    if (allExpanded) {
      setExpandedCodes({});
    } else {
      const next: Record<string, boolean> = {};
      sections.forEach((s) => {
        next[s.code] = true;
      });
      setExpandedCodes(next);
    }
  }

  const constitutionUrl = constitution?.constitutionPdfUrl || DEFAULT_CONSTITUTION_PDF_URL;
  const constitutionName =
    constitution?.constitutionPdfUrl
      ? constitution.constitutionPdfName || DEFAULT_CONSTITUTION_PDF_NAME
      : DEFAULT_CONSTITUTION_PDF_NAME;

  return (
    <div
      className={`w-full text-slate-900 dark:text-slate-100 ${
        embedded
          ? 'pt-6 sm:pt-8 border-t border-slate-200/80 dark:border-[#163948]'
          : ''
      }`}
    >
      <section className="space-y-6 sm:space-y-7">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.2 }}
          className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200/75 dark:border-[#163948]"
        >
          <div className="space-y-1.5">
            <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
              {tRules('eyebrow')}
            </div>
            <HeadingTag
              className={
                embedded
                  ? 'text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance'
                  : 'text-2xl sm:text-3xl lg:text-4xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white text-balance'
              }
            >
              {tRules('heading')}
            </HeadingTag>
            <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 max-w-3xl leading-relaxed">
              {tRules('subheading')}
            </p>
          </div>

          {!embedded ? (
            <div className="flex flex-wrap items-center gap-3 shrink-0 self-start sm:self-end">
              <div className="hidden xl:flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-600 dark:text-slate-300">
                  <LayoutGrid className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>{tRules('layout')}</span>
                </span>
                <div
                  role="tablist"
                  aria-label={tRules('layout')}
                  className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200/85 dark:border-[#163948] bg-slate-100/85 dark:bg-[#00151F]/80"
                >
                  {(
                    [
                      { id: 'single' as const, label: tRules('single') },
                      { id: 'grid' as const, label: tRules('grid') },
                    ] as const
                  ).map((option) => {
                    const selected = cardLayout === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setCardLayout(option.id)}
                        className={`relative px-3.5 py-1.5 rounded-lg text-[13px] font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
                          selected
                            ? 'text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-300'
                        }`}
                      >
                        {selected && (
                          <motion.span
                            layoutId="charter-layout-toggle"
                            transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                            className="absolute inset-0 rounded-lg bg-gradient-to-r from-emerald-600 to-emerald-700 shadow-xs border border-emerald-500/70"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <button
                type="button"
                onClick={toggleExpandAll}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-[13px] font-medium text-slate-700 dark:text-slate-200 shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
              >
                {allExpanded ? tRules('collapseAll') : tRules('expandAll')}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleExpandAll}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-[13px] font-medium text-slate-700 dark:text-slate-200 shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
              >
                {allExpanded ? tRules('collapseAll') : tRules('expandAll')}
              </button>
              <Link
                href="/rules"
                className="min-h-[38px] inline-flex items-center px-3.5 py-2 rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 text-[13px] font-medium text-emerald-800 dark:text-[#00ED64] transition-colors whitespace-nowrap"
              >
                {tRules('fullPage')}
              </Link>
            </div>
          )}
        </motion.div>

        {/* Official Constitution PDF — flat toolbar panel (not a nested card) */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.2 }}
          className="rounded-2xl border border-emerald-200/75 dark:border-emerald-900/50 bg-emerald-50/45 dark:bg-emerald-950/20 p-4 sm:p-5 space-y-4"
        >
          {constitutionLoading ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3 flex-1">
                <Skeleton width={40} height={40} borderRadius={8} />
                <div className="space-y-1.5 flex-1">
                  <Skeleton width="65%" height={16} />
                  <Skeleton width="90%" height={12} />
                </div>
              </div>
              <div className="flex gap-2">
                <Skeleton width={98} height={34} borderRadius={8} />
                <Skeleton width={98} height={34} borderRadius={8} />
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <PdfHeadingTag className="text-base sm:text-[17px] font-semibold text-slate-900 dark:text-white">
                      {tRules('officialPdfTitle')}
                    </PdfHeadingTag>
                    <p className="text-[13px] font-mono text-slate-500 dark:text-slate-400">
                      {constitutionName}
                      {constitution?.constitutionUploadedAt
                        ? ` · ${tRules('uploadedOn', { date: formatShortDate(constitution.constitutionUploadedAt) })}`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowPdfPreview((v) => !v)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-[13px] font-medium text-slate-800 dark:text-slate-200 shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {showPdfPreview ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{tRules('hidePreview')}</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{tRules('previewPdf')}</span>
                      </>
                    )}
                  </button>
                  <a
                    href={toSafeHref(constitutionUrl) || DEFAULT_CONSTITUTION_PDF_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-[13px] font-medium text-slate-800 dark:text-slate-200 shadow-2xs transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{tRules('openNewTab')}</span>
                  </a>
                  <a
                    href={toSafeHref(constitutionUrl) || DEFAULT_CONSTITUTION_PDF_URL}
                    download={constitutionName}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00684A] dark:to-[#05875C] dark:hover:from-[#05875C] dark:hover:to-[#13AA52] text-white text-[13px] font-semibold shadow-xs shadow-emerald-600/20 transition-all whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{tRules('downloadPdf')}</span>
                  </a>
                </div>
              </div>

              <AnimatePresence>
                {showPdfPreview && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22 }}
                    className="overflow-hidden rounded-lg border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#00151F]"
                  >
                    <iframe
                      src={constitutionUrl}
                      title={tRules('pdfIframeTitle')}
                      className="w-full h-[540px]"
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </motion.div>

        <div
          lang={isBn ? 'bn' : 'en'}
          className={
            cardLayout === 'single'
              ? 'grid grid-cols-1 gap-4 w-full'
              : 'grid grid-cols-1 xl:grid-cols-2 gap-4 w-full items-start'
          }
        >
          {sections.map((rule, idx) => {
            const isOpen = Boolean(expandedCodes[rule.code]);
            const ruleHue: CardHue = (['emerald', 'sky', 'violet', 'amber'] as const)[idx % 4];
            return (
              <MotionCard
                as="article"
                key={`${activeLang}-${rule.code}`}
                hue={ruleHue}
                delay={idx * 0.03}
                inView
                className="backdrop-blur-xl border rounded-2xl p-5 space-y-3 flex flex-col justify-between transition-all duration-200"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="font-mono text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {rule.code}
                      </span>
                      <ArticleHeadingTag className="text-base sm:text-[17px] font-semibold text-slate-900 dark:text-white">
                        {rule.title}
                      </ArticleHeadingTag>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleSectionCode(rule.code)}
                      aria-expanded={isOpen}
                      aria-label={
                        isOpen
                          ? `${rule.code} — ${tRules('hideArticles')}`
                          : `${rule.code} — ${tRules('readArticles', { count: rule.points.length })}`
                      }
                      className="w-7 h-7 rounded-lg border border-slate-300/80 dark:border-[#1c4b5e] bg-white/85 dark:bg-[#02232D] hover:bg-emerald-50 dark:hover:bg-[#082B39] text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-[#00ED64] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                  <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {rule.summary}
                  </p>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.ul
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18 }}
                        className="divide-y divide-slate-200/75 dark:divide-[#163948] pt-2 border-t border-slate-200/75 dark:border-[#163948] overflow-hidden"
                      >
                        {rule.points.map((pt) => (
                          <li
                            key={pt}
                            className="flex items-start gap-2.5 text-sm leading-relaxed py-2.5 first:pt-1.5 last:pb-0 text-slate-700 dark:text-slate-300"
                          >
                            <CheckCircle2
                              className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                            <span>{pt}</span>
                          </li>
                        ))}
                      </motion.ul>
                    )}
                  </AnimatePresence>
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => toggleSectionCode(rule.code)}
                    aria-expanded={isOpen}
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <span>
                      {isOpen
                        ? tRules('hideArticles')
                        : tRules('readArticles', { count: rule.points.length })}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </MotionCard>
            );
          })}
        </div>

        <div className="pt-4 border-t border-slate-200/75 dark:border-[#163948] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-[13px] text-slate-600 dark:text-slate-400">
            {tRules('readyToJoin')}
          </p>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              href="/login"
              className="min-h-[40px] inline-flex items-center px-4 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] text-[13px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] active:scale-[0.98] transition-all whitespace-nowrap"
            >
              {tNav('signIn')}
            </Link>
            <Link
              href="/signup-and-agreement"
              className="group min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00684A] dark:to-[#05875C] dark:hover:from-[#05875C] dark:hover:to-[#13AA52] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xs shadow-emerald-600/20 active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <span>{tNav('joinAmanah')}</span>
              <ArrowRight
                className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
