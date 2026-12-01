/**
 * Front desk ↔ Accounts digital handoff
 *
 * Reception opens a patient folder and sends a payment request to Accounts.
 * Patient pays at Accounting desk, then returns to front desk with receipt
 * for the next clinical step (queue / consult / lab).
 */
import { publishFacilityData } from './roleSyncBus';
import { postInvoiceForPayment, markPatientOutstandingPaid, listBillLines, type PatientBillLine } from './patientBillingStore';
import {
  markVisitsPaidForPatient,
  syncVisitPaymentFromAccounts,
  reconcileVisitPaymentsFromAccounts,
  ensureTriageVisitOnPaymentPaid,
  todayPayments,
  type ReceptionPayment,
} from './receptionOpsStore';
import { pushNotification } from './notificationEngine';

export const FD_ACCOUNTS_KEY = 'medcore_os_fd_accounts_requests_v1';
export const FD_ACCOUNTS_EVENT = 'medcore-fd-accounts';

export type AccountsRequestStatus =
  | 'awaiting_payment'
  | 'paid'
  | 'partial'
  | 'cancelled'
  | 'waived';

export type AccountsRequestSource =
  | 'registration'
  | 'folder_open'
  | 'opd_fee'
  | 'billing_office'
  | 'reception';

export interface FrontDeskAccountsRequest {
  id: string;
  facilityId: string;
  facilityName: string;
  patientId: string;
  hospitalNumber: string;
  patientName: string;
  amountNgn: number;
  purpose: string;
  source: AccountsRequestSource;
  status: AccountsRequestStatus;
  /** Linked bill line / invoice id when posted to ledger */
  billOrderId?: string;
  invoiceNumber?: string;
  sentBy: string;
  sentByBadge?: string;
  sentAt: string;
  paidAt?: string;
  paidReference?: string;
  paidVia?: string;
  paidBy?: string;
  /** Front desk notes for cashier */
  note?: string;
  /** Preferred active Accounting desk staff */
  assignedAccountantBadge?: string;
  assignedAccountantName?: string;
}

function read(): FrontDeskAccountsRequest[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(FD_ACCOUNTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function write(list: FrontDeskAccountsRequest[]) {
  if (typeof window === 'undefined') return;
  const next = list.slice(0, 2000);
  localStorage.setItem(FD_ACCOUNTS_KEY, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent(FD_ACCOUNTS_EVENT, { detail: next }));
  window.dispatchEvent(new CustomEvent('medcore-admin-sync', { detail: { key: FD_ACCOUNTS_KEY } }));
  const fid = next[0]?.facilityId || 'IGH-EKT';
  try {
    publishFacilityData(fid, FD_ACCOUNTS_KEY, next);
  } catch {
    /* offline */
  }
}

function normKey(v?: string | null): string {
  return String(v || '').trim().toUpperCase();
}

export function listAccountsRequests(
  facilityId: string,
  opts?: { status?: AccountsRequestStatus | AccountsRequestStatus[]; patientId?: string }
): FrontDeskAccountsRequest[] {
  const fid = normKey(facilityId);
  let list = read().filter((r) => normKey(r.facilityId) === fid);
  if (opts?.status) {
    const st = Array.isArray(opts.status) ? opts.status : [opts.status];
    list = list.filter((r) => st.includes(r.status));
  }
  if (opts?.patientId) {
    const pid = normKey(opts.patientId);
    list = list.filter(
      (r) => normKey(r.patientId) === pid || normKey(r.hospitalNumber) === pid
    );
  }
  return list.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

export function getAccountsRequest(id: string): FrontDeskAccountsRequest | undefined {
  return read().find((r) => r.id === id);
}

/**
 * Front desk: open folder / register → send invoice to Accounts for collection.
 * Idempotently deduplicates identical awaiting_payment requests within 10 minutes
 * so rapid double-clicks or retries never create duplicate charges.
 */
export function sendPaymentRequestToAccounts(input: {
  facilityId: string;
  facilityName: string;
  patientId: string;
  hospitalNumber: string;
  patientName: string;
  amountNgn: number;
  purpose: string;
  source: AccountsRequestSource;
  sentBy: string;
  sentByBadge?: string;
  note?: string;
  assignedAccountantBadge?: string;
  assignedAccountantName?: string;
  allowDuplicate?: boolean;
}): FrontDeskAccountsRequest {
  const amount = Math.max(0, Number(input.amountNgn) || 0);
  const fid = normKey(input.facilityId);
  const pid = normKey(input.patientId);
  const hn = normKey(input.hospitalNumber);
  const purposeNorm = String(input.purpose || '').trim().toLowerCase();

  // Deduplicate identical awaiting_payment request within 10 minutes
  if (amount > 0 && !input.allowDuplicate) {
    const tenMinAgo = Date.now() - 10 * 60 * 1000;
    const dup = read().find((r) => {
      if (r.status !== 'awaiting_payment') return false;
      if (normKey(r.facilityId) !== fid) return false;
      const samePatient =
        (pid && normKey(r.patientId) === pid) ||
        (hn && normKey(r.hospitalNumber) === hn);
      if (!samePatient) return false;
      if (Number(r.amountNgn) !== amount) return false;
      if (String(r.purpose || '').trim().toLowerCase() !== purposeNorm) return false;
      const sentMs = Date.parse(r.sentAt);
      return Number.isFinite(sentMs) && sentMs >= tenMinAgo;
    });
    if (dup) return dup;
  }

  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const invId = `INV-FD-${Date.now().toString(36).toUpperCase()}-${rand}`;
  const invNum = `FD-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}-${rand.slice(0, 2)}`;

  // Shared ledger so POS can collect
  try {
    postInvoiceForPayment({
      facilityId: input.facilityId,
      invoiceId: invId,
      invoiceNumber: invNum,
      patientId: input.patientId,
      hospitalNumber: input.hospitalNumber,
      patientName: input.patientName,
      patientCopayNgn: amount,
      totalChargesNgn: amount,
      department: 'Front desk',
      items: [{ name: input.purpose, cost: amount }],
    });
  } catch {
    /* still queue the request */
  }

  const row: FrontDeskAccountsRequest = {
    id: `FDAQ-${Date.now().toString(36).toUpperCase()}-${rand}`,
    facilityId: input.facilityId,
    facilityName: input.facilityName,
    patientId: input.patientId,
    hospitalNumber: input.hospitalNumber,
    patientName: input.patientName,
    amountNgn: amount,
    purpose: input.purpose,
    source: input.source,
    status: amount > 0 ? 'awaiting_payment' : 'paid',
    billOrderId: invId,
    invoiceNumber: invNum,
    sentBy: input.sentBy,
    sentByBadge: input.sentByBadge,
    sentAt: new Date().toISOString(),
    note: input.note,
    assignedAccountantBadge: input.assignedAccountantBadge,
    assignedAccountantName: input.assignedAccountantName,
  };

  write([row, ...read().filter((r) => r.id !== row.id)]);
  if (amount > 0) {
    try {
      pushNotification({
        facilityId: input.facilityId,
        level: 'important',
        title: `Incoming Pending Payment · ₦${amount.toLocaleString()}`,
        body: `${input.patientName} (${input.hospitalNumber}) · ${input.purpose} (${invNum}) sent by ${input.sentBy}`,
        module: 'cashier',
        patientId: input.patientId,
        roleHint: 'accountant',
        targetStaff: input.assignedAccountantName || undefined,
      });
    } catch {
      /* ignore */
    }
  }
  return row;
}

/** Accounts marks request paid after POS collection (or links existing payment) */
export function markAccountsRequestPaid(
  id: string,
  opts: { reference: string; via?: string; paidBy?: string }
): FrontDeskAccountsRequest | undefined {
  const list = read();
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) return undefined;
  const row = list[i];
  list[i] = {
    ...row,
    status: 'paid',
    paidAt: new Date().toISOString(),
    paidReference: opts.reference,
    paidVia: opts.via || 'cashier',
    paidBy: opts.paidBy,
  };
  write(list);
  try {
    markPatientOutstandingPaid(row.facilityId, row.patientId, {
      via: (opts.via as 'cashier') || 'cashier',
      paidBy: opts.paidBy,
      paymentRef: opts.reference,
      hospitalNumber: row.hospitalNumber,
    });
  } catch {
    /* ignore */
  }
  try {
    markVisitsPaidForPatient(row.facilityId, row.patientId, {
      hospitalNumber: row.hospitalNumber,
      method: opts.via === 'hmo' ? 'hmo' : opts.via === 'waiver' ? 'waived' : 'paid',
    });
  } catch {
    /* ignore */
  }
  try {
    syncVisitPaymentFromAccounts(row.facilityId, row.patientId, 'paid');
    syncVisitPaymentFromAccounts(row.facilityId, row.hospitalNumber, 'paid');
    reconcileVisitPaymentsFromAccounts(row.facilityId, [row.patientId, row.hospitalNumber]);
  } catch {
    /* ignore */
  }

  // Automatic OPD handoff: Move patient to Triage Queue once marked paid
  try {
    ensureTriageVisitOnPaymentPaid({
      facilityId: row.facilityId,
      patientId: row.patientId,
      hospitalNumber: row.hospitalNumber,
      patientName: row.patientName,
      invoiceNumber: row.invoiceNumber,
      amountNgn: row.amountNgn,
    });
  } catch {
    /* ignore */
  }

  try {
    pushNotification({
      facilityId: row.facilityId,
      level: 'important',
      title: 'Patient Ready for Triage',
      body: `${row.patientName} (${row.hospitalNumber}) paid ₦${row.amountNgn.toLocaleString()} — automatically queued for nurse vitals in Triage.`,
      module: 'nurse-portal',
      roleHint: 'nurse',
    });
  } catch {
    /* ignore */
  }

  // Broadcast to Triage and Doctor buses
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('medcore-opd-stage', {
          detail: {
            facilityId: row.facilityId,
            patientId: row.patientId,
            hospitalNumber: row.hospitalNumber,
            patientName: row.patientName,
            stage: 'paid_moved_to_triage',
          },
        })
      );
    }
  } catch {
    /* ignore */
  }

  // Orders release: clinicalEventBus listens to medcore-accounts-paid
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('medcore-accounts-paid', {
          detail: {
            facilityId: list[i].facilityId,
            patientId: list[i].patientId,
            hospitalNumber: list[i].hospitalNumber,
            patientName: list[i].patientName,
            invoiceNumber: list[i].invoiceNumber,
            amountNgn: list[i].amountNgn,
            reference: opts.reference,
            paidAt: list[i].paidAt,
          },
        })
      );
    }
  } catch {
    /* ignore */
  }
  return list[i];
}

/** When POS settles a patient, sync matching awaiting requests → paid and auto-move to Triage */
export function syncAccountsRequestsForPatientPayment(
  facilityId: string,
  patientId: string,
  opts: {
    reference: string;
    via?: string;
    paidBy?: string;
    requestId?: string;
    hospitalNumber?: string;
    patientName?: string;
    amountNgn?: number;
  }
): void {
  const list = read();
  let changed = false;
  const pNorm = (patientId || '').toUpperCase().trim();
  const hNorm = (opts.hospitalNumber || '').toUpperCase().trim();
  const reqId = opts.requestId;

  const next = list.map((r) => {
    if (r.facilityId !== facilityId) return r;
    const rPid = (r.patientId || '').toUpperCase().trim();
    const rHosp = (r.hospitalNumber || '').toUpperCase().trim();
    const matchId = reqId && r.id === reqId;
    const matchPatient =
      (pNorm && (rPid === pNorm || rHosp === pNorm)) ||
      (hNorm && (rPid === hNorm || rHosp === hNorm));
    if (!matchId && !matchPatient) return r;
    if (r.status !== 'awaiting_payment' && r.status !== 'partial') return r;
    changed = true;
    return {
      ...r,
      status: 'paid' as AccountsRequestStatus,
      paidAt: new Date().toISOString(),
      paidReference: opts.reference,
      paidVia: opts.via || 'cashier',
      paidBy: opts.paidBy,
    };
  });

  if (changed) {
    write(next);
  }

  // Find the matching paid request or fallback to parameters
  const paidRows = next.filter(
    (r) =>
      r.facilityId === facilityId &&
      ((reqId && r.id === reqId) ||
        (pNorm &&
          ((r.patientId || '').toUpperCase().trim() === pNorm ||
            (r.hospitalNumber || '').toUpperCase().trim() === pNorm)) ||
        (hNorm &&
          ((r.patientId || '').toUpperCase().trim() === hNorm ||
            (r.hospitalNumber || '').toUpperCase().trim() === hNorm))) &&
      r.status === 'paid'
  );

  const targetRow = paidRows[0];
  const finalPatientId = targetRow?.patientId || patientId;
  const finalHospitalNumber = targetRow?.hospitalNumber || opts.hospitalNumber || patientId;
  const finalPatientName = targetRow?.patientName || opts.patientName || 'Patient';
  const finalAmount = targetRow?.amountNgn || opts.amountNgn || 5000;

  // 1. Move patient into Triage Queue with status 'waiting', department 'Triage', paymentStatus 'paid'
  try {
    ensureTriageVisitOnPaymentPaid({
      facilityId,
      patientId: finalPatientId,
      hospitalNumber: finalHospitalNumber,
      patientName: finalPatientName,
      invoiceNumber: targetRow?.invoiceNumber,
      amountNgn: finalAmount,
    });
  } catch {
    /* ignore */
  }

  // 2. Mark visits paid for patient across reception stores
  try {
    markVisitsPaidForPatient(facilityId, finalPatientId, {
      hospitalNumber: finalHospitalNumber,
      method: opts.via === 'hmo' ? 'hmo' : opts.via === 'waiver' ? 'waived' : 'paid',
    });
    syncVisitPaymentFromAccounts(facilityId, finalPatientId, 'paid');
    syncVisitPaymentFromAccounts(facilityId, finalHospitalNumber, 'paid');
    reconcileVisitPaymentsFromAccounts(facilityId, [finalPatientId, finalHospitalNumber]);
  } catch {
    /* ignore */
  }

  // 3. Push notifications to Front Desk and Nurse Station
  try {
    pushNotification({
      facilityId,
      level: 'important',
      title: 'Payment Cleared · Auto → Triage',
      body: `${finalPatientName} (${finalHospitalNumber}) paid ₦${finalAmount.toLocaleString()} — automatically queued for nurse vitals in Triage.`,
      module: 'reception',
      patientId: finalPatientId,
      roleHint: 'reception',
    });
    pushNotification({
      facilityId,
      level: 'important',
      title: 'Patient Ready for Triage',
      body: `${finalPatientName} (${finalHospitalNumber}) paid ₦${finalAmount.toLocaleString()} — automatically queued for nurse vitals in Triage.`,
      module: 'nurse-portal',
      patientId: finalPatientId,
      roleHint: 'nurse',
    });
  } catch {
    /* ignore */
  }

  // 4. Dispatch events for live reactive UI updates across all tabs and components
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('medcore-accounts-paid', {
          detail: {
            facilityId,
            patientId: finalPatientId,
            hospitalNumber: finalHospitalNumber,
            patientName: finalPatientName,
            invoiceNumber: targetRow?.invoiceNumber,
            amountNgn: finalAmount,
            reference: opts.reference,
            paidAt: targetRow?.paidAt || new Date().toISOString(),
          },
        })
      );
      window.dispatchEvent(
        new CustomEvent('medcore-opd-stage', {
          detail: {
            facilityId,
            patientId: finalPatientId,
            hospitalNumber: finalHospitalNumber,
            patientName: finalPatientName,
            stage: 'paid_moved_to_triage',
          },
        })
      );
      window.dispatchEvent(new CustomEvent('medcore-reception-ops'));
      window.dispatchEvent(new CustomEvent('medcore-billing'));
    }
  } catch {
    /* ignore */
  }
}

export function subscribeAccountsRequests(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const fn = () => cb();
  window.addEventListener(FD_ACCOUNTS_EVENT, fn);
  window.addEventListener('storage', fn);
  window.addEventListener('medcore-admin-sync', fn);
  return () => {
    window.removeEventListener(FD_ACCOUNTS_EVENT, fn);
    window.removeEventListener('storage', fn);
    window.removeEventListener('medcore-admin-sync', fn);
  };
}

/** Default folder-opening / registration fee (NGN) — adjustable later in settings */
export const DEFAULT_REGISTRATION_FEE_NGN = 2000;


/** Scan all PAID accounts requests and flip matching visits → paid */
export function reconcileAllVisitPayments(facilityId: string): number {
  const fid = normKey(facilityId);
  const paid = read().filter(
    (r) => normKey(r.facilityId) === fid && r.status === 'paid'
  );
  const refs = paid.flatMap((r) => [r.patientId, r.hospitalNumber]);
  return reconcileVisitPaymentsFromAccounts(facilityId, refs);
}

export interface PatientCollectionStatus {
  status: 'has_pending' | 'already_paid' | 'no_pending';
  hasPendingPayment: boolean;
  alreadyPaidToday: boolean;
  pendingAmountNgn: number;
  paidTodayAmountNgn: number;
  pendingItems: Array<{ id: string; label: string; amount: number; source: string }>;
  unpaidBillLines: PatientBillLine[];
  pendingRequests: FrontDeskAccountsRequest[];
  paidTodayRequests: FrontDeskAccountsRequest[];
  todayPaymentRecords: ReceptionPayment[];
  latestPayment?: {
    reference: string;
    amountNgn: number;
    purpose: string;
    method: string;
    paidAt: string;
    cashier?: string;
  };
}

/**
 * Resolve exact real-time collection status for a patient at the Finance / POS Collection Desk.
 * Combines patientBillingStore unpaid bill lines + Front Desk / Clinical pending payment requests
 * (deduplicated) AND today's cleared receipts so cashiers can NEVER accidentally double-charge
 * a patient who has already paid or owes ₦0.
 */
export function getPatientCollectionStatus(
  facilityId: string,
  ref: { patientId?: string; hospitalNumber?: string }
): PatientCollectionStatus {
  const pid = (ref.patientId || '').trim().toUpperCase();
  const mrn = (ref.hospitalNumber || '').trim().toUpperCase();
  const matches = (pId?: string, hospNo?: string) => {
    const a = (pId || '').trim().toUpperCase();
    const b = (hospNo || '').trim().toUpperCase();
    return Boolean(
      (pid && (a === pid || b === pid)) ||
        (mrn && (a === mrn || b === mrn))
    );
  };

  // 1. Unpaid bill lines from patientBillingStore
  const allFacilityLines = listBillLines(facilityId).filter((l) => matches(l.patientId, l.hospitalNumber));
  const unpaidBillLines = allFacilityLines.filter((l) => l.status === 'unpaid' || l.status === 'partial');

  // 2. Pending Front Desk / Clinical accounts requests
  const fid = normKey(facilityId);
  const allPatientReqs = read().filter((r) => normKey(r.facilityId) === fid && matches(r.patientId, r.hospitalNumber));
  const pendingRequests = allPatientReqs.filter(
    (r) => r.status === 'awaiting_payment' || r.status === 'partial'
  );

  // Deduplicate requests that are already mirrored as an unpaid bill line
  const billOrderIds = new Set(unpaidBillLines.map((l) => l.orderId).filter(Boolean));
  const pendingItems: Array<{ id: string; label: string; amount: number; source: string }> = [];

  for (const line of unpaidBillLines) {
    pendingItems.push({
      id: line.id,
      label: line.description || 'Hospital Charge',
      amount: Math.max(0, Number(line.amountNgn) || 0),
      source: line.source || 'billing',
    });
  }

  for (const req of pendingRequests) {
    const mirroredByOrder = req.billOrderId && billOrderIds.has(req.billOrderId);
    const mirroredByInvoice = req.invoiceNumber && billOrderIds.has(req.invoiceNumber);
    const mirroredByMatch = unpaidBillLines.some(
      (l) =>
        Math.abs((Number(l.amountNgn) || 0) - (Number(req.amountNgn) || 0)) < 1 &&
        (l.description || '').toLowerCase().includes((req.purpose || '').toLowerCase().slice(0, 12))
    );
    if (!mirroredByOrder && !mirroredByInvoice && !mirroredByMatch) {
      pendingItems.push({
        id: req.id,
        label: req.purpose || 'Accounts Payment Request',
        amount: Math.max(0, Number(req.amountNgn) || 0),
        source: req.source || 'reception',
      });
    }
  }

  const pendingAmountNgn = pendingItems.reduce((sum, item) => sum + item.amount, 0);
  const hasPendingPayment = pendingAmountNgn > 0;

  // 3. Cleared / Paid today checks
  const todayIso = new Date().toISOString().slice(0, 10);
  const paidTodayRequests = allPatientReqs.filter(
    (r) => (r.status === 'paid' || r.status === 'waived') && (r.paidAt || r.sentAt || '').startsWith(todayIso)
  );
  const todayPaymentRecords = todayPayments(facilityId).filter(
    (p) => p.status === 'success' && matches(p.patientId, p.hospitalNumber)
  );
  const paidTodayBillLines = allFacilityLines.filter(
    (l) => (l.status === 'paid' || l.status === 'hmo' || l.status === 'waived') && (l.updatedAt || l.createdAt || '').startsWith(todayIso)
  );

  const paidTodayAmountNgn =
    todayPaymentRecords.length > 0
      ? todayPaymentRecords.reduce((s, p) => s + (Number(p.amount) || 0), 0)
      : paidTodayRequests.length > 0
        ? paidTodayRequests.reduce((s, r) => s + (Number(r.amountNgn) || 0), 0)
        : paidTodayBillLines.reduce((s, l) => s + (Number(l.amountNgn) || 0), 0);

  let latestPayment: PatientCollectionStatus['latestPayment'];
  if (todayPaymentRecords.length > 0) {
    const p = todayPaymentRecords[0];
    latestPayment = {
      reference: p.reference || p.id,
      amountNgn: p.amount,
      purpose: p.purpose || 'Hospital Payment',
      method: (p.method || 'cash').toUpperCase(),
      paidAt: p.createdAt,
      cashier: p.cashier,
    };
  } else if (paidTodayRequests.length > 0) {
    const r = paidTodayRequests[0];
    latestPayment = {
      reference: r.paidReference || r.invoiceNumber || r.id,
      amountNgn: r.amountNgn,
      purpose: r.purpose || 'Hospital Payment',
      method: (r.paidVia || 'accounts').toUpperCase(),
      paidAt: r.paidAt || r.sentAt,
      cashier: r.paidBy,
    };
  } else if (paidTodayBillLines.length > 0) {
    const l = paidTodayBillLines[0];
    latestPayment = {
      reference: l.paymentRef || l.id,
      amountNgn: l.amountNgn,
      purpose: l.description || 'Hospital Bill',
      method: (l.paidVia || l.status).toUpperCase(),
      paidAt: l.updatedAt || l.createdAt,
      cashier: l.paidBy,
    };
  }

  const alreadyPaidToday = !hasPendingPayment && Boolean(latestPayment || paidTodayAmountNgn > 0);
  const status: PatientCollectionStatus['status'] = hasPendingPayment
    ? 'has_pending'
    : alreadyPaidToday
      ? 'already_paid'
      : 'no_pending';

  return {
    status,
    hasPendingPayment,
    alreadyPaidToday,
    pendingAmountNgn,
    paidTodayAmountNgn,
    pendingItems,
    unpaidBillLines,
    pendingRequests,
    paidTodayRequests,
    todayPaymentRecords,
    latestPayment,
  };
}
