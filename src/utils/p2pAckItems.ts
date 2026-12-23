import type {
  Saving,
  QardHasanRequest,
  P2pPaymentAssignment,
} from '../types/cooperative.ts';
import { round2 } from './format.ts';
import {
  isSavingOnOrAfterProjectStart,
  isQardHasanOnOrAfterProjectStart,
} from './projectDates.ts';

export interface IncomingP2pAckItem {
  key: string;
  kind: 'saving' | 'installment';
  savingId?: string;
  qardHasanId?: string;
  installmentNumber?: number;
  installmentNumbers?: number[];
  submissionId?: string;
  batchGroupId?: string;
  p2pAssignmentId?: string;
  payerName: string;
  payerCode: string;
  amount: number;
  channel: 'bank' | 'mfs';
  providerName: string;
  txNo: string;
  senderAccount?: string;
  receiptPhotoUrl?: string;
  submittedAt: string;
  billingMonth?: string;
  billingMonths?: string[];
  dueDate?: string;
  targetApplicationId?: string;
  notes?: string;
  isPartial?: boolean;
}

export function countPendingP2pInstallmentAcks(
  qardHasans: ReadonlyArray<QardHasanRequest>,
  recipientUserId: string
): number {
  if (!recipientUserId) return 0;
  let count = 0;
  const seenBatchKeys = new Set<string>();
  for (const qardHasan of qardHasans) {
    for (const inst of qardHasan.installments || []) {
      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
      if (subs.length > 0) {
        for (const s of subs) {
          if (s.status !== 'awaiting_recipient_ack' || s.p2pRecipientUserId !== recipientUserId) {
            continue;
          }
          if (s.batchGroupId) {
            const batchKey = `${qardHasan.id}:${s.batchGroupId}`;
            if (seenBatchKeys.has(batchKey)) continue;
            seenBatchKeys.add(batchKey);
          }
          count += 1;
        }
      } else if (
        inst.status === 'awaiting_recipient_ack' &&
        inst.p2pRecipientUserId === recipientUserId
      ) {
        count += 1;
      }
    }
  }
  return count;
}

export function collectIncomingP2pAckItems(params: {
  savings: ReadonlyArray<Saving>;
  qardHasans: ReadonlyArray<QardHasanRequest>;
  recipientUserId: string;
  projectStartDate?: string;
  p2pAssignments?: ReadonlyArray<P2pPaymentAssignment>;
}): IncomingP2pAckItem[] {
  const { savings, qardHasans, recipientUserId, projectStartDate, p2pAssignments } = params;
  if (!recipientUserId) return [];

  const assignmentById = new Map<string, P2pPaymentAssignment>();
  if (p2pAssignments) {
    for (const assignment of p2pAssignments) {
      assignmentById.set(assignment.id, assignment);
    }
  }

  const items: IncomingP2pAckItem[] = [];
  const savingBatchIndex = new Map<string, number>();

  for (const c of savings) {
    if (c.status !== 'awaiting_recipient_ack' || c.p2pRecipientUserId !== recipientUserId) {
      continue;
    }
    if (projectStartDate && !isSavingOnOrAfterProjectStart(c, projectStartDate)) {
      continue;
    }
    const txNo = c.decryptedDetails?.referenceId || c.maskedReference || '—';
    const senderAccount = c.decryptedDetails?.senderAccount;
    const notes = c.decryptedDetails?.notes;
    const matchedAssignment = c.p2pAssignmentId
      ? assignmentById.get(c.p2pAssignmentId)
      : undefined;

    if (c.batchGroupId) {
      const batchKey = `${c.userId}:${c.batchGroupId}:${c.p2pAssignmentId || c.p2pTargetQardHasanId || ''}`;
      const existingIdx = savingBatchIndex.get(batchKey);
      if (existingIdx !== undefined) {
        const existing = items[existingIdx];
        existing.amount = round2(existing.amount + c.amount);
        const months = new Set([
          ...(existing.billingMonths || (existing.billingMonth ? [existing.billingMonth] : [])),
          c.billingMonth,
        ]);
        existing.billingMonths = Array.from(months).sort();
        continue;
      }
      savingBatchIndex.set(batchKey, items.length);
    }

    items.push({
      key: c.batchGroupId ? `saving-batch:${c.batchGroupId}:${c.id}` : `saving:${c.id}`,
      kind: 'saving',
      savingId: c.id,
      batchGroupId: c.batchGroupId,
      p2pAssignmentId: c.p2pAssignmentId,
      payerName: c.memberName,
      payerCode: c.memberCode,
      amount: c.amount,
      channel: c.channel || 'mfs',
      providerName: c.providerName || '—',
      txNo,
      senderAccount,
      receiptPhotoUrl: c.receiptPhotoUrl,
      submittedAt: c.submittedAt,
      billingMonth: c.billingMonth,
      billingMonths: [c.billingMonth],
      targetApplicationId: c.p2pTargetApplicationId,
      notes,
      isPartial: Boolean(matchedAssignment?.isPartial),
    });
  }

  const instBatchIndex = new Map<string, number>();

  for (const qardHasan of qardHasans) {
    if (projectStartDate && !isQardHasanOnOrAfterProjectStart(qardHasan, projectStartDate)) {
      continue;
    }
    for (const inst of qardHasan.installments || []) {
      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
      if (subs.length > 0) {
        for (const sub of subs) {
          if (
            sub.status !== 'awaiting_recipient_ack' ||
            sub.p2pRecipientUserId !== recipientUserId
          ) {
            continue;
          }

          if (sub.batchGroupId) {
            const batchKey = `${qardHasan.id}:${sub.batchGroupId}:${sub.p2pAssignmentId || sub.p2pTargetQardHasanId || ''}`;
            const existingIdx = instBatchIndex.get(batchKey);
            if (existingIdx !== undefined) {
              const existing = items[existingIdx];
              existing.amount = round2(existing.amount + sub.amount);
              const nums = new Set([
                ...(existing.installmentNumbers ||
                  (existing.installmentNumber ? [existing.installmentNumber] : [])),
                inst.installmentNumber,
              ]);
              existing.installmentNumbers = Array.from(nums).sort((a, b) => a - b);
              continue;
            }
            instBatchIndex.set(batchKey, items.length);
          }

          const matchedAssignment = sub.p2pAssignmentId
            ? assignmentById.get(sub.p2pAssignmentId)
            : undefined;

          items.push({
            key: sub.batchGroupId
              ? `inst-batch:${qardHasan.id}#${sub.batchGroupId}`
              : `inst:${qardHasan.id}#${inst.installmentNumber}#${sub.id}`,
            kind: 'installment',
            qardHasanId: qardHasan.id,
            installmentNumber: inst.installmentNumber,
            installmentNumbers: [inst.installmentNumber],
            submissionId: sub.id,
            batchGroupId: sub.batchGroupId,
            p2pAssignmentId: sub.p2pAssignmentId,
            payerName: qardHasan.borrowerName,
            payerCode: qardHasan.borrowerCode,
            amount: sub.amount,
            channel: sub.repaymentChannel || inst.repaymentChannel || 'mfs',
            providerName: sub.repaymentProvider || inst.repaymentProvider || '—',
            txNo: sub.decryptedReceipt?.referenceId || sub.maskedReference || '—',
            senderAccount: sub.decryptedReceipt?.senderAccount,
            receiptPhotoUrl: sub.receiptPhotoUrl,
            submittedAt: sub.submittedAt,
            dueDate: inst.dueDate,
            targetApplicationId:
              sub.p2pTargetApplicationId || inst.p2pTargetApplicationId,
            notes: sub.decryptedReceipt?.notes,
            isPartial: matchedAssignment
              ? Boolean(matchedAssignment.isPartial)
              : sub.amount < inst.amount,
          });
        }
      } else if (
        inst.status === 'awaiting_recipient_ack' &&
        inst.p2pRecipientUserId === recipientUserId
      ) {
        items.push({
          key: `inst:${qardHasan.id}#${inst.installmentNumber}#main`,
          kind: 'installment',
          qardHasanId: qardHasan.id,
          installmentNumber: inst.installmentNumber,
          installmentNumbers: [inst.installmentNumber],
          payerName: qardHasan.borrowerName,
          payerCode: qardHasan.borrowerCode,
          amount: inst.amount,
          channel: inst.repaymentChannel || 'mfs',
          providerName: inst.repaymentProvider || '—',
          txNo: inst.decryptedReceipt?.referenceId || inst.maskedReference || '—',
          senderAccount: inst.decryptedReceipt?.senderAccount,
          receiptPhotoUrl: inst.receiptPhotoUrl,
          submittedAt: inst.submittedAt || inst.dueDate,
          dueDate: inst.dueDate,
          targetApplicationId: inst.p2pTargetApplicationId,
          notes: inst.decryptedReceipt?.notes,
          isPartial: false,
        });
      }
    }
  }

  items.sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  return items;
}
