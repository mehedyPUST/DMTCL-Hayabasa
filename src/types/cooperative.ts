export type UserRole = 'admin' | 'member';
export type SessionRole =
  | 'admin'
  | 'shura_member'
  | 'accounts_committee'
  | 'bank_holder'
  | 'member';
export type UserStatus = 'pending_approval' | 'pending_activation' | 'active' | 'suspended';

export type DashboardSectionId =
  | 'fund-overview'
  | 'monthly-savings'
  | 'qard-hasan'
  | 'my-jiran'
  | 'my-profile'
  | 'notifications'
  | 'statistics'
  | 'voting'
  | 'transaction-history'
  | 'meetings'
  | 'committee-desk'
  | 'site-activity'
  | 'member-registry'
  | 'site-settings'
  | 'member-profile'
  | 'committees'
  | 'members'
  | 'balance-sheet'
  | 'monthly-payment-orders';

export interface EncryptedEnvelope {
  iv: string;
  tag: string;
  ciphertext: string;
  keyVersion: string;
}

export interface NotificationPreferences {
  inAppAlerts: boolean;
  emailBallots: boolean;
  emailRepayments: boolean;
  soundEnabled: boolean;
  pushAlerts?: boolean;
}

export type MobileMemberTileId =
  | 'pay-monthly-savings'
  | 'qard-hasan'
  | 'request-qard-hasan'
  | 'my-jiran'
  | 'members'
  | 'balance-sheet'
  | 'transaction-history'
  | 'statistics'
  | 'committees'
  | 'meetings'
  | 'voting'
  | 'charter'
  | 'how-it-works'
  | 'about'
  | 'faq'
  | 'public-website'
  | 'monthly-pulse'
  | 'active-borrowers'
  | 'approval-queues'
  | 'notifications'
  | 'my-profile'
  | 'committee-desk'
  | 'member-registry'
  | 'verify-savings'
  | 'review-qard-hasan'
  | 'verify-installments'
  | 'site-settings'
  | 'site-activity';

export interface MobileMemberOverviewIconsConfig {
  services: MobileMemberTileId[];
  more: MobileMemberTileId[];
}

export type NomineeGender = 'male' | 'female' | 'other';
export type MemberGender = NomineeGender;
export type MaritalStatus = 'single' | 'married' | 'widowed' | 'divorced';
export type IdentityDocType = 'nid' | 'birth_reg';

export interface NomineeInfo {
  name: string;
  nameBn?: string;
  dateOfBirth: string;
  gender: NomineeGender;
  occupation: string;
  relation: string;
  sharePercentage: number;
  nidOrBirthReg: string;
  identityDocType?: IdentityDocType;
  identityFrontUrl?: string;
  identityBackUrl?: string;
  mobile?: string;
  address: string;
  addressDetails?: StructuredBdAddress;
  photoUrl?: string;
}

export interface StructuredBdAddress {
  careOf: string;
  villageRoadHouse: string;
  division: string;
  district: string;
  upazila: string;
  postOffice: string;
  postCode: string;
}

export interface MemberSocialMedia {
  whatsapp?: string;
  facebook?: string;
  linkedin?: string;
}

export interface MemberPrimaryBankInfo {
  bankName: string;
  branchName: string;
  accountName: string;
  accountNo: string;
}

export interface DigitalAgreementRecord {
  agreementId: string;
  charterVersion: string;
  signedAt: string;
  activatedAt?: string;
  declarationText: string;
  sha256Hash: string;
  storageFormat: 'encrypted_json';
}

export interface PublicAgreementVerification {
  found: boolean;
  projectHeading: string;
  name: string;
  nameBn?: string;
  memberCode: string;
  agreementId?: string;
  joiningDate: string;
  approvalDate: string | null;
  activationDate?: string | null;
  verified: boolean;
  active: boolean;
  status: UserStatus;
}

export interface UserRegistrationDetails {
  nameBn?: string;
  fatherName?: string;
  fatherNameBn?: string;
  motherName?: string;
  motherNameBn?: string;
  gender?: MemberGender;
  maritalStatus?: MaritalStatus;
  spouseName?: string;
  spouseNameBn?: string;
  dateOfBirth: string;
  referenceMemberName: string;
  secondaryEmail?: string;
  mobile: string;
  occupation: string;
  companyOrganization: string;
  nid: string;
  presentAddress: string;
  permanentAddress: string;
  presentAddressDetails?: StructuredBdAddress;
  permanentAddressDetails?: StructuredBdAddress;
  socialMedia?: MemberSocialMedia;
  primaryBankInfo?: MemberPrimaryBankInfo;
  photoUrl: string;
  nidFrontUrl?: string;
  nidBackUrl?: string;
  signatureUrl?: string;
  agreementPhotoUrl?: string;
  nominees?: NomineeInfo[];
  digitalAgreement?: DigitalAgreementRecord;
}

export interface RegisteredDeviceSummary {
  deviceId: string;
  deviceName: string;
  createdAt: string;
  lastUsedAt: string;
}

export type ThemePreference = 'light' | 'dark' | 'classic';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  roles?: UserRole[];
  activeSessionRole?: SessionRole;
  availableSessionRoles?: SessionRole[];
  sessionRoleLocked?: boolean;
  memberCode: string;
  status: UserStatus;
  joinedAt: string;
  phoneMasked?: string;
  photoUrl?: string;
  authProvider?: 'password' | 'google' | 'both';
  totpEnabled?: boolean;
  registeredDevices?: RegisteredDeviceSummary[];
  notificationPreferences?: NotificationPreferences;
  mobileOverviewIcons?: MobileMemberOverviewIconsConfig | null;
  themePreference?: ThemePreference;
  mustChangePassword?: boolean;
  registrationDetails?: UserRegistrationDetails;
}

export interface MemberActivationAdminView {
  memberCode: string;
  hasActiveOtp: boolean;
  issuedAt: string;
  issuedByName: string;
  emailSent: boolean;
  emailSentAt?: string;
  emailError?: string;
  activatedAt?: string;
  agreementAcceptedAt?: string;
  failedAttempts?: number;
}

export interface UsedActivationOtpRecord {
  id: string;
  otp: string;
  userId: string;
  memberCode: string;
  issuedAt: string;
  activatedAt?: string;
}

export interface PreApprovedPhoneRecord {
  id: string;
  phone: string;
  label?: string;
  addedById?: string;
  addedByName: string;
  addedAt: string;
  joinedUserId?: string;
  joinedMemberName?: string;
  joinedMemberCode?: string;
  joinedAt?: string;
}

export interface MemberPushNotificationStatus {
  enabled: boolean;
  deviceCount: number;
  platforms: FcmPushPlatform[];
  lastUpdatedAt?: string;
  lastSuccessAt?: string;
}

export interface MemberSummary extends PublicUser {
  totalSaved: number;
  approvedSavingsCount: number;
  activeQardHasanBalance: number;
  hasActiveQardHasan: boolean;
  activationCredentials?: MemberActivationAdminView;
  pushNotifications?: MemberPushNotificationStatus;
}

export interface ActiveMemberDirectoryItem {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  roles?: UserRole[];
  memberCode: string;
  status: UserStatus;
  joinedAt: string;
  photoUrl?: string;
  mobile: string;
  occupation?: string;
  companyOrganization?: string;
  presentDistrict?: string;
  presentAddress?: string;
  totalSaved: number;
  approvedSavingsCount: number;
  monthlyTarget: number;
}

export interface MemberKycDossier {
  memberId: string;
  applicantName: string;
  email: string;
  memberCode: string;
  status: UserStatus;
  submittedAt: string;
  fundName?: string;
  registrationDetails: UserRegistrationDetails | null;
}

export type EmailTemplateKey =
  | 'transactionSummary'
  | 'registrationApproved'
  | 'registrationPendingAdmin'
  | 'tempPassword'
  | 'passwordResetAdminAlert'
  | 'monthlyPdfSummary';

export interface EmailTemplateFormat {
  subject: string;
  greeting: string;
  introBody: string;
  footerNote: string;
  headerColor: string;
}

export type EmailTemplateCollection = Partial<
  Record<EmailTemplateKey, Partial<EmailTemplateFormat>>
>;

export type SavingRateReviewDecision = 'kept' | 'changed';

export interface SavingRateReviewRecord {
  id: string;
  cycleMonth: string; // YYYY-MM checkpoint (every N months from project start)
  periodStartMonth: string; // YYYY-MM
  periodEndMonth: string; // YYYY-MM
  decision: SavingRateReviewDecision;
  previousAmount: number;
  newAmount: number;
  effectiveFromMonth: string; // YYYY-MM
  reviewedAt: string; // ISO timestamp
  reviewedById: string;
  reviewedByName: string;
  note?: string;
}

export interface MonthlySavingRateEntry {
  effectiveFromMonth: string; // YYYY-MM (inclusive)
  amount: number;
  updatedAt?: string;
  updatedBy?: string;
  note?: string;
}

export interface CentralAccountConfig {
  channel?: 'bank' | 'mfs';
  bankOrProvider?: string;
  accountName?: string;
  accountNumber?: string;
  branch?: string;
  routingNumber?: string;
  instructions?: string;
}

export interface FundConfig {
  id: string;
  fundName: string;
  currency: 'BDT' | 'USD' | 'MYR' | 'GBP';
  monthlySavingAmount: number;
  monthlySavingEffectiveMonth?: string; // YYYY-MM of latest active/scheduled change
  monthlySavingSchedule?: MonthlySavingRateEntry[];
  savingReviewIntervalMonths?: number; // Default 6 months
  savingRateReviews?: SavingRateReviewRecord[];
  lastSavingRateReviewAt?: string;
  lastSavingRateReviewMonth?: string;
  lastSavingRateReviewOutcome?: SavingRateReviewDecision;
  maxQardHasanAmount: number;
  maxInstallmentMonths: number;
  voteThresholdNumerator: number;
  voteThresholdDenominator: number;
  projectStartDate?: string; // YYYY-MM-DD — Starting date from which all cooperative calculations are performed
  maturityDate: string; // YYYY-MM-DD
  maxMembersCap?: number;
  committeeSeatLimits?: Record<CommitteeKey, number>;
  membershipIntakeDeadline?: string; // YYYY-MM-DD
  qardHasanSavingsCapPct?: number;
  monthlyDueDay?: number;
  registrationFeeAmount?: number;
  centralAccount?: CentralAccountConfig;
  halalInvestmentThesis: string;
  constitutionPdfUrl?: string;
  constitutionPdfName?: string;
  constitutionPdfFileId?: string;
  constitutionUploadedAt?: string;
  constitutionUploadedBy?: string;
  googleSheetId?: string;
  googleSheetUrl?: string;
  googleSheetTitle?: string;
  lastSheetSyncAt?: string;
  autoSyncSheet?: boolean;
  lastMonthlyPdfSentMonth?: string;
  monthlyReportAutoEmail?: boolean;
  emailTemplates?: EmailTemplateCollection;
  mobileMemberOverviewIcons?: MobileMemberOverviewIconsConfig;
  updatedAt: string;
  updatedBy: string;
}

export type FaqCategory = 'membership' | 'fund' | 'qardHasans' | 'governance';

export interface FaqItem {
  id: string;
  category: FaqCategory;
  articleRef: string;
  articleRefBn?: string;
  question: string;
  questionBn?: string;
  answer: string;
  answerBn?: string;
  sortOrder?: number;
  createdAt: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type UploadDocumentCategory =
  | 'cooperative-constitution'
  | 'member-kyc-photo'
  | 'member-nid-front'
  | 'member-nid-back'
  | 'member-signature'
  | 'member-signed-agreement'
  | 'nominee-kyc-photo'
  | 'nominee-identity-front'
  | 'nominee-identity-back'
  | 'saving-receipt'
  | 'qard-hasan-repayment-slip'
  | 'meeting-agenda'
  | 'document';

export interface ConstitutionDocumentInfo {
  constitutionPdfUrl: string | null;
  constitutionPdfName: string | null;
  constitutionUploadedAt: string | null;
  constitutionUploadedBy: string | null;
  fundName: string;
}

export interface ReceiptAiExtraction {
  channel: 'bank' | 'mfs';
  providerName: string;
  referenceId: string;
  senderAccount: string;
  amount: number | null;
  confidence: 'high' | 'medium' | 'low';
  summary: string;
}

export interface SavingSensitiveDetails {
  referenceId: string;
  senderAccount: string;
  senderAccountHolder?: string;
  notes?: string;
}

export type SettlementChannel = 'central_account' | 'p2p';
export type FundSourceKey =
  | 'monthly_savings'
  | 'installment_refunds'
  | 'central_own_fund'
  | 'mixed';
export type QardHasanUrgencyLevel = 'emergency' | 'high' | 'normal';

export interface FundSourceAllocationBreakdown {
  fromMonthlySavings: number;
  fromInstallmentRefunds: number;
  fromCentralOwnFund: number;
}

export type P2pAssignmentPaymentType = 'saving' | 'installment';
export type P2pAssignmentStatus = 'assigned' | 'submitted' | 'completed' | 'cancelled';
export type P2pAssigneeResponseStatus = 'will_pay' | 'unable_to_pay' | 'custom';

export interface P2pAssigneePaymentDetails {
  channel: 'bank' | 'mfs';
  providerName: string;
  senderAccount: string;
  referenceId?: string;
  plannedDate?: string;
  note?: string;
  submittedAt: string;
}

export interface P2pPaymentAssignment {
  id: string;
  paymentType: P2pAssignmentPaymentType;
  payerUserId: string;
  payerName: string;
  payerCode: string;
  targetQardHasanId: string;
  targetApplicationId?: string;
  recipientUserId: string;
  recipientName: string;
  recipientCode: string;
  recipientChannel?: 'bank' | 'mfs';
  recipientProvider?: string;
  recipientAccountMasked?: string;
  recipientAccountFull?: string;
  assignedAmount: number;
  isPartial?: boolean;
  batchGroupId?: string;
  billingMonth?: string;
  billingMonths?: string[];
  savingAllocations?: Array<{ billingMonth: string; amount: number }>;
  installmentNumber?: number;
  installmentNumbers?: number[];
  installmentAllocations?: Array<{ installmentNumber: number; amount: number; dueDate?: string }>;
  dueDate?: string;
  note?: string;
  status: P2pAssignmentStatus;
  assigneeResponseStatus?: P2pAssigneeResponseStatus;
  assigneeResponseMessage?: string;
  assigneeRespondedAt?: string;
  assigneeNeedsReassignment?: boolean;
  assigneePaymentDetails?: P2pAssigneePaymentDetails;
  linkedTransactionId?: string;
  submittedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  cancelledReason?: string;
  assignedById: string;
  assignedByName: string;
  assignedByCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface P2pSavingMonthDueItem {
  billingMonth: string;
  targetAmount: number;
  approvedAmount: number;
  pendingAmount: number;
  openAssignedAmount: number;
  remainingDueBeforeP2p: number;
  remainingAssignableAmount: number;
}

export interface P2pInstallmentDueItem {
  qardHasanId: string;
  applicationId: string;
  installmentNumber: number;
  dueDate: string;
  dueMonth: string;
  isOverdue: boolean;
  isDueInRelevantMonth: boolean;
  amount: number;
  paidAmount: number;
  pendingAmount: number;
  openAssignedAmount: number;
  remainingDueBeforeP2p: number;
  remainingAssignableAmount: number;
}

export interface P2pOpenCommitmentItem {
  assignmentId: string;
  paymentType: P2pAssignmentPaymentType;
  targetQardHasanId: string;
  targetApplicationId?: string;
  recipientUserId: string;
  recipientName: string;
  recipientCode: string;
  assignedAmount: number;
  billingMonth?: string;
  billingMonths?: string[];
  savingAllocations?: Array<{ billingMonth: string; amount: number }>;
  installmentNumber?: number;
  installmentNumbers?: number[];
  installmentAllocations?: Array<{ installmentNumber: number; amount: number; dueDate?: string }>;
  status: P2pAssignmentStatus;
  note?: string;
  assigneeResponseStatus?: P2pAssigneeResponseStatus;
  assigneeNeedsReassignment?: boolean;
  isPartial?: boolean;
  batchGroupId?: string;
  createdAt: string;
}

export interface P2pMemberDuesSummary {
  memberId: string;
  memberName: string;
  memberCode: string;
  relevantMonth: string;
  currentMonthSavingTarget: number;
  currentMonthSavingPaidOrPending: number;
  currentMonthSavingOpenAssigned: number;
  currentMonthSavingRemainingDue: number;
  unpaidSavingMonths: P2pSavingMonthDueItem[];
  totalSavingDueBeforeP2p: number;
  openAssignedSavingAmount: number;
  availableSavingAssignableDue: number;
  remainingCentralSavingPayable: number;
  hasActiveQardHasan: boolean;
  activeQardHasanId?: string;
  activeQardHasanApplicationId?: string;
  activeQardHasanTotalRemainingBalance: number;
  currentRelevantKistiDueBeforeP2p: number;
  currentRelevantKistiOpenAssigned: number;
  availableCurrentRelevantKistiAssignableDue: number;
  totalKistiDueBeforeP2p: number;
  openAssignedKistiAmount: number;
  availableKistiAssignableDue: number;
  remainingCentralKistiPayable: number;
  dueInstallments: P2pInstallmentDueItem[];
  nextUpcomingInstallment?: {
    installmentNumber: number;
    dueDate: string;
    amount: number;
  };
  relevantMonthTotalDueBeforeP2p: number;
  totalDueBeforeP2p: number;
  totalOpenP2pAssignedAmount: number;
  totalInFlightP2pSubmittedAmount: number;
  remainingAssignableTotalDue: number;
  remainingCentralTotalPayable: number;
  openCommitments: P2pOpenCommitmentItem[];
}

export interface Saving {
  id: string;
  userId: string;
  memberName: string;
  memberCode: string;
  billingMonth: string; // YYYY-MM
  amount: number;
  channel: 'bank' | 'mfs';
  providerName: string;
  maskedReference: string;
  receiptPhotoUrl?: string;
  receiptAiSummary?: string;
  batchGroupId?: string;
  encryptedDetails: EncryptedEnvelope;
  decryptedDetails?: SavingSensitiveDetails;
  status: 'pending' | 'awaiting_recipient_ack' | 'approved' | 'rejected';
  settlementChannel?: SettlementChannel;
  p2pAssignmentId?: string;
  p2pTargetQardHasanId?: string;
  p2pTargetApplicationId?: string;
  p2pRecipientUserId?: string;
  p2pRecipientName?: string;
  p2pRecipientCode?: string;
  p2pRecipientAccountMasked?: string;
  p2pPayerConfirmedAt?: string;
  p2pRecipientConfirmedAt?: string;
  p2pRecipientConfirmedBy?: string;
  p2pRecipientNote?: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewerName?: string;
  reviewNote?: string;
  entryHash: string;
}

export interface QardHasanVote {
  voterId: string;
  voterName: string;
  voterRole: UserRole;
  decision: 'approve' | 'reject';
  comment?: string;
  castAt: string;
  signatureHash: string;
  isSelf?: boolean;
}

export interface QardHasanRescheduleRequest {
  requestedMonths: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export interface RepaymentReceiptDetails {
  referenceId: string;
  senderAccount: string;
  notes?: string;
}

export interface InstallmentSubmissionEntry {
  id: string;
  amount: number;
  status: 'pending_verification' | 'awaiting_recipient_ack' | 'paid' | 'rejected';
  settlementChannel: SettlementChannel;
  batchGroupId?: string;
  p2pAssignmentId?: string;
  p2pTargetQardHasanId?: string;
  p2pTargetApplicationId?: string;
  p2pRecipientUserId?: string;
  p2pRecipientName?: string;
  p2pRecipientCode?: string;
  p2pRecipientAccountMasked?: string;
  p2pPayerConfirmedAt?: string;
  p2pRecipientConfirmedAt?: string;
  p2pRecipientConfirmedBy?: string;
  p2pRecipientNote?: string;
  submittedAt: string;
  paidAt?: string;
  repaymentChannel?: 'bank' | 'mfs';
  repaymentProvider?: string;
  maskedReference?: string;
  receiptPhotoUrl?: string;
  encryptedReceipt?: EncryptedEnvelope;
  decryptedReceipt?: RepaymentReceiptDetails;
  verifiedBy?: string;
  verifierName?: string;
  rejectionNote?: string;
  rejectedBy?: string;
  rejectedAt?: string;
}

export interface InstallmentItem {
  installmentNumber: number;
  dueDate: string;
  amount: number;
  paidAmount: number;
  pendingAmount?: number;
  status: 'scheduled' | 'pending_verification' | 'awaiting_recipient_ack' | 'paid' | 'overdue';
  settlementChannel?: SettlementChannel;
  p2pAssignmentId?: string;
  p2pTargetQardHasanId?: string;
  p2pTargetApplicationId?: string;
  p2pRecipientUserId?: string;
  p2pRecipientName?: string;
  p2pRecipientCode?: string;
  p2pRecipientAccountMasked?: string;
  p2pPayerConfirmedAt?: string;
  p2pRecipientConfirmedAt?: string;
  p2pRecipientConfirmedBy?: string;
  p2pRecipientNote?: string;
  submittedAt?: string;
  paidAt?: string;
  overdueNotifiedAt?: string;
  repaymentChannel?: 'bank' | 'mfs';
  repaymentProvider?: string;
  maskedReference?: string;
  receiptPhotoUrl?: string;
  encryptedReceipt?: EncryptedEnvelope;
  decryptedReceipt?: RepaymentReceiptDetails;
  verifiedBy?: string;
  verifierName?: string;
  rejectionNote?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  partialSubmissions?: InstallmentSubmissionEntry[];
}

export interface QardHasanSensitiveDetails {
  emergencyContext: string;
  disbursementAccount: string;
  channel: 'bank' | 'mfs';
  provider: string;
  bankBranch?: string;
  bankAccountName?: string;
}

export interface EligibilityCheck {
  noActiveQardHasan: boolean;
  noOverdueInstallments: boolean;
  overdueCount?: number;
  activeQardHasanId?: string;
  activeApplicationId?: string;
  returnedQardHasanId?: string;
  returnedApplicationId?: string;
  beforeMaturityDate: boolean;
  memberTotalSavings?: number;
  effectiveMaxQardHasanAmount?: number;
  effectiveMaxInstallmentMonths?: number;
  eligible: boolean;
  reasons: string[];
}

export interface QardHasanApplicantSignature {
  signedById: string;
  signedByName: string;
  signedByCode: string;
  authMethod: 'pin' | 'password';
  signedAt: string;
  statement: string;
  signatureHash: string;
  signatureImageUrl?: string;
}

export interface ShuraCommitteeReviewEntry {
  memberId: string;
  memberName: string;
  memberCode: string;
  photoUrl?: string;
  decision: 'approve' | 'decline';
  reason?: string;
  reviewedAt: string;
  round: number;
  signatureHash: string;
  isSelf?: boolean;
}

export interface ShuraDeclineSummary {
  round: number;
  declinedById: string;
  declinedByName: string;
  declinedByCode: string;
  reason: string;
  declinedAt: string;
}

export interface AccountsDisbursementRecord {
  disbursedById: string;
  disbursedByName: string;
  disbursedByCode?: string;
  disbursedByRole?: UserRole;
  disbursedAt: string;
  channel: 'bank' | 'mfs';
  provider: string;
  transactionNumber: string;
  receiptPhotoUrl?: string;
  notes?: string;
  signatureHash: string;
  settlementChannel?: SettlementChannel;
  fundingSource?: FundSourceKey;
  fundingBreakdown?: FundSourceAllocationBreakdown;
}

export interface AccountsCommitteeDecision {
  decidedById: string;
  decidedByName: string;
  decidedByCode?: string;
  decidedAt: string;
  action: 'approve_allocate' | 'defer_next_month';
  settlementChannel: SettlementChannel;
  fundingSource: FundSourceKey;
  fundingBreakdown: FundSourceAllocationBreakdown;
  scheduledForMonth?: string;
  note?: string;
  signatureHash: string;
}

export interface ShuraPriorityReviewNotice {
  returnedById: string;
  returnedByName: string;
  returnedByCode?: string;
  returnedAt: string;
  reason: string;
  monthKey: string;
  totalDemand: number;
  collectionGoal: number;
}

export interface CentralChequeDisbursementRecord {
  status: 'pending_bank_entry' | 'disbursed';
  markedById: string;
  markedByName: string;
  markedByCode?: string;
  markedAt: string;
  note?: string;
  chequeNumber?: string;
  chequeDate?: string;
  bankName?: string;
  enteredById?: string;
  enteredByName?: string;
  enteredByCode?: string;
  enteredAt?: string;
  receiptPhotoUrl?: string;
  entryNotes?: string;
}

export interface SignedQardHasanApplicationDocument {
  schemaVersion: '1.0';
  fundName?: string;
  applicationId: string;
  qardHasanId: string;
  generatedAt: string;
  status: QardHasanRequest['status'];
  applicant: {
    userId: string;
    name: string;
    memberCode: string;
    email?: string;
    mobile?: string;
    occupation?: string;
    district?: string;
    signatureUrl?: string;
  };
  request: {
    amount: number;
    currency: FundConfig['currency'];
    installmentMonths: number;
    monthlyInstallment: number;
    purpose: string;
    urgencyLevel?: QardHasanUrgencyLevel;
    emergencyContext?: string;
    channel?: 'bank' | 'mfs';
    provider?: string;
    disbursementAccountMasked?: string;
    firstInstallmentDueDate?: string;
    requestedAt: string;
  };
  eligibilitySnapshot: {
    memberTotalSavings: number;
    savingsCapPct: number;
    effectiveMaxQardHasanAmount: number;
    capRule: string;
    noActiveQardHasan: boolean;
    eligible: boolean;
  };
  applicantSignature: QardHasanApplicantSignature;
  shuraReviewRound?: number;
  shuraAssignedMembers?: Array<{ memberId: string; memberName: string; memberCode: string }>;
  shuraReviews: ShuraCommitteeReviewEntry[];
  shuraRequiredSignatures: number;
  shuraVotesCount?: number;
  shuraDeclineSummary?: ShuraDeclineSummary;
  shuraCompletedAt?: string;
  installments?: Array<{
    installmentNumber: number;
    dueDate: string;
    amount: number;
    paidAmount: number;
    status: InstallmentItem['status'];
  }>;
  accountsDecision?: AccountsCommitteeDecision;
  accountsDisbursement?: AccountsDisbursementRecord;
  documentSha256: string;
}

export interface QardHasanRequest {
  id: string;
  applicationId?: string;
  borrowerId: string;
  borrowerName: string;
  borrowerCode: string;
  amount: number;
  installmentMonths: number;
  monthlyInstallment: number;
  purpose: string;
  urgencyLevel?: QardHasanUrgencyLevel;
  priorityScore?: number;
  priorityUpdatedBy?: string;
  priorityUpdatedAt?: string;
  priorityNote?: string;
  encryptedSensitiveNotes: EncryptedEnvelope;
  decryptedSensitiveNotes?: QardHasanSensitiveDetails;
  status:
    | 'pending_manager_review'
    | 'pending_shura_review'
    | 'shura_declined'
    | 'pending_vote'
    | 'pending_accounts_decision'
    | 'approved_pending_disbursement'
    | 'deferred_next_month'
    | 'active'
    | 'repaid'
    | 'rejected';
  rescheduleRequest?: QardHasanRescheduleRequest;
  eligibilitySnapshot: EligibilityCheck;
  applicantSignature?: QardHasanApplicantSignature;
  shuraReviewRound?: number;
  shuraRequiredSignatures?: number;
  shuraVotesCount?: number;
  hasCurrentUserShuraReviewed?: boolean;
  shuraAssignedMembers?: Array<{ memberId: string; memberName: string; memberCode: string }>;
  shuraReviews?: ShuraCommitteeReviewEntry[];
  shuraReviewHistory?: ShuraCommitteeReviewEntry[];
  shuraDeclineSummary?: ShuraDeclineSummary;
  shuraCompletedAt?: string;
  appealNote?: string;
  appealedAt?: string;
  applicantDeclineResponse?: 'acknowledged_dismissed' | 'appealed';
  applicantDeclineRespondedAt?: string;
  accountsDecision?: AccountsCommitteeDecision;
  accountsDisbursement?: AccountsDisbursementRecord;
  shuraPriorityReview?: ShuraPriorityReviewNotice;
  centralChequeDisbursement?: CentralChequeDisbursementRecord;
  deferredFromMonth?: string;
  deferredToMonth?: string;
  deferralReason?: string;
  deferredAt?: string;
  deferredBy?: string;
  p2pFundedAmount?: number;
  p2pFundedSavingsCount?: number;
  signedApplicationJson?: SignedQardHasanApplicationDocument;
  votes: QardHasanVote[];
  requiredApprovals: number;
  totalEligibleVoters: number;
  voteInitiatedAt?: string;
  voteInitiatedBy?: string;
  /** ISO timestamp when the secret ballot closes; members may change votes until this time (or until reveal). */
  voteDeadlineAt?: string;
  voteDurationHours?: number;
  voteResultRevealed?: boolean;
  voteResultRevealedAt?: string;
  voteResultRevealedBy?: string;
  totalVotesCast?: number;
  approveCount?: number;
  rejectCount?: number;
  adminVoteLedger?: QardHasanVote[];
  disbursementSignature?: {
    signedById: string;
    signedByName: string;
    signedByRole: UserRole;
    signedAt: string;
    signatureHash: string;
    transactionNumber?: string;
  };
  installments: InstallmentItem[];
  totalRepaid: number;
  remainingBalance: number;
  requestedAt: string;
  approvedAt?: string;
  adminDecision?: 'approved' | 'rejected';
  adminReviewedAt?: string;
  adminReviewedBy?: string;
  adminReviewNote?: string;
  disbursedAt?: string;
  completedAt?: string;
  entryHash: string;
}

export interface PlacementVote {
  voterId: string;
  voterName: string;
  voterRole: UserRole;
  decision: 'yes' | 'no';
  comment?: string;
  castAt: string;
  signatureHash: string;
  isSelf?: boolean;
}

export interface ProfitDistributionAllocation {
  userId: string;
  memberName: string;
  memberCode: string;
  savingWeightPct: number;
  payoutAmount: number;
}

export interface ProfitDistributionRecord {
  id: string;
  periodLabel: string;
  realizedProfit: number;
  coopSharePct: number;
  distributablePool: number;
  distributedAt: string;
  distributedBy: string;
  allocations: ProfitDistributionAllocation[];
}

export interface HalalProject {
  id: string;
  title: string;
  sector: string;
  shariahStructure: 'Mudarabah' | 'Musharakah' | 'Murabahah';
  targetAllocation: number;
  projectedAnnualReturn: string;
  riskTier: 'Conservative' | 'Balanced' | 'Growth';
  status: 'proposed' | 'vetted' | 'active_post_maturity';
  shariahScholarNote: string;
  createdAt: string;
  votingStatus: 'open' | 'approved' | 'rejected';
  votes: PlacementVote[];
  requiredApprovals: number;
  totalEligibleVoters: number;
  voteResultRevealed?: boolean;
  revealedAt?: string;
  revealedBy?: string;
  totalVotesCast?: number;
  yesCount?: number;
  noCount?: number;
  adminVoteLedger?: PlacementVote[];
  proposedBy?: string;
  approvedAt?: string;
  realizedProfitTotal?: number;
  distributions?: ProfitDistributionRecord[];
}

export interface DecisionPollVote {
  voterId: string;
  voterName: string;
  voterRole: UserRole;
  optionId: string;
  comment?: string;
  castAt: string;
  signatureHash: string;
  isSelf?: boolean;
}

export interface DecisionPollOption {
  id: string;
  label: string;
  voteCount?: number;
}

export type PollAudience =
  | 'all_members'
  | 'shura_committee'
  | 'accounts_committee'
  | 'selected_members';

export type PollBallotMode = 'secret' | 'open';

export interface DecisionPoll {
  id: string;
  title: string;
  description: string;
  category: 'policy' | 'project' | 'qard_hasan' | 'general';
  options: DecisionPollOption[];
  status: 'open' | 'closed';
  ballotMode?: PollBallotMode;
  visibilityAudience?: PollAudience;
  visibilityMemberIds?: string[];
  visibilityMemberCount?: number;
  voterAudience?: PollAudience;
  voterMemberIds?: string[];
  voterMemberCount?: number;
  canViewerVote?: boolean;
  voteResultRevealed: boolean;
  createdById: string;
  createdByName: string;
  createdAt: string;
  closesAt?: string;
  revealedAt?: string;
  revealedByName?: string;
  votes: DecisionPollVote[];
  totalVotesCast?: number;
  adminVoteLedger?: DecisionPollVote[];
}

export type MeetingAudience =
  | 'all_members'
  | 'shura_committee'
  | 'accounts_committee'
  | 'accounts_and_shura'
  | 'selected_members';

export type MeetingRsvpDecision =
  | 'will_join'
  | 'busy_respect'
  | 'request_reschedule'
  | 'other';

export interface MeetingRsvp {
  memberId: string;
  memberName: string;
  memberCode: string;
  decision: MeetingRsvpDecision;
  note?: string;
  respondedAt: string;
}

export interface MeetingMinutesEntry {
  id: string;
  authorId: string;
  authorName: string;
  authorCode?: string;
  minutes: string;
  keyDecisions?: string;
  actionItems?: string;
  recordedAt: string;
  updatedAt?: string;
}

export type MeetingRescheduleRequestStatus =
  | 'pending'
  | 'rescheduled'
  | 'declined';

export interface MeetingRescheduleRequest {
  id: string;
  meetingId: string;
  requesterId: string;
  requesterName: string;
  requesterCode: string;
  reason: string;
  originalScheduledFor: string;
  status: MeetingRescheduleRequestStatus;
  requestedAt: string;
  resolvedAt?: string;
  resolvedById?: string;
  resolvedByName?: string;
  resolutionNote?: string;
  newScheduledFor?: string;
}

export interface CoopMeeting {
  id: string;
  title: string;
  agenda: string;
  agendaPdfUrl?: string;
  agendaPdfName?: string;
  agendaPdfFileId?: string;
  scheduledFor: string;
  /** @deprecated Prefer platform + platformLink; kept for older records */
  locationOrLink: string;
  platform?: string;
  platformLink?: string;
  audience?: MeetingAudience;
  /** When audience is selected_members (or mixed targeting), only these members receive the notice */
  audienceMemberIds?: string[];
  status: 'scheduled' | 'completed' | 'cancelled';
  completedAt?: string;
  minutes?: string;
  keyDecisions?: string;
  actionItems?: string;
  /** Individual attributed minutes entries submitted by one or more attended members */
  minutesEntries?: MeetingMinutesEntry[];
  /** Explicit member IDs recorded as attended by scheduler/admin (in addition to will_join RSVPs) */
  attendedMemberIds?: string[];
  attendeesCount?: number;
  minutesRecordedById?: string;
  minutesRecordedByName?: string;
  minutesRecordedAt?: string;
  minutesAssigneeId?: string;
  minutesAssigneeName?: string;
  createdById: string;
  createdByName: string;
  createdAt: string;
  rsvps?: MeetingRsvp[];
  /** Reschedule requests raised by invited members via RSVP */
  rescheduleRequests?: MeetingRescheduleRequest[];
  /** ISO timestamp when the automatic 30-minute pre-meeting reminder was sent */
  reminder30SentAt?: string;
  /** Exact scheduledFor ISO value that reminder30SentAt covers; cleared on reschedule */
  reminder30ForScheduledFor?: string;
}

export interface ProfileChangePayload {
  name?: string;
  nameBn?: string;
  email?: string;
  secondaryEmail?: string;
  fatherName?: string;
  fatherNameBn?: string;
  motherName?: string;
  motherNameBn?: string;
  gender?: MemberGender;
  maritalStatus?: MaritalStatus;
  spouseName?: string;
  spouseNameBn?: string;
  dateOfBirth?: string;
  referenceMemberName?: string;
  mobile?: string;
  occupation?: string;
  companyOrganization?: string;
  nid?: string;
  presentAddress?: string;
  permanentAddress?: string;
  presentAddressDetails?: StructuredBdAddress;
  permanentAddressDetails?: StructuredBdAddress;
  socialMedia?: MemberSocialMedia;
  primaryBankInfo?: MemberPrimaryBankInfo;
  photoUrl?: string;
  nidFrontUrl?: string;
  nidBackUrl?: string;
  signatureUrl?: string;
  nominees?: NomineeInfo[];
}

export interface ProfileChangeRequest {
  id: string;
  userId: string;
  memberName: string;
  memberCode: string;
  memberRole: UserRole;
  requestedChanges: ProfileChangePayload;
  previousValues?: ProfileChangePayload;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  reviewedBy?: string;
  reviewerName?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export interface ActiveBorrowerSummary {
  qardHasanId: string;
  borrowerId: string;
  borrowerName: string;
  borrowerCode: string;
  mainAmount: number;
  dueAmount: number;
  totalRepaid: number;
  nextDueDate?: string;
  missedInstallmentsCount: number;
}

export interface MonthClearanceEntry {
  userId: string;
  memberName: string;
  memberCode: string;
  role: UserRole;
  cleared: boolean;
  savedAmount: number;
  targetAmount: number;
  status: 'cleared' | 'pending' | 'due';
}

export type NotificationType =
  | 'signup_pending_admin'
  | 'signup_activation_issued'
  | 'signup_approved'
  | 'saving_placed_manager'
  | 'saving_accepted'
  | 'saving_rejected'
  | 'qard_hasan_vote_requested'
  | 'qard_hasan_shura_review_requested'
  | 'qard_hasan_shura_declined'
  | 'qard_hasan_shura_all_signed'
  | 'qard_hasan_accounts_handover'
  | 'qard_hasan_accounts_decision_needed'
  | 'qard_hasan_deferred_next_month'
  | 'qard_hasan_disbursed_active'
  | 'qard_hasan_approved_confirmation'
  | 'qard_hasan_rejected_notice'
  | 'qard_hasan_repayment_notice'
  | 'qard_hasan_repayment_rejected'
  | 'p2p_transfer_ack_requested'
  | 'p2p_transfer_acknowledged'
  | 'p2p_transfer_disputed'
  | 'p2p_payment_assigned'
  | 'p2p_assignment_reassignment_needed'
  | 'p2p_assignment_payment_details'
  | 'monthly_saving_reminder'
  | 'monthly_payment_order_issued'
  | 'profit_distribution_notice'
  | 'meeting_scheduled'
  | 'decision_vote_requested'
  | 'profile_update_requested'
  | 'profile_update_reviewed'
  | 'member_code_updated'
  | 'cooperative_notice';

export interface EmailNotification {
  id: string;
  type: NotificationType;
  recipientEmail: string;
  recipientName: string;
  recipientUserId?: string;
  subject: string;
  body: string;
  deliveryChannel: 'gmail_api' | 'in_app_outbox';
  deliveryStatus: 'queued' | 'sent_via_gmail';
  relatedId?: string;
  createdAt: string;
  sentAt?: string;
  readByRecipient?: boolean;
}

export type FcmPushPlatform = 'web' | 'pwa' | 'android' | 'ios';

export interface FcmDeviceTokenRecord {
  id: string;
  userId: string;
  token: string;
  platform: FcmPushPlatform;
  userAgentLabel?: string;
  createdAt: string;
  updatedAt: string;
  lastSuccessAt?: string;
}

export interface FirebaseClientWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface PushNotificationStatusResponse {
  configuredServer: boolean;
  configuredClient: boolean;
  vapidPublicKey: string;
  firebaseConfig: FirebaseClientWebConfig | null;
  devicesCount: number;
  devices: Array<{
    id: string;
    platform: FcmPushPlatform;
    userAgentLabel?: string;
    updatedAt: string;
    lastSuccessAt?: string;
  }>;
  pushAlertsEnabled: boolean;
}

export interface PushTestResponse {
  ok: boolean;
  deliveredCount: number;
  failedCount: number;
  removedInvalidCount: number;
  totalDevices: number;
  configuredServer: boolean;
  reason?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  resourceType:
    | 'auth'
    | 'saving'
    | 'qardHasan'
    | 'vote'
    | 'repayment'
    | 'config'
    | 'halal_project'
    | 'report'
    | 'notification'
    | 'workspace_sync'
    | 'committee';
  resourceId: string;
  summary: string;
  encryptedPayload: EncryptedEnvelope;
  decryptedPayload?: Record<string, unknown>;
  prevHash: string;
  entryHash: string;
  hashVerified?: boolean;
  chainLinkVerified?: boolean;
}

export interface MonthlyCashflowPoint {
  month: string;
  savings: number;
  disbursed: number;
  repaid: number;
}

export interface LeaderboardEntry {
  userId: string;
  memberName: string;
  memberCode: string;
  photoUrl?: string;
  totalSaved: number;
  approvedSavingsCount: number;
  approvedMonthsCount: number;
  currentStreakMonths: number;
  consistencyScore: number;
  currentMonthPaid: boolean;
  isSelf: boolean;
}

export interface FundSourcePoolsSummary {
  monthlySavingsInflow: number;
  monthlySavingsDisbursed: number;
  monthlySavingsAvailable: number;
  installmentRefundsInflow: number;
  installmentRefundsDisbursed: number;
  installmentRefundsAvailable: number;
  centralOwnReserveDisbursed: number;
  centralAccountCashBalance: number;
  p2pDirectSettledTotal: number;
  p2pPendingAckCount: number;
  p2pPendingAckAmount: number;
}

export interface MonthlyPriorityQueueItem {
  qardHasanId: string;
  applicationId?: string;
  borrowerId: string;
  borrowerName: string;
  borrowerCode: string;
  amount: number;
  urgencyLevel: QardHasanUrgencyLevel;
  priorityScore: number;
  requestedAt: string;
  status: QardHasanRequest['status'];
  recommendedAction: 'allocate_this_month' | 'defer_next_month';
  projectedCumulativeUsage: number;
}

export interface MonthlyLiquidityPlanSummary {
  monthKey: string;
  monthlySavingsCollected: number;
  monthlyInstallmentRefundsCollected: number;
  monthlyTotalCollection: number;
  monthlyDisbursedSoFar: number;
  monthlyRemainingCapacity: number;
  queuedApprovedDemand: number;
  shortfallAmount: number;
  deferredQardHasansCount: number;
  priorityQueue?: MonthlyPriorityQueueItem[];
}

export interface P2pTargetQardHasanOption {
  qardHasanId: string;
  applicationId: string;
  borrowerId: string;
  borrowerName: string;
  borrowerCode: string;
  amount: number;
  p2pFundedAmount: number;
  p2pInFlightSubmittedAmount?: number;
  p2pOpenAssignedAmount?: number;
  remainingAssignableAmount?: number;
  remainingToFund: number;
  urgencyLevel: QardHasanUrgencyLevel;
  priorityScore: number;
  isDesignatedP2p: boolean;
  fundingSource: FundSourceKey;
  payoutChannel: 'bank' | 'mfs';
  provider: string;
  disbursementAccount: string;
  accountMasked: string;
}

export interface DashboardOverview {
  config: FundConfig;
  phase: 'qard_hasan' | 'halal_investment';
  daysUntilMaturity: number;
  treasury: {
    totalSavingsPool: number;
    approvedSavingsCount?: number;
    jiranHeight: number;
    currentBalance: number;
    qardHasanTotalCurrent: number;
    totalQardHasansDisbursed: number;
    approvedQardHasansDeducted: number;
    totalRepaid: number;
    activeQardHasansOutstanding: number;
    centralBalance: number;
    availableLiquidity: number;
    pendingSavingsAmount: number;
    pendingSavingsCount: number;
    pendingQardHasansReviewCount: number;
    pendingShuraReviewCount: number;
    pendingVotesCount: number;
    pendingDisbursementsCount: number;
    deferredQardHasansCount?: number;
    pendingRepaymentsCount: number;
    overdueInstallmentsCount: number;
    totalProfitDistributedPool: number;
    activeMembersCount: number;
    savingMembersCount: number;
    pendingMembersCount: number;
    pendingProfileRequestsCount: number;
    openDecisionPollsCount: number;
    upcomingMeetingsCount: number;
    unreadNotificationsCount: number;
    emailQueueAttentionCount?: number;
    thisMonthKey: string;
    thisMonthSavingTarget: number;
    thisMonthSavingCollected: number;
    thisMonthDueTarget: number;
    thisMonthDueRemaining: number;
    thisMonthHasanInstallmentNeed: number;
    thisMonthHasanInstallmentCollected: number;
    thisMonthClearanceTotalMembers: number;
    thisMonthClearanceClearedMembers: number;
    activeBorrowers: ActiveBorrowerSummary[];
    thisMonthMemberClearance: MonthClearanceEntry[];
    fundSources?: FundSourcePoolsSummary;
    monthlyLiquidityPlan?: MonthlyLiquidityPlanSummary;
  };
  personal: {
    totalSaved: number;
    approvedSavingsCount: number;
    pendingSavingsCount: number;
    pendingP2pAckCount?: number;
    lastSaving: {
      id: string;
      billingMonth: string;
      amount: number;
      submittedAt: string;
      status: Saving['status'];
    } | null;
    nextSavingDeadline: string;
    dueSavingMonths: number;
    dueSavingAmount: number;
    activeQardHasanBalance: number;
    activeQardHasanMainAmount: number;
    activeQardHasanDueAmount: number;
    totalRepaidPersonal: number;
    lastHasanInstallment: {
      qardHasanId: string;
      applicationId?: string;
      installmentNumber: number;
      amount: number;
      paidAt: string;
    } | null;
    missedInstallmentsCount: number;
    missedInstallmentsAmount: number;
    nextQardHasanDeadline: string | null;
    nextOverallDeadline: string;
    totalProfitDistributed: number;
    eligibility: EligibilityCheck;
    isShuraMember?: boolean;
    isAccountsMember?: boolean;
    hasSeatedAccountsCommittee?: boolean;
    isBankHolderMember?: boolean;
    isSmsReceiver?: boolean;
    hasDesignatedSmsReceiver?: boolean;
    smsReceiverMemberName?: string;
    smsReceiverMemberCode?: string;
    activeSessionRole?: SessionRole;
    availableSessionRoles?: SessionRole[];
    pendingMyShuraSignatureCount?: number;
    pendingAccountsDisbursementCount?: number;
  };
  monthlySeries: MonthlyCashflowPoint[];
  leaderboard: LeaderboardEntry[];
  storageEngine: 'mongodb_atlas' | 'encrypted_local_vault';
}

export interface MemberPublicProfileAbout {
  email: string;
  mobile?: string;
  occupation?: string;
  companyOrganization?: string;
  presentAddress?: string;
  referenceMemberName?: string;
  joinedAt: string;
}

export interface MemberPublicProfileSavingItem {
  id: string;
  billingMonth: string;
  amount: number;
  channel: 'bank' | 'mfs';
  submittedAt: string;
  status: 'approved';
}

export interface MemberPublicProfileFundSummary {
  currency: FundConfig['currency'];
  monthlyTarget: number;
  totalSaved: number;
  approvedSavingsCount: number;
  pendingSavingsCount: number;
  approvedMonthsCount: number;
  currentStreakMonths: number;
  consistencyScore: number;
  currentMonthPaid: boolean;
  fundSharePct: number;
  totalProfitDistributed: number;
  activeQardHasanBalance: number;
  totalRepaid: number;
  totalQardHasansTakenCount: number;
  qardHasansRepaidCount: number;
  recentSavings: MemberPublicProfileSavingItem[];
}

export interface MemberPublicProfile {
  id: string;
  name: string;
  memberCode: string;
  role: UserRole;
  status: UserStatus;
  joinedAt: string;
  photoUrl?: string;
  isSelf: boolean;
  about: MemberPublicProfileAbout;
  fundSummary: MemberPublicProfileFundSummary;
}

export type NoticePriority = 'normal' | 'important' | 'urgent';

export interface CoopNotice {
  id: string;
  title: string;
  body: string;
  priority: NoticePriority;
  pinned?: boolean;
  authorId: string;
  authorName: string;
  authorCode: string;
  authorRole: UserRole;
  createdAt: string;
  updatedAt?: string;
}

export interface PasswordResetRequest {
  id: string;
  userId: string;
  memberName: string;
  memberCode: string;
  email: string;
  reason?: string;
  status: 'pending' | 'completed' | 'declined';
  requestedAt: string;
  resolvedAt?: string;
  resolvedById?: string;
  resolvedByName?: string;
  emailSent?: boolean;
  resolutionNote?: string;
}

export type EmailQueueStatus = 'pending' | 'retrying' | 'sent' | 'failed';

export type EmailQueueCategory =
  | 'transaction'
  | 'registration'
  | 'password_reset'
  | 'monthly_pdf'
  | 'template_test'
  | 'general';

export interface EmailQueueAttachment {
  filename: string;
  contentBase64: string;
  contentType?: string;
}

export interface EmailQueueItem {
  id: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailQueueAttachment[];
  category: EmailQueueCategory;
  status: EmailQueueStatus;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  messageId?: string;
  nextAttemptAt: string;
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
}

export interface EmailQueueStats {
  total: number;
  pending: number;
  retrying: number;
  failed: number;
  sent: number;
}

export interface AdminSystemStatus {
  storageEngine: 'mongodb_atlas' | 'encrypted_local_vault';
  storageReason?:
    | 'connected'
    | 'missing_uri'
    | 'placeholder_uri'
    | 'invalid_uri_scheme'
    | 'connection_failed';
  connectionErrorCode?: string | null;
  encryption: {
    configured: boolean;
    mode: 'custom_aes256' | 'jwt_derived' | 'dev_fallback';
  };
  smtp: {
    configured: boolean;
    host: string | null;
    port: number;
    secure: boolean;
    from: string | null;
    queueStats: EmailQueueStats;
  };
  mediaStorage: {
    provider: 'imagekit' | 'imgbb' | 'local_vault';
    folder: string | null;
    urlEndpointConfigured: boolean;
    urlEndpoint?: string | null;
    publicKeyConfigured?: boolean;
    imageKitStatus?:
      | 'connected'
      | 'auth_failed'
      | 'partial_config'
      | 'unconfigured'
      | 'unreachable';
    imageKitError?: string | null;
    endpointMismatch?: boolean;
    detectedEndpointOrigin?: string | null;
    mediaAudit?: {
      totalReferences: number;
      imagekitCount: number;
      localVaultCount: number;
      imgbbCount: number;
    };
  };
  geminiAi: {
    configured: boolean;
    model: string;
  };
  groqAi?: {
    configured: boolean;
    model: string;
    features: string[];
  };
  fcmPush?: {
    configuredServer: boolean;
    vapidConfigured: boolean;
    registeredDevicesCount: number;
    subscribedMembersCount: number;
  };
  totals: {
    activeMembers: number;
    pendingMembers: number;
    savingsCount: number;
    qardHasansCount: number;
    halalProjectsCount: number;
    auditLogsCount: number;
  };
  runtime: {
    nodeVersion: string;
    uptimeSeconds: number;
  };
}

export interface MediaSyncReport {
  checkedAt: string;
  imageKitStatus:
    | 'connected'
    | 'auth_failed'
    | 'partial_config'
    | 'unconfigured'
    | 'unreachable';
  imageKitError?: string | null;
  folder: string | null;
  totalReferences: number;
  imagekitReferences: number;
  localVaultReferences: number;
  imgbbReferences: number;
  migratedLocalCount: number;
  missingLocalCount: number;
  repairedPhotoDriftCount: number;
  imagekitFilesCount: number;
  orphanedFilesCount: number;
  purgedOrphansCount: number;
  orphanedSample?: Array<{ fileId: string; name: string; filePath: string; url: string }>;
}

export type AiRewriteContext =
  | 'meeting_schedule'
  | 'notice'
  | 'qard_hasan_purpose'
  | 'poll'
  | 'investment_thesis'
  | 'faq'
  | 'general';

export type AiRewriteTone = 'clear' | 'concise' | 'formal';

export interface AiRewriteResult {
  rewrittenTitle?: string;
  rewrittenText: string;
  improvements: string[];
  model: string;
}

export interface MonthlySheetSummaryMetrics {
  savingAmount: number;
  qardHasanAmount: number;
  dueHasanaAmount: number;
}

export interface MonthlySheetUserThisMonthMetrics extends MonthlySheetSummaryMetrics {
  repaidAmount: number;
  dueChangeAmount: number;
}

export interface MonthlySheetMemberRow {
  serialNo: number;
  userId: string;
  name: string;
  memberCode: string;
  photoUrl?: string;
  role: UserRole;
  mobile: string;
  email: string;
  savingStatus: 'paid' | 'partial' | 'pending' | 'due';
  savingAmount: number;
  savingPendingAmount: number;
  savingTarget: number;
  hasQardHasan: boolean;
  qardHasanAmount: number;
  activeQardHasanId?: string;
  activeApplicationId?: string;
  dueHasanaAmount: number;
  installmentDueThisMonth: number;
  thisMonthInstallmentStatus?: 'paid' | 'due' | 'partial' | 'pending' | 'none';
  thisMonthInstallmentTarget?: number;
  thisMonthInstallmentPaid?: number;
  thisMonthInstallmentDue?: number;
  overallQardDueMonths?: number;
  overallSavingDueMonths?: number;
  overallSavingDueAmount?: number;
  netJiranBalance?: number;
  previousSummary: MonthlySheetSummaryMetrics;
  thisMonth: MonthlySheetUserThisMonthMetrics;
  thisMonthSummary: MonthlySheetSummaryMetrics;
}

export interface MonthlySheetData {
  month: string; // YYYY-MM
  previousMonth: string; // YYYY-MM
  nextMonth: string; // YYYY-MM
  currency: FundConfig['currency'];
  monthlyTarget: number;
  availableMonths: string[];
  previousMonthSummary: MonthlySheetSummaryMetrics;
  thisMonthOnly: MonthlySheetSummaryMetrics;
  thisMonthRepaidAmount: number;
  thisMonthSummary: MonthlySheetSummaryMetrics; // previous + this month (rolls into next month's previousMonthSummary)
  fundSummary: {
    fundHeight: number;
    totalQardHasan: number;
    totalDueHasana: number;
  };
  rows: MonthlySheetMemberRow[];
}

export type CommitteeKey = 'shura' | 'accounts' | 'bank_holders';

export const COMMITTEE_SEAT_LIMITS: Record<CommitteeKey, number> = {
  shura: 5,
  accounts: 4,
  bank_holders: 3,
};

export const MIN_COMMITTEE_SEAT_LIMIT = 1;
export const MAX_COMMITTEE_SEAT_LIMIT = 50;

export function resolveCommitteeSeatLimits(
  config?: Pick<FundConfig, 'committeeSeatLimits'> | null
): Record<CommitteeKey, number> {
  const raw = config?.committeeSeatLimits;
  const pick = (key: CommitteeKey): number => {
    const val = Number(raw?.[key]);
    if (Number.isInteger(val) && val >= MIN_COMMITTEE_SEAT_LIMIT && val <= MAX_COMMITTEE_SEAT_LIMIT) {
      return val;
    }
    return COMMITTEE_SEAT_LIMITS[key];
  };
  return {
    shura: pick('shura'),
    accounts: pick('accounts'),
    bank_holders: pick('bank_holders'),
  };
}

export function getTotalCommitteeSeats(
  limits: Record<CommitteeKey, number> = COMMITTEE_SEAT_LIMITS
): number {
  return limits.shura + limits.accounts + limits.bank_holders;
}

export const TOTAL_COMMITTEE_SEATS = getTotalCommitteeSeats(COMMITTEE_SEAT_LIMITS);

export type CommitteeEndDateMode = 'auto' | 'custom';

export function areAllCommitteeSeatsFilled(
  counts: {
    shuraCount: number;
    accountsCount: number;
    bankHolderCount: number;
  },
  limits: Record<CommitteeKey, number> = COMMITTEE_SEAT_LIMITS
): boolean {
  return (
    counts.shuraCount >= limits.shura &&
    counts.accountsCount >= limits.accounts &&
    counts.bankHolderCount >= limits.bank_holders
  );
}

export interface CommitteeMemberSeat {
  memberId: string;
  memberName: string;
  memberCode: string;
  photoUrl?: string;
  role: UserRole;
  roles?: UserRole[];
  assignedAt: string;
  note?: string;
  isSmsReceiver?: boolean;
}

export interface CommitteeTerm {
  id: string;
  termNumber: number;
  title: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  status: 'active' | 'archived';
  shuraMembers: CommitteeMemberSeat[];
  accountsMembers: CommitteeMemberSeat[];
  bankHolderMembers: CommitteeMemberSeat[];
  smsReceiverMemberId?: string;
  notes?: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy?: string;
  archivedAt?: string;
  archivedBy?: string;
}

export interface CommitteeEligibleMember {
  id: string;
  name: string;
  memberCode: string;
  role: UserRole;
  roles: UserRole[];
  photoUrl?: string;
  joinedAt: string;
}

export interface OrgStructureSummary {
  siteAdmins: CommitteeEligibleMember[];
  generalMembersCount: number;
}

export interface CommitteesOverviewPayload {
  activeTerm: CommitteeTerm | null;
  historyTerms: CommitteeTerm[];
  eligibleMembers: CommitteeEligibleMember[];
  orgSummary: OrgStructureSummary;
  seatLimits: Record<CommitteeKey, number>;
  termLengthYears: number;
  isActiveTermExpired: boolean;
  daysRemaining: number | null;
}

export type MonthlyPaymentOrderStatus =
  | 'settled'
  | 'in_review'
  | 'p2p_assigned'
  | 'split'
  | 'central_due';

export type MonthlyPaymentOrderRoute = 'none' | 'central' | 'p2p' | 'split';

export type MonthlyPaymentOrderKind = 'none' | 'savings' | 'installment' | 'both';

export interface MonthlyPaymentOrderDestination {
  assignmentId: string;
  paymentType: P2pAssignmentPaymentType;
  amount: number;
  status: P2pAssignmentStatus;
  recipientCode: string;
  recipientName?: string;
  targetApplicationId?: string;
  channel?: 'bank' | 'mfs';
  provider?: string;
  accountMasked?: string;
  isPartial: boolean;
  batchGroupId?: string;
  billingMonths?: string[];
  installmentNumbers?: number[];
  note?: string;
}

export interface MonthlyPaymentOrderSavingsMonthItem {
  billingMonth: string;
  targetAmount: number;
  remainingDueBeforeP2p: number;
  openP2pAssigned: number;
  remainingCentralPayable: number;
}

export interface MonthlyPaymentOrderInstallmentItem {
  installmentNumber: number;
  dueDate: string;
  amount: number;
  remainingDueBeforeP2p: number;
  openP2pAssigned: number;
  remainingCentralPayable: number;
  isOverdue: boolean;
}

export interface MonthlyPaymentOrderRow {
  serialNo: number;
  orderRef: string;
  memberId: string;
  memberCode: string;
  memberName?: string;
  isCurrentUser: boolean;
  month: string;
  orderKind: MonthlyPaymentOrderKind;
  route: MonthlyPaymentOrderRoute;
  status: MonthlyPaymentOrderStatus;
  currentMonthTarget: number;
  currentMonthPaidOrPending: number;
  savingsDueMonthsCount: number;
  savingsDueBeforeP2p: number;
  savingsP2pAssigned: number;
  savingsCentralDue: number;
  hasActiveQardHasan: boolean;
  activeQardHasanApplicationId?: string;
  kistiDueCount: number;
  kistiDueBeforeP2p: number;
  kistiP2pAssigned: number;
  kistiCentralDue: number;
  totalOrderBeforeP2p: number;
  totalP2pAssigned: number;
  totalCentralDue: number;
  totalInFlightSubmitted: number;
  isConsolidatedOrder: boolean;
  unpaidMonths: MonthlyPaymentOrderSavingsMonthItem[];
  dueInstallments: MonthlyPaymentOrderInstallmentItem[];
  p2pDestinations: MonthlyPaymentOrderDestination[];
}

export interface MonthlyPaymentOrdersSummary {
  totalMembers: number;
  membersSettled: number;
  membersInReview: number;
  membersCentralDue: number;
  membersP2pAssigned: number;
  membersSplit: number;
  totalSavingsTargetCurrentMonth: number;
  totalSavingsDueBeforeP2p: number;
  totalKistiDueBeforeP2p: number;
  totalOrderBeforeP2p: number;
  totalP2pAssigned: number;
  totalCentralDue: number;
  totalInFlightSubmitted: number;
}

export interface MonthlyPaymentOrderIssuedMeta {
  id: string;
  month: string;
  version: number;
  issuedAt: string;
  issuedById: string;
  issuedByCode: string;
  issuedByName?: string;
  note?: string;
  notifiedMemberCount: number;
  updatedAt?: string;
  updatedByCode?: string;
}

export interface MonthlyPaymentOrderBatch {
  id: string;
  month: string;
  version: number;
  status: 'issued';
  issuedAt: string;
  issuedById: string;
  issuedByName: string;
  issuedByCode: string;
  note?: string;
  notifiedMemberCount: number;
  updatedAt: string;
  updatedById: string;
  updatedByName: string;
  updatedByCode: string;
  snapshotSummary: MonthlyPaymentOrdersSummary;
}

export interface MonthlyPaymentOrdersReport {
  month: string;
  currentMonthKey: string;
  previousMonth: string;
  nextMonth: string;
  availableMonths: string[];
  issuedMonths: string[];
  issued: boolean;
  isDraftPreview: boolean;
  canIssue: boolean;
  issuedMeta: MonthlyPaymentOrderIssuedMeta | null;
  currency: FundConfig['currency'];
  fundName: string;
  generatedAt: string;
  privacyScoped: boolean;
  centralAccount: CentralAccountConfig | null;
  summary: MonthlyPaymentOrdersSummary;
  rows: MonthlyPaymentOrderRow[];
}
