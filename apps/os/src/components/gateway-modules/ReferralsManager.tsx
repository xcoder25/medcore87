'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Send,
  Plus,
  Building2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  X,
  ShieldCheck,
  Sparkles,
  Ambulance,
  BedDouble,
  FileCode2,
  Printer,
  ClipboardCheck,
  Droplets,
  Calendar,
  RefreshCw,
  Brain,
  ChevronDown,
  ChevronUp,
  Search,
} from 'lucide-react';
import type { UserSession } from '../auth/AuthScreen';
import { getActiveFacilityId } from '../../lib/adminRealtimeStore';
import { VerifiedPatientField } from '../common/VerifiedPatientField';
import { verifyPatientExists, formatFullPatientName } from '../../lib/patientVerification';
import { useThemeMode } from '../../lib/themeStore';
import { pushNotification } from '../../lib/notificationEngine';
import {
  COMMON_ICD10_CATALOG,
  REGIONAL_CAPACITY_NETWORK,
  SPECIALTY_CATALOG,
  analyzeExternalTransferWithSuperAI,
  analyzeReferralWithSuperAI,
  buildExternalTransferInteropPayloads,
  buildReferralFhirBundle,
  computeSlaStatus,
  createExternalTransfer,
  createReferralOrder,
  loadReferralTransferState,
  rankReceivingFacilitiesWithAI,
  subscribeReferralTransferUpdates,
  transitionExternalTransfer,
  transitionReferralOrder,
  updateTransferCompliance,
  type ActiveInfusion,
  type ExternalTransferReason,
  type ExternalTransferRequest,
  type ReferralFsmStatus,
  type ReferralOrder,
  type ReferralPriority,
  type ReferralTransferState,
  type ReferralType,
  type TransferAcuityLevel,
  type TransferCompliance,
  type TransferFsmStatus,
  type TransmissionChannel,
  type TransportMode,
} from '../../lib/referralTransferStore';

interface ReferralsManagerProps {
  session?: UserSession;
  onNavigate?: (module: string, param?: unknown) => void;
  initialView?: 'referrals' | 'transfers' | 'capacity' | 'workqueue';
}

const REFERRAL_STEPS: Array<{ key: ReferralFsmStatus; label: string }> = [
  { key: 'PENDING_AUTH', label: 'Prior Auth' },
  { key: 'AUTHORIZED', label: 'Authorized' },
  { key: 'SENT', label: 'Routed / Sent' },
  { key: 'SCHEDULED', label: 'Scheduled' },
  { key: 'IN_PROGRESS', label: 'Consult Return' },
  { key: 'COMPLETED', label: 'Reconciled' },
];

const TRANSFER_STEPS: Array<{ key: TransferFsmStatus; label: string }> = [
  { key: 'INITIATED', label: 'Initiated' },
  { key: 'BED_REQUESTED', label: 'Bed Req' },
  { key: 'ACCEPTED', label: 'Accepted' },
  { key: 'TRANSPORT_DISPATCHED', label: 'EMS Dispatch' },
  { key: 'IN_TRANSIT', label: 'In Transit' },
  { key: 'ARRIVED', label: 'Arrived' },
  { key: 'COMPLETED', label: 'Closed' },
];

function referralStepIndex(status: ReferralFsmStatus): number {
  if (status === 'READY_TO_SCHEDULE') return 2;
  const idx = REFERRAL_STEPS.findIndex((s) => s.key === status);
  return idx >= 0 ? idx : 0;
}

function transferStepIndex(status: TransferFsmStatus): number {
  const idx = TRANSFER_STEPS.findIndex((s) => s.key === status);
  return idx >= 0 ? idx : 0;
}

export const ReferralsManager: React.FC<ReferralsManagerProps> = ({
  session,
  onNavigate: _onNavigate,
  initialView = 'referrals',
}) => {
  const facilityId =
    session?.hospitalId ||
    (typeof window !== 'undefined' && getActiveFacilityId()) ||
    'IGH-EKT';
  const facilityName =
    session?.facility ||
    REGIONAL_CAPACITY_NETWORK.find((f) => f.facilityId === facilityId)?.name ||
    'Immanuel General Hospital, Eket';
  const actorName = session?.name || 'Duty Clinician';

  const theme = useThemeMode();
  const isDark = theme === 'dark';

  const [state, setState] = useState<ReferralTransferState>(() =>
    loadReferralTransferState(facilityId, facilityName)
  );
  const [activeView, setActiveView] = useState<'referrals' | 'transfers' | 'capacity' | 'workqueue'>(
    initialView
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [refTypeFilter, setRefTypeFilter] = useState<'ALL' | 'INTERNAL' | 'EXTERNAL'>('ALL');
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'warn' | 'error' } | null>(null);

  // Expandable panels
  const [expandedInteropId, setExpandedInteropId] = useState<string | null>(null);
  const [interopFormat, setInteropFormat] = useState<'fhir' | 'hl7'>('fhir');
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);
  const [printTransfer, setPrintTransfer] = useState<ExternalTransferRequest | null>(null);

  // Creation modals
  const [showReferralModal, setShowReferralModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [portalMounted, setPortalMounted] = useState(false);

  useEffect(() => {
    setPortalMounted(true);
  }, []);

  const refreshState = useCallback(() => {
    setState(loadReferralTransferState(facilityId, facilityName));
  }, [facilityId, facilityName]);

  useEffect(() => {
    refreshState();
    return subscribeReferralTransferUpdates(facilityId, refreshState);
  }, [facilityId, refreshState]);

  const showToast = (text: string, tone: 'success' | 'warn' | 'error' = 'success') => {
    setNotice({ text, tone });
    window.setTimeout(() => setNotice(null), 4200);
  };

  // ── New Referral Form State ──────────────────────────────────────────
  const [rPatientId, setRPatientId] = useState('');
  const [rPatientName, setRPatientName] = useState('');
  const [rMrn, setRMrn] = useState('');
  const [rType, setRType] = useState<ReferralType>('EXTERNAL');
  const [rSpecialtyCode, setRSpecialtyCode] = useState(SPECIALTY_CATALOG[0].code);
  const [rPriority, setRPriority] = useState<ReferralPriority>('URGENT');
  const [rTargetFacId, setRTargetFacId] = useState(REGIONAL_CAPACITY_NETWORK[0].facilityId);
  const [rTargetDept, setRTargetDept] = useState('Cardiology Outpatient Clinic');
  const [rIcd10Code, setRIcd10Code] = useState(COMMON_ICD10_CATALOG[0].code);
  const [rPayer, setRPayer] = useState('AKSHIA State Health Scheme');
  const [rPolicyNo, setRPolicyNo] = useState('');
  const [rRequiresPreAuth, setRRequiresPreAuth] = useState(true);
  const [rChannel, setRChannel] = useState<TransmissionChannel>('FHIR_HIE');
  const [rReason, setRReason] = useState('');
  const [rSensitiveHiv, setRSensitiveHiv] = useState(false);
  const [rSensitivePsych, setRSensitivePsych] = useState(false);
  const [rFormError, setRFormError] = useState<string | null>(null);

  // Live Super AI Co-Pilot on Referral Form
  const liveReferralAi = useMemo(
    () =>
      analyzeReferralWithSuperAI({
        clinicalReason: rReason,
        patientName: rPatientName,
        payerName: rPayer,
        referralType: rType,
        hasLabsOrImaging: true,
      }),
    [rReason, rPatientName, rPayer, rType]
  );

  // ── New External Transfer Form State ─────────────────────────────────
  const [tPatientId, setTPatientId] = useState('');
  const [tPatientName, setTPatientName] = useState('');
  const [tMrn, setTMrn] = useState('');
  const [tSpecialty, setTSpecialty] = useState('Neurosurgery');
  const [tReasonType, setTReasonType] = useState<ExternalTransferReason>('HIGHER_LEVEL_OF_CARE');
  const [tAcuity, setTAcuity] = useState<TransferAcuityLevel>('CRITICAL_CARE');
  const [tTargetFacId, setTTargetFacId] = useState('UUTH-UYO');
  const [tTransport, setTTransport] = useState<TransportMode>('MOBILE_ICU');
  const [tSourceBed, setTSourceBed] = useState('ED Resus Bay 2');
  const [tSummary, setTSummary] = useState('');
  const [tBp, setTBp] = useState('148/92');
  const [tHr, setTHr] = useState('112');
  const [tSpo2, setTSpo2] = useState('93');
  const [tNews2, setTNews2] = useState('7');
  const [tDripDrug, setTDripDrug] = useState('');
  const [tDripRate, setTDripRate] = useState('');
  const [tDripVol, setTDripVol] = useState('300');
  const [tStabilized, setTStabilized] = useState(true);
  const [tRisksExplained, setTRisksExplained] = useState(true);
  const [tConsentSigned, setTConsentSigned] = useState(false);
  const [tConsentSigner, setTConsentSigner] = useState('');
  const [tAcceptingDoc, setTAcceptingDoc] = useState('');
  const [tRequestBedLock, setTRequestBedLock] = useState(true);
  const [tFormError, setTFormError] = useState<string | null>(null);

  // Live Super AI Co-Pilot on External Transfer Form
  const liveTransferAi = useMemo(() => {
    const tempDrips: ActiveInfusion[] = tDripDrug.trim()
      ? [
          {
            id: 'DRAFT-DRIP',
            drugName: tDripDrug.trim(),
            concentration: 'Standard ICU dilution',
            flowRate: tDripRate.trim() || '25 mL/hr',
            remainingVolumeMl: Number(tDripVol) || 300,
            startedAt: new Date().toISOString(),
          },
        ]
      : [];
    return analyzeExternalTransferWithSuperAI({
      sourceFacilityId: facilityId,
      patientName: tPatientName || 'Patient',
      specialty: tSpecialty,
      clinicalSummary: tSummary,
      acuityLevel: tAcuity,
      vitals: {
        bp: tBp || undefined,
        hr: Number(tHr) || undefined,
        spo2: Number(tSpo2) || undefined,
        news2: Number(tNews2) || undefined,
      },
      activeInfusions: tempDrips,
      compliance: {
        patientStabilized: tStabilized,
        risksBenefitsExplained: tRisksExplained,
        patientOrProxyConsentSigned: tConsentSigned,
        acceptingPhysicianConfirmed: Boolean(tAcceptingDoc.trim()),
      },
    });
  }, [
    facilityId,
    tPatientName,
    tSpecialty,
    tSummary,
    tAcuity,
    tBp,
    tHr,
    tSpo2,
    tNews2,
    tDripDrug,
    tDripRate,
    tDripVol,
    tStabilized,
    tRisksExplained,
    tConsentSigned,
    tAcceptingDoc,
  ]);

  const aiRankedHospitals = useMemo(
    () =>
      rankReceivingFacilitiesWithAI({
        sourceFacilityId: facilityId,
        specialty: tSpecialty,
        acuityLevel: tAcuity,
      }),
    [facilityId, tSpecialty, tAcuity]
  );

  // ── KPI Calculations ─────────────────────────────────────────────────
  const kpis = useMemo(() => {
    const activeReferrals = state.referrals.filter(
      (r) => !['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(r.status)
    ).length;
    const pendingAuth = state.referrals.filter((r) => r.status === 'PENDING_AUTH').length;
    const slaAlerts = state.referrals.filter((r) => {
      const s = computeSlaStatus(r.slaDeadline, r.status);
      return s.status === 'AT_RISK' || s.status === 'BREACHED';
    }).length;
    const activeTransfers = state.transfers.filter(
      (t) => !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(t.status)
    ).length;
    const inTransit = state.transfers.filter((t) => t.status === 'IN_TRANSIT').length;
    const unreconciledNotes = state.referrals.filter(
      (r) => r.consultReturn && !r.consultReturn.reconciled
    ).length;
    return { activeReferrals, pendingAuth, slaAlerts, activeTransfers, inTransit, unreconciledNotes };
  }, [state]);

  // ── Filtered Lists ───────────────────────────────────────────────────
  const filteredReferrals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.referrals.filter((r) => {
      if (refTypeFilter !== 'ALL' && r.referralType !== refTypeFilter) return false;
      if (!q) return true;
      return (
        r.patientName.toLowerCase().includes(q) ||
        r.hospitalNumber.toLowerCase().includes(q) ||
        r.specialty.display.toLowerCase().includes(q) ||
        r.clinicalReason.toLowerCase().includes(q) ||
        r.icd10Codes.some((c) => c.code.toLowerCase().includes(q) || c.display.toLowerCase().includes(q))
      );
    });
  }, [state.referrals, searchQuery, refTypeFilter]);

  const filteredTransfers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.transfers.filter((t) => {
      if (!q) return true;
      return (
        t.patientName.toLowerCase().includes(q) ||
        t.hospitalNumber.toLowerCase().includes(q) ||
        t.receivingFacilityName.toLowerCase().includes(q) ||
        t.receivingSpecialty.toLowerCase().includes(q) ||
        t.clinicalSummary.toLowerCase().includes(q)
      );
    });
  }, [state.transfers, searchQuery]);

  // ── Handlers ─────────────────────────────────────────────────────────
  const handleCreateReferral = (e: React.FormEvent) => {
    e.preventDefault();
    setRFormError(null);
    const verif = verifyPatientExists(facilityId, {
      hospitalNumber: rMrn || undefined,
      patientName: rPatientName || undefined,
    });
    if (!verif.valid || !verif.patient) {
      setRFormError(verif.error || 'Select a verified registered patient before ordering a referral.');
      return;
    }

    const spec = SPECIALTY_CATALOG.find((s) => s.code === rSpecialtyCode) || SPECIALTY_CATALOG[0];
    const icd = COMMON_ICD10_CATALOG.find((c) => c.code === rIcd10Code) || liveReferralAi.suggestedIcd10[0];
    const targetFac = REGIONAL_CAPACITY_NETWORK.find((f) => f.facilityId === rTargetFacId);

    const created = createReferralOrder(facilityId, facilityName, {
      patientId: rPatientId || verif.patient.id,
      patientName: formatFullPatientName(verif.patient),
      hospitalNumber: verif.patient.hospitalNumber || rMrn,
      orderingProvider: actorName,
      referralType: rType,
      specialty: spec,
      priority: rPriority,
      clinicalReason: rReason.trim() || liveReferralAi.sbarDraft,
      icd10Codes: icd ? [icd] : [],
      targetDepartment: rType === 'INTERNAL' ? rTargetDept : undefined,
      externalFacilityId: rType === 'EXTERNAL' ? targetFac?.facilityId : undefined,
      externalFacilityName: rType === 'EXTERNAL' ? targetFac?.name : undefined,
      payerName: rPayer,
      policyNumber: rPolicyNo.trim() || undefined,
      requiresPreAuth: rRequiresPreAuth,
      transmissionChannel: rType === 'INTERNAL' ? 'INTERNAL_WORKQUEUE' : rChannel,
      sensitiveBehavioralHealth: rSensitivePsych,
      sensitiveHivRecords: rSensitiveHiv,
    });

    // Also mirror external referral packet to live HIE API when external
    if (rType === 'EXTERNAL' && targetFac) {
      void fetch('/api/referrals/hie', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referringFacilityId: facilityId,
          referringFacilityName: facilityName,
          targetFacilityId: targetFac.facilityId,
          targetFacilityName: targetFac.name,
          specialty: spec.display,
          priority: rPriority === 'STAT' ? 'emergency' : rPriority === 'URGENT' ? 'urgent' : 'routine',
          patientName: created.patientName,
          hospitalNumber: created.hospitalNumber,
          clinicalSummary: created.clinicalReason,
          requestBedLock: false,
        }),
      }).catch(() => {});
    }

    pushNotification({
      facilityId,
      level: rPriority === 'STAT' ? 'critical' : rPriority === 'URGENT' ? 'important' : 'info',
      title: `${rPriority} ${spec.display} Referral Ordered`,
      body: `${created.patientName} (${created.hospitalNumber}) — ${rType === 'EXTERNAL' ? `External to ${targetFac?.name}` : `Internal to ${rTargetDept}`}. Status: ${created.status}.`,
      module: 'referrals',
      patientId: created.patientId,
    });

    setShowReferralModal(false);
    setRReason('');
    setRMrn('');
    setRPatientName('');
    setRPatientId('');
    showToast(`Closed-loop referral ${created.id} created & FHIR ServiceRequest/Task assembled.`);
  };

  const handleCreateTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setTFormError(null);
    const verif = verifyPatientExists(facilityId, {
      hospitalNumber: tMrn || undefined,
      patientName: tPatientName || undefined,
    });
    if (!verif.valid || !verif.patient) {
      setTFormError(verif.error || 'Select a verified patient to initiate an external inter-facility transfer.');
      return;
    }

    const targetFac =
      REGIONAL_CAPACITY_NETWORK.find((f) => f.facilityId === tTargetFacId) ||
      REGIONAL_CAPACITY_NETWORK[0];

    const infusions: ActiveInfusion[] = tDripDrug.trim()
      ? [
          {
            id: `INF-${Date.now().toString().slice(-4)}`,
            drugName: tDripDrug.trim(),
            concentration: 'ICU Standard Infusion',
            flowRate: tDripRate.trim() || '25 mL/hr',
            remainingVolumeMl: Number(tDripVol) || 300,
            startedAt: new Date().toISOString(),
          },
        ]
      : [];

    const created = createExternalTransfer(facilityId, facilityName, {
      patientId: tPatientId || verif.patient.id,
      patientName: formatFullPatientName(verif.patient),
      hospitalNumber: verif.patient.hospitalNumber || tMrn,
      sourceBedLabel: tSourceBed,
      sendingProvider: actorName,
      receivingFacilityId: targetFac.facilityId,
      receivingFacilityName: targetFac.name,
      receivingSpecialty: tSpecialty,
      transferReason: tReasonType,
      acuityLevel: tAcuity,
      clinicalSummary: tSummary.trim() || liveTransferAi.sbarHandoffSummary,
      transportMode: tTransport,
      activeInfusions: infusions,
      vitals: {
        bp: tBp || undefined,
        hr: Number(tHr) || undefined,
        spo2: Number(tSpo2) || undefined,
        news2: Number(tNews2) || undefined,
      },
      compliance: {
        patientStabilized: tStabilized,
        risksBenefitsExplained: tRisksExplained,
        patientOrProxyConsentSigned: tConsentSigned,
        consentSignedBy: tConsentSigner.trim() || (tConsentSigned ? 'Signed on file' : undefined),
        acceptingPhysicianConfirmed: Boolean(tAcceptingDoc.trim()),
        acceptingPhysicianName: tAcceptingDoc.trim() || undefined,
      },
      requestBedLock: tRequestBedLock,
    });

    // Mirror real-time HIE transfer + bed lock to backend
    void fetch('/api/referrals/hie', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referringFacilityId: facilityId,
        referringFacilityName: facilityName,
        targetFacilityId: targetFac.facilityId,
        targetFacilityName: targetFac.name,
        specialty: tSpecialty,
        priority: tAcuity === 'CRITICAL_CARE' || tAcuity === 'ALS' ? 'emergency' : 'urgent',
        patientName: created.patientName,
        hospitalNumber: created.hospitalNumber,
        clinicalSummary: created.clinicalSummary,
        requestBedLock: tRequestBedLock,
        bedCategory: tAcuity === 'CRITICAL_CARE' ? 'ICU' : 'Emergency Resus',
      }),
    }).catch(() => {});

    pushNotification({
      facilityId,
      level: 'critical',
      title: `External Inter-Facility Transfer Initiated (${tAcuity})`,
      body: `${created.patientName} → ${targetFac.name} (${tSpecialty}). Backup Code: ${created.offlineBackupCode}.`,
      module: 'referrals',
      patientId: created.patientId,
    });

    setShowTransferModal(false);
    setTSummary('');
    setTMrn('');
    setTPatientName('');
    setTPatientId('');
    setTDripDrug('');
    setTDripRate('');
    setActiveView('transfers');
    showToast(`External transfer ${created.id} initiated with FHIR IPS + HL7 ADT^A03/A01 handoff.`);
  };

  const handleReferralAction = (
    ref: ReferralOrder,
    nextStatus: ReferralFsmStatus,
    extra?: Omit<Parameters<typeof transitionReferralOrder>[3], 'actor'>
  ) => {
    const res = transitionReferralOrder(facilityId, ref.id, nextStatus, {
      actor: actorName,
      ...extra,
    });
    if (!res.ok) {
      showToast(res.error || 'Could not update referral status.', 'error');
      return;
    }
    showToast(`Referral ${ref.id} → ${nextStatus.replace(/_/g, ' ')}.`);
  };

  const handleTransferAction = (
    tr: ExternalTransferRequest,
    nextStatus: TransferFsmStatus,
    extra?: Omit<Parameters<typeof transitionExternalTransfer>[3], 'actor'>
  ) => {
    const res = transitionExternalTransfer(facilityId, tr.id, nextStatus, {
      actor: actorName,
      ...extra,
    });
    if (!res.ok) {
      showToast(res.error || 'Could not advance transfer.', 'warn');
      return;
    }
    showToast(
      nextStatus === 'IN_TRANSIT'
        ? `EMS departed — bed charges auto-suspended & HL7 ADT^A03 emitted.`
        : `Transfer ${tr.id} → ${nextStatus.replace(/_/g, ' ')}.`
    );
  };

  // ── Theme Tokens ─────────────────────────────────────────────────────
  const cardBg = isDark ? 'rgba(15, 23, 42, 0.78)' : '#FFFFFF';
  const softBg = isDark ? 'rgba(30, 41, 59, 0.65)' : '#F8FAFC';
  const borderCol = isDark ? 'rgba(148, 163, 184, 0.2)' : '#E2E8F0';
  const textMain = isDark ? '#F8FAFC' : '#0F172A';
  const textSub = isDark ? '#CBD5E1' : '#475569';
  const textMuted = isDark ? '#94A3B8' : '#64748B';
  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '9px 12px',
    borderRadius: 10,
    border: `1px solid ${borderCol}`,
    background: isDark ? 'rgba(15, 23, 42, 0.92)' : '#FFFFFF',
    color: textMain,
    fontSize: 13,
    outline: 'none',
    boxSizing: 'border-box',
  };

  return (
    <div
      data-testid="referrals-transfers-command"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        color: textMain,
        fontFamily: "'Inter', system-ui, sans-serif",
      }}
    >
      {/* Floating Toast */}
      {notice && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            zIndex: 100400,
            background:
              notice.tone === 'error'
                ? '#7F1D1D'
                : notice.tone === 'warn'
                  ? '#78350F'
                  : '#064E3B',
            color: '#FFFFFF',
            border: `1px solid ${notice.tone === 'error' ? '#EF4444' : notice.tone === 'warn' ? '#F59E0B' : '#10B981'}`,
            borderRadius: 12,
            padding: '12px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            boxShadow: '0 16px 40px rgba(0,0,0,0.35)',
            fontSize: 13,
            fontWeight: 700,
            maxWidth: 460,
          }}
        >
          {notice.tone === 'success' ? <CheckCircle2 size={18} color="#34D399" /> : <AlertTriangle size={18} color="#FBBF24" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Command Header */}
      <div
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(15, 23, 42, 0.96) 0%, rgba(15, 118, 110, 0.28) 55%, rgba(30, 58, 138, 0.45) 100%)'
            : 'linear-gradient(135deg, #0F172A 0%, #1E3A8A 55%, #0F766E 100%)',
          borderRadius: 18,
          padding: '20px 24px',
          border: isDark ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid rgba(15, 23, 42, 0.12)',
          color: '#FFFFFF',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 14,
          boxShadow: '0 12px 32px rgba(15, 23, 42, 0.16)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: 'rgba(16, 185, 129, 0.2)',
                border: '1px solid rgba(52, 211, 153, 0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Send size={20} color="#6EE7B7" />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#FFFFFF' }}>
                  Closed-Loop Referrals &amp; External Transfer Command
                </h1>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 10.5,
                    fontWeight: 800,
                    padding: '3px 9px',
                    borderRadius: 999,
                    background: 'rgba(139, 92, 246, 0.28)',
                    border: '1px solid rgba(196, 181, 253, 0.45)',
                    color: '#DDD6FE',
                  }}
                >
                  <Sparkles size={11} /> SUPER AI ROUTING · FHIR R4 · HL7 ADT
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#CBD5E1' }}>
                {facilityName} ({facilityId}) · Structured specialist referrals, HMO prior auth, real-time EMTALA inter-facility transfers &amp; active drip continuity
              </p>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setShowReferralModal(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '10px 16px',
              borderRadius: 11,
              border: '1px solid rgba(255,255,255,0.22)',
              background: 'rgba(255,255,255,0.14)',
              color: '#FFFFFF',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Plus size={15} /> New Referral Order
          </button>
          <button
            type="button"
            onClick={() => setShowTransferModal(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '10px 16px',
              borderRadius: 11,
              border: 'none',
              background: 'linear-gradient(135deg, #EF4444 0%, #F97316 100%)',
              color: '#FFFFFF',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 8px 20px rgba(239, 68, 68, 0.35)',
            }}
          >
            <Ambulance size={15} /> Emergency External Transfer
          </button>
        </div>
      </div>

      {/* Live KPI Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: 12,
        }}
      >
        {[
          {
            label: 'Active Referrals',
            value: kpis.activeReferrals,
            sub: `${kpis.unreconciledNotes} consult note(s) awaiting sign-off`,
            color: '#2563EB',
            bg: isDark ? 'rgba(37, 99, 235, 0.14)' : '#EFF6FF',
            icon: Send,
          },
          {
            label: 'External Transfers',
            value: kpis.activeTransfers,
            sub: `${kpis.inTransit} ambulance in transit now`,
            color: '#DC2626',
            bg: isDark ? 'rgba(220, 38, 38, 0.14)' : '#FEF2F2',
            icon: Ambulance,
          },
          {
            label: 'Pending Prior Auth',
            value: kpis.pendingAuth,
            sub: 'AI denial-risk scored',
            color: '#D97706',
            bg: isDark ? 'rgba(217, 119, 6, 0.14)' : '#FFFBEB',
            icon: ShieldCheck,
          },
          {
            label: 'SLA Escalations',
            value: kpis.slaAlerts,
            sub: kpis.slaAlerts > 0 ? 'Action required < 4h' : 'All SLAs on track',
            color: kpis.slaAlerts > 0 ? '#E11D48' : '#059669',
            bg: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ECFDF5',
            icon: Clock,
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              style={{
                background: cardBg,
                border: `1px solid ${borderCol}`,
                borderRadius: 14,
                padding: '14px 16px',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 11,
                  background: kpi.bg,
                  color: kpi.color,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Icon size={19} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  {kpi.label}
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: textMain, lineHeight: 1.15 }}>
                  {kpi.value}
                </div>
                <div style={{ fontSize: 11, color: textMuted, marginTop: 2 }}>{kpi.sub}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Navigation Tabs + Search */}
      <div
        style={{
          background: cardBg,
          border: `1px solid ${borderCol}`,
          borderRadius: 14,
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[
            { key: 'referrals', label: `Closed-Loop Referrals (${state.referrals.length})`, icon: Send },
            { key: 'transfers', label: `External Transfers (${state.transfers.length})`, icon: Ambulance },
            { key: 'capacity', label: 'Regional Bed Capacity & AI Router', icon: Building2 },
            { key: 'workqueue', label: `Prior Auth & SLA Queue (${kpis.pendingAuth + kpis.slaAlerts})`, icon: ShieldCheck },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeView === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveView(tab.key as typeof activeView)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 13px',
                  borderRadius: 10,
                  border: active ? 'none' : `1px solid ${borderCol}`,
                  background: active
                    ? 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)'
                    : softBg,
                  color: active ? '#FFFFFF' : textSub,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Icon size={14} />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '0 1 300px', minWidth: 220 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={14} color={textMuted} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search patient, MRN, ICD-10, specialty..."
              style={{ ...inputStyle, paddingLeft: 32 }}
            />
          </div>
          <button
            type="button"
            onClick={refreshState}
            title="Sync latest"
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              border: `1px solid ${borderCol}`,
              background: softBg,
              color: textSub,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* ══════════════════ VIEW 1: CLOSED-LOOP REFERRALS ══════════════════ */}
      {activeView === 'referrals' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {(['ALL', 'INTERNAL', 'EXTERNAL'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setRefTypeFilter(t)}
                style={{
                  padding: '5px 12px',
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: refTypeFilter === t ? 'none' : `1px solid ${borderCol}`,
                  background: refTypeFilter === t ? '#1D4ED8' : cardBg,
                  color: refTypeFilter === t ? '#FFFFFF' : textSub,
                }}
              >
                {t === 'ALL' ? 'All Orders' : t === 'INTERNAL' ? 'Internal In-House' : 'External HIE / Specialist'}
              </button>
            ))}
          </div>

          {filteredReferrals.length === 0 ? (
            <div style={{ background: cardBg, border: `1px solid ${borderCol}`, borderRadius: 14, padding: 32, textAlign: 'center', color: textMuted }}>
              No referrals match your filter. Click <strong>New Referral Order</strong> to create a structured digital order.
            </div>
          ) : (
            filteredReferrals.map((ref) => {
              const sla = computeSlaStatus(ref.slaDeadline, ref.status);
              const activeStep = referralStepIndex(ref.status);
              const fhirBundle = expandedInteropId === ref.id ? buildReferralFhirBundle(ref) : null;

              return (
                <div
                  key={ref.id}
                  style={{
                    background: cardBg,
                    border: `1px solid ${borderCol}`,
                    borderRadius: 16,
                    padding: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 14,
                  }}
                >
                  {/* Row 1: Identity & Badges */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 16, fontWeight: 800, color: textMain }}>{ref.patientName}</span>
                        <span style={{ fontSize: 12, fontFamily: 'monospace', color: textMuted }}>{ref.hospitalNumber}</span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: ref.referralType === 'EXTERNAL' ? 'rgba(139,92,246,0.16)' : 'rgba(16,185,129,0.16)',
                            color: ref.referralType === 'EXTERNAL' ? (isDark ? '#C4B5FD' : '#6D28D9') : (isDark ? '#6EE7B7' : '#047857'),
                          }}
                        >
                          {ref.referralType}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background:
                              ref.priority === 'STAT'
                                ? 'rgba(239,68,68,0.18)'
                                : ref.priority === 'URGENT'
                                  ? 'rgba(245,158,11,0.18)'
                                  : 'rgba(59,130,246,0.16)',
                            color:
                              ref.priority === 'STAT'
                                ? '#EF4444'
                                : ref.priority === 'URGENT'
                                  ? '#D97706'
                                  : '#2563EB',
                          }}
                        >
                          {ref.priority}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background:
                              sla.status === 'BREACHED'
                                ? 'rgba(239,68,68,0.2)'
                                : sla.status === 'AT_RISK'
                                  ? 'rgba(245,158,11,0.2)'
                                  : 'rgba(16,185,129,0.15)',
                            color:
                              sla.status === 'BREACHED'
                                ? '#EF4444'
                                : sla.status === 'AT_RISK'
                                  ? '#D97706'
                                  : '#059669',
                          }}
                        >
                          {sla.status === 'MET'
                            ? 'SLA Met'
                            : sla.status === 'BREACHED'
                              ? `SLA Breached (${Math.abs(sla.hoursRemaining)}h overdue)`
                              : `SLA: ${sla.hoursRemaining}h left`}
                        </span>
                      </div>
                      <div style={{ fontSize: 12.5, color: textSub }}>
                        <strong>{ref.specialty.display}</strong> (SNOMED {ref.specialty.code}) →{' '}
                        <strong>{ref.referralType === 'EXTERNAL' ? ref.externalFacilityName : ref.targetDepartment}</strong>{' '}
                        · Ordered by {ref.orderingProvider} · Channel: <code>{ref.transmissionChannel}</code>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                        {ref.icd10Codes.map((c) => (
                          <span
                            key={c.code}
                            style={{
                              fontSize: 11,
                              padding: '2px 8px',
                              borderRadius: 6,
                              background: softBg,
                              border: `1px solid ${borderCol}`,
                              color: textSub,
                            }}
                          >
                            <strong>{c.code}</strong> · {c.display}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Action Buttons driven by FSM */}
                    <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
                      {ref.status === 'PENDING_AUTH' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleReferralAction(ref, 'AUTHORIZED', {
                              detail: `Prior authorization approved for ${ref.authorization.payerName}.`,
                            })
                          }
                          style={{
                            padding: '7px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: '#059669',
                            color: '#FFFFFF',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Approve Prior Auth
                        </button>
                      )}
                      {ref.status === 'AUTHORIZED' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleReferralAction(
                              ref,
                              ref.referralType === 'INTERNAL' ? 'READY_TO_SCHEDULE' : 'SENT',
                              {
                                detail:
                                  ref.referralType === 'INTERNAL'
                                    ? 'Dropped into receiving specialty scheduling workqueue.'
                                    : `FHIR ServiceRequest + Task transmitted via ${ref.transmissionChannel}.`,
                              }
                            )
                          }
                          style={{
                            padding: '7px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: '#2563EB',
                            color: '#FFFFFF',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          {ref.referralType === 'INTERNAL' ? 'Route to Workqueue' : 'Transmit HIE Packet'}
                        </button>
                      )}
                      {(ref.status === 'READY_TO_SCHEDULE' || ref.status === 'SENT') && (
                        <button
                          type="button"
                          onClick={() =>
                            handleReferralAction(ref, 'SCHEDULED', {
                              detail: 'Appointment booked & linked to referral order.',
                            })
                          }
                          style={{
                            padding: '7px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: '#0D9488',
                            color: '#FFFFFF',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Book Appointment
                        </button>
                      )}
                      {ref.status === 'SCHEDULED' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleReferralAction(ref, 'IN_PROGRESS', {
                              detail: 'Specialist consultation note returned into referring inbox.',
                              consultReturn: {
                                specialistName: `Consultant (${ref.specialty.display})`,
                                specialistFacility: ref.externalFacilityName || ref.facilityName,
                                returnedAt: new Date().toISOString(),
                                summary: `Specialist evaluation completed for ${ref.patientName}. Targeted diagnostic and medical regimen initiated.`,
                                recommendations: [
                                  'Continue specialist-adjusted medication regimen',
                                  'Review follow-up labs in 14 days at primary clinic',
                                ],
                                followUpPlan: 'Co-manage between primary clinician and specialty clinic.',
                              },
                            })
                          }
                          style={{
                            padding: '7px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: '#7C3AED',
                            color: '#FFFFFF',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Log Specialist Consult Return
                        </button>
                      )}
                      {ref.status === 'IN_PROGRESS' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleReferralAction(ref, 'COMPLETED', {
                              detail: 'Referring clinician reconciled specialist consult note and updated care plan.',
                              reconcileCarePlan: true,
                            })
                          }
                          style={{
                            padding: '7px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: 'linear-gradient(135deg, #059669, #0D9488)',
                            color: '#FFFFFF',
                            fontSize: 11.5,
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          Reconcile &amp; Close Loop
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedInteropId(expandedInteropId === ref.id ? null : ref.id)}
                        style={{
                          padding: '7px 11px',
                          borderRadius: 8,
                          border: `1px solid ${borderCol}`,
                          background: softBg,
                          color: textSub,
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <FileCode2 size={13} /> FHIR R4
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedAuditId(expandedAuditId === ref.id ? null : ref.id)}
                        style={{
                          padding: '7px 10px',
                          borderRadius: 8,
                          border: `1px solid ${borderCol}`,
                          background: softBg,
                          color: textSub,
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        Audit ({ref.events.length})
                        {expandedAuditId === ref.id ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>
                    </div>
                  </div>

                  {/* FSM Lifecycle Progress Bar */}
                  <div style={{ display: 'grid', gridTemplateColumns: `repeat(${REFERRAL_STEPS.length}, 1fr)`, gap: 6 }}>
                    {REFERRAL_STEPS.map((st, idx) => {
                      const done = idx <= activeStep;
                      return (
                        <div key={st.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div
                            style={{
                              height: 5,
                              borderRadius: 99,
                              background: done ? 'linear-gradient(90deg, #2563EB, #10B981)' : isDark ? 'rgba(51,65,85,0.7)' : '#E2E8F0',
                            }}
                          />
                          <span style={{ fontSize: 10.5, fontWeight: done ? 800 : 600, color: done ? textMain : textMuted }}>
                            {st.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Clinical Summary + Super AI Auth/Triage Bar */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                      gap: 12,
                    }}
                  >
                    <div style={{ background: softBg, border: `1px solid ${borderCol}`, borderRadius: 12, padding: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: textMuted, textTransform: 'uppercase', marginBottom: 4 }}>
                        Automated C-CDA / Clinical Summary Snapshot
                      </div>
                      <div style={{ fontSize: 12.5, color: textMain, lineHeight: 1.5 }}>{ref.clinicalReason}</div>
                      <div style={{ fontSize: 11, color: textMuted, marginTop: 6 }}>
                        Allergies: <strong>{ref.clinicalSnapshot.allergies.join(', ')}</strong> · Labs:{' '}
                        <strong>{ref.clinicalSnapshot.recentLabs.length || 0} attached</strong> · Consent Token:{' '}
                        <code>{ref.clinicalSnapshot.consentFlags.consentToken}</code>
                      </div>
                    </div>

                    <div
                      style={{
                        background: isDark ? 'rgba(88, 28, 135, 0.18)' : '#F5F3FF',
                        border: isDark ? '1px solid rgba(167, 139, 250, 0.3)' : '1px solid #DDD6FE',
                        borderRadius: 12,
                        padding: 12,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 800, color: isDark ? '#DDD6FE' : '#5B21B6' }}>
                          <Brain size={13} /> SUPER AI INTELLIGENCE
                        </span>
                        <span style={{ fontSize: 11, fontWeight: 800, color: '#10B981' }}>
                          {ref.authorization.aiApprovalProbability ?? ref.aiInsights.authApprovalProbability}% Auth Probability
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: isDark ? '#E2E8F0' : '#3B0764', lineHeight: 1.45 }}>
                        Payer: <strong>{ref.authorization.payerName}</strong> ({ref.authorization.status}
                        {ref.authorization.authNumber ? ` · #${ref.authorization.authNumber}` : ''})
                      </div>
                      {ref.aiInsights.redFlags.length > 0 && (
                        <div style={{ fontSize: 11.5, color: '#EF4444', fontWeight: 700, marginTop: 4 }}>
                          ⚠ {ref.aiInsights.redFlags[0]}
                        </div>
                      )}
                      {ref.appointment && (
                        <div style={{ fontSize: 11.5, color: '#0D9488', fontWeight: 700, marginTop: 4 }}>
                          <Calendar size={11} style={{ display: 'inline', marginRight: 4 }} />
                          Booked: {ref.appointment.appointmentId} · {ref.appointment.location}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Returned Specialist Consult Note (Closed-Loop) */}
                  {ref.consultReturn && (
                    <div
                      style={{
                        background: isDark ? 'rgba(6, 78, 59, 0.28)' : '#ECFDF5',
                        border: isDark ? '1px solid rgba(52, 211, 153, 0.35)' : '1px solid #A7F3D0',
                        borderRadius: 12,
                        padding: 14,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 800, color: isDark ? '#6EE7B7' : '#065F46' }}>
                          Closed-Loop Consult Note Returned · {ref.consultReturn.specialistName}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: ref.consultReturn.reconciled ? '#059669' : '#D97706',
                            color: '#FFFFFF',
                          }}
                        >
                          {ref.consultReturn.reconciled ? 'RECONCILED IN CARE PLAN' : 'AWAITING CLINICIAN RECONCILIATION'}
                        </span>
                      </div>
                      <div style={{ fontSize: 12.5, color: textMain, lineHeight: 1.5 }}>{ref.consultReturn.summary}</div>
                      <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 12, color: textSub }}>
                        {ref.consultReturn.recommendations.map((rec, i) => (
                          <li key={i}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Expandable FHIR R4 ServiceRequest + Task JSON */}
                  {fhirBundle && (
                    <pre
                      style={{
                        margin: 0,
                        maxHeight: 240,
                        overflow: 'auto',
                        background: '#0B1120',
                        color: '#93C5FD',
                        padding: 12,
                        borderRadius: 10,
                        fontSize: 11,
                        border: '1px solid rgba(56,189,248,0.25)',
                      }}
                    >
                      {JSON.stringify(fhirBundle, null, 2)}
                    </pre>
                  )}

                  {/* Expandable Append-Only Audit Log */}
                  {expandedAuditId === ref.id && (
                    <div style={{ background: softBg, border: `1px solid ${borderCol}`, borderRadius: 10, padding: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: textMuted, marginBottom: 6 }}>
                        IMMUTABLE REFERRAL AUDIT TRAIL (IDEMPOTENCY: {ref.idempotencyKey})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {ref.events.map((ev) => (
                          <div key={ev.id} style={{ fontSize: 11.5, color: textSub, display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                            <span>
                              <strong>{ev.action}</strong> ({ev.actor}): {ev.detail}
                            </span>
                            <span style={{ color: textMuted, whiteSpace: 'nowrap' }}>
                              {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ══════════════════ VIEW 2: EXTERNAL INTER-FACILITY TRANSFERS ══════════════════ */}
      {activeView === 'transfers' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {filteredTransfers.length === 0 ? (
            <div style={{ background: cardBg, border: `1px solid ${borderCol}`, borderRadius: 14, padding: 32, textAlign: 'center', color: textMuted }}>
              No active external inter-facility transfers. Use <strong>Emergency External Transfer</strong> to coordinate a real-time hospital-to-hospital handoff.
            </div>
          ) : (
            filteredTransfers.map((tr) => {
              const stepIdx = transferStepIndex(tr.status);
              const interop = expandedInteropId === tr.id ? buildExternalTransferInteropPayloads(tr) : null;
              const allComplianceMet =
                tr.compliance.patientStabilized &&
                tr.compliance.risksBenefitsExplained &&
                tr.compliance.patientOrProxyConsentSigned &&
                tr.compliance.acceptingPhysicianConfirmed;

              return (
                <div
                  key={tr.id}
                  style={{
                    background: cardBg,
                    border: tr.acuityLevel === 'CRITICAL_CARE' ? '1.5px solid rgba(239,68,68,0.45)' : `1px solid ${borderCol}`,
                    borderRadius: 16,
                    padding: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 14,
                  }}
                >
                  {/* Header */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 16.5, fontWeight: 800, color: textMain }}>{tr.patientName}</span>
                        <span style={{ fontSize: 12, fontFamily: 'monospace', color: textMuted }}>{tr.hospitalNumber}</span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            padding: '2px 9px',
                            borderRadius: 999,
                            background: tr.acuityLevel === 'CRITICAL_CARE' ? '#DC2626' : '#D97706',
                            color: '#FFFFFF',
                          }}
                        >
                          {tr.acuityLevel.replace(/_/g, ' ')}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            padding: '2px 9px',
                            borderRadius: 999,
                            background: 'rgba(139,92,246,0.18)',
                            color: isDark ? '#DDD6FE' : '#6D28D9',
                          }}
                        >
                          AI Transit Risk: {tr.aiInsights.deteriorationRiskScore}/100
                        </span>
                        {tr.transport.bedChargesSuspendedAt && (
                          <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(16,185,129,0.18)', color: '#10B981' }}>
                            Bed Charges Suspended
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12.5, color: textSub, marginTop: 4 }}>
                        <strong>{tr.sourceFacilityName}</strong> ({tr.sourceBedLabel || 'ED'}) →{' '}
                        <strong style={{ color: '#2563EB' }}>{tr.receivingFacilityName}</strong> ({tr.receivingSpecialty})
                      </div>
                      <div style={{ fontSize: 11.5, color: textMuted, marginTop: 2 }}>
                        Reason: {tr.transferReason.replace(/_/g, ' ')} · EMS: <strong>{tr.transport.transportMode.replace(/_/g, ' ')}</strong> ({tr.transport.ambulanceUnit || tr.transport.emsAgency}) · Offline Code: <code>{tr.offlineBackupCode}</code>
                      </div>
                    </div>

                    {/* Transfer State Machine Actions */}
                    <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                      {tr.status === 'INITIATED' && (
                        <button
                          type="button"
                          onClick={() => handleTransferAction(tr, 'BED_REQUESTED')}
                          style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#FFFFFF', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                        >
                          Request Receiving Bed
                        </button>
                      )}
                      {(tr.status === 'INITIATED' || tr.status === 'BED_REQUESTED') && (
                        <button
                          type="button"
                          onClick={() => handleTransferAction(tr, 'ACCEPTED')}
                          style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: '#059669', color: '#FFFFFF', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                        >
                          Confirm Accepting MD &amp; Lock Bed
                        </button>
                      )}
                      {tr.status === 'ACCEPTED' && (
                        <button
                          type="button"
                          onClick={() => handleTransferAction(tr, 'TRANSPORT_DISPATCHED')}
                          style={{
                            padding: '7px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: allComplianceMet ? '#EA580C' : '#94A3B8',
                            color: '#FFFFFF',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Dispatch EMS Ambulance
                        </button>
                      )}
                      {tr.status === 'TRANSPORT_DISPATCHED' && (
                        <button
                          type="button"
                          onClick={() => handleTransferAction(tr, 'IN_TRANSIT', { etaMinutes: 42 })}
                          style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: '#0284C7', color: '#FFFFFF', fontSize: 11.5, fontWeight: 800, cursor: 'pointer' }}
                        >
                          Mark Departed (Emit ADT^A03)
                        </button>
                      )}
                      {tr.status === 'IN_TRANSIT' && (
                        <button
                          type="button"
                          onClick={() => handleTransferAction(tr, 'ARRIVED')}
                          style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: '#7C3AED', color: '#FFFFFF', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                        >
                          Confirm Receiving Arrival
                        </button>
                      )}
                      {tr.status === 'ARRIVED' && (
                        <button
                          type="button"
                          onClick={() => handleTransferAction(tr, 'COMPLETED')}
                          style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: '#059669', color: '#FFFFFF', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                        >
                          Receive Outcome &amp; Close
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPrintTransfer(tr)}
                        style={{
                          padding: '7px 11px',
                          borderRadius: 8,
                          border: `1px solid ${borderCol}`,
                          background: softBg,
                          color: textMain,
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <Printer size={13} /> Paramedic QR Sheet
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedInteropId(expandedInteropId === tr.id ? null : tr.id)}
                        style={{
                          padding: '7px 11px',
                          borderRadius: 8,
                          border: `1px solid ${borderCol}`,
                          background: softBg,
                          color: textSub,
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <FileCode2 size={13} /> ADT / IPS
                      </button>
                    </div>
                  </div>

                  {/* 7-Stage Transfer Stepper */}
                  <div style={{ display: 'grid', gridTemplateColumns: `repeat(${TRANSFER_STEPS.length}, 1fr)`, gap: 5 }}>
                    {TRANSFER_STEPS.map((st, idx) => {
                      const done = idx <= stepIdx;
                      return (
                        <div key={st.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div
                            style={{
                              height: 5,
                              borderRadius: 99,
                              background: done ? 'linear-gradient(90deg, #DC2626, #F59E0B, #10B981)' : isDark ? 'rgba(51,65,85,0.7)' : '#E2E8F0',
                            }}
                          />
                          <span style={{ fontSize: 10, fontWeight: done ? 800 : 600, color: done ? textMain : textMuted }}>
                            {st.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* 3-Column Clinical Transfer Grid: Compliance + Active IV Drips + Super AI Equipment/Safety */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12 }}>
                    {/* 1. Legal / EMTALA Compliance Checklist */}
                    <div style={{ background: softBg, border: `1px solid ${borderCol}`, borderRadius: 12, padding: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: textMuted, textTransform: 'uppercase', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
                        <ClipboardCheck size={13} color={allComplianceMet ? '#10B981' : '#F59E0B'} />
                        Emergency Transfer &amp; Consent Checklist
                      </div>
                      {(
                        [
                          { key: 'patientStabilized', label: 'Patient clinically stabilized for transit', checked: tr.compliance.patientStabilized },
                          { key: 'risksBenefitsExplained', label: 'Risks & benefits explained to patient/family', checked: tr.compliance.risksBenefitsExplained },
                          { key: 'patientOrProxyConsentSigned', label: `Consent signed${tr.compliance.consentSignedBy ? ` (${tr.compliance.consentSignedBy})` : ''}`, checked: tr.compliance.patientOrProxyConsentSigned },
                          { key: 'acceptingPhysicianConfirmed', label: `Accepting MD confirmed${tr.compliance.acceptingPhysicianName ? ` (${tr.compliance.acceptingPhysicianName})` : ''}`, checked: tr.compliance.acceptingPhysicianConfirmed },
                        ] as Array<{
                          key: 'patientStabilized' | 'risksBenefitsExplained' | 'patientOrProxyConsentSigned' | 'acceptingPhysicianConfirmed';
                          label: string;
                          checked: boolean;
                        }>
                      ).map((item) => (
                        <label
                          key={item.key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: 12,
                            color: textMain,
                            marginBottom: 5,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={item.checked}
                            onChange={(e) => {
                              updateTransferCompliance(
                                facilityId,
                                tr.id,
                                { [item.key]: e.target.checked } as Partial<TransferCompliance>,
                                actorName
                              );
                            }}
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>

                    {/* 2. Active Inpatient IV Infusions & Handoff Snapshot */}
                    <div style={{ background: softBg, border: `1px solid ${borderCol}`, borderRadius: 12, padding: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: textMuted, textTransform: 'uppercase', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
                        <Droplets size={13} color="#0284C7" /> Active IV Infusions &amp; DICOM Handoff
                      </div>
                      {tr.activeInfusions.length === 0 ? (
                        <div style={{ fontSize: 12, color: textMuted }}>No continuous IV drips running.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {tr.activeInfusions.map((inf) => (
                            <div
                              key={inf.id}
                              style={{
                                fontSize: 11.5,
                                padding: '6px 9px',
                                borderRadius: 8,
                                background: isDark ? 'rgba(2, 132, 199, 0.16)' : '#E0F2FE',
                                color: isDark ? '#BAE6FD' : '#0369A1',
                              }}
                            >
                              <strong>{inf.drugName}</strong> · {inf.flowRate} ({inf.remainingVolumeMl} mL left)
                            </div>
                          ))}
                        </div>
                      )}
                      {tr.handoffPacket.imagingLinks.length > 0 && (
                        <div style={{ marginTop: 8, fontSize: 11.5, color: textSub }}>
                          <strong>DICOMweb Links:</strong>{' '}
                          {tr.handoffPacket.imagingLinks.map((img) => `${img.modality}: ${img.description}`).join('; ')}
                        </div>
                      )}
                      {tr.bedLock && (
                        <div style={{ marginTop: 8, fontSize: 11.5, color: '#059669', fontWeight: 700 }}>
                          <BedDouble size={12} style={{ display: 'inline', marginRight: 4 }} />
                          Bed Lock: {tr.bedLock.bedLockId} ({tr.bedLock.ward})
                        </div>
                      )}
                    </div>

                    {/* 3. Super AI Transport Gear & Safety Warnings */}
                    <div
                      style={{
                        background: isDark ? 'rgba(88, 28, 135, 0.18)' : '#F5F3FF',
                        border: isDark ? '1px solid rgba(167, 139, 250, 0.3)' : '1px solid #DDD6FE',
                        borderRadius: 12,
                        padding: 12,
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 800, color: isDark ? '#DDD6FE' : '#5B21B6', textTransform: 'uppercase', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                        <Sparkles size={13} /> Super AI EMS Gear &amp; Safety Guard
                      </div>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 8 }}>
                        {tr.transport.requiredEquipment.map((eq) => (
                          <span
                            key={eq}
                            style={{
                              fontSize: 10,
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: isDark ? 'rgba(139,92,246,0.28)' : '#EDE9FE',
                              color: isDark ? '#EDE9FE' : '#5B21B6',
                            }}
                          >
                            {eq.replace(/_/g, ' ')}
                          </span>
                        ))}
                      </div>
                      {tr.aiInsights.clinicalWarnings.map((w, i) => (
                        <div key={i} style={{ fontSize: 11.5, color: '#EF4444', fontWeight: 700, marginBottom: 3 }}>
                          ⚠ {w}
                        </div>
                      ))}
                      {tr.receivingOutcome && (
                        <div style={{ marginTop: 6, fontSize: 11.5, color: '#10B981', fontWeight: 700 }}>
                          ✓ Arrived at {tr.receivingOutcome.admittedWard} ({tr.receivingOutcome.confirmedArrivedBy})
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Expandable HL7 ADT^A03 / A01 & FHIR IPS Document Bundle */}
                  {interop && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => setInteropFormat('fhir')}
                          style={{
                            padding: '5px 10px',
                            borderRadius: 7,
                            border: 'none',
                            background: interopFormat === 'fhir' ? '#2563EB' : softBg,
                            color: interopFormat === 'fhir' ? '#FFFFFF' : textSub,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          FHIR R4 IPS Document Bundle
                        </button>
                        <button
                          type="button"
                          onClick={() => setInteropFormat('hl7')}
                          style={{
                            padding: '5px 10px',
                            borderRadius: 7,
                            border: 'none',
                            background: interopFormat === 'hl7' ? '#2563EB' : softBg,
                            color: interopFormat === 'hl7' ? '#FFFFFF' : textSub,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          HL7 v2 ADT^A03 (Discharge 02) &amp; ADT^A01 (Pre-Admit)
                        </button>
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          maxHeight: 240,
                          overflow: 'auto',
                          background: '#0B1120',
                          color: '#A7F3D0',
                          padding: 12,
                          borderRadius: 10,
                          fontSize: 11,
                        }}
                      >
                        {interopFormat === 'fhir'
                          ? JSON.stringify(interop.fhirDocumentBundle, null, 2)
                          : `# Sending EMR Discharge (Disposition 02)\n${interop.hl7AdtA03Discharge}\n\n# Receiving EMR Pre-Registration\n${interop.hl7AdtA01PreAdmit}`}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ══════════════════ VIEW 3: REGIONAL CAPACITY & SUPER AI ROUTER ══════════════════ */}
      {activeView === 'capacity' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              background: isDark ? 'rgba(88, 28, 135, 0.16)' : '#F5F3FF',
              border: isDark ? '1px solid rgba(167, 139, 250, 0.3)' : '1px solid #DDD6FE',
              borderRadius: 14,
              padding: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 800, color: isDark ? '#DDD6FE' : '#5B21B6' }}>
                <Sparkles size={15} /> Super AI Regional Hospital &amp; Bed Matcher
              </div>
              <div style={{ fontSize: 12, color: textSub, marginTop: 2 }}>
                Live inter-hospital ICU, Resus, NICU &amp; Maternity bed capacity ranked by specialty match, acuity safety, and EMS ETA.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select
                value={tSpecialty}
                onChange={(e) => setTSpecialty(e.target.value)}
                style={{ ...inputStyle, width: 200 }}
              >
                {SPECIALTY_CATALOG.map((s) => (
                  <option key={s.code} value={s.display}>
                    {s.display}
                  </option>
                ))}
              </select>
              <select
                value={tAcuity}
                onChange={(e) => setTAcuity(e.target.value as TransferAcuityLevel)}
                style={{ ...inputStyle, width: 160 }}
              >
                <option value="CRITICAL_CARE">Critical Care (ICU)</option>
                <option value="ALS">ALS (Resus)</option>
                <option value="BLS">BLS (Standard)</option>
                <option value="NON_EMERGENT">Non-Emergent</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: 14 }}>
            {aiRankedHospitals.map((row, idx) => (
              <div
                key={row.facility.facilityId}
                style={{
                  background: cardBg,
                  border: idx === 0 ? '2px solid #10B981' : `1px solid ${borderCol}`,
                  borderRadius: 16,
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 14.5, fontWeight: 800, color: textMain }}>{row.facility.name}</span>
                      {idx === 0 && (
                        <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 7px', borderRadius: 999, background: '#10B981', color: '#FFFFFF' }}>
                          AI #1 MATCH
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: textMuted, marginTop: 2 }}>
                      {row.facility.tier} · {row.facility.distanceKm} km · ~{row.facility.etaMinutes} min EMS ETA
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 18, fontWeight: 900, color: idx === 0 ? '#10B981' : '#2563EB' }}>
                      {row.matchScore}%
                    </div>
                    <div style={{ fontSize: 10, color: textMuted }}>AI Fit</div>
                  </div>
                </div>

                <div style={{ fontSize: 12, color: isDark ? '#6EE7B7' : '#047857', fontWeight: 600 }}>
                  {row.rationale}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
                  {[
                    { k: 'ICU', v: row.facility.availableBeds.icu },
                    { k: 'Resus', v: row.facility.availableBeds.resus },
                    { k: 'Mat', v: row.facility.availableBeds.maternity },
                    { k: 'NICU', v: row.facility.availableBeds.nicu },
                    { k: 'Ward', v: row.facility.availableBeds.general },
                  ].map((b) => (
                    <div
                      key={b.k}
                      style={{
                        background: softBg,
                        border: `1px solid ${borderCol}`,
                        borderRadius: 8,
                        padding: '6px 4px',
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: 10, color: textMuted, fontWeight: 700 }}>{b.k}</div>
                      <div style={{ fontSize: 14, fontWeight: 800, color: b.v > 0 ? '#10B981' : '#EF4444' }}>{b.v}</div>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                  <span style={{ fontSize: 11, color: textMuted }}>Desk: {row.facility.onCallDeskPhone}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTTargetFacId(row.facility.facilityId);
                      setShowTransferModal(true);
                    }}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 8,
                      border: 'none',
                      background: '#2563EB',
                      color: '#FFFFFF',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Transfer Here →
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ══════════════════ VIEW 4: PRIOR AUTH & SLA ESCALATION WORKQUEUE ══════════════════ */}
      {activeView === 'workqueue' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ background: cardBg, border: `1px solid ${borderCol}`, borderRadius: 16, padding: 18 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 800, color: textMain }}>
              Financial Clearance (HMO / NHIA Prior Auth) &amp; SLA Escalation Queue
            </h3>
            {state.referrals.filter((r) => r.status === 'PENDING_AUTH' || computeSlaStatus(r.slaDeadline, r.status).status !== 'MET').length === 0 ? (
              <div style={{ fontSize: 13, color: textMuted }}>All referrals are cleared and within SLA thresholds.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {state.referrals
                  .filter((r) => r.status === 'PENDING_AUTH' || ['AT_RISK', 'BREACHED'].includes(computeSlaStatus(r.slaDeadline, r.status).status))
                  .map((r) => {
                    const sla = computeSlaStatus(r.slaDeadline, r.status);
                    return (
                      <div
                        key={r.id}
                        style={{
                          background: softBg,
                          border: `1px solid ${borderCol}`,
                          borderRadius: 12,
                          padding: 14,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 10,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 800, fontSize: 14, color: textMain }}>
                            {r.patientName} ({r.hospitalNumber}) · {r.specialty.display}
                          </div>
                          <div style={{ fontSize: 12, color: textSub }}>
                            Payer: <strong>{r.authorization.payerName}</strong> · AI Approval Probability:{' '}
                            <strong style={{ color: '#10B981' }}>{r.authorization.aiApprovalProbability ?? 92}%</strong> · SLA:{' '}
                            <strong style={{ color: sla.status === 'BREACHED' ? '#EF4444' : '#D97706' }}>
                              {sla.status} ({sla.hoursRemaining}h)
                            </strong>
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          {r.status === 'PENDING_AUTH' && (
                            <button
                              type="button"
                              onClick={() => handleReferralAction(r, 'AUTHORIZED')}
                              style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#059669', color: '#FFFFFF', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                            >
                              Approve &amp; Issue Auth #
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveView('referrals')}
                            style={{ padding: '7px 12px', borderRadius: 8, border: `1px solid ${borderCol}`, background: cardBg, color: textMain, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                          >
                            Inspect Order
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════ MODAL 1: NEW REFERRAL ORDER (PORTALED) ══════════════════ */}
      {portalMounted &&
        showReferralModal &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setShowReferralModal(false)}
            style={{
              position: 'fixed',
              inset: 0,
              width: '100vw',
              height: '100vh',
              zIndex: 100300,
              background: 'rgba(2, 6, 23, 0.7)',
              backdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
              boxSizing: 'border-box',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: 640,
                maxHeight: '90vh',
                overflowY: 'auto',
                background: isDark ? '#0F172A' : '#FFFFFF',
                border: `1px solid ${borderCol}`,
                borderRadius: 20,
                padding: 22,
                color: textMain,
                boxShadow: '0 28px 70px rgba(0,0,0,0.45)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>New Closed-Loop Referral Order</h2>
                  <div style={{ fontSize: 12, color: textMuted }}>
                    Auto-packages C-CDA / FHIR R4 ServiceRequest + Task &amp; predicts HMO Prior Auth risk
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReferralModal(false)}
                  style={{ background: 'none', border: 'none', color: textMuted, cursor: 'pointer' }}
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleCreateReferral} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <VerifiedPatientField
                  facilityId={facilityId}
                  selectedPatientId={rMrn}
                  required
                  dark={isDark}
                  label="Verified Patient (Search Name or Hospital Number)"
                  error={rFormError}
                  onSelect={(p) => {
                    setRFormError(null);
                    if (p) {
                      setRPatientId(p.id);
                      setRPatientName(formatFullPatientName(p));
                      setRMrn(p.hospitalNumber || p.id);
                    } else {
                      setRPatientId('');
                      setRPatientName('');
                      setRMrn('');
                    }
                  }}
                />

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <label style={{ fontSize: 11.5, fontWeight: 700, color: textSub }}>
                      CLINICAL INDICATION &amp; REASON FOR REFERRAL *
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setRSpecialtyCode(liveReferralAi.suggestedSpecialty.code);
                        setRPriority(liveReferralAi.suggestedPriority);
                        if (liveReferralAi.suggestedIcd10[0]) {
                          setRIcd10Code(liveReferralAi.suggestedIcd10[0].code);
                        }
                        if (!rReason.trim()) setRReason(liveReferralAi.sbarDraft);
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '3px 9px',
                        borderRadius: 999,
                        border: 'none',
                        background: 'linear-gradient(135deg, #7C3AED, #2563EB)',
                        color: '#FFFFFF',
                        fontSize: 10.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <Sparkles size={11} /> Apply Super AI Codes &amp; Priority
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    required
                    value={rReason}
                    onChange={(e) => setRReason(e.target.value)}
                    placeholder="e.g., Persistent exertional chest pain with ST depression on ECG; requires Cardiology & echo..."
                    style={inputStyle}
                  />
                </div>

                {/* Live Super AI Banner */}
                {rReason.trim().length >= 8 && (
                  <div
                    style={{
                      background: isDark ? 'rgba(88,28,135,0.22)' : '#F5F3FF',
                      border: '1px solid rgba(139,92,246,0.35)',
                      borderRadius: 12,
                      padding: 12,
                      fontSize: 12,
                    }}
                  >
                    <div style={{ fontWeight: 800, color: isDark ? '#DDD6FE' : '#5B21B6', marginBottom: 4 }}>
                      Super AI Co-Pilot: {liveReferralAi.suggestedSpecialty.display} · {liveReferralAi.suggestedPriority} · Auth Probability {liveReferralAi.authApprovalProbability}%
                    </div>
                    {liveReferralAi.recommendedPathway === 'EXTERNAL_EMERGENCY_TRANSFER' && (
                      <div style={{ color: '#EF4444', fontWeight: 700, marginBottom: 4 }}>
                        ⚠ Red-Flag Acuity Detected: Super AI recommends an immediate Emergency External Transfer instead of an outpatient referral.
                      </div>
                    )}
                    {liveReferralAi.missingDocumentation.map((m, i) => (
                      <div key={i} style={{ color: '#D97706', fontSize: 11.5 }}>• {m}</div>
                    ))}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>REFERRAL TYPE</label>
                    <select value={rType} onChange={(e) => setRType(e.target.value as ReferralType)} style={inputStyle}>
                      <option value="EXTERNAL">External Facility (HIE / Direct / Fax)</option>
                      <option value="INTERNAL">Internal In-House Specialty</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>PRIORITY &amp; SLA</label>
                    <select value={rPriority} onChange={(e) => setRPriority(e.target.value as ReferralPriority)} style={inputStyle}>
                      <option value="STAT">STAT (4h SLA)</option>
                      <option value="URGENT">URGENT (24h SLA)</option>
                      <option value="ROUTINE">ROUTINE (72h SLA)</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>SPECIALTY (SNOMED CT)</label>
                    <select value={rSpecialtyCode} onChange={(e) => setRSpecialtyCode(e.target.value)} style={inputStyle}>
                      {SPECIALTY_CATALOG.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.display} ({s.code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>PRIMARY DIAGNOSIS (ICD-10)</label>
                    <select value={rIcd10Code} onChange={(e) => setRIcd10Code(e.target.value)} style={inputStyle}>
                      {COMMON_ICD10_CATALOG.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} — {c.display}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {rType === 'EXTERNAL' ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>RECEIVING FACILITY</label>
                      <select value={rTargetFacId} onChange={(e) => setRTargetFacId(e.target.value)} style={inputStyle}>
                        {REGIONAL_CAPACITY_NETWORK.map((f) => (
                          <option key={f.facilityId} value={f.facilityId}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>TRANSPORT PROTOCOL</label>
                      <select value={rChannel} onChange={(e) => setRChannel(e.target.value as TransmissionChannel)} style={inputStyle}>
                        <option value="FHIR_HIE">HL7 FHIR R4 HIE API</option>
                        <option value="DIRECT_CCDA">Direct Secure Messaging (C-CDA)</option>
                        <option value="HL7_V2_EFAX">HL7 v2 REF^I12 / Integrated e-Fax</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>INTERNAL TARGET DEPARTMENT / WORKQUEUE</label>
                    <input value={rTargetDept} onChange={(e) => setRTargetDept(e.target.value)} style={inputStyle} />
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>INSURANCE / HMO PAYER</label>
                    <input value={rPayer} onChange={(e) => setRPayer(e.target.value)} style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>POLICY / ENROLLEE NO.</label>
                    <input value={rPolicyNo} onChange={(e) => setRPolicyNo(e.target.value)} placeholder="e.g. AKSHIA-88210" style={inputStyle} />
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12, color: textSub }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={rRequiresPreAuth} onChange={(e) => setRRequiresPreAuth(e.target.checked)} />
                    Route to Prior-Auth Queue first
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={rSensitiveHiv} onChange={(e) => setRSensitiveHiv(e.target.checked)} />
                    Consent: Include HIV/ART records
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={rSensitivePsych} onChange={(e) => setRSensitivePsych(e.target.checked)} />
                    Consent: Behavioral Health
                  </label>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                  <button
                    type="button"
                    onClick={() => setShowReferralModal(false)}
                    style={{ padding: '10px 16px', borderRadius: 10, border: `1px solid ${borderCol}`, background: softBg, color: textMain, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    style={{
                      padding: '10px 18px',
                      borderRadius: 10,
                      border: 'none',
                      background: 'linear-gradient(135deg, #2563EB, #0D9488)',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    Sign &amp; Transmit Referral Order
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* ══════════════════ MODAL 2: EXTERNAL INTER-FACILITY TRANSFER (PORTALED) ══════════════════ */}
      {portalMounted &&
        showTransferModal &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setShowTransferModal(false)}
            style={{
              position: 'fixed',
              inset: 0,
              width: '100vw',
              height: '100vh',
              zIndex: 100300,
              background: 'rgba(2, 6, 23, 0.72)',
              backdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
              boxSizing: 'border-box',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: 680,
                maxHeight: '90vh',
                overflowY: 'auto',
                background: isDark ? '#0F172A' : '#FFFFFF',
                border: '1.5px solid rgba(239,68,68,0.45)',
                borderRadius: 20,
                padding: 22,
                color: textMain,
                boxShadow: '0 28px 70px rgba(0,0,0,0.45)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#EF4444', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Ambulance size={19} /> Real-Time External Inter-Facility Transfer
                  </h2>
                  <div style={{ fontSize: 12, color: textMuted }}>
                    Live bed-lock, EMTALA compliance, active IV infusion handoff &amp; HL7 ADT^A03/A01 + FHIR IPS
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTransferModal(false)}
                  style={{ background: 'none', border: 'none', color: textMuted, cursor: 'pointer' }}
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleCreateTransfer} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <VerifiedPatientField
                  facilityId={facilityId}
                  selectedPatientId={tMrn}
                  required
                  dark={isDark}
                  label="Verified Patient for Inter-Facility Transfer"
                  error={tFormError}
                  onSelect={(p) => {
                    setTFormError(null);
                    if (p) {
                      setTPatientId(p.id);
                      setTPatientName(formatFullPatientName(p));
                      setTMrn(p.hospitalNumber || p.id);
                    } else {
                      setTPatientId('');
                      setTPatientName('');
                      setTMrn('');
                    }
                  }}
                />

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>REQUIRED SPECIALTY</label>
                    <select value={tSpecialty} onChange={(e) => setTSpecialty(e.target.value)} style={inputStyle}>
                      {SPECIALTY_CATALOG.map((s) => (
                        <option key={s.code} value={s.display}>
                          {s.display}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>ACUITY LEVEL</label>
                    <select value={tAcuity} onChange={(e) => setTAcuity(e.target.value as TransferAcuityLevel)} style={inputStyle}>
                      <option value="CRITICAL_CARE">Critical Care</option>
                      <option value="ALS">ALS (Advanced Life Support)</option>
                      <option value="BLS">BLS (Basic Life Support)</option>
                      <option value="NON_EMERGENT">Non-Emergent</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>TRANSFER REASON</label>
                    <select value={tReasonType} onChange={(e) => setTReasonType(e.target.value as ExternalTransferReason)} style={inputStyle}>
                      <option value="HIGHER_LEVEL_OF_CARE">Higher Level of Care</option>
                      <option value="SPECIALTY_SERVICE">Specialty Service</option>
                      <option value="BED_CAPACITY">Bed Capacity</option>
                      <option value="PATIENT_REQUEST">Patient Request</option>
                      <option value="INSURANCE_REPATRIATION">Insurance Repatriation</option>
                    </select>
                  </div>
                </div>

                {/* Live Super AI Facility & Equipment Recommendation */}
                <div
                  style={{
                    background: isDark ? 'rgba(88,28,135,0.22)' : '#F5F3FF',
                    border: '1px solid rgba(139,92,246,0.35)',
                    borderRadius: 12,
                    padding: 12,
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <strong style={{ color: isDark ? '#DDD6FE' : '#5B21B6' }}>
                      <Sparkles size={12} style={{ display: 'inline', marginRight: 4 }} />
                      Super AI Optimal Destination: {liveTransferAi.recommendedFacilityName}
                    </strong>
                    <button
                      type="button"
                      onClick={() => {
                        setTTargetFacId(liveTransferAi.recommendedFacilityId);
                        setTTransport(liveTransferAi.recommendedTransport);
                        setTAcuity(liveTransferAi.recommendedAcuity);
                      }}
                      style={{
                        padding: '3px 9px',
                        borderRadius: 999,
                        border: 'none',
                        background: '#7C3AED',
                        color: '#FFFFFF',
                        fontSize: 10.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Apply AI Recommendation
                    </button>
                  </div>
                  <div style={{ color: textSub }}>
                    {liveTransferAi.facilityRationale} · Transit Risk: <strong>{liveTransferAi.deteriorationRiskScore}/100</strong> · Recommended Transport: <strong>{liveTransferAi.recommendedTransport.replace(/_/g, ' ')}</strong>
                  </div>
                  <div style={{ fontSize: 11, color: textMuted, marginTop: 4 }}>
                    Auto-Required Gear: {liveTransferAi.requiredEquipment.join(', ')}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>RECEIVING HOSPITAL</label>
                    <select value={tTargetFacId} onChange={(e) => setTTargetFacId(e.target.value)} style={inputStyle}>
                      {REGIONAL_CAPACITY_NETWORK.map((f) => (
                        <option key={f.facilityId} value={f.facilityId}>
                          {f.name} (ICU:{f.availableBeds.icu} · Resus:{f.availableBeds.resus} · ~{f.etaMinutes}m)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>EMS TRANSPORT MODE</label>
                    <select value={tTransport} onChange={(e) => setTTransport(e.target.value as TransportMode)} style={inputStyle}>
                      <option value="MOBILE_ICU">Mobile ICU Ambulance</option>
                      <option value="GROUND_AMBULANCE">Ground ALS/BLS Ambulance</option>
                      <option value="AIR_AMBULANCE">Air Ambulance / Medevac</option>
                      <option value="PRIVATE">Private Escorted Transport</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: textMuted, marginBottom: 3 }}>LAST BP</label>
                    <input value={tBp} onChange={(e) => setTBp(e.target.value)} style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: textMuted, marginBottom: 3 }}>HR (bpm)</label>
                    <input value={tHr} onChange={(e) => setTHr(e.target.value)} style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: textMuted, marginBottom: 3 }}>SpO2 (%)</label>
                    <input value={tSpo2} onChange={(e) => setTSpo2(e.target.value)} style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: textMuted, marginBottom: 3 }}>NEWS2</label>
                    <input value={tNews2} onChange={(e) => setTNews2(e.target.value)} style={inputStyle} />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 0.7fr', gap: 8 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: textMuted, marginBottom: 3 }}>ACTIVE IV INFUSION (IF ANY)</label>
                    <input value={tDripDrug} onChange={(e) => setTDripDrug(e.target.value)} placeholder="e.g. Noradrenaline / MgSO4" style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: textMuted, marginBottom: 3 }}>FLOW RATE</label>
                    <input value={tDripRate} onChange={(e) => setTDripRate(e.target.value)} placeholder="e.g. 12 mL/hr" style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: textMuted, marginBottom: 3 }}>VOL LEFT (mL)</label>
                    <input value={tDripVol} onChange={(e) => setTDripVol(e.target.value)} style={inputStyle} />
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: textMuted, marginBottom: 4 }}>CLINICAL HANDOFF SUMMARY *</label>
                  <textarea
                    rows={3}
                    required
                    value={tSummary}
                    onChange={(e) => setTSummary(e.target.value)}
                    placeholder="Primary emergency diagnosis, interventions completed, response to resuscitation, airway/drip status..."
                    style={inputStyle}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <input value={tAcceptingDoc} onChange={(e) => setTAcceptingDoc(e.target.value)} placeholder="Accepting Physician Name (if already spoken)" style={inputStyle} />
                  <input value={tSourceBed} onChange={(e) => setTSourceBed(e.target.value)} placeholder="Current Source Bed (e.g. ED Resus Bay 2)" style={inputStyle} />
                </div>

                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: textSub }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={tStabilized} onChange={(e) => setTStabilized(e.target.checked)} />
                    Stabilized for transfer
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={tRisksExplained} onChange={(e) => setTRisksExplained(e.target.checked)} />
                    Risks/benefits explained
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={tConsentSigned} onChange={(e) => setTConsentSigned(e.target.checked)} />
                    Consent signed
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={tRequestBedLock} onChange={(e) => setTRequestBedLock(e.target.checked)} />
                    Lock Receiving Bed Pre-Arrival
                  </label>
                </div>

                {tConsentSigned && (
                  <input
                    value={tConsentSigner}
                    onChange={(e) => setTConsentSigner(e.target.value)}
                    placeholder="Name of Patient or Proxy Signatory"
                    style={inputStyle}
                  />
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                  <button
                    type="button"
                    onClick={() => setShowTransferModal(false)}
                    style={{ padding: '10px 16px', borderRadius: 10, border: `1px solid ${borderCol}`, background: softBg, color: textMain, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    style={{
                      padding: '10px 18px',
                      borderRadius: 10,
                      border: 'none',
                      background: 'linear-gradient(135deg, #DC2626, #EA580C)',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    Initiate Inter-Facility Transfer
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* ══════════════════ MODAL 3: PRINTABLE OFFLINE PARAMEDIC QR HANDOFF SHEET ══════════════════ */}
      {portalMounted &&
        printTransfer &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setPrintTransfer(null)}
            style={{
              position: 'fixed',
              inset: 0,
              width: '100vw',
              height: '100vh',
              zIndex: 100350,
              background: 'rgba(2, 6, 23, 0.75)',
              backdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
              boxSizing: 'border-box',
            }}
          >
            <div
              data-keep-light="true"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: 620,
                maxHeight: '90vh',
                overflowY: 'auto',
                background: '#FFFFFF',
                color: '#0F172A',
                borderRadius: 18,
                padding: 24,
                boxShadow: '0 28px 70px rgba(0,0,0,0.45)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '2px solid #0F172A', paddingBottom: 12, marginBottom: 14 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: '#DC2626', letterSpacing: '0.06em' }}>
                    OFFLINE / PARAMEDIC INTER-FACILITY TRANSFER PACKET
                  </div>
                  <h2 style={{ margin: '2px 0', fontSize: 18, fontWeight: 900 }}>{printTransfer.patientName}</h2>
                  <div style={{ fontSize: 12, color: '#475569' }}>
                    MRN: <strong>{printTransfer.hospitalNumber}</strong> · NIN: <strong>{printTransfer.handoffPacket.nationalId || 'N/A'}</strong> · SHID: <strong>{printTransfer.handoffPacket.patientShid || 'N/A'}</strong>
                  </div>
                </div>
                <div style={{ textAlign: 'right', background: '#0F172A', color: '#FFFFFF', padding: '8px 12px', borderRadius: 10 }}>
                  <div style={{ fontSize: 9, letterSpacing: '0.08em', color: '#94A3B8' }}>VERIFY / QR CODE</div>
                  <div style={{ fontSize: 14, fontWeight: 900, fontFamily: 'monospace' }}>{printTransfer.offlineBackupCode}</div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 12.5, marginBottom: 12 }}>
                <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 10 }}>
                  <div style={{ fontSize: 10, fontWeight: 800, color: '#64748B' }}>FROM FACILITY</div>
                  <strong>{printTransfer.sourceFacilityName}</strong>
                  <div>Sending MD: {printTransfer.sendingProvider}</div>
                </div>
                <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 10, padding: 10 }}>
                  <div style={{ fontSize: 10, fontWeight: 800, color: '#1D4ED8' }}>TO RECEIVING HOSPITAL</div>
                  <strong>{printTransfer.receivingFacilityName}</strong>
                  <div>Accepting MD: {printTransfer.compliance.acceptingPhysicianName || 'Pending confirmation'}</div>
                </div>
              </div>

              <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 10, padding: 10, fontSize: 12.5, marginBottom: 12 }}>
                <strong style={{ color: '#B91C1C' }}>ACTIVE IV INFUSIONS &amp; MAR:</strong>
                {printTransfer.activeInfusions.length === 0 ? (
                  <div>None active</div>
                ) : (
                  printTransfer.activeInfusions.map((inf) => (
                    <div key={inf.id}>
                      • <strong>{inf.drugName}</strong> ({inf.concentration}) @ {inf.flowRate} — {inf.remainingVolumeMl}mL left
                    </div>
                  ))
                )}
              </div>

              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 10, fontSize: 12.5, marginBottom: 12 }}>
                <strong>CLINICAL HANDOFF SUMMARY:</strong>
                <div style={{ marginTop: 4 }}>{printTransfer.clinicalSummary}</div>
                <div style={{ marginTop: 6, fontSize: 11.5, color: '#475569' }}>
                  <strong>Receiving Confirmation Portal:</strong> <code>{printTransfer.receivingPortalLink}</code>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setPrintTransfer(null)}
                  style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFFFFF', fontWeight: 700, cursor: 'pointer' }}
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  style={{
                    padding: '8px 16px',
                    borderRadius: 8,
                    border: 'none',
                    background: '#0F172A',
                    color: '#FFFFFF',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Printer size={14} /> Print Backup Sheet
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
