'use client';

/**
 * Accounting / Cashier desk — owns payment collection, POS, and billing office.
 * Receives digital invoices from Front Desk when a new folder is opened.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { UserSession } from '../auth/AuthScreen';
import {
  LayoutDashboard,
  CreditCard,
  FileText,
  Clock,
  CheckCircle2,
  Wallet,
  ArrowRight,
  RefreshCw,
  Banknote,
  Search,
  X,
  AlertTriangle,
  Landmark,
  Printer,
  Eye,
} from 'lucide-react';
import {
  listAccountsRequests,
  subscribeAccountsRequests,
  type FrontDeskAccountsRequest,
} from '../../lib/frontDeskAccountsBridge';
import {
  patientBalance,
  listPatientsWithOpenBills,
  subscribeBills,
  listBillLines,
  type PatientBillLine,
} from '../../lib/patientBillingStore';
import { listPatients, hydratePatientsFromPostgres, type FacilityPatient } from '../../lib/patientRegistryStore';
import { todayPayments, dayStats, subscribeReceptionOps } from '../../lib/receptionOpsStore';
import { PosPaymentDesk } from '../cashier/PosPaymentDesk';
import { AccountingArDesk } from '../finance/AccountingArDesk';
import { InsuranceHmoClaimsSuite } from '../finance/InsuranceHmoClaimsSuite';
import { AutoAccountBalancingCard } from '../finance/AutoAccountBalancingCard';
import { AkwaRemitRevenueSuite } from '../finance/AkwaRemitRevenueSuite';
import { getAkwaRemitDailySummary, listAkwaRemitPayments, AKWAREMIT_EVENT } from '../../lib/akwaRemitStore';
import {
  listPaymentReceipts,
  getPaymentReceipt,
  printPaymentReceiptDocument,
  type PaymentReceiptRecord,
} from '../../lib/paymentReceiptModule';
import { emitLiveAction } from '../../lib/liveActions';
import { refreshAccountsBillingFromCloud } from '../../lib/facilityCloudSync';

type AccView = 'home' | 'payment' | 'billing' | 'receipts' | 'ar' | 'claims' | 'akwaremit';

interface Props {
  session: UserSession;
  onNavigate?: (key: string) => void;
  initialView?: AccView;
}

const C = {
  navy: '#0F172A',
  muted: '#64748B',
  border: '#E2E8F0',
  amber: '#D97706',
  teal: '#0D9488',
  blue: '#0284C7',
};

/* ────────────────────────────────────────────────────────────
   Billing Office — patient-search driven unpaid bill viewer
   ──────────────────────────────────────────────────────────── */
const BillingOffice: React.FC<{ session: UserSession; onCollect: (patientId: string, amount: number, purpose: string) => void }> = ({ session, onCollect }) => {
  const facilityId = session.hospitalId || 'IGH-EKT';
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState(false);
  const [foundPatient, setFoundPatient] = useState<FacilityPatient | null>(null);
  const [billLines, setBillLines] = useState<PatientBillLine[]>([]);
  const [allPatients, setAllPatients] = useState<FacilityPatient[]>([]);
  const [tick, setTick] = useState(0);

  const loadBillsForPatient = useCallback(
    (pt: FacilityPatient): PatientBillLine[] => {
      const lines = listBillLines(facilityId, { patientId: pt.id });
      const byHosp = pt.hospitalNumber
        ? listBillLines(facilityId, { patientId: pt.hospitalNumber })
        : [];
      const merged: PatientBillLine[] = [
        ...lines,
        ...byHosp.filter((b) => !lines.some((l) => l.id === b.id)),
      ];
      // Also include any Front Desk accounts requests not already mirrored as a bill line
      const reqsById = listAccountsRequests(facilityId, { patientId: pt.id });
      const reqsByHn = pt.hospitalNumber
        ? listAccountsRequests(facilityId, { patientId: pt.hospitalNumber })
        : [];
      const allReqs = [
        ...reqsById,
        ...reqsByHn.filter((r) => !reqsById.some((x) => x.id === r.id)),
      ];
      const existingOrderIds = new Set(merged.map((l) => l.orderId).filter(Boolean));
      for (const req of allReqs) {
        const alreadyMirrored =
          (req.billOrderId && existingOrderIds.has(req.billOrderId)) ||
          (req.invoiceNumber && existingOrderIds.has(req.invoiceNumber)) ||
          merged.some(
            (l) =>
              Math.abs((Number(l.amountNgn) || 0) - (Number(req.amountNgn) || 0)) < 1 &&
              (l.description || '').toLowerCase().includes((req.purpose || '').toLowerCase().slice(0, 12))
          );
        if (!alreadyMirrored) {
          merged.push({
            id: req.id,
            facilityId: req.facilityId,
            patientId: req.patientId,
            hospitalNumber: req.hospitalNumber,
            patientName: req.patientName,
            source: 'billing',
            description: `${req.invoiceNumber ? `${req.invoiceNumber} · ` : ''}${req.purpose}`,
            amountNgn: Number(req.amountNgn) || 0,
            status:
              req.status === 'awaiting_payment'
                ? 'unpaid'
                : req.status === 'paid'
                  ? 'paid'
                  : req.status === 'waived'
                    ? 'waived'
                    : req.status === 'partial'
                      ? 'partial'
                      : 'cancelled_to_credit',
            orderId: req.billOrderId || req.invoiceNumber,
            paidAt: req.paidAt,
            paymentRef: req.paidReference,
            paidBy: req.paidBy,
            createdAt: req.sentAt,
            updatedAt: req.paidAt || req.sentAt,
          });
        }
      }
      return merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    [facilityId]
  );

  useEffect(() => {
    setAllPatients(listPatients(facilityId));
    void refreshAccountsBillingFromCloud(facilityId).then(() => setTick((n) => n + 1));
    const u1 = subscribeBills(() => setTick((n) => n + 1));
    const u2 = subscribeAccountsRequests(() => setTick((n) => n + 1));
    return () => {
      u1();
      u2();
    };
  }, [facilityId]);

  useEffect(() => {
    void tick;
    if (foundPatient) {
      setBillLines(loadBillsForPatient(foundPatient));
    }
  }, [tick, foundPatient, loadBillsForPatient]);

  const doSearch = async () => {
    const raw = query.trim();
    const q = raw.toUpperCase();
    if (!q) return;
    const matchPatient = (pts: FacilityPatient[]) =>
      pts.find(
        (p) =>
          p.hospitalNumber?.toUpperCase() === q ||
          p.nin?.toUpperCase() === q ||
          p.id?.toUpperCase() === q ||
          p.hospitalNumber?.toUpperCase().includes(q) ||
          `${p.firstName || ''} ${p.lastName || ''}`.toUpperCase().includes(q)
      );

    await refreshAccountsBillingFromCloud(facilityId).catch(() => {});
    let found = matchPatient(allPatients);
    if (!found) {
      await hydratePatientsFromPostgres(facilityId, raw).catch(() => 0);
      const fresh = listPatients(facilityId);
      setAllPatients(fresh);
      found = matchPatient(fresh);
    }
    setFoundPatient(found || null);
    setSearched(true);
    if (found) {
      setBillLines(loadBillsForPatient(found));
    } else {
      setBillLines([]);
    }
  };

  const refresh = () => {
    if (!foundPatient) return;
    void refreshAccountsBillingFromCloud(facilityId).then(() => {
      setBillLines(loadBillsForPatient(foundPatient));
    });
  };

  const unpaidLines = billLines.filter(l => l.status === 'unpaid' || l.status === 'partial');
  const paidLines = billLines.filter(l => l.status === 'paid' || l.status === 'hmo' || l.status === 'waived');
  const totalUnpaid = unpaidLines.reduce((s, l) => s + l.amountNgn, 0);
  const totalPaid = paidLines.reduce((s, l) => s + l.amountNgn, 0);

  const SOURCE_LABELS: Record<string, string> = {
    pharmacy: 'Pharmacy', lab: 'Laboratory', consult: 'Consultation',
    imaging: 'Radiology/Imaging', opd: 'OPD', billing: 'Billing Office', other: 'Other',
  };

  const SOURCE_COLORS: Record<string, { bg: string; color: string }> = {
    pharmacy: { bg: '#EDE9FE', color: '#5B21B6' },
    lab: { bg: '#E0F2FE', color: '#0369A1' },
    consult: { bg: '#D1FAE5', color: '#047857' },
    imaging: { bg: '#FEF3C7', color: '#B45309' },
    opd: { bg: '#F0FDFA', color: '#0D9488' },
    billing: { bg: '#F1F5F9', color: '#334155' },
    other: { bg: '#F1F5F9', color: '#334155' },
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Search bar */}
      <div style={{ background: '#fff', borderRadius: 18, border: `1px solid ${C.border}`, padding: '18px 20px', boxShadow: '0 4px 16px rgba(15,23,42,0.04)' }}>
        <div style={{ fontWeight: 800, fontSize: 16, color: C.navy, marginBottom: 4 }}>Billing Office — Patient Bill Lookup</div>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 14 }}>Search by hospital number, NIN, or patient name to view all generated charges</div>
        <div style={{ display: 'flex', gap: 10 }}>
          <div style={{ flex: 1, position: 'relative' }}>
            <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: C.muted }} />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && doSearch()}
              placeholder="e.g. IGH-PT-XXXX  or  NIN  or  patient name…"
              style={{
                width: '100%', paddingLeft: 38, paddingRight: 12, paddingTop: 10, paddingBottom: 10,
                border: `1.5px solid ${C.border}`, borderRadius: 12, fontSize: 14,
                outline: 'none', fontFamily: 'inherit', color: C.navy, background: '#F8FAFC',
                boxSizing: 'border-box',
              }}
            />
          </div>
          <button
            type="button" onClick={doSearch}
            style={{
              padding: '10px 20px', borderRadius: 12, border: 'none',
              background: 'linear-gradient(135deg,#0052D4,#0D9488)', color: '#fff',
              fontWeight: 800, fontSize: 13, cursor: 'pointer',
            }}
          >
            Search
          </button>
          {foundPatient && (
            <button
              type="button"
              onClick={() => { setFoundPatient(null); setBillLines([]); setSearched(false); setQuery(''); }}
              style={{ padding: '10px 12px', borderRadius: 12, border: `1px solid ${C.border}`, background: '#fff', cursor: 'pointer', color: C.muted }}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* No result */}
      {searched && !foundPatient && (
        <div style={{ background: '#FFF7ED', borderRadius: 18, border: '1px solid #FED7AA', padding: '28px 20px', textAlign: 'center' }}>
          <AlertTriangle size={32} style={{ color: '#D97706', marginBottom: 8 }} />
          <div style={{ fontWeight: 700, color: C.navy }}>Patient not found</div>
          <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>Try the full hospital number (e.g. IGH-PT-XXXX) or full NIN</div>
        </div>
      )}

      {/* Patient found — bill display */}
      {foundPatient && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Patient card */}
          <div style={{
            background: 'linear-gradient(135deg,#0052D4,#0D9488)', borderRadius: 18, padding: '18px 22px',
            color: '#fff', display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center',
            boxShadow: '0 12px 36px rgba(2,82,212,0.18)',
          }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.3 }}>
                {`${foundPatient.firstName || ''} ${foundPatient.lastName || ''}`.trim() || (foundPatient as any).fullName || foundPatient.hospitalNumber}
              </div>
              <div style={{ opacity: 0.85, fontSize: 13, marginTop: 4, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <span>{foundPatient.hospitalNumber}</span>
                {foundPatient.nin && <span>NIN: {foundPatient.nin}</span>}
                {foundPatient.phone && <span>📱 {foundPatient.phone}</span>}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 11, opacity: 0.8, marginBottom: 2 }}>Total outstanding</div>
              <div style={{ fontSize: 26, fontWeight: 800 }}>₦{totalUnpaid.toLocaleString()}</div>
              <div style={{ fontSize: 11, opacity: 0.7 }}>₦{totalPaid.toLocaleString()} already paid</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={refresh}
                style={{ padding: '8px 12px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.4)', background: 'rgba(255,255,255,0.15)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12 }}
              >
                <RefreshCw size={14} /> Refresh
              </button>
              {totalUnpaid > 0 && (
                <button
                  type="button"
                  onClick={() => onCollect(foundPatient.id, totalUnpaid, 'Hospital bill')}
                  style={{ padding: '8px 14px', borderRadius: 10, border: 'none', background: '#fff', color: '#0052D4', cursor: 'pointer', fontWeight: 800, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  Collect all ₦{totalUnpaid.toLocaleString()} <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Unpaid bill lines */}
          <div style={{ background: '#fff', borderRadius: 18, border: `1px solid ${C.border}`, overflow: 'hidden', boxShadow: '0 4px 16px rgba(15,23,42,0.04)' }}>
            <div style={{ padding: '14px 18px', borderBottom: `1px solid ${C.border}`, background: 'linear-gradient(180deg,#FFF7ED,#fff)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontWeight: 800, color: C.navy, fontSize: 14 }}>Unpaid / Outstanding charges</div>
                <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{unpaidLines.length} item{unpaidLines.length !== 1 ? 's' : ''} · Total ₦{totalUnpaid.toLocaleString()}</div>
              </div>
              {totalUnpaid > 0 && (
                <span style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 999, background: '#FEF3C7', color: '#B45309' }}>
                  PAYMENT REQUIRED
                </span>
              )}
            </div>
            {unpaidLines.length === 0 ? (
              <div style={{ padding: '32px 20px', textAlign: 'center', color: C.muted, fontSize: 13 }}>
                <CheckCircle2 size={32} style={{ color: '#10B981', marginBottom: 8 }} />
                <div style={{ fontWeight: 700, color: C.navy }}>No outstanding charges</div>
              </div>
            ) : (
              <div>
                {unpaidLines.map(line => {
                  const sc = SOURCE_COLORS[line.source] || SOURCE_COLORS.other;
                  return (
                    <div
                      key={line.id}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px',
                        borderBottom: `1px solid ${C.border}`, flexWrap: 'wrap',
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 9px', borderRadius: 6, background: sc.bg, color: sc.color, whiteSpace: 'nowrap' }}>
                        {SOURCE_LABELS[line.source] || line.source}
                      </span>
                      <div style={{ flex: 1, minWidth: 160 }}>
                        <div style={{ fontWeight: 700, color: C.navy, fontSize: 13 }}>{line.description}</div>
                        <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                          Added {new Date(line.createdAt).toLocaleDateString()} · {line.status}
                        </div>
                      </div>
                      <div style={{ fontWeight: 800, color: '#B45309', fontSize: 15, fontVariantNumeric: 'tabular-nums' }}>
                        ₦{line.amountNgn.toLocaleString()}
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => onCollect(foundPatient.id, line.amountNgn, line.description)}
                          style={{
                            padding: '6px 12px', borderRadius: 8, border: 'none',
                            background: 'linear-gradient(90deg,#D97706,#F59E0B)', color: '#fff',
                            fontWeight: 800, fontSize: 11, cursor: 'pointer',
                            display: 'inline-flex', alignItems: 'center', gap: 5,
                          }}
                        >
                          Collect <ArrowRight size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {/* Collect all footer */}
                <div style={{ padding: '12px 18px', background: '#FFFBEB', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: C.navy }}>Total due</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontWeight: 800, fontSize: 18, color: '#B45309' }}>₦{totalUnpaid.toLocaleString()}</span>
                    <button
                      type="button"
                      onClick={() => onCollect(foundPatient.id, totalUnpaid, 'Hospital bill — all charges')}
                      style={{
                        padding: '8px 16px', borderRadius: 10, border: 'none',
                        background: 'linear-gradient(135deg,#059669,#0D9488)', color: '#fff',
                        fontWeight: 800, fontSize: 12, cursor: 'pointer',
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                        boxShadow: '0 4px 12px rgba(5,150,105,0.3)',
                      }}
                    >
                      <CheckCircle2 size={14} /> Collect all & send to POS
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Paid / cleared history */}
          {paidLines.length > 0 && (
            <div style={{ background: '#fff', borderRadius: 18, border: `1px solid ${C.border}`, overflow: 'hidden' }}>
              <div style={{ padding: '12px 18px', borderBottom: `1px solid ${C.border}`, fontWeight: 700, color: C.muted, fontSize: 13 }}>
                Cleared charges ({paidLines.length})
              </div>
              {paidLines.slice(0, 10).map(line => (
                <div
                  key={line.id}
                  style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 18px', borderBottom: `1px solid ${C.border}`, fontSize: 13, opacity: 0.7 }}
                >
                  <CheckCircle2 size={14} style={{ color: '#10B981', flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <span style={{ fontWeight: 600, color: C.navy }}>{line.description}</span>
                    <span style={{ color: C.muted, marginLeft: 8, fontSize: 11 }}>{line.paidVia} · {line.paymentRef}</span>
                  </div>
                  <span style={{ fontWeight: 700, color: '#059669' }}>₦{line.amountNgn.toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Empty state before search */}
      {!searched && (
        <div style={{ background: '#F8FAFC', borderRadius: 18, border: `1px dashed ${C.border}`, padding: '48px 20px', textAlign: 'center', color: C.muted }}>
          <FileText size={40} style={{ opacity: 0.3, marginBottom: 12 }} />
          <div style={{ fontWeight: 700, color: C.navy, fontSize: 15 }}>Search for a patient to view their bills</div>
          <div style={{ fontSize: 13, marginTop: 6 }}>Enter hospital number, NIN, or name above</div>
        </div>
      )}
    </div>
  );
};

/* ────────────────────────────────────────────────────────────
   Main AccountingWorkspace
   ──────────────────────────────────────────────────────────── */
export const AccountingWorkspace: React.FC<Props> = ({
  session,
  onNavigate,
  initialView = 'home',
}) => {
  const facilityId = session.hospitalId || 'IGH-EKT';
  const facilityName = session.facility || 'Hospital';
  const [view, setView] = useState<AccView>(initialView);
  const [tick, setTick] = useState(0);
  const [selectedReq, setSelectedReq] = useState<FrontDeskAccountsRequest | null>(null);
  const [openReceipt, setOpenReceipt] = useState<PaymentReceiptRecord | null>(null);

  // For billing-office → POS handoff
  const [billingPatientId, setBillingPatientId] = useState<string | undefined>();
  const [billingAmount, setBillingAmount] = useState<number | undefined>();
  const [billingPurpose, setBillingPurpose] = useState<string | undefined>();

  const bump = useCallback(() => setTick((n) => n + 1), []);
  const syncFromCloud = useCallback(() => {
    void refreshAccountsBillingFromCloud(facilityId).finally(bump);
  }, [facilityId, bump]);

  useEffect(() => {
    void refreshAccountsBillingFromCloud(facilityId).finally(bump);
    void hydratePatientsFromPostgres(facilityId).catch(() => 0);
    const u1 = subscribeAccountsRequests(bump);
    const u2 = subscribeBills(bump);
    const u3 = subscribeReceptionOps(bump);
    const onRemit = () => bump();
    window.addEventListener(AKWAREMIT_EVENT, onRemit);
    window.addEventListener('medcore-payment-receipts', onRemit);
    window.addEventListener('medcore-facility-cloud', onRemit);
    return () => {
      u1(); u2(); u3();
      window.removeEventListener(AKWAREMIT_EVENT, onRemit);
      window.removeEventListener('medcore-payment-receipts', onRemit);
      window.removeEventListener('medcore-facility-cloud', onRemit);
    };
  }, [facilityId, bump]);

  useEffect(() => {
    if (initialView) setView(initialView);
  }, [initialView]);

  const awaiting = useMemo(() => {
    void tick;
    return listAccountsRequests(facilityId, { status: 'awaiting_payment' });
  }, [facilityId, tick]);

  const paidToday = useMemo(() => {
    void tick;
    const day = new Date().toISOString().slice(0, 10);
    return listAccountsRequests(facilityId, { status: 'paid' }).filter((r) =>
      (r.paidAt || '').startsWith(day)
    );
  }, [facilityId, tick]);

  const payments = useMemo(() => {
    void tick;
    return todayPayments(facilityId);
  }, [facilityId, tick]);

  const stats = useMemo(() => {
    void tick;
    return dayStats(facilityId);
  }, [facilityId, tick]);

  const openBills = useMemo(() => {
    void tick;
    return listPatientsWithOpenBills(facilityId);
  }, [facilityId, tick]);

  const awaitingAmount = useMemo(() => awaiting.reduce((sum, r) => sum + (Number(r.amountNgn) || 0), 0), [awaiting]);
  const paidTodayAmount = useMemo(() => paidToday.reduce((sum, r) => sum + (Number(r.amountNgn) || 0), 0), [paidToday]);
  const openBillsAmount = useMemo(() => openBills.reduce((sum, ob) => sum + (Number(ob.balanceNgn) || 0), 0), [openBills]);

  const akwaSummary = useMemo(() => {
    void tick;
    try {
      return getAkwaRemitDailySummary(facilityId);
    } catch {
      return { pendingReceiptsCount: 0, pendingRemittanceNgn: 0 };
    }
  }, [facilityId, tick]);

  const todayReceipts = useMemo(() => {
    void tick;
    const day = new Date().toISOString().slice(0, 10);
    const stored = listPaymentReceipts(facilityId, { day });
    const akwaByRef = new Map<string, ReturnType<typeof listAkwaRemitPayments>[number]>();
    try {
      for (const ap of listAkwaRemitPayments(facilityId)) {
        if (ap.receiptNo) akwaByRef.set(ap.receiptNo.toUpperCase(), ap);
        if (ap.arn) akwaByRef.set(ap.arn.toUpperCase(), ap);
      }
    } catch {
      /* ignore */
    }
    const existingKeys = new Set<string>();
    const enriched = stored.map((r) => {
      existingKeys.add((r.reference || '').toUpperCase());
      existingKeys.add((r.receiptNo || '').toUpperCase());
      const ap =
        akwaByRef.get((r.receiptNo || '').toUpperCase()) ||
        akwaByRef.get((r.reference || '').toUpperCase());
      return ap
        ? {
            ...r,
            remittanceStatus:
              ap.remittanceStatus === 'cancelled_to_credit'
                ? r.remittanceStatus
                : ap.remittanceStatus,
            akwaRemitRrr: ap.akwaRemitRrr || r.akwaRemitRrr,
            remittanceBatchId: ap.remittanceBatchId || r.remittanceBatchId,
            remittedAt: ap.remittedAt || r.remittedAt,
          }
        : r;
    });
    const fallback: PaymentReceiptRecord[] = payments
      .filter((p) => {
        const ref = (p.reference || '').toUpperCase();
        const pid = (p.id || '').toUpperCase();
        return !existingKeys.has(ref) && !existingKeys.has(pid) && !getPaymentReceipt(p.reference || p.id);
      })
      .map((p) => ({
        id: p.id,
        receiptNo: p.reference?.startsWith('RCP-') || p.reference?.startsWith('ARN-') ? p.reference : `RCP-${p.id.slice(-6).toUpperCase()}`,
        facilityId,
        facilityName,
        patientId: p.patientId,
        patientName: p.patientName,
        hospitalNumber: p.hospitalNumber || p.patientId || 'WALK-IN',
        amountNgn: p.amount,
        currency: 'NGN',
        method: p.method || 'cash',
        channel: p.method === 'cash' ? 'Cash Desk' : 'POS',
        purpose: p.purpose || 'Hospital payment',
        reference: p.reference || p.id,
        paymentId: p.id,
        cashier: p.cashier || session.name || 'Cashier',
        status: 'issued',
        issuedAt: p.createdAt || new Date().toISOString(),
        category: 'hospital_desk',
        remittanceStatus: p.method === 'cash' ? 'pending' : undefined,
      }));
    return [...enriched, ...fallback];
  }, [facilityId, facilityName, payments, session.name, tick]);

  const openInPos = (req: FrontDeskAccountsRequest) => {
    setSelectedReq(req);
    setView('payment');
    emitLiveAction(`Accounts open POS · ${req.hospitalNumber}`, { module: 'cashier' });
  };

  const handleBillingCollect = (patientId: string, amount: number, purpose: string) => {
    setBillingPatientId(patientId);
    setBillingAmount(amount);
    setBillingPurpose(purpose);
    setSelectedReq(null);
    setView('payment');
  };

  const kpi = [
    {
      label: 'Awaiting payment', value: String(awaiting.length),
      sub: awaiting.length ? 'From Front Desk' : 'Queue clear',
      icon: Clock, tint: 'linear-gradient(145deg,#FFFBEB,#FEF3C7)', iconColor: '#B45309', accent: '#F59E0B',
    },
    {
      label: 'Paid today', value: String(paidToday.length),
      sub: 'Cleared requests',
      icon: CheckCircle2, tint: 'linear-gradient(145deg,#ECFDF5,#D1FAE5)', iconColor: '#059669', accent: '#10B981',
    },
    {
      label: 'Collected today', value: `₦${(stats.collected || 0).toLocaleString()}`,
      sub: 'This shift',
      icon: Wallet, tint: 'linear-gradient(145deg,#EFF6FF,#DBEAFE)', iconColor: '#0284C7', accent: '#0284C7',
    },
    {
      label: 'Open bills', value: String(openBills.length),
      sub: 'Hospital ledger',
      icon: FileText, tint: 'linear-gradient(145deg,#F5F3FF,#EDE9FE)', iconColor: '#7C3AED', accent: '#8B5CF6',
    },
  ];

  return (
    <div className="mc-stagger-desk" style={{ display: 'flex', flexDirection: 'column', gap: 16, minHeight: '70vh', paddingBottom: 28 }}>
      {/* Clean single-hierarchy top bar — sidebar handles suite switching; Collect payment is the sole primary gradient CTA */}
      <div style={{
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, padding: '14px 18px',
        background: '#fff', borderRadius: 18, border: `1px solid ${C.border}`,
        boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
      }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontWeight: 800, fontSize: 16, color: C.navy }}>Accounting &amp; Cashier Desk</div>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 1 }}>{facilityName} · {session.name}</div>
        </div>
        {awaiting.length > 0 && (
          <span style={{ padding: '4px 11px', borderRadius: 999, background: '#FEF3C7', color: '#B45309', fontWeight: 800, fontSize: 12 }}>
            {awaiting.length} awaiting payment
          </span>
        )}
        {view !== 'home' && (
          <button
            type="button"
            onClick={() => setView('home')}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '8px 13px', borderRadius: 10, border: `1px solid ${C.border}`,
              background: '#F8FAFC', color: C.navy, fontWeight: 700, fontSize: 12.5, cursor: 'pointer',
            }}
          >
            Accounts Home
          </button>
        )}
        <button
          type="button"
          onClick={() => setView('receipts')}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 7,
            padding: '8px 13px', borderRadius: 10,
            border: view === 'receipts' ? '1.5px solid #0284C7' : `1px solid ${C.border}`,
            background: view === 'receipts' ? '#EFF6FF' : '#fff',
            color: view === 'receipts' ? '#0284C7' : C.navy, fontWeight: 700, fontSize: 12.5, cursor: 'pointer',
          }}
        >
          <Wallet size={14} /> Today&apos;s receipts ({todayReceipts.length})
        </button>
        <button
          type="button" onClick={() => setView('payment')}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 8,
            padding: '9px 17px', borderRadius: 12, border: 'none',
            background: 'linear-gradient(135deg,#0052D4,#0D9488)',
            color: '#fff', fontWeight: 800, fontSize: 13, cursor: 'pointer',
            boxShadow: '0 6px 16px rgba(2,132,199,0.22)',
          }}
        >
          Collect payment <ArrowRight size={15} />
        </button>
      </div>

      {view === 'home' && (
        <>
          {/* Auto Account Balancing Intelligence & Akwa Remitta Cash Remittance Reminder */}
          <AutoAccountBalancingCard
            session={session}
            onNavigateToAkwaRemit={() => setView('akwaremit')}
            onNavigateToPayment={() => setView('payment')}
            awaitingCount={awaiting.length}
            awaitingAmount={awaitingAmount}
            paidTodayCount={paidToday.length}
            paidTodayAmount={paidTodayAmount}
            openBillsAmount={openBillsAmount}
            onRefresh={syncFromCloud}
          />

          {/* KPI row */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
            {kpi.map((k) => {
              const Icon = k.icon;
              return (
                <div key={k.label} className="mc-kpi-card mc-scroll-reveal" style={{
                  background: k.tint, borderRadius: 18, padding: '16px 16px 14px',
                  border: '1px solid rgba(255,255,255,0.7)', boxShadow: '0 10px 28px rgba(15,23,42,0.06)',
                  position: 'relative', overflow: 'hidden',
                }}>
                  <div style={{ position: 'absolute', right: -8, top: -8, width: 64, height: 64, borderRadius: '50%', background: `${k.accent}18` }} />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div style={{ width: 40, height: 40, borderRadius: 12, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: k.iconColor, boxShadow: '0 4px 12px rgba(15,23,42,0.08)' }}>
                      <Icon size={20} />
                    </div>
                  </div>
                  <div style={{ marginTop: 14, fontSize: 22, fontWeight: 800, color: C.navy, letterSpacing: -0.3 }}>{k.value}</div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, marginTop: 2 }}>{k.label}</div>
                  <div style={{ fontSize: 11, color: k.iconColor, fontWeight: 600, marginTop: 4 }}>{k.sub}</div>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
            {/* Awaiting from Front Desk */}
            <div style={{ background: '#fff', borderRadius: 20, border: `1px solid ${C.border}`, boxShadow: '0 12px 36px rgba(15,23,42,0.05)', overflow: 'hidden' }}>
              <div style={{ padding: '16px 18px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'linear-gradient(180deg,#FFFBEB 0%,#fff 100%)' }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 15, color: C.navy }}>Front Desk invoices</div>
                  <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Snapshot live · pay here, patient returns to reception</div>
                </div>
                <button type="button" onClick={syncFromCloud} title="Sync latest invoices from cloud" style={{ width: 36, height: 36, borderRadius: 10, border: `1px solid ${C.border}`, background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.muted }}>
                  <RefreshCw size={16} />
                </button>
              </div>
              <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 420, overflowY: 'auto' }}>
                {awaiting.length === 0 ? (
                  <div style={{ padding: '36px 20px', textAlign: 'center', color: C.muted, fontSize: 13 }}>
                    <CheckCircle2 size={32} style={{ color: '#10B981', marginBottom: 10 }} />
                    <div style={{ fontWeight: 700, color: C.navy }}>No invoices waiting</div>
                    <div style={{ marginTop: 4 }}>When Front Desk sends a fee, it appears here instantly.</div>
                  </div>
                ) : (
                  awaiting.map((r) => (
                    <div key={r.id} className="mc-scroll-reveal" style={{
                      display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center',
                      padding: '14px 14px', borderRadius: 14, border: '1px solid #FED7AA',
                      background: 'linear-gradient(135deg,#FFF7ED,#fff)', boxShadow: '0 4px 14px rgba(245,158,11,0.08)',
                    }}>
                      <div style={{ flex: 1, minWidth: 160 }}>
                        <div style={{ fontWeight: 800, fontSize: 14, color: C.navy }}>{r.patientName}</div>
                        <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>
                          {r.hospitalNumber} · {r.purpose}{r.invoiceNumber ? ` · ${r.invoiceNumber}` : ''}
                        </div>
                        <div style={{ fontSize: 11, color: '#B45309', fontWeight: 600, marginTop: 4 }}>
                          From {r.sentBy} · {new Date(r.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                      <div style={{ fontWeight: 800, fontSize: 18, color: '#B45309', fontVariantNumeric: 'tabular-nums' }}>₦{r.amountNgn.toLocaleString()}</div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button" className="mc-btn-live" onClick={() => openInPos(r)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderRadius: 12, border: 'none', background: 'linear-gradient(90deg,#D97706,#F59E0B)', color: '#fff', fontWeight: 800, fontSize: 12, cursor: 'pointer', boxShadow: '0 8px 18px rgba(217,119,6,0.3)' }}>
                          Collect <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Side column */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ background: '#fff', borderRadius: 20, border: `1px solid ${C.border}`, boxShadow: '0 12px 36px rgba(15,23,42,0.05)', overflow: 'hidden' }}>
                <div style={{ padding: '14px 16px', borderBottom: `1px solid ${C.border}`, fontWeight: 800, color: C.navy, background: 'linear-gradient(180deg,#F0FDFA,#fff)' }}>
                  Open hospital bills
                </div>
                <div style={{ padding: '8px 12px', maxHeight: 220, overflowY: 'auto' }}>
                  {openBills.length === 0 ? (
                    <div style={{ fontSize: 13, color: C.muted, padding: '16px 8px' }}>No open balances</div>
                  ) : (
                    openBills.slice(0, 10).map((ob) => (
                      <div key={ob.patientId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 8px', borderBottom: `1px solid ${C.border}`, fontSize: 13 }}>
                        <span style={{ fontWeight: 600, color: C.navy }}>{ob.patientName}</span>
                        <span style={{ fontWeight: 800, color: C.teal }}>₦{ob.balanceNgn.toLocaleString()}</span>
                      </div>
                    ))
                  )}
                </div>
                <div style={{ padding: 12 }}>
                  <button type="button" onClick={() => setView('payment')} style={{ width: '100%', padding: '10px 12px', borderRadius: 12, border: `1px solid ${C.border}`, background: '#F8FAFC', color: C.navy, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                    Open collect desk
                  </button>
                </div>
              </div>

              <div style={{ background: 'linear-gradient(145deg,#F8FAFC,#EFF6FF)', borderRadius: 20, border: `1px solid ${C.border}`, padding: 16 }}>
                <div style={{ fontWeight: 800, color: C.navy, marginBottom: 8, fontSize: 14 }}>Flow</div>
                <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6 }}>
                  <div style={{ marginBottom: 6 }}>1. Front Desk sends invoice</div>
                  <div style={{ marginBottom: 6 }}>2. Collect here (Terminal / transfer / cash)</div>
                  <div style={{ marginBottom: 6 }}>3. Receipt issued · request paid</div>
                  <div>4. Patient moves to Triage → Doctor queue</div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {view === 'payment' && (
        <div style={{ background: '#fff', borderRadius: 20, border: `1px solid ${C.border}`, overflow: 'hidden', boxShadow: '0 12px 40px rgba(15,23,42,0.06)' }}>
          {selectedReq && (
            <div style={{ padding: '12px 16px', background: 'linear-gradient(90deg,#FFFBEB,#FEF3C7)', borderBottom: '1px solid #FDE68A', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', fontSize: 13 }}>
              <Banknote size={18} color="#B45309" />
              <strong style={{ color: C.navy }}>{selectedReq.patientName}</strong>
              <span style={{ color: C.muted }}>{selectedReq.hospitalNumber}</span>
              <span style={{ fontWeight: 800, color: '#B45309' }}>₦{selectedReq.amountNgn.toLocaleString()}</span>
              <span style={{ color: C.muted }}>{selectedReq.purpose}</span>
              <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" onClick={() => setSelectedReq(null)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontWeight: 700, color: C.muted, fontSize: 12 }}>Clear</button>
              </div>
            </div>
          )}
          <PosPaymentDesk
            session={session}
            embedded
            initialPatientId={selectedReq?.patientId || selectedReq?.hospitalNumber || billingPatientId}
            initialAmount={selectedReq?.amountNgn ?? billingAmount}
            initialPurpose={selectedReq?.purpose ?? billingPurpose}
            accountsRequestId={selectedReq?.id}
            onPaymentComplete={() => {
              setSelectedReq(null);
              setBillingPatientId(undefined);
              setBillingAmount(undefined);
              setBillingPurpose(undefined);
              bump();
            }}
            onNavigate={(k) => (k === 'dashboard' ? setView('home') : onNavigate?.(k))}
          />
        </div>
      )}

      {view === 'ar' && (
        <div style={{ background: '#fff', borderRadius: 20, border: `1px solid ${C.border}`, overflow: 'hidden', boxShadow: '0 12px 36px rgba(15,23,42,0.05)' }}>
          <AccountingArDesk session={session} onCollectPayment={() => setView('payment')} />
        </div>
      )}

      {view === 'claims' && (
        <div style={{ background: '#fff', borderRadius: 20, border: `1px solid ${C.border}`, overflow: 'hidden', padding: 4 }}>
          <InsuranceHmoClaimsSuite />
        </div>
      )}

      {view === 'billing' && (
        <BillingOffice session={session} onCollect={handleBillingCollect} />
      )}

      {view === 'receipts' && (
        <div style={{ background: '#fff', borderRadius: 20, border: `1px solid ${C.border}`, overflow: 'hidden', boxShadow: '0 12px 36px rgba(15,23,42,0.05)' }}>
          <div style={{ padding: '16px 18px', borderBottom: `1px solid ${C.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'linear-gradient(180deg,#EFF6FF,#fff)' }}>
            <div>
              <div style={{ fontWeight: 800, color: C.navy }}>Today&apos;s receipts ({todayReceipts.length})</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Click any receipt row to open full details, check TSA settlement status, or print</div>
            </div>
          </div>
          {todayReceipts.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', color: C.muted }}>No receipts issued today</div>
          ) : (
            todayReceipts.slice(0, 60).map((r) => {
              const remitted = r.remittanceStatus === 'remitted' || r.remittanceStatus === 'direct_akwaremit';
              return (
                <div
                  key={r.id}
                  onClick={() => setOpenReceipt(r)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setOpenReceipt(r); }}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    padding: '14px 18px',
                    borderBottom: `1px solid ${C.border}`,
                    fontSize: 13,
                    cursor: 'pointer',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 800, color: C.navy }}>{r.patientName}</span>
                      <span style={{ fontSize: 11, fontWeight: 700, fontFamily: 'monospace', color: '#0369A1', background: '#EFF6FF', padding: '2px 7px', borderRadius: 6 }}>
                        {r.receiptNo}
                      </span>
                      <span style={{
                        fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999,
                        background: remitted ? '#DCFCE7' : '#FEF3C7',
                        color: remitted ? '#15803D' : '#B45309',
                      }}>
                        {r.remittanceStatus === 'direct_akwaremit'
                          ? 'Direct AkwaRemit'
                          : r.remittanceStatus === 'remitted'
                            ? 'Remitted'
                            : r.method.toLowerCase() === 'cash'
                              ? 'Cash · Pending Remit'
                              : 'Pending TSA'}
                      </span>
                    </div>
                    <div style={{ color: C.muted, fontSize: 12, marginTop: 3 }}>
                      {r.purpose} · {r.method.toUpperCase()} · Ref: <span style={{ fontFamily: 'monospace' }}>{r.reference}</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ fontWeight: 800, color: C.teal, fontSize: 15, fontVariantNumeric: 'tabular-nums' }}>
                      ₦{Number(r.amountNgn || 0).toLocaleString()}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setOpenReceipt(r); }}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        padding: '7px 11px', borderRadius: 9, border: `1px solid ${C.border}`,
                        background: '#F8FAFC', color: C.navy, fontWeight: 700, fontSize: 12, cursor: 'pointer',
                      }}
                    >
                      <Eye size={13} /> Open
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); printPaymentReceiptDocument(r); }}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        padding: '7px 12px', borderRadius: 9, border: 'none',
                        background: '#0F172A', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer',
                      }}
                    >
                      <Printer size={13} /> Print
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {view === 'akwaremit' && (
        <div style={{ background: '#fff', borderRadius: 20, border: `1px solid ${C.border}`, overflow: 'hidden', padding: 8 }}>
          <AkwaRemitRevenueSuite session={session} />
        </div>
      )}

      {openReceipt && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 100000,
            background: 'rgba(15,23,42,0.55)', backdropFilter: 'blur(4px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
          onClick={() => setOpenReceipt(null)}
        >
          <div
            style={{
              background: '#fff', borderRadius: 18, width: '100%', maxWidth: 480,
              boxShadow: '0 24px 60px rgba(15,23,42,0.32)', overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ background: '#0F172A', color: '#fff', padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 800 }}>Official Payment Receipt</div>
                <div style={{ fontSize: 12, color: '#94A3B8', fontFamily: 'monospace', marginTop: 2 }}>{openReceipt.receiptNo}</div>
              </div>
              <button type="button" onClick={() => setOpenReceipt(null)} style={{ background: 'rgba(255,255,255,0.12)', border: 'none', color: '#fff', borderRadius: 8, width: 30, height: 30, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <X size={16} />
              </button>
            </div>
            <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div style={{ textAlign: 'center', background: '#F8FAFC', borderRadius: 12, padding: 14, border: `1px solid ${C.border}` }}>
                <div style={{ fontSize: 11, color: C.muted, fontWeight: 700, textTransform: 'uppercase' }}>Amount Paid</div>
                <div style={{ fontSize: 28, fontWeight: 900, color: '#059669', marginTop: 4 }}>₦{Number(openReceipt.amountNgn || 0).toLocaleString()}</div>
              </div>
              {[
                ['Facility', openReceipt.facilityName || facilityName],
                ['Patient', openReceipt.patientName],
                ['Hospital No.', openReceipt.hospitalNumber || '—'],
                ['Purpose', openReceipt.purpose],
                ['Method', `${openReceipt.method.toUpperCase()}${openReceipt.channel ? ` · ${openReceipt.channel}` : ''}`],
                ['Reference / ARN', openReceipt.reference],
                ['TSA Status', openReceipt.remittanceStatus === 'remitted'
                  ? `Remitted${openReceipt.akwaRemitRrr ? ` (${openReceipt.akwaRemitRrr})` : ''}`
                  : openReceipt.remittanceStatus === 'direct_akwaremit'
                    ? `Direct AkwaRemit${openReceipt.akwaRemitRrr ? ` (${openReceipt.akwaRemitRrr})` : ''}`
                    : openReceipt.method.toLowerCase() === 'cash'
                      ? 'Cash in Till · Pending Remittance'
                      : 'Pending TSA Settlement'],
                ['Cashier', openReceipt.cashier || '—'],
                ['Issued At', openReceipt.issuedAt ? new Date(openReceipt.issuedAt).toLocaleString() : '—'],
              ].map(([k, v]) => (
                <div key={String(k)} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, paddingBottom: 7, borderBottom: '1px solid #F1F5F9' }}>
                  <span style={{ color: C.muted, fontWeight: 600 }}>{k}</span>
                  <span style={{ color: C.navy, fontWeight: 700, textAlign: 'right' }}>{v}</span>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => setOpenReceipt(null)}
                  style={{ padding: '9px 16px', borderRadius: 10, border: `1px solid ${C.border}`, background: '#fff', color: C.navy, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => printPaymentReceiptDocument(openReceipt)}
                  style={{ padding: '9px 18px', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#0052D4,#0D9488)', color: '#fff', fontWeight: 800, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Printer size={15} /> Print Receipt
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AccountingWorkspace;
