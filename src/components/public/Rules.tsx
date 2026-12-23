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

const DEFAULT_CONSTITUTION_PDF_URL = '/assets/aistudio/Housing_Fund_Group_3821a742.pdf';
const DEFAULT_CONSTITUTION_PDF_NAME = 'Hayabasa-Housing-Fund-Constitution.pdf';

const CHARTER_SECTIONS_EN: CharterSection[] = [
  {
    code: 'Section 01',
    title: 'Name, Purpose, Term & Member Cap (2027–2031)',
    summary:
      'Operates as Hayabasa (Joint Capital and Housing Fund Group) from January 2027 to December 2031, capped at 18 members and 18 shares.',
    points: [
      'Name & Core Goal: Hayabasa — Joint Capital and Housing Fund (যৌথ মূলধন ও আবাসন তহবিল). Pool joint capital to purchase land in Dhaka and build an Islamic-values-based residential community, while providing interest-free Qard Hasan loans from accumulated funds.',
      'Objective: Build a strong community of righteous members by acquiring land and establishing a housing society.',
      'Timeline: Operations begin January 2027 and run through December 2031. If land purchase, construction, and flat registration remain incomplete, the group continues until finished; the term may be redefined unanimously.',
      'Member & Share Limit: Maximum 18 members and 18 shares. New member intake closes July 2027; anyone joining by July 2027 must settle all prior months’ dues in one lump sum.',
    ],
  },
  {
    code: 'Section 02',
    title: 'Member Qualities & Eligibility',
    summary:
      'Members must uphold five foundational religious and ethical commitments to join and remain in the platform.',
    points: [
      'Must perform Salah (daily prayers) regularly.',
      'Commitment to observing Purdah/modesty personally and within the family.',
      'Strict vigilance in distinguishing Halal from Haram.',
      'Love and respect for renowned Islamic scholars (Ulama-e-Keram).',
      'Sincere desire for the honor and victory of Deen-e-Islam.',
    ],
  },
  {
    code: 'Section 03',
    title: 'Monthly Savings (৳10,000), Payment Method & Charges',
    summary:
      'Sets BDT 10,000 monthly savings per share due by the 5th (৳5,000 interim rate until pay scale approval), bank/P2P deposit workflow, proportional bank charges, and personal Zakat.',
    points: [
      'Monthly Savings: BDT 10,000 per share due by the 5th of each month. Until pay scale approval, BDT 5,000 is deposited monthly and the remaining BDT 5,000 accrues as due (payable lump-sum or installments once approved; full arrears due by December 2027 if approved in 2027).',
      'Rate Review: The monthly contribution amount is reviewed twice a year at the June and December General Council meetings.',
      'Deposit & P2P Method: Deposit into the joint bank account, send one slip copy to the Accounts Committee, and keep the original. If a Qard Hasan loan is approved that month, deposit directly to the loan recipient per Appendix-K (both count as savings).',
      'Bank Charges & Zakat: Bank service, maintenance, chequebook, and excise duty charges are split proportionally by share and recorded on the 10th of each month. Zakat on savings is each member’s personal responsibility.',
    ],
  },
  {
    code: 'Section 04',
    title: 'Cancellation, Refund, Nominee & Misconduct Rules',
    summary:
      'Outlines arrears cancellation, 30-day replacement vs 12-month exit refunds, unpaid loan deductions, Islamic Miras inheritance, and misconduct warnings.',
    points: [
      '3-Month Default: Failure to pay for 3 consecutive months cancels membership; savings are refundable only after 12 months from cancellation.',
      'Voluntary Exit: With a replacement member (who clears all prior arrears), savings refund after 30 days. Without a replacement member, refund waits at least 12 months. After land purchase, Appendix-Kh governs exits.',
      'Loan & Construction Dues: Unpaid loans and dues are deducted before refund; no savings withdrawal while a loan is active. Appendix-K and Appendix-Kh apply to construction-phase arrears.',
      'Nominee & Misconduct: Each member designates 1 nominee as trustee for heirs under Islamic Miras (Faraiz). Misconduct or disruption against platform principles requires at least 3 written warnings via the Shura/Management Committee before cancellation (including verified 75% written complaints).',
    ],
  },
  {
    code: 'Section 05',
    title: 'Interest-Free Qard Hasan Loans (৳100,000 / 75%)',
    summary:
      'Starting January 2027, members may borrow up to BDT 100,000 per share or 75% of savings (whichever is lower), repayable over max 10 months via a 4-step workflow.',
    points: [
      'Loan Limit & Term: Up to BDT 100,000 per share OR 75% of deposited savings (whichever is lower), repayable over max 10 months. In the final 10 months of the project term, installments scale to the remaining months.',
      'Post-Investment Cap: Once savings are deployed into land or other investments, the General Council sets the updated loan limit.',
      '4-Step, 2-Method Workflow: (1) Written application → (2) Accounts Committee verifies limit & eligibility → (3) Management Committee approves (2/3 majority) → (4) Disbursed either via Monthly P2P allocation (4th of month list) or Bank Cheque (2 of 3 bank holders sign if pool is insufficient or urgent) → Accounts Committee logs both savings and loan entries.',
      'Disputes: Unresolved disputes go to the General Council, and finally to mainstream Islamic scholars (Jamhur Ulama-e-Keram) whose decision is binding.',
    ],
  },
  {
    code: 'Section 06',
    title: 'Land Purchase, Construction & Flat Allocation',
    summary:
      'Acquires land in Dhaka jointly in members’ names with 75% General Council approval, strictly interest-free financing, and dedicated project committees.',
    points: [
      '75% Approval for Land: Land purchase requires 75% total member approval in the General Council, registered jointly in members’ names proportionally to shares.',
      'Post-Land Savings: Funds deployed into land cannot be withdrawn or borrowed as Qard Hasan; future loan limits are adjusted by the General Council.',
      'Strict Interest-Free Financing: Interest-based (Riba) loans are strictly prohibited for land purchase or construction.',
      'Special Committees & Appendices: Separate committees may manage land selection, construction, and building affairs under Appendix-Kh (পরিশিষ্ট-খ).',
    ],
  },
  {
    code: 'Section 07',
    title: 'General Council, 75% Consensus & Governance',
    summary:
      'One vote per member, June & December regular meetings, >50% quorum, 75% consent for major decisions, and immutable Shariah rules.',
    points: [
      'Authority & Meetings: General Council is the highest decision-making body (1 vote per member). Regular meetings convene every June and December (7 days notice); special meetings require committee call or 5 members (3 days notice).',
      'Quorum & Voting: Quorum is >50% of total members. Routine matters pass by simple majority of attendees; major decisions (land buy/sell, construction, amendments, removing/replacing bank holders) require 75% of all members (written/verifiable digital consent accepted).',
      'Immutable Principles: Remaining interest-free and Shariah-compliant cannot be altered under any circumstances.',
      'Minutes & Amendments: Every meeting decision is recorded in writing and shared with all members. Proposed amendments require 7 days advance notice.',
    ],
  },
  {
    code: 'Section 08',
    title: 'Committees, Bank Custody & Elections',
    summary:
      'Three Shura-elected bodies of 3 members each: Permanent Bank Account Holders, 1-year Management Committee, and 1-year Accounts Committee with annual audit.',
    points: [
      'Bank Account Holders (3 Members, Permanent 2027–2031): Hold funds in trust; any 2 signatures authorize cheques (never blank signed). One holder keeps the chequebook, rotating every 3 months. Requires both Management approval & Accounts eligibility note. Replaced only by 75% vote.',
      'Management Committee (3 Members, 1-Year Term): Decides by 2/3 majority. Reviews Qard Hasan applications, publishes the monthly allocation list by the 4th, reports active loans by the 10th, coordinates land/construction. Prohibited from handling cash, signing cheques, or keeping accounts.',
      'Accounts Committee (3 Members, 1-Year Term): Decides by 2/3 majority. Maintains per-member ledgers, collects slips on the 5th, reconciles on the 6th, shares bank statements & balances by the 10th. Cannot serve on Management Committee simultaneously.',
      'Elections & Audit: Held each December (first election Dec 2026) via nomination/secret 3-name ballot; max 2 consecutive terms; at least 1 new & 1 returning member after first term. Two independent non-committee members audit accounts every December.',
    ],
  },
];

const CHARTER_SECTIONS_BN: CharterSection[] = [
  {
    code: 'বিভাগ ০১',
    title: 'সংগঠনের নাম, লক্ষ্য, মেয়াদকাল ও সদস্যসংখ্যা (২০২৭–২০৩১)',
    summary:
      'হায়াবাসা (Joint Capital and Housing Fund — যৌথ মূলধন ও আবাসন তহবিল) নামে জানুয়ারি ২০২৭ থেকে ডিসেম্বর ২০৩১ পর্যন্ত সর্বোচ্চ ১৮ জন সদস্য ও ১৮টি শেয়ার নিয়ে পরিচালিত।',
    points: [
      'সংগঠনের নাম ও মূল লক্ষ্য: হায়াবাসা (Joint Capital and Housing Fund)। ঢাকায় জমি কিনে নিজেদের বসবাসের জন্য ইসলামি মূল্যবোধভিত্তিক একটি কমিউনিটি গড়ার উদ্দেশ্যে যৌথ মূলধন গঠন এবং চলমান জমাকৃত মূলধন নিজেদের প্রয়োজনে কর্জে হাসানা হিসেবে ব্যবহার করা।',
      'উদ্দেশ্য: দ্বীনদার সদস্যদের মধ্যে একটি শক্তিশালী কমিউনিটি গড়ে তোলার উদ্দেশ্যে জমি ক্রয় করে হাউজিং সোসাইটি গড়ে তোলা।',
      'মেয়াদকাল: জানুয়ারি ২০২৭ থেকে ডিসেম্বর ২০৩১। এর মধ্যে জমি কেনা, নির্মাণ ও ফ্ল্যাট রেজিস্ট্রেশন শেষ না হলে কাজ শেষ হওয়া পর্যন্ত গ্রুপ চলবে; মেয়াদ শেষে সর্বসম্মত আলোচনায় পুনর্নির্ধারণ করা যাবে।',
      'সদস্যসংখ্যা ও শেষ সময়: সর্বোচ্চ ১৮ জন সদস্য ও ১৮টি শেয়ার। নতুন সদস্য গ্রহণের শেষ সময় জুলাই ২০২৭; জুলাই ২০২৭-এর মধ্যে যোগ দিতে চাইলে পূর্ববর্তী সব মাসের বকেয়া চাঁদা একত্রে পরিশোধ করতে হবে।',
    ],
  },
  {
    code: 'বিভাগ ০২',
    title: 'সদস্যের বৈশিষ্ট্য ও যোগ্যতা',
    summary:
      'প্ল্যাটফর্মে যুক্ত হতে ও সদস্যপদ বজায় রাখতে প্রত্যেক সদস্যের নিম্নোক্ত ৫টি মৌলিক গুণাবলি থাকা আবশ্যক।',
    points: [
      'অবশ্যই নামাজী হতে হবে।',
      'পর্দার বিধানের ব্যাপারে নিজে ও আহলবর্গ সহ চলার ফিকির থাকতে হবে।',
      'হালাল-হারামের ব্যাপারে সতর্কতা অবলম্বনকারী হতে হবে।',
      'দেশবরেণ্য ওলামায়ে কেরামকে মহব্বতকারী হতে হবে।',
      'দ্বীন-ইসলামের বিজয় কামনাকারী হতে হবে।',
    ],
  },
  {
    code: 'বিভাগ ০৩',
    title: 'মাসিক সঞ্চয় (১০,০০০ টাকা), পদ্ধতি, ব্যাংক চার্জ ও যাকাত',
    summary:
      'প্রতি শেয়ারে মাসে ১০,০০০ টাকা (পে স্কেল অনুমোদনের আগ পর্যন্ত ৫,০০০ টাকা জমা ও ৫,০০০ টাকা বকেয়া), প্রতি মাসের ৫ তারিখের মধ্যে পরিশোধ এবং শেয়ারভিত্তিক ব্যাংক চার্জ।',
    points: [
      'মাসিক সঞ্চয়: প্রতি শেয়ারের জন্য ১০,০০০ টাকা, প্রতি মাসের ৫ তারিখের মধ্যে পরিশোধযোগ্য। পে স্কেল অনুমোদিত না হওয়া অবধি ৫,০০০ টাকা জমা ও বাকিটা বকেয়া থাকবে; বাস্তবায়ন হলে একবারে বা কিস্তিতে পরিশোধ করা যাবে (২০২৭ সালে অনুমোদিত হলে ডিসেম্বর ২০২৭-এর মধ্যে সম্পূর্ণ বকেয়া পরিশোধ আবশ্যক)।',
      'হার পুনর্নির্ধারণ: সঞ্চয়ের পরিমাণ প্রতিবছর জুন ও ডিসেম্বরের সাধারণ সভায় পুনঃনির্ধারিত হবে।',
      'সঞ্চয় পদ্ধতি: যৌথ একাউন্টে জমা করে স্লিপের এক কপি হিসাব কমিটিকে পাঠাতে হবে এবং মূল কপি সংরক্ষণ করবেন। কোনো মাসে অনুমোদিত কর্জে হাসানা থাকলে পরিশিষ্ট-ক অনুযায়ী সরাসরি কর্জ গ্রহীতাকে দেওয়া যাবে; উভয়ই সঞ্চয় হিসেবে গণ্য হবে।',
      'ব্যাংক চার্জ ও যাকাত: যৌথ একাউন্টের সার্ভিস, মেইনটেন্যান্স, চেকবই ও সরকারি আবগারি শুল্কসহ সব কাটা খরচ শেয়ারের অনুপাতে সমন্বয় হবে এবং ১০ তারিখের হিসাবে জানানো হবে। যাকাত প্রত্যেক সদস্য নিজ জিম্মায় আদায় করবেন।',
    ],
  },
  {
    code: 'বিভাগ ০৪',
    title: 'সদস্যপদ বাতিল, সঞ্চয় ফেরত, নমিনি ও অসদাচরণ',
    summary:
      '৩ মাসের বকেয়ায় বাতিল, নতুন সদস্যসহ ৩০ দিনে ও ছাড়া ১২ মাসে সঞ্চয় ফেরত, ফারায়েজ অনুযায়ী উত্তরাধিকার এবং অসদাচরণে ৩টি লিখিত সতর্কতা।',
    points: [
      'চাঁদা দিতে অক্ষম: পরপর ৩ মাস চাঁদা দিতে অক্ষম হলে সদস্যপদ বাতিল; বাতিলের পর কমপক্ষে ১২ মাস অতিবাহিত না হওয়া পর্যন্ত সঞ্চয় ফেরতযোগ্য নয়।',
      'স্বেচ্ছায় ত্যাগ: নিজের পরিবর্তে নতুন সদস্য যুক্ত করতে পারলে ৩০ দিন পর সঞ্চয় ফেরতযোগ্য (নতুন সদস্যকে সব বকেয়া পরিশোধ করতে হবে)। নতুন সদস্য ছাড়া কমপক্ষে ১২ মাস অপেক্ষা করতে হবে। জমি কেনার পর পরিশিষ্ট-খ প্রযোজ্য।',
      'বকেয়া কর্জ ও নির্মাণকালীন বকেয়া: বকেয়া কর্জ ও অন্য পাওনা সঞ্চয় থেকে কেটে ফেরত দেওয়া হবে; কর্জ বাকি থাকা অবস্থায় সঞ্চয় তোলা যাবে না। নির্মাণকালে অতিরিক্ত চাঁদা বা কিস্তি বকেয়ায় পরিশিষ্ট-খ ও পরিশিষ্ট-ক প্রযোজ্য।',
      'নমিনি ও অসদাচরণ: প্রত্যেক সদস্য ১ জন নমিনি নির্ধারণ করবেন; মৃত্যুর পর ইসলামি মিরাস অনুযায়ী ওয়ারিশদের মধ্যে মালিকানা বণ্টিত হবে। মূলনীতির বিরুদ্ধে কাজ বা বিশৃঙ্খলায় কমপক্ষে ৩টি লিখিত সতর্কতার পরও না শোধরালে (বা ৭৫% লিখিত অভিযোগ প্রমাণিত হলে ৩টি সুযোগ দিয়ে) শূরা কমিটির মাধ্যমে বাতিল করা হবে।',
    ],
  },
  {
    code: 'বিভাগ ০৫',
    title: 'সুদমুক্ত কর্জে হাসানা (১,০০,০০০ টাকা / ৭৫%) ও ৪ ধাপ',
    summary:
      'জানুয়ারি ২০২৭ থেকে প্রতি শেয়ারে সর্বোচ্চ ১,০০,০০০ টাকা বা জমা সঞ্চয়ের ৭৫% (যেটি কম), সর্বোচ্চ ১০ মাসের কিস্তি এবং ৪ ধাপ ও ২ পদ্ধতিতে বিতরণ।',
    points: [
      'সীমা ও পরিশোধের মেয়াদ: প্রতি শেয়ারে সর্বোচ্চ ১,০০,০০০ টাকা অথবা জমা সঞ্চয়ের ৭৫% (যেটি কম)। সর্বোচ্চ ১০ মাসে পরিশোধযোগ্য; মেয়াদের শেষ ১০ মাস থেকে অবশিষ্ট মাসের ওপর কিস্তি নির্ধারিত হবে। জমি বা অন্য বিনিয়োগে সঞ্চয় ব্যবহৃত হলে সাধারণ সভা নতুন সীমা ঠিক করবে।',
      '৪ ধাপ ও ২ পদ্ধতি: (১) লিখিত আবেদন → (২) হিসাব কমিটি সীমা ও যোগ্যতা নিশ্চিতকরণ → (৩) পরিচালনা কমিটির যাচাই ও অনুমোদন (৩ জনে ২ জন) → (৪) সঞ্চয়ে কুলালে মাসিক P2P পদ্ধতি অথবা না কুলালে/জরুরি হলে ২ জন একাউন্ট ধারকের স্বাক্ষরে চেক পদ্ধতি → হিসাব কমিটিতে সঞ্চয় ও কর্জ উভয়ের এন্ট্রি।',
      'বিরোধ ও মীমাংসা: প্রথমে সরাসরি আলোচনা, তারপর পরিচালনা কমিটি, সাধারণ পরিষদ এবং এতেও মীমাংসা না হলে জমহুর ওলামায়ে কেরামের সিদ্ধান্ত সকলে মেনে নিতে বাধ্য থাকবেন।',
    ],
  },
  {
    code: 'বিভাগ ০৬',
    title: 'জমি ক্রয়, নির্মাণ ও ফ্ল্যাট বণ্টন',
    summary:
      'মোট সদস্যের ৭৫% সম্মতিতে যৌথ নামে জমি রেজিস্ট্রি, সুদমুক্ত অর্থায়ন বাধ্যতামূলক এবং পরিশিষ্ট-খ অনুযায়ী নির্মাণ ও বণ্টন নীতিমালা।',
    points: [
      'জমি কেনা: সাধারণ সভায় মোট সদস্যের ৭৫% সম্মতিতে জমি সদস্যদের যৌথ নামে শেয়ারের অনুপাতে কেনা ও রেজিস্ট্রি হবে।',
      'জমি কেনার পর সঞ্চয়: জমিতে বিনিয়োগ হওয়া অংশ আর কর্জে হাসানা বা সঞ্চয় উত্তোলনের জন্য পাওয়া যাবে না; নতুন সীমা সাধারণ সভা ঠিক করবে।',
      'অর্থায়ন: সুদভিত্তিক ঋণ নেওয়া সম্পূর্ণ নিষিদ্ধ।',
      'আলাদা কমিটি: প্রয়োজনে জমি নির্বাচন, নির্মাণ ও ভবন ব্যবস্থাপনার জন্য পরিশিষ্ট-খ অনুযায়ী আলাদা কমিটি গঠিত হবে।',
    ],
  },
  {
    code: 'বিভাগ ০৭',
    title: 'সাধারণ পরিষদ, ৭৫% সম্মতি ও অপরিবর্তনীয় নীতি',
    summary:
      'প্রত্যেক সদস্যের ১ ভোট, জুন ও ডিসেম্বরে সাধারণ সভা, >৫০% কোরাম, গুরুত্বপূর্ণ বিষয়ে ৭৫% সম্মতি এবং সুদমুক্ত ও শরীয়াহ নীতি অপরিবর্তনীয়।',
    points: [
      'সভা ও কোরাম: বছরে দুইবার (জুন ও ডিসেম্বর) সাধারণ সভা (৭ দিন আগে নোটিশ); কমিটির ডাকে বা অন্তত ৫ সদস্যের অনুরোধে বিশেষ সভা (৩ দিন আগে নোটিশ)। কোরাম মোট সদস্যের অর্ধেকের বেশি।',
      'সিদ্ধান্ত গ্রহণ: সাধারণ সিদ্ধান্ত উপস্থিত সদস্যদের সংখ্যাগরিষ্ঠতায়; জমি কেনা/বিক্রি, নির্মাণ শুরু, গঠনতন্ত্র সংশোধন ও ধারক পরিবর্তনের মতো গুরুত্বপূর্ণ বিষয়ে মোট সদস্যের কমপক্ষে ৭৫% সম্মতি (অনুপস্থিত সদস্যের লিখিত বা ডিজিটাল সম্মতি গ্রহণযোগ্য)।',
      'অপরিবর্তনীয় নীতি ও কার্যবিবরণী: সুদমুক্ত থাকা ও শরীয়াহ মেনে চলার নীতি কখনো পরিবর্তনযোগ্য নয়। প্রতিটি সভার সিদ্ধান্ত লিখিত আকারে সবাইকে দেওয়া হবে এবং সংশোধনীর প্রস্তাব সভার অন্তত ৭ দিন আগে জানাতে হবে।',
    ],
  },
  {
    code: 'বিভাগ ০৮',
    title: 'কমিটি ও একাউন্ট ধারক নির্বাচন (শুরা-ভিত্তিক) ও নিরীক্ষা',
    summary:
      'প্রতিটি ৩ সদস্যের তিনটি শূরা-ভিত্তিক দল: স্থায়ী একাউন্ট ধারক, ১ বছর মেয়াদী পরিচালনা কমিটি এবং ১ বছর মেয়াদী হিসাব কমিটি।',
    points: [
      'একাউন্ট ধারক (৩ জন, স্থায়ী ২০২৭–২০৩১): একাউন্টের টাকা সব সদস্যের; ধারকরা শুধু আমানতদার। যেকোনো ২ জনের স্বাক্ষরে টাকা উঠবে (ফাঁকা চেক নিষিদ্ধ); চেকবই একজনের হেফাজতে থেকে প্রতি ৩ মাসে হস্তান্তর হবে। চেক দিতে পরিচালনা কমিটির অনুমোদন ও হিসাব কমিটির যোগ্যতা নিশ্চিতকরণপত্র লাগবে। অপসারণ/পরিবর্তনে ৭৫% ভোট।',
      'পরিচালনা কমিটি (৩ জন, ১ বছর): ৩ জনের কমপক্ষে ২ জনের সম্মতিতে সিদ্ধান্ত। কর্জে হাসানার আবেদন ও কিস্তি নির্ধারণ, ৪ তারিখে বণ্টন তালিকা প্রকাশ, ১০ তারিখের মধ্যে চলমান কর্জের সংখ্যা জানানো ও জমি/নির্মাণ সমন্বয়। টাকা ধরা, চেকে সই ও হিসাব রাখা নিষেধ।',
      'হিসাব কমিটি (৩ জন, ১ বছর): পরিচালনা কমিটির সদস্য একই সময়ে এখানে থাকতে পারবেন না। ৫ তারিখে লেনদেনের প্রমাণ সংগ্রহ, ৬ তারিখে হিসাব মিলান, ১০ তারিখের মধ্যে ব্যাংক স্টেটমেন্ট ও সব হিসাবের তালিকা শেয়ার এবং বার্ষিক প্রতিবেদন। টাকা ধরা, চেকে সই ও কর্জ অনুমোদন নিষেধ।',
      'নির্বাচন ও নিরীক্ষা: প্রতি ডিসেম্বর (প্রথম নির্বাচন ডিসেম্বর ২০২৬) প্রস্তাব বা গোপন ৩ নামের ভোটে নির্বাচন; পরপর ২ মেয়াদের বেশি নয়; কমপক্ষে ১ জন নতুন ও ১ জন আগের মেয়াদের সদস্য থাকবেন। প্রতি ডিসেম্বর কমিটির বাইরের ২ জন সদস্য হিসাব নিরীক্ষা করবেন।',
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
