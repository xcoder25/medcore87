'use client';

/**
 * EmergencyTriageSuite — Realtime AI-Powered ED Track Board & Encounter Command Center.
 * Implements Epic ASAP / Cerner FirstNet / OpenMRS 5-stage EMR Emergency Architecture:
 *  1. Quick Registration, Instant Trauma Alias ("John/Jane Doe") + Barcode Wristband & Safe MRN Merge
 *  2. Structured Triage (LOINC / SNOMED CT) + Super AI Acuity (ESI 1-5, NEWS2, qSOFA, Shock Index)
 *  3. Interactive ED Zone/Bay Map with Drag-and-Drop Rooming + Housekeeping Turnover + Provider Pull ("Assign Me") & AI Load-Balanced Auto-Assign
 *  4. Event-Driven Order Sets (clinicalEventBus) + Bedside Nursing Tasks & Barcode Verification (BCMA) + Continuous Sepsis/STEMI/Stroke/Trauma BPAs
 *  5. Disposition Integration: Discharge Completion Gates (-> ED Bay DIRTY) & Admit Order -> HL7 ADT-A01 Boarding Queue -> Inpatient Ward Bed Transfer
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  AlertTriangle,
  Activity,
  UserPlus,
  Clock,
  Heart,
  ShieldAlert,
  Flame,
  CheckCircle2,
  BedDouble,
  Radio,
  Sparkles,
  Zap,
  ShieldCheck,
  Stethoscope,
  Send,
  Pill,
  FlaskConical,
  Scan,
  GitMerge,
  RefreshCw,
  Check,
  X,
  ArrowRight,
  Users,
  ClipboardCheck,
  Building2,
  Trash2,
  Lock,
  Unlock,
  Brain,
  QrCode,
  FileCheck2,
  History,
} from 'lucide-react';
import type { UserSession } from '../auth/AuthScreen';
import { InteractiveSearchBar, type SearchSuggestion } from '../common/InteractiveSearchBar';
import { ScannableQrCode } from '../common/ScannableQrCode';
import { buildVerifyUrl } from '../../lib/qrPayload';
import {
  listEdBays,
  listEdEncounters,
  listEdBedRequests,
  subscribeEdTrackBoard,
  quickRegisterEdArrival,
  ingestEpcrToEdTrackBoard,
  mergeTraumaAliasEncounter,
  recordEdTriage,
  assignEdBed,
  setEdBayStatus,
  assignEdProvider,
  autoAssignEdProvider,
  launchEdOrderSet,
  scanBarcodeVerifyEdTask,
  acknowledgeEdBpa,
  executeEdSuperAiAutopilot,
  evaluateDischargeReadiness,
  dischargeEdEncounter,
  markEdLwbs,
  placeEdAdmitOrder,
  completeInpatientBedTransfer,
  computeEdMetrics,
  computeEdProviderLoads,
  runEdSuperAiEngine,
  postEdCriticalLabResult,
  edElapsedMins,
  ED_ORDER_SETS,
  SNOMED_CHIEF_COMPLAINTS,
  LOINC_VITALS,
  type EdEncounter,
  type EdBay,
  type EdZone,
  type EdEncounterState,
} from '../../lib/edTrackBoardStore';
import {
  listStagingQueue,
  markAtBay,
  simulateInboundAlert,
  subscribeStagingQueue,
  type EpcrPreArrivalAlert,
} from '../../lib/epcrBridgeStore';
import { listOrders, subscribeOrders, updateOrderStatus } from '../../lib/clinicalEventBus';
import { listNursingCareItems, subscribeNursingKardex } from '../../lib/nursingKardexStore';
import { listPatients, subscribePatients } from '../../lib/patientRegistryStore';
import { availableBeds, ensureDefaultBeds, listWards, subscribeBeds } from '../../lib/bedBoardStore';

const ESI_META: Record<1 | 2 | 3 | 4 | 5, { label: string; short: string; color: string; bg: string; border: string }> = {
  1: { label: 'ESI 1 · RESUSCITATION', short: 'ESI 1', color: '#DC2626', bg: '#FEF2F2', border: '#FCA5A5' },
  2: { label: 'ESI 2 · EMERGENT', short: 'ESI 2', color: '#EA580C', bg: '#FFF7ED', border: '#FDBA74' },
  3: { label: 'ESI 3 · URGENT', short: 'ESI 3', color: '#CA8A04', bg: '#FEFCE8', border: '#FDE047' },
  4: { label: 'ESI 4 · LESS URGENT', short: 'ESI 4', color: '#2563EB', bg: '#EFF6FF', border: '#93C5FD' },
  5: { label: 'ESI 5 · NON-URGENT', short: 'ESI 5', color: '#059669', bg: '#ECFDF5', border: '#6EE7B7' },
};

const STATE_BADGE: Record<EdEncounterState, { label: string; bg: string; color: string }> = {
  ARRIVED: { label: 'Arrived', bg: '#F1F5F9', color: '#475569' },
  TRIAGED: { label: 'Triaged', bg: '#FEF3C7', color: '#B45309' },
  ROOMED: { label: 'Roomed / In-Progress', bg: '#DBEAFE', color: '#1D4ED8' },
  DISPOSITIONED: { label: 'Dispositioned', bg: '#EDE9FE', color: '#6D28D9' },
  BOARDING: { label: 'BOARDING (Awaiting Ward)', bg: '#FCE7F3', color: '#BE185D' },
  DISCHARGED: { label: 'Discharged', bg: '#DCFCE7', color: '#15803D' },
  ADMITTED: { label: 'Admitted to Ward', bg: '#CCFBF1', color: '#0F766E' },
  TRANSFERRED: { label: 'Transferred', bg: '#E0E7FF', color: '#4338CA' },
  LWBS: { label: 'LWBS', bg: '#FEE2E2', color: '#B91C1C' },
};

const ZONE_META: Record<Exclude<EdZone, 'WAITING_ROOM'>, { title: string; accent: string; bg: string }> = {
  RESUS: { title: 'Resuscitation / Trauma Zone', accent: '#DC2626', bg: '#FEF2F2' },
  ACUTE: { title: 'Acute Care Zone', accent: '#2563EB', bg: '#EFF6FF' },
  FAST_TRACK: { title: 'Fast-Track / Minor Injuries', accent: '#059669', bg: '#ECFDF5' },
  OBSERVATION: { title: 'ED Observation / Holding', accent: '#7C3AED', bg: '#F5F3FF' },
};

interface Props {
  session?: Partial<UserSession> & { hospitalId?: string; name?: string; badgeId?: string };
  onNavigate?: (moduleKey: string) => void;
}

export const EmergencyTriageSuite: React.FC<Props> = ({ session }) => {
  const facilityId = session?.hospitalId || 'IGH-EKT';
  const actorName = session?.name || 'ED Clinician';
  const actorBadge = session?.badgeId || 'ED-STAFF';

  const [tick, setTick] = useState(0);
  const [clockTick, setClockTick] = useState(0);
  const [viewTab, setViewTab] = useState<'trackboard' | 'map' | 'boarding' | 'providers'>('trackboard');
  const [detailTab, setDetailTab] = useState<'ai_triage' | 'orders' | 'tasks' | 'disposition' | 'timeline'>('ai_triage');

  const [selectedId, setSelectedId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [esiFilter, setEsiFilter] = useState<number | 'ALL'>('ALL');
  const [zoneFilter, setZoneFilter] = useState<EdZone | 'ALL'>('ALL');
  const [showClosed, setShowClosed] = useState(false);

  const [draggingEncounterId, setDraggingEncounterId] = useState<string | null>(null);
  const [dragOverBayId, setDragOverBayId] = useState<string | null>(null);

  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'warn' | 'crit' } | null>(null);
  const flash = useCallback((text: string, tone: 'ok' | 'warn' | 'crit' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast(null), 5000);
  }, []);

  // Modals: Quick Arrival / Trauma Alias, Wristband Preview
  const [showQuickRegModal, setShowQuickRegModal] = useState(false);
  const [quickRegForm, setQuickRegForm] = useState({
    isTraumaAlias: false,
    patientName: '',
    age: '35',
    sex: 'Male' as 'Male' | 'Female' | 'Other',
    isPregnant: false,
    snomedCode: '29857009',
    chiefComplaint: 'Acute Chest Pain / Tightness',
    arrivalMode: 'walk_in' as EdEncounter['arrivalMode'],
    bpSystolic: '',
    bpDiastolic: '',
    pulse: '',
    spo2: '',
    tempC: '',
    respRate: '',
  });
  const [wristbandEncounter, setWristbandEncounter] = useState<EdEncounter | null>(null);

  // Realtime subscriptions across ED Track Board, ePCR, Orders, Kardex, Beds, Patients
  const [stagingAlerts, setStagingAlerts] = useState<EpcrPreArrivalAlert[]>([]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    ensureDefaultBeds(facilityId);
    setStagingAlerts(listStagingQueue());
    const u1 = subscribeEdTrackBoard(reload);
    const u2 = subscribeOrders(reload);
    const u3 = subscribeNursingKardex(reload);
    const u4 = subscribeBeds(reload);
    const u5 = subscribePatients(reload);
    const u6 = subscribeStagingQueue((updated) => setStagingAlerts([...updated]));
    const timer = window.setInterval(() => setClockTick((c) => c + 1), 15_000);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      window.clearInterval(timer);
    };
  }, [facilityId, reload]);

  // Live Queries
  const bays = useMemo(() => listEdBays(facilityId), [facilityId, tick]);
  const allEncounters = useMemo(() => listEdEncounters(facilityId), [facilityId, tick]);
  const encounters = useMemo(
    () => (showClosed ? allEncounters : allEncounters.filter((e) => !['DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'].includes(e.state))),
    [allEncounters, showClosed]
  );
  const bedRequests = useMemo(() => listEdBedRequests(facilityId), [facilityId, tick]);
  const allOrders = useMemo(() => listOrders(facilityId), [facilityId, tick]);
  const allKardex = useMemo(() => listNursingCareItems(facilityId), [facilityId, tick]);
  const allPatients = useMemo(() => listPatients(facilityId), [facilityId, tick]);
  const providerLoads = useMemo(() => computeEdProviderLoads(facilityId), [facilityId, tick]);
  const metrics = useMemo(() => computeEdMetrics(facilityId), [facilityId, tick, clockTick]);
  const inpatientWards = useMemo(() => {
    const w = listWards(facilityId);
    return w.length > 0 ? w : ['Male Medical', 'Female Medical', 'Surgical', 'ICU', 'Paediatrics', 'Maternity'];
  }, [facilityId, tick]);

  const selectedEncounter = useMemo(
    () => allEncounters.find((e) => e.id === selectedId) || encounters[0] || null,
    [allEncounters, encounters, selectedId]
  );

  // Per-encounter Super AI assessment
  const selectedAi = useMemo(() => {
    if (!selectedEncounter) return null;
    const ptOrders = allOrders.filter((o) => o.patientId === selectedEncounter.patientId);
    return runEdSuperAiEngine(facilityId, selectedEncounter, ptOrders);
  }, [facilityId, selectedEncounter, allOrders, tick]);

  const selectedOrders = useMemo(
    () => (selectedEncounter ? allOrders.filter((o) => o.patientId === selectedEncounter.patientId) : []),
    [allOrders, selectedEncounter]
  );
  const selectedTasks = useMemo(
    () => (selectedEncounter ? allKardex.filter((k) => k.patientId === selectedEncounter.patientId) : []),
    [allKardex, selectedEncounter]
  );

  // Triage form synced to selected encounter
  const [triageDraft, setTriageDraft] = useState({
    bpSystolic: '',
    bpDiastolic: '',
    pulse: '',
    respRate: '',
    tempC: '',
    spo2: '',
    painScore: '0',
    glucoseMgDl: '',
    avpu: 'Alert' as 'Alert' | 'Voice' | 'Pain' | 'Unresponsive',
    supplementalO2: false,
    notes: '',
  });

  useEffect(() => {
    if (!selectedEncounter) return;
    const v = selectedEncounter.vitals || { avpu: 'Alert' as const };
    setTriageDraft({
      bpSystolic: v.bpSystolic !== undefined ? String(v.bpSystolic) : '',
      bpDiastolic: v.bpDiastolic !== undefined ? String(v.bpDiastolic) : '',
      pulse: v.pulse !== undefined ? String(v.pulse) : '',
      respRate: v.respRate !== undefined ? String(v.respRate) : '',
      tempC: v.tempC !== undefined ? String(v.tempC) : '',
      spo2: v.spo2 !== undefined ? String(v.spo2) : '',
      painScore: v.painScore !== undefined ? String(v.painScore) : '0',
      glucoseMgDl: v.glucoseMgDl !== undefined ? String(v.glucoseMgDl) : '',
      avpu: v.avpu || 'Alert',
      supplementalO2: Boolean(v.supplementalO2),
      notes: selectedEncounter.notes || '',
    });
  }, [selectedEncounter?.id, selectedEncounter?.vitals?.recordedAt]);

  // Disposition drafts
  const [dischargeForm, setDischargeForm] = useState({
    icd10Code: 'R07.9',
    diagnosisText: '',
    medRecSigned: false,
    instructions: 'Take medications as prescribed, maintain hydration, return immediately if red-flag symptoms recur.',
    followUpClinic: 'General OPD',
    followUpDays: '7',
    overrideOpenOrdersReason: '',
  });
  const [admitForm, setAdmitForm] = useState({
    targetWard: 'Male Medical',
    icd10Code: 'A41.9',
    admittingDiagnosis: '',
    isolationRequired: false,
  });

  useEffect(() => {
    if (!selectedEncounter) return;
    const snomed = SNOMED_CHIEF_COMPLAINTS.find((c) => c.snomedCode === selectedEncounter.snomedCode);
    setDischargeForm((prev) => ({
      ...prev,
      icd10Code: snomed?.defaultIcd10 || prev.icd10Code || 'R69',
      diagnosisText: snomed?.defaultIcd10Label || selectedEncounter.chiefComplaint,
      medRecSigned: false,
      overrideOpenOrdersReason: '',
    }));
    const suggestedWard =
      selectedAi?.predictedDisposition === 'ADMIT_ICU'
        ? 'ICU'
        : selectedEncounter.age <= 12
          ? 'Paediatrics'
          : selectedEncounter.isPregnant
            ? 'Maternity'
            : selectedEncounter.sex === 'Female'
              ? 'Female Medical'
              : 'Male Medical';
    setAdmitForm({
      targetWard: inpatientWards.includes(suggestedWard) ? suggestedWard : inpatientWards[0] || 'Male Medical',
      icd10Code: snomed?.defaultIcd10 || 'R69',
      admittingDiagnosis: selectedEncounter.chiefComplaint,
      isolationRequired: Boolean(selectedAi?.requiredCapabilities.includes('NEGATIVE_PRESSURE')),
    });
  }, [selectedEncounter?.id]);

  // Trauma Alias Merge & BCMA Barcode Scan states
  const [mergeTargetPatientId, setMergeTargetPatientId] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');

  const filteredEncounters = useMemo(() => {
    const q = search.toLowerCase();
    return encounters.filter((e) => {
      const matchSearch =
        !q ||
        e.patientName.toLowerCase().includes(q) ||
        e.hospitalNumber.toLowerCase().includes(q) ||
        e.chiefComplaint.toLowerCase().includes(q) ||
        (e.bayCode || '').toLowerCase().includes(q) ||
        e.barcodeWristbandId.toLowerCase().includes(q);
      const matchEsi = esiFilter === 'ALL' || e.esiLevel === esiFilter;
      const matchZone = zoneFilter === 'ALL' || e.zone === zoneFilter;
      return matchSearch && matchEsi && matchZone;
    });
  }, [encounters, search, esiFilter, zoneFilter]);

  const searchSuggestions = useMemo<SearchSuggestion[]>(
    () =>
      encounters.slice(0, 20).map((e) => ({
        id: e.id,
        label: e.patientName,
        sub: `${e.hospitalNumber} · ${e.bayCode || 'Waiting Room'} · ${e.chiefComplaint.slice(0, 40)}`,
        category: `ESI ${e.esiLevel}`,
        icon: Activity,
        onClick: () => {
          setSearch(e.patientName);
          setSelectedId(e.id);
        },
      })),
    [encounters]
  );

  const pendingAlerts = stagingAlerts.filter((a) => a.status === 'inbound' || a.status === 'at_bay');
  const atBayAlert = stagingAlerts.find((a) => a.status === 'at_bay') || stagingAlerts.find((a) => a.status === 'inbound');

  /* ------------------------------------------------------------------
   * Handlers
   * ------------------------------------------------------------------ */
  const handleQuickRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const created = quickRegisterEdArrival({
      facilityId,
      actor: actorName,
      isTraumaAlias: quickRegForm.isTraumaAlias,
      patientName: quickRegForm.isTraumaAlias ? undefined : quickRegForm.patientName,
      age: Number(quickRegForm.age) || 35,
      sex: quickRegForm.sex,
      isPregnant: quickRegForm.isPregnant,
      chiefComplaint: quickRegForm.chiefComplaint,
      snomedCode: quickRegForm.snomedCode,
      arrivalMode: quickRegForm.arrivalMode,
      initialVitals: {
        bpSystolic: quickRegForm.bpSystolic ? Number(quickRegForm.bpSystolic) : undefined,
        bpDiastolic: quickRegForm.bpDiastolic ? Number(quickRegForm.bpDiastolic) : undefined,
        pulse: quickRegForm.pulse ? Number(quickRegForm.pulse) : undefined,
        spo2: quickRegForm.spo2 ? Number(quickRegForm.spo2) : undefined,
        tempC: quickRegForm.tempC ? Number(quickRegForm.tempC) : undefined,
        respRate: quickRegForm.respRate ? Number(quickRegForm.respRate) : undefined,
      },
    });
    setSelectedId(created.id);
    setShowQuickRegModal(false);
    setWristbandEncounter(created);
    reload();
    flash(
      `${created.isTraumaAlias ? '🚨 Trauma Alias' : '✅ ED Arrival'} registered: ${created.patientName} · Wristband ${created.barcodeWristbandId} · AI ESI ${created.esiLevel}`,
      created.esiLevel <= 2 ? 'crit' : 'ok'
    );
  };

  const handleInstantTraumaAlias = () => {
    const created = quickRegisterEdArrival({
      facilityId,
      actor: actorName,
      isTraumaAlias: true,
      sex: 'Male',
      age: 35,
      snomedCode: '417746004',
      chiefComplaint: 'Unconscious Polytrauma / Resuscitation Arrival',
      arrivalMode: 'ambulance',
      redFlags: ['Unconscious', 'Polytrauma', 'Immediate Resuscitation'],
      initialVitals: {
        bpSystolic: 84,
        bpDiastolic: 52,
        pulse: 132,
        spo2: 88,
        respRate: 28,
        tempC: 36.2,
        avpu: 'Pain',
      },
    });
    setSelectedId(created.id);
    setWristbandEncounter(created);
    reload();
    flash(
      `🚨 Instant Trauma Alias ${created.patientName} created (${created.barcodeWristbandId}) — Labs & Orders unlocked immediately.`,
      'crit'
    );
  };

  const handleIngestEpcr = (alert: EpcrPreArrivalAlert) => {
    const enc = ingestEpcrToEdTrackBoard(facilityId, alert, actorName);
    setSelectedId(enc.id);
    reload();
    flash(`⚡ 1-Click HL7/FHIR ePCR Ingested: ${enc.patientName} (ESI ${enc.esiLevel}) active on Track Board.`);
  };

  const handleSaveTriage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEncounter) return;
    const updated = recordEdTriage(facilityId, selectedEncounter.id, {
      vitals: {
        bpSystolic: triageDraft.bpSystolic ? Number(triageDraft.bpSystolic) : undefined,
        bpDiastolic: triageDraft.bpDiastolic ? Number(triageDraft.bpDiastolic) : undefined,
        pulse: triageDraft.pulse ? Number(triageDraft.pulse) : undefined,
        respRate: triageDraft.respRate ? Number(triageDraft.respRate) : undefined,
        tempC: triageDraft.tempC ? Number(triageDraft.tempC) : undefined,
        spo2: triageDraft.spo2 ? Number(triageDraft.spo2) : undefined,
        painScore: Number(triageDraft.painScore) || 0,
        glucoseMgDl: triageDraft.glucoseMgDl ? Number(triageDraft.glucoseMgDl) : undefined,
        avpu: triageDraft.avpu,
        supplementalO2: triageDraft.supplementalO2,
      },
      actor: actorName,
      notes: triageDraft.notes,
    });
    if (updated) {
      reload();
      flash(
        `✅ Triage ${selectedEncounter.vitalsRecordId ? 'updated' : 'saved'} for ${updated.patientName} · AI ESI ${updated.esiLevel} · NEWS2 ${updated.news2Score}`
      );
    }
  };

  const handleRoomIntoBay = (encounterId: string, bayId: string) => {
    const res = assignEdBed({ facilityId, encounterId, bayId, actor: actorName });
    if (!res.ok) {
      flash(res.error || 'Could not assign bay.', 'warn');
      return;
    }
    reload();
    flash(`🛏️ ${res.encounter?.patientName} roomed in ${res.bay?.bayCode} (${res.bay?.zone}).`);
  };

  const handleAssignMe = (enc: EdEncounter) => {
    assignEdProvider({
      facilityId,
      encounterId: enc.id,
      providerId: actorBadge,
      providerName: actorName.startsWith('Dr.') ? actorName : `Dr. ${actorName}`,
      model: 'pull',
      actor: actorName,
    });
    reload();
    flash(`🩺 You signed up for ${enc.patientName} (${enc.bayCode || 'Waiting Room'}). Door-to-Doc timestamp locked.`);
  };

  const handleAiAutoAssign = (enc: EdEncounter) => {
    const res = autoAssignEdProvider(facilityId, enc.id, actorName);
    if (res.chosen) {
      reload();
      flash(
        `⚡ AI Load-Balanced Assignment: ${enc.patientName} → ${res.chosen.name} (lowest acuity load: ${res.chosen.acuityLoadScore}).`
      );
    }
  };

  const handleSuperAiAutopilot = (enc: EdEncounter) => {
    const res = executeEdSuperAiAutopilot({ facilityId, encounterId: enc.id, actor: actorName });
    reload();
    if (res.actionsTaken.length > 0) {
      flash(`🤖 Super AI Autopilot (${enc.patientName}): ${res.actionsTaken.join(' · ')}`, 'ok');
    } else {
      flash(`🤖 Super AI verified ${enc.patientName} — already triaged, roomed, assigned, and bundled.`);
    }
  };

  const handleLaunchOrderSet = (enc: EdEncounter, orderSetId: string) => {
    const res = launchEdOrderSet({
      facilityId,
      encounterId: enc.id,
      orderSetId,
      actor: actorName,
      actorBadge,
    });
    if (res.ok) {
      reload();
      flash(
        `⚡ ${res.orderSetTitle}: ${res.ordersCreated} orders dispatched to Lab/Rad/Pharm + ${res.tasksCreated} nursing tasks queued.`
      );
    }
  };

  const handleMergeAlias = () => {
    if (!selectedEncounter || !mergeTargetPatientId) return;
    const res = mergeTraumaAliasEncounter({
      facilityId,
      encounterId: selectedEncounter.id,
      targetPatientId: mergeTargetPatientId,
      actor: actorName,
    });
    if (!res.ok) {
      flash(res.error || 'Merge failed.', 'warn');
      return;
    }
    setMergeTargetPatientId('');
    reload();
    flash(
      `✅ MRN Merge Complete → ${res.encounter?.patientName} (${res.encounter?.hospitalNumber}). Reconciled ${res.relinkedOrders} orders, ${res.relinkedVitals} vitals, ${res.relinkedTasks} tasks with zero data loss.`
    );
  };

  const handleDischarge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEncounter) return;
    const res = dischargeEdEncounter({
      facilityId,
      encounterId: selectedEncounter.id,
      icd10Code: dischargeForm.icd10Code,
      diagnosisText: dischargeForm.diagnosisText,
      medRecSigned: dischargeForm.medRecSigned,
      instructions: dischargeForm.instructions,
      followUpClinic: dischargeForm.followUpClinic,
      followUpDays: Number(dischargeForm.followUpDays) || 7,
      overrideOpenOrdersReason: dischargeForm.overrideOpenOrdersReason,
      actor: actorName,
    });
    if (!res.ok) {
      flash(`Discharge blocked: ${(res.blockers || []).join(' · ')}`, 'warn');
      return;
    }
    reload();
    flash(
      `✅ ${selectedEncounter.patientName} discharged (${dischargeForm.icd10Code}). ${selectedEncounter.bayCode || 'Bay'} flipped to DIRTY for housekeeping.`
    );
  };

  const handleAdmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEncounter) return;
    const res = placeEdAdmitOrder({
      facilityId,
      encounterId: selectedEncounter.id,
      targetWard: admitForm.targetWard,
      admittingDiagnosis: admitForm.admittingDiagnosis,
      icd10Code: admitForm.icd10Code,
      isolationRequired: admitForm.isolationRequired,
      actor: actorName,
    });
    if (!res.ok) {
      flash(res.error || 'Could not place admit order.', 'warn');
      return;
    }
    reload();
    flash(
      `🛏️ HL7 ${res.bedRequest?.hl7AdtMessageId} sent to Bed Management (${admitForm.targetWard}). ${selectedEncounter.patientName} now in BOARDING sub-state.`
    );
  };

  const handleCompleteWardTransfer = (bedRequestId: string, wardBedId?: string) => {
    const res = completeInpatientBedTransfer({
      facilityId,
      bedRequestId,
      wardBedId,
      actor: actorName,
    });
    if (!res.ok) {
      flash(res.error || 'Transfer failed.', 'warn');
      return;
    }
    reload();
    flash(
      `✅ Transfer Complete: ${res.encounter?.patientName} admitted to ${res.wardBed?.ward} ${res.wardBed?.bedNo}. ED Bay marked DIRTY.`
    );
  };

  const dischargeGate = useMemo(() => {
    if (!selectedEncounter) return null;
    return evaluateDischargeReadiness(facilityId, selectedEncounter, dischargeForm);
  }, [facilityId, selectedEncounter, dischargeForm, allOrders, allKardex]);

  const waitingRoomPatients = useMemo(
    () => encounters.filter((e) => e.zone === 'WAITING_ROOM'),
    [encounters]
  );

  const pendingBedRequests = useMemo(
    () => bedRequests.filter((r) => r.status === 'PENDING_BED' || r.status === 'BED_ASSIGNED'),
    [bedRequests]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}>
      {/* Live Toast */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            top: 22,
            right: 22,
            zIndex: 99999,
            background: '#0F172A',
            color: '#F8FAFC',
            border: `1.5px solid ${toast.tone === 'crit' ? '#EF4444' : toast.tone === 'warn' ? '#F59E0B' : '#10B981'}`,
            borderRadius: 14,
            padding: '13px 18px',
            maxWidth: 540,
            boxShadow: '0 16px 36px rgba(0,0,0,0.4)',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            fontSize: '0.84rem',
            fontWeight: 600,
            lineHeight: 1.4,
          }}
        >
          <Sparkles size={18} color={toast.tone === 'crit' ? '#F87171' : toast.tone === 'warn' ? '#FBBF24' : '#34D399'} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{toast.text}</span>
        </div>
      )}

      {/* ── HEADER COMMAND BAR ──────────────────────────────────────────────────────── */}
      <div
        style={{
          background: 'linear-gradient(135deg, #0B1220 0%, #172554 100%)',
          color: '#FFFFFF',
          borderRadius: 18,
          padding: '18px 22px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 14,
          boxShadow: '0 14px 32px rgba(15, 23, 42, 0.16)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 14,
              background: 'linear-gradient(135deg, #EF4444 0%, #F97316 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 6px 18px rgba(239, 68, 68, 0.45)',
            }}
          >
            <Flame size={24} color="#FFFFFF" />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.02em' }}>
                ED Track Board &amp; Super AI Command
              </span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: 'rgba(16,185,129,0.2)',
                  color: '#6EE7B7',
                  border: '1px solid rgba(16,185,129,0.45)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10B981' }} />
                REALTIME · FHIR / HL7 / LOINC / SNOMED
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#94A3B8', marginTop: 3 }}>
              {facilityId} · Live Encounter State Machine · Drag-and-Drop Zone Routing · Autonomous Sepsis/STEMI/Stroke BPAs
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              setQuickRegForm((p) => ({ ...p, isTraumaAlias: false, patientName: '' }));
              setShowQuickRegModal(true);
            }}
            style={{
              padding: '9px 14px',
              borderRadius: 10,
              border: 'none',
              background: '#2563EB',
              color: '#FFFFFF',
              fontSize: 12,
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <UserPlus size={15} /> Quick Arrival
          </button>

          <button
            type="button"
            onClick={handleInstantTraumaAlias}
            style={{
              padding: '9px 14px',
              borderRadius: 10,
              border: '1px solid rgba(248,113,113,0.6)',
              background: '#DC2626',
              color: '#FFFFFF',
              fontSize: 12,
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              boxShadow: '0 4px 14px rgba(220,38,38,0.4)',
            }}
          >
            <ShieldAlert size={15} /> 🚨 Trauma Alias (John/Jane Doe)
          </button>

          <button
            type="button"
            onClick={() => {
              const al = simulateInboundAlert(Math.random() > 0.5 ? 'acute_stemi' : 'mvc_polytrauma');
              flash(`📡 Inbound EMS Pre-Alert: ${al.patient.fullName} (${al.emsUnit}, ETA ${al.etaMinutes}m)`, 'warn');
            }}
            style={{
              padding: '9px 12px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#E2E8F0',
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Radio size={14} /> + EMS ePCR Alert
          </button>

          <button
            type="button"
            onClick={reload}
            style={{
              padding: '9px 10px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#FFFFFF',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
            }}
            title="Force Sync Track Board"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* ── LIVE CMS & HOSPITAL ED QUALITY KPI STRIP ────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {[
          { label: 'Active ED Census', value: `${metrics.activeTotal}`, sub: `${metrics.waitingRoomCount} Waiting · ${metrics.roomedCount} Roomed`, color: '#2563EB' },
          { label: 'ESI 1 & 2 Critical', value: `${metrics.esi1Count + metrics.esi2Count}`, sub: `${metrics.esi1Count} Resus · ${metrics.esi2Count} Emergent`, color: '#DC2626' },
          { label: 'Door-to-Doc KPI', value: `${metrics.avgDoorToDocMin}m`, sub: `Door-to-Triage: ${metrics.avgDoorToTriageMin}m`, color: metrics.avgDoorToDocMin > 20 ? '#EA580C' : '#059669' },
          { label: 'Avg ED LOS', value: `${metrics.avgEdLosMin}m`, sub: `LWBS: ${metrics.lwbsCount} (${metrics.lwbsRatePct}%)`, color: '#0F172A' },
          { label: 'ED Bays Status', value: `${metrics.occupiedBayCount}/${bays.length}`, sub: `${metrics.availableBayCount} Open · ${metrics.dirtyBayCount} Dirty`, color: metrics.dirtyBayCount > 0 ? '#D97706' : '#0D9488' },
          { label: 'Inpatient Boarding', value: `${metrics.boardingCount}`, sub: `Avg Board: ${metrics.avgBoardingMin}m`, color: metrics.boardingCount > 0 ? '#BE185D' : '#64748B' },
          { label: 'Active AI BPAs', value: `${metrics.activeCriticalBpaCount}`, sub: `${pendingAlerts.length} Inbound EMS`, color: metrics.activeCriticalBpaCount > 0 ? '#DC2626' : '#10B981' },
        ].map((k) => (
          <div
            key={k.label}
            style={{
              background: '#FFFFFF',
              borderRadius: 12,
              border: '1px solid #E2E8F0',
              borderTop: `3px solid ${k.color}`,
              padding: '10px 12px',
            }}
          >
            <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>{k.label}</div>
            <div style={{ fontSize: 22, fontWeight: 900, color: k.color, lineHeight: 1.2, margin: '3px 0' }}>{k.value}</div>
            <div style={{ fontSize: 11, color: '#475569', fontWeight: 600 }}>{k.sub}</div>
          </div>
        ))}
      </div>

      {/* ── AMBULANCE HL7/FHIR ePCR PRE-ARRIVAL GATEKEEPER BANNER ──────────────────── */}
      {atBayAlert && (
        <div
          style={{
            background: 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)',
            border: '2px solid #F59E0B',
            borderRadius: 14,
            padding: '14px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 280 }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: '#F59E0B', color: '#FFF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Radio size={20} />
            </div>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: '#0F172A' }}>
                Inbound EMS ePCR ({atBayAlert.protocol}): {atBayAlert.patient.fullName} — {atBayAlert.incidentType}
                {atBayAlert.ekgTelemetry.stElevation ? ' · 🚨 STEMI' : ''}
              </div>
              <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                {atBayAlert.emsUnit} · BP {atBayAlert.vitals.bp} · HR {atBayAlert.vitals.pulse} · SpO2 {atBayAlert.vitals.spo2}% · RR {atBayAlert.vitals.rr}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {atBayAlert.status === 'inbound' && (
              <button
                type="button"
                onClick={() => markAtBay(atBayAlert.id)}
                style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #D97706', background: '#FFF', color: '#B45309', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
              >
                Mark At Bay
              </button>
            )}
            <button
              type="button"
              onClick={() => handleIngestEpcr(atBayAlert)}
              style={{
                padding: '8px 16px',
                borderRadius: 8,
                border: 'none',
                background: '#059669',
                color: '#FFF',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <CheckCircle2 size={15} /> 1-Click Ingest to Track Board
            </button>
          </div>
        </div>
      )}

      {/* ── VIEW SWITCHER TABS ──────────────────────────────────────────────────────── */}
      <div
        style={{
          background: '#FFFFFF',
          borderRadius: 14,
          border: '1px solid #E2E8F0',
          padding: '8px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[
            { key: 'trackboard', label: `Live ED Track Board (${encounters.length})`, icon: Activity },
            { key: 'map', label: `Drag-and-Drop Zone Map (${metrics.availableBayCount} Open · ${metrics.dirtyBayCount} Dirty)`, icon: BedDouble },
            { key: 'boarding', label: `Inpatient Boarding Queue (${pendingBedRequests.length})`, icon: Building2 },
            { key: 'providers', label: `Provider Workload & AI Balancer (${providerLoads.length})`, icon: Stethoscope },
          ].map((t) => {
            const Icon = t.icon;
            const active = viewTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setViewTab(t.key as any)}
                style={{
                  padding: '8px 14px',
                  borderRadius: 10,
                  border: 'none',
                  background: active ? '#0F172A' : '#F8FAFC',
                  color: active ? '#FFFFFF' : '#334155',
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Icon size={14} /> {t.label}
              </button>
            );
          })}
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#475569', cursor: 'pointer' }}>
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
          Show Discharged / Admitted / LWBS ({allEncounters.length - allEncounters.filter((e) => !['DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'].includes(e.state)).length})
        </label>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════════════
          VIEW 1: LIVE ED TRACK BOARD + ENCOUNTER CLINICAL COMMAND DRAWER
         ══════════════════════════════════════════════════════════════════════════════ */}
      {viewTab === 'trackboard' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(380px, 1.15fr) minmax(420px, 1fr)', gap: 16, alignItems: 'start' }}>
          {/* LEFT: TRACK BOARD QUEUE */}
          <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <InteractiveSearchBar
                  value={search}
                  onChange={setSearch}
                  onClear={() => setSearch('')}
                  placeholder="Search patient, MRN, bay, wristband..."
                  suggestions={searchSuggestions}
                  size="sm"
                />
              </div>
              <select
                value={zoneFilter}
                onChange={(e) => setZoneFilter(e.target.value as EdZone | 'ALL')}
                style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 12, fontWeight: 700 }}
              >
                <option value="ALL">All Zones</option>
                <option value="WAITING_ROOM">Waiting Room</option>
                <option value="RESUS">Resuscitation</option>
                <option value="ACUTE">Acute Care</option>
                <option value="FAST_TRACK">Fast-Track</option>
                <option value="OBSERVATION">Observation</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {(['ALL', 1, 2, 3, 4, 5] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setEsiFilter(lvl)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    border: `1px solid ${esiFilter === lvl ? '#0F172A' : '#E2E8F0'}`,
                    background: esiFilter === lvl ? '#0F172A' : '#F8FAFC',
                    color: esiFilter === lvl ? '#FFF' : '#475569',
                    fontSize: 11,
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {lvl === 'ALL' ? 'All ESI' : `ESI ${lvl}`}
                </button>
              ))}
            </div>

            {filteredEncounters.length === 0 ? (
              <div style={{ padding: '42px 20px', textAlign: 'center', background: '#F8FAFC', borderRadius: 12, border: '1px dashed #CBD5E1' }}>
                <Flame size={32} color="#94A3B8" style={{ margin: '0 auto 8px' }} />
                <div style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>ED Track Board is Clear</div>
                <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>
                  Use <strong>Quick Arrival</strong>, <strong>Trauma Alias (John/Jane Doe)</strong>, or <strong>EMS ePCR Alert</strong> above to initiate an active ED encounter.
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredEncounters.map((enc) => {
                  const esi = ESI_META[enc.esiLevel] || ESI_META[3];
                  const st = STATE_BADGE[enc.state];
                  const ptOrders = allOrders.filter((o) => o.patientId === enc.patientId);
                  const pendingLab = ptOrders.filter((o) => o.type === 'lab' && o.status !== 'resulted' && o.status !== 'cancelled').length;
                  const pendingRad = ptOrders.filter((o) => o.type === 'imaging' && o.status !== 'resulted' && o.status !== 'cancelled').length;
                  const pendingTasks = allKardex.filter((k) => k.patientId === enc.patientId && k.status === 'pending').length;
                  const ai = runEdSuperAiEngine(facilityId, enc, ptOrders);
                  const losMin = edElapsedMins(enc.timestamps.doorTime);
                  const losColor = losMin >= ai.losThresholdMin ? '#DC2626' : losMin >= ai.losThresholdMin * 0.7 ? '#D97706' : '#475569';
                  const isSelected = selectedEncounter?.id === enc.id;
                  const isClosed = ['DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'].includes(enc.state);

                  return (
                    <div
                      key={enc.id}
                      draggable={!isClosed}
                      onDragStart={() => setDraggingEncounterId(enc.id)}
                      onDragEnd={() => {
                        setDraggingEncounterId(null);
                        setDragOverBayId(null);
                      }}
                      onClick={() => setSelectedId(enc.id)}
                      style={{
                        borderRadius: 14,
                        border: isSelected ? `2px solid ${esi.color}` : `1px solid ${ai.activeBpas.length > 0 ? '#FCA5A5' : '#E2E8F0'}`,
                        borderLeft: `5px solid ${esi.color}`,
                        background: isSelected ? esi.bg : '#FFFFFF',
                        padding: '12px 14px',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 10.5, fontWeight: 900, padding: '2px 7px', borderRadius: 6, background: esi.color, color: '#FFF' }}>
                            {esi.short}
                          </span>
                          <span style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>{enc.patientName}</span>
                          <span style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>
                            ({enc.age}y {enc.sex[0]}) · {enc.hospitalNumber}
                          </span>
                          {enc.isTraumaAlias && (
                            <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 6px', borderRadius: 5, background: '#DC2626', color: '#FFF' }}>
                              TRAUMA ALIAS
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 6, background: st.bg, color: st.color }}>
                            {st.label}
                          </span>
                          <span style={{ fontSize: 11, fontWeight: 800, color: losColor, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Clock size={12} /> {losMin}m
                          </span>
                        </div>
                      </div>

                      <div style={{ fontSize: 12, color: '#334155', margin: '6px 0', fontWeight: 600 }}>
                        {enc.chiefComplaint}
                      </div>

                      {/* Real-time Dynamic Indicators Row */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                          <span style={{ background: enc.bayCode ? '#EFF6FF' : '#FEF3C7', color: enc.bayCode ? '#1D4ED8' : '#B45309', padding: '2px 7px', borderRadius: 6, fontWeight: 800 }}>
                            {enc.bayCode ? `🛏️ ${enc.bayCode}` : '⏳ Waiting Room'}
                          </span>
                          <span style={{ background: '#F1F5F9', color: '#334155', padding: '2px 7px', borderRadius: 6, fontWeight: 700 }}>
                            NEWS2: {ai.news2Score}
                          </span>
                          {pendingLab > 0 && (
                            <span style={{ background: '#EDE9FE', color: '#6D28D9', padding: '2px 7px', borderRadius: 6, fontWeight: 700 }}>
                              🧪 {pendingLab} Lab
                            </span>
                          )}
                          {pendingRad > 0 && (
                            <span style={{ background: '#E0F2FE', color: '#0369A1', padding: '2px 7px', borderRadius: 6, fontWeight: 700 }}>
                              ☢️ {pendingRad} Rad
                            </span>
                          )}
                          {pendingTasks > 0 && (
                            <span style={{ background: '#FEF3C7', color: '#B45309', padding: '2px 7px', borderRadius: 6, fontWeight: 700 }}>
                              💊 {pendingTasks} Task
                            </span>
                          )}
                          {ai.activeBpas.length > 0 && (
                            <span style={{ background: '#FEE2E2', color: '#DC2626', padding: '2px 7px', borderRadius: 6, fontWeight: 800 }}>
                              🚨 {ai.activeBpas.length} BPA
                            </span>
                          )}
                        </div>

                        {/* Provider Pull / AI Auto-Assign / AI Autopilot Quick Buttons */}
                        {!isClosed && (
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
                            {enc.assignedProviderName ? (
                              <span style={{ fontSize: 11, fontWeight: 700, color: '#0F766E', background: '#CCFBF1', padding: '3px 8px', borderRadius: 6 }}>
                                🩺 {enc.assignedProviderName}
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleAssignMe(enc)}
                                  style={{ padding: '3px 8px', borderRadius: 6, border: '1px solid #2563EB', background: '#EFF6FF', color: '#1D4ED8', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                                >
                                  Assign Me
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAiAutoAssign(enc)}
                                  style={{ padding: '3px 8px', borderRadius: 6, border: '1px solid #7C3AED', background: '#F5F3FF', color: '#6D28D9', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                                  title="AI Acuity-Weighted Load-Balanced Assignment"
                                >
                                  AI Assign
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => handleSuperAiAutopilot(enc)}
                              style={{
                                padding: '3px 9px',
                                borderRadius: 6,
                                border: 'none',
                                background: 'linear-gradient(135deg, #7C3AED 0%, #2563EB 100%)',
                                color: '#FFFFFF',
                                fontSize: 11,
                                fontWeight: 800,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                              }}
                              title="1-Click Super AI: Score ESI + Room Best Bay + Load-Balance MD + Fire Recommended Bundle"
                            >
                              <Brain size={11} /> AI Autopilot
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT: SELECTED ENCOUNTER CLINICAL COMMAND DRAWER */}
          <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', overflow: 'hidden' }}>
            {!selectedEncounter || !selectedAi ? (
              <div style={{ padding: 48, textAlign: 'center', color: '#64748B' }}>
                <Stethoscope size={36} style={{ margin: '0 auto 10px', opacity: 0.5 }} />
                <div style={{ fontSize: 15, fontWeight: 800, color: '#0F172A' }}>Select an ED Encounter</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>Click any patient on the Track Board to manage triage, AI BPAs, order sets, BCMA tasks, and disposition.</div>
              </div>
            ) : (
              <>
                {/* Selected Patient Header */}
                <div style={{ padding: '14px 18px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, fontWeight: 900, padding: '2px 8px', borderRadius: 6, background: ESI_META[selectedEncounter.esiLevel].color, color: '#FFF' }}>
                          {ESI_META[selectedEncounter.esiLevel].label}
                        </span>
                        <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 6, background: STATE_BADGE[selectedEncounter.state].bg, color: STATE_BADGE[selectedEncounter.state].color }}>
                          {STATE_BADGE[selectedEncounter.state].label}
                        </span>
                      </div>
                      <div style={{ fontSize: 17, fontWeight: 900, color: '#0F172A', marginTop: 6 }}>
                        {selectedEncounter.patientName}
                      </div>
                      <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                        MRN: <strong>{selectedEncounter.hospitalNumber}</strong> · Wristband: <strong>{selectedEncounter.barcodeWristbandId}</strong> · {selectedEncounter.bayCode || 'Waiting Room'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => setWristbandEncounter(selectedEncounter)}
                        style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFF', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        <QrCode size={13} /> Wristband
                      </button>
                      {!['DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'].includes(selectedEncounter.state) && (
                        <button
                          type="button"
                          onClick={() => handleSuperAiAutopilot(selectedEncounter)}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: 'linear-gradient(135deg, #7C3AED 0%, #2563EB 100%)',
                            color: '#FFF',
                            fontSize: 11.5,
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          <Sparkles size={13} /> Run Super AI Autopilot
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Drawer Sub-Tabs */}
                  <div style={{ display: 'flex', gap: 4, marginTop: 12, flexWrap: 'wrap' }}>
                    {[
                      { id: 'ai_triage', label: `AI & Triage (${selectedAi.activeBpas.length} BPA)` },
                      { id: 'orders', label: `Orders (${selectedOrders.length})` },
                      { id: 'tasks', label: `BCMA Tasks (${selectedTasks.filter((t) => t.status === 'pending').length})` },
                      { id: 'disposition', label: 'Disposition (Discharge / Admit)' },
                      { id: 'timeline', label: 'FHIR Timeline' },
                    ].map((tb) => (
                      <button
                        key={tb.id}
                        type="button"
                        onClick={() => setDetailTab(tb.id as any)}
                        style={{
                          padding: '6px 11px',
                          borderRadius: 8,
                          border: 'none',
                          background: detailTab === tb.id ? '#2563EB' : '#E2E8F0',
                          color: detailTab === tb.id ? '#FFF' : '#334155',
                          fontSize: 11,
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        {tb.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Drawer Content */}
                <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14, maxHeight: '72vh', overflowY: 'auto' }}>
                  {/* ── SUB-TAB 1: AI & TRIAGE ── */}
                  {detailTab === 'ai_triage' && (
                    <>
                      {/* Super AI Recommendation Card */}
                      <div style={{ background: 'linear-gradient(135deg, #F5F3FF 0%, #EFF6FF 100%)', border: '1.5px solid #C4B5FD', borderRadius: 12, padding: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                          <span style={{ fontSize: 12, fontWeight: 900, color: '#5B21B6', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <Brain size={15} /> Super AI Clinical Copilot
                          </span>
                          <span style={{ fontSize: 10.5, fontWeight: 800, background: '#FFF', color: '#4C1D95', padding: '2px 8px', borderRadius: 999, border: '1px solid #DDD6FE' }}>
                            Predicted Dispo: {selectedAi.predictedDisposition.replace('_', ' ')} ({selectedAi.predictedDispositionConfidence}%)
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: '#1E293B', marginTop: 6, lineHeight: 1.45 }}>
                          {selectedAi.esiRationale.map((r, i) => (
                            <div key={i}>• {r}</div>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                          {!selectedEncounter.bayId && selectedAi.bestAvailableBay && (
                            <button
                              type="button"
                              onClick={() => handleRoomIntoBay(selectedEncounter.id, selectedAi.bestAvailableBay!.id)}
                              style={{ padding: '5px 10px', borderRadius: 7, border: 'none', background: '#2563EB', color: '#FFF', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                            >
                              🛏️ Room into AI Match: {selectedAi.bestAvailableBay.bayCode}
                            </button>
                          )}
                          {!selectedEncounter.assignedProviderName && selectedAi.recommendedProvider && (
                            <button
                              type="button"
                              onClick={() => handleAiAutoAssign(selectedEncounter)}
                              style={{ padding: '5px 10px', borderRadius: 7, border: 'none', background: '#7C3AED', color: '#FFF', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                            >
                              🩺 Auto-Assign {selectedAi.recommendedProvider.name}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Active Best Practice Advisories (BPAs) */}
                      {selectedAi.activeBpas.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {selectedAi.activeBpas.map((bpa) => (
                            <div
                              key={bpa.id}
                              style={{
                                background: bpa.severity === 'CRITICAL' ? '#FEF2F2' : '#FFFBEB',
                                border: `1.5px solid ${bpa.severity === 'CRITICAL' ? '#FCA5A5' : '#FCD34D'}`,
                                borderRadius: 10,
                                padding: '10px 12px',
                              }}
                            >
                              <div style={{ fontSize: 12, fontWeight: 900, color: bpa.severity === 'CRITICAL' ? '#B91C1C' : '#B45309' }}>
                                {bpa.title}
                              </div>
                              <div style={{ fontSize: 11.5, color: '#334155', marginTop: 3 }}>{bpa.rationale}</div>
                              <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                                {bpa.recommendedOrderSetId && ED_ORDER_SETS[bpa.recommendedOrderSetId] && (
                                  <button
                                    type="button"
                                    onClick={() => handleLaunchOrderSet(selectedEncounter, bpa.recommendedOrderSetId!)}
                                    style={{ padding: '5px 10px', borderRadius: 7, border: 'none', background: '#DC2626', color: '#FFF', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                                  >
                                    ⚡ Launch {ED_ORDER_SETS[bpa.recommendedOrderSetId].title}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    acknowledgeEdBpa(facilityId, selectedEncounter.id, bpa.id, actorName);
                                    reload();
                                  }}
                                  style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#FFF', color: '#475569', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                                >
                                  Acknowledge
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Trauma Alias MRN Merge Panel */}
                      {selectedEncounter.isTraumaAlias && (
                        <div style={{ background: '#FFF1F2', border: '1.5px solid #FDA4AF', borderRadius: 12, padding: 12 }}>
                          <div style={{ fontSize: 12, fontWeight: 900, color: '#9F1239', display: 'flex', alignItems: 'center', gap: 6 }}>
                            <GitMerge size={15} /> Trauma Alias Reconciliation — Merge into Verified MRN
                          </div>
                          <div style={{ fontSize: 11, color: '#881337', marginTop: 3 }}>
                            Reconciling re-links all active Lab/Rad/Pharmacy orders, Vitals, and e-MAR tasks without cancelling or losing any results.
                          </div>
                          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                            <select
                              value={mergeTargetPatientId}
                              onChange={(e) => setMergeTargetPatientId(e.target.value)}
                              style={{ flex: 1, padding: '7px 10px', borderRadius: 8, border: '1px solid #FDA4AF', fontSize: 12, fontWeight: 700 }}
                            >
                              <option value="">— Select verified permanent patient MRN —</option>
                              {allPatients
                                .filter((p) => p.id !== selectedEncounter.patientId && !p.hospitalNumber.startsWith('ED-ALIAS-'))
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.firstName} {p.lastName} ({p.hospitalNumber}) · {p.sex}
                                  </option>
                                ))}
                            </select>
                            <button
                              type="button"
                              disabled={!mergeTargetPatientId}
                              onClick={handleMergeAlias}
                              style={{
                                padding: '7px 14px',
                                borderRadius: 8,
                                border: 'none',
                                background: mergeTargetPatientId ? '#BE123C' : '#CBD5E1',
                                color: '#FFF',
                                fontSize: 12,
                                fontWeight: 800,
                                cursor: mergeTargetPatientId ? 'pointer' : 'not-allowed',
                              }}
                            >
                              Merge MRN
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Structured LOINC Vitals Form (Single-Vitals-Per-Visit Edit Guarded) */}
                      <form onSubmit={handleSaveTriage} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: 12, fontWeight: 800, color: '#0F172A' }}>
                            Structured Triage Flowsheet (LOINC-Coded)
                          </span>
                          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#0F766E' }}>
                            {selectedEncounter.vitalsRecordId ? 'Edit Mode (Single Record Per Visit)' : 'New Triage Entry'}
                          </span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>BP Sys ({LOINC_VITALS.bpSystolic.code})</label>
                            <input type="number" placeholder="120" value={triageDraft.bpSystolic} onChange={(e) => setTriageDraft({ ...triageDraft, bpSystolic: e.target.value })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700 }} />
                          </div>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>BP Dia ({LOINC_VITALS.bpDiastolic.code})</label>
                            <input type="number" placeholder="80" value={triageDraft.bpDiastolic} onChange={(e) => setTriageDraft({ ...triageDraft, bpDiastolic: e.target.value })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700 }} />
                          </div>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>HR bpm ({LOINC_VITALS.pulse.code})</label>
                            <input type="number" placeholder="88" value={triageDraft.pulse} onChange={(e) => setTriageDraft({ ...triageDraft, pulse: e.target.value })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700 }} />
                          </div>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>SpO2 % ({LOINC_VITALS.spo2.code})</label>
                            <input type="number" placeholder="98" value={triageDraft.spo2} onChange={(e) => setTriageDraft({ ...triageDraft, spo2: e.target.value })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700 }} />
                          </div>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>Temp °C ({LOINC_VITALS.tempC.code})</label>
                            <input type="number" step="0.1" placeholder="37.0" value={triageDraft.tempC} onChange={(e) => setTriageDraft({ ...triageDraft, tempC: e.target.value })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700 }} />
                          </div>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>RR /min ({LOINC_VITALS.respRate.code})</label>
                            <input type="number" placeholder="18" value={triageDraft.respRate} onChange={(e) => setTriageDraft({ ...triageDraft, respRate: e.target.value })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700 }} />
                          </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>AVPU Consciousness</label>
                            <select value={triageDraft.avpu} onChange={(e) => setTriageDraft({ ...triageDraft, avpu: e.target.value as any })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 12, fontWeight: 700 }}>
                              <option value="Alert">Alert</option>
                              <option value="Voice">Voice</option>
                              <option value="Pain">Pain</option>
                              <option value="Unresponsive">Unresponsive</option>
                            </select>
                          </div>
                          <div>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#64748B' }}>Pain Score (0–10)</label>
                            <input type="number" min={0} max={10} value={triageDraft.painScore} onChange={(e) => setTriageDraft({ ...triageDraft, painScore: e.target.value })} style={{ width: '100%', padding: '6px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 12, fontWeight: 700 }} />
                          </div>
                        </div>
                        <button
                          type="submit"
                          style={{
                            padding: '9px 14px',
                            borderRadius: 9,
                            border: 'none',
                            background: selectedEncounter.vitalsRecordId ? '#0D9488' : '#2563EB',
                            color: '#FFF',
                            fontSize: 12.5,
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          {selectedEncounter.vitalsRecordId ? 'Update LOINC Triage Vitals & Recalculate AI ESI' : 'Save Triage Vitals & Score ESI'}
                        </button>
                      </form>
                    </>
                  )}

                  {/* ── SUB-TAB 2: EVENT-DRIVEN ORDER SETS & CRITICAL LAB FEED ── */}
                  {detailTab === 'orders' && (
                    <>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 800, color: '#0F172A', marginBottom: 8 }}>
                          1-Click Evidence Order Sets (Auto-Routes to Lab, Radiology, Pharmacy &amp; Nursing Kardex)
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                          {Object.values(ED_ORDER_SETS).map((set) => {
                            const isLaunched = selectedEncounter.launchedOrderSets.includes(set.id);
                            const isAiRec = selectedAi.recommendedOrderSet?.id === set.id;
                            return (
                              <button
                                key={set.id}
                                type="button"
                                onClick={() => handleLaunchOrderSet(selectedEncounter, set.id)}
                                style={{
                                  textAlign: 'left',
                                  padding: '9px 11px',
                                  borderRadius: 10,
                                  border: isAiRec ? '2px solid #7C3AED' : '1px solid #E2E8F0',
                                  background: isLaunched ? '#F0FDF4' : isAiRec ? '#F5F3FF' : '#F8FAFC',
                                  cursor: 'pointer',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                                  <span style={{ fontSize: 11.5, fontWeight: 800, color: '#0F172A' }}>{set.title}</span>
                                  {isAiRec && <span style={{ fontSize: 9, fontWeight: 900, background: '#7C3AED', color: '#FFF', padding: '1px 5px', borderRadius: 4 }}>AI PICK</span>}
                                </div>
                                <div style={{ fontSize: 10.5, color: '#64748B', marginTop: 3 }}>
                                  {set.orders.length} Orders · {set.nursingTasks.length} Tasks {isLaunched ? '· ✓ Fired' : ''}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Real-time ORU Critical Lab Trigger */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 10, padding: '8px 12px', flexWrap: 'wrap', gap: 8 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#991B1B' }}>
                          Live LIS Critical Result Feed (ORU → Sepsis BPA):
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            postEdCriticalLabResult(
                              facilityId,
                              selectedEncounter.id,
                              'Serum Lactate STAT',
                              'CRITICAL: Serum Lactate 3.8 mmol/L (Ref < 2.0 mmol/L)',
                              actorName
                            );
                            reload();
                            flash(`🧪 Critical Lab Result posted (Lactate 3.8 mmol/L) — Sepsis BPA fired immediately!`, 'crit');
                          }}
                          style={{ padding: '5px 10px', borderRadius: 7, border: 'none', background: '#DC2626', color: '#FFF', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                        >
                          Post Critical Lactate (3.8)
                        </button>
                      </div>

                      {/* Active Orders on Clinical Event Bus */}
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 800, color: '#0F172A', marginBottom: 6 }}>
                          Active Orders on Clinical Bus ({selectedOrders.length})
                        </div>
                        {selectedOrders.length === 0 ? (
                          <div style={{ fontSize: 12, color: '#64748B', padding: 14, background: '#F8FAFC', borderRadius: 8 }}>
                            No orders placed yet. Click an Order Set above to dispatch STAT diagnostics &amp; medications.
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {selectedOrders.map((o) => (
                              <div key={o.id} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <div>
                                  <div style={{ fontSize: 12, fontWeight: 700, color: '#0F172A' }}>
                                    <span style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', background: '#EFF6FF', color: '#1D4ED8', padding: '1px 5px', borderRadius: 4, marginRight: 6 }}>{o.type}</span>
                                    {o.name}
                                  </div>
                                  {o.resultSummary && (
                                    <div style={{ fontSize: 11, fontWeight: 700, color: '#DC2626', marginTop: 2 }}>{o.resultSummary}</div>
                                  )}
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', padding: '2px 7px', borderRadius: 6, background: o.status === 'resulted' ? '#DCFCE7' : o.status === 'cancelled' ? '#F1F5F9' : '#FEF3C7', color: o.status === 'resulted' ? '#15803D' : o.status === 'cancelled' ? '#64748B' : '#B45309' }}>
                                    {o.status}
                                  </span>
                                  {o.status !== 'resulted' && o.status !== 'cancelled' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        updateOrderStatus(o.id, 'resulted', { resultSummary: 'Completed / Reviewed by ED Team', resultedBy: actorName });
                                        reload();
                                      }}
                                      style={{ padding: '3px 7px', borderRadius: 5, border: '1px solid #10B981', background: '#ECFDF5', color: '#047857', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}
                                    >
                                      Result
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* ── SUB-TAB 3: BEDSIDE TASKS & BARCODE VERIFICATION (BCMA) ── */}
                  {detailTab === 'tasks' && (
                    <>
                      <div style={{ background: '#F0FDFA', border: '1px solid #5EEAD4', borderRadius: 10, padding: '10px 12px' }}>
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: '#0F766E', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <Scan size={14} /> Barcode Wristband Verification (BCMA)
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            type="text"
                            value={barcodeInput}
                            onChange={(e) => setBarcodeInput(e.target.value)}
                            placeholder={`Scan wristband (${selectedEncounter.barcodeWristbandId})`}
                            style={{ flex: 1, padding: '7px 10px', borderRadius: 7, border: '1px solid #5EEAD4', fontSize: 12, fontWeight: 700 }}
                          />
                          <button
                            type="button"
                            onClick={() => setBarcodeInput(selectedEncounter.barcodeWristbandId)}
                            style={{ padding: '7px 10px', borderRadius: 7, border: 'none', background: '#0D9488', color: '#FFF', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                          >
                            Simulate Scan
                          </button>
                        </div>
                      </div>

                      {selectedTasks.length === 0 ? (
                        <div style={{ fontSize: 12, color: '#64748B', padding: 16, background: '#F8FAFC', borderRadius: 8 }}>
                          No bedside nursing tasks queued yet. Launch an Order Set to generate IV/med/repeat-vital tasks.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {selectedTasks.map((t) => (
                            <div key={t.id} style={{ border: '1px solid #E2E8F0', borderRadius: 9, padding: '9px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <div>
                                <div style={{ fontSize: 12, fontWeight: 700, color: '#0F172A' }}>{t.careActivity}</div>
                                <div style={{ fontSize: 10.5, color: '#64748B' }}>
                                  {t.route} · {t.frequency} {t.dose ? `· ${t.dose}` : ''}
                                </div>
                              </div>
                              {t.status === 'completed' ? (
                                <span style={{ fontSize: 11, fontWeight: 800, color: '#059669' }}>✓ Verified</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const code = barcodeInput.trim() || selectedEncounter.barcodeWristbandId;
                                    const res = scanBarcodeVerifyEdTask({
                                      facilityId,
                                      encounterId: selectedEncounter.id,
                                      scannedBarcode: code,
                                      taskId: t.id,
                                      actor: actorName,
                                    });
                                    if (!res.ok) {
                                      flash(res.error || 'Barcode verification failed.', 'warn');
                                      return;
                                    }
                                    reload();
                                    flash(`✓ BCMA Verified (${code}): ${t.careActivity}`);
                                  }}
                                  style={{ padding: '5px 10px', borderRadius: 7, border: 'none', background: '#059669', color: '#FFF', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                                >
                                  Scan &amp; Sign
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {/* ── SUB-TAB 4: DISPOSITION (DISCHARGE GATES & ADMIT ORDER BOARDING) ── */}
                  {detailTab === 'disposition' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {/* Discharge Panel with Completion Gates */}
                      <form onSubmit={handleDischarge} style={{ border: '1.5px solid #BBF7D0', background: '#F0FDF4', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 900, color: '#166534', display: 'flex', alignItems: 'center', gap: 6 }}>
                          <FileCheck2 size={15} /> Discharge Disposition (Completion Gates Enforced)
                        </div>
                        {dischargeGate && !dischargeGate.canDischarge && (
                          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '8px 10px', fontSize: 11, color: '#991B1B' }}>
                            <strong>Gates Pending:</strong>
                            {dischargeGate.blockers.map((b, i) => (
                              <div key={i}>• {b}</div>
                            ))}
                          </div>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 8 }}>
                          <input
                            type="text"
                            required
                            placeholder="ICD-10"
                            value={dischargeForm.icd10Code}
                            onChange={(e) => setDischargeForm({ ...dischargeForm, icd10Code: e.target.value })}
                            style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #86EFAC', fontSize: 12, fontWeight: 800 }}
                          />
                          <input
                            type="text"
                            required
                            placeholder="Coded Discharge Diagnosis"
                            value={dischargeForm.diagnosisText}
                            onChange={(e) => setDischargeForm({ ...dischargeForm, diagnosisText: e.target.value })}
                            style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #86EFAC', fontSize: 12 }}
                          />
                        </div>
                        <textarea
                          rows={2}
                          value={dischargeForm.instructions}
                          onChange={(e) => setDischargeForm({ ...dischargeForm, instructions: e.target.value })}
                          placeholder="Patient discharge instructions & return precautions"
                          style={{ width: '100%', padding: '7px 8px', borderRadius: 7, border: '1px solid #86EFAC', fontSize: 11.5 }}
                        />
                        {dischargeGate && dischargeGate.openOrders.length > 0 && (
                          <input
                            type="text"
                            value={dischargeForm.overrideOpenOrdersReason}
                            onChange={(e) => setDischargeForm({ ...dischargeForm, overrideOpenOrdersReason: e.target.value })}
                            placeholder="Optional: Physician override reason if discharging with pending orders"
                            style={{ width: '100%', padding: '7px 8px', borderRadius: 7, border: '1px solid #FDBA74', fontSize: 11.5, background: '#FFFBEB' }}
                          />
                        )}
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700, color: '#166534', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={dischargeForm.medRecSigned}
                            onChange={(e) => setDischargeForm({ ...dischargeForm, medRecSigned: e.target.checked })}
                          />
                          Medication Reconciliation &amp; e-Rx Signed ({actorName})
                        </label>
                        <button
                          type="submit"
                          style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#15803D', color: '#FFF', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}
                        >
                          Sign Discharge &amp; Flip Bay to DIRTY
                        </button>
                      </form>

                      {/* Inpatient Admit Order -> HL7 ADT-A01 Boarding */}
                      <form onSubmit={handleAdmitOrder} style={{ border: '1.5px solid #DDD6FE', background: '#F5F3FF', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 900, color: '#5B21B6', display: 'flex', alignItems: 'center', gap: 6 }}>
                          <Building2 size={15} /> Place Inpatient Admit Order (HL7 ADT-A01 → BOARDING)
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8 }}>
                          <select
                            value={admitForm.targetWard}
                            onChange={(e) => setAdmitForm({ ...admitForm, targetWard: e.target.value })}
                            style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #C4B5FD', fontSize: 12, fontWeight: 700 }}
                          >
                            {inpatientWards.map((w) => (
                              <option key={w} value={w}>
                                {w} ({availableBeds(facilityId, w).length} avail)
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={admitForm.icd10Code}
                            onChange={(e) => setAdmitForm({ ...admitForm, icd10Code: e.target.value })}
                            placeholder="ICD-10"
                            style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #C4B5FD', fontSize: 12, fontWeight: 800 }}
                          />
                        </div>
                        <input
                          type="text"
                          value={admitForm.admittingDiagnosis}
                          onChange={(e) => setAdmitForm({ ...admitForm, admittingDiagnosis: e.target.value })}
                          placeholder="Admitting Diagnosis"
                          style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #C4B5FD', fontSize: 12 }}
                        />
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700, color: '#5B21B6', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={admitForm.isolationRequired}
                            onChange={(e) => setAdmitForm({ ...admitForm, isolationRequired: e.target.checked })}
                          />
                          Isolation / Negative-Pressure Precaution Required
                        </label>
                        <button
                          type="submit"
                          style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#6D28D9', color: '#FFF', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}
                        >
                          Transmit ADT Admit Order &amp; Enter Boarding
                        </button>
                      </form>

                      {!['DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'].includes(selectedEncounter.state) && (
                        <button
                          type="button"
                          onClick={() => {
                            markEdLwbs(facilityId, selectedEncounter.id, actorName);
                            reload();
                            flash(`Marked ${selectedEncounter.patientName} as LWBS (Left Without Being Seen).`, 'warn');
                          }}
                          style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid #FCA5A5', background: '#FFF', color: '#B91C1C', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                        >
                          Record Left Without Being Seen (LWBS)
                        </button>
                      )}
                    </div>
                  )}

                  {/* ── SUB-TAB 5: IMMUTABLE FHIR ENCOUNTER TIMELINE ── */}
                  {detailTab === 'timeline' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', background: '#F8FAFC', padding: 10, borderRadius: 8, border: '1px solid #E2E8F0' }}>
                        FHIR Resource: <code>{selectedEncounter.fhirEncounterId}</code>
                        {selectedEncounter.snomedCode ? ` · SNOMED CT: ${selectedEncounter.snomedCode}` : ''}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 11 }}>
                        {[
                          ['Door Time', selectedEncounter.timestamps.doorTime],
                          ['Triaged Time', selectedEncounter.timestamps.triagedTime],
                          ['Roomed Time', selectedEncounter.timestamps.roomedTime],
                          ['Provider Assigned', selectedEncounter.timestamps.providerAssignedTime],
                          ['First Order', selectedEncounter.timestamps.firstOrderTime],
                          ['Disposition', selectedEncounter.timestamps.dispositionTime],
                          ['Boarding Start', selectedEncounter.timestamps.boardingStartTime],
                          ['Departure', selectedEncounter.timestamps.departureTime],
                        ].map(([k, v]) => (
                          <div key={k} style={{ padding: '6px 8px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
                            <div style={{ color: '#64748B', fontWeight: 700 }}>{k}</div>
                            <div style={{ color: '#0F172A', fontWeight: 800 }}>
                              {v ? new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {selectedEncounter.stateHistory.map((h, i) => (
                          <div key={i} style={{ fontSize: 11.5, padding: '7px 10px', borderRadius: 8, borderLeft: '3px solid #2563EB', background: '#F8FAFC' }}>
                            <div style={{ fontWeight: 800, color: '#0F172A' }}>
                              {h.from ? `${h.from} → ${h.to}` : h.to} · <span style={{ color: '#64748B', fontWeight: 600 }}>{new Date(h.at).toLocaleTimeString()}</span>
                            </div>
                            <div style={{ color: '#475569' }}>{h.note} — <em>{h.actor}</em></div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════════
          VIEW 2: INTERACTIVE DRAG-AND-DROP ED ZONE & BAY TOPOLOGY MAP
         ══════════════════════════════════════════════════════════════════════════════ */}
      {viewTab === 'map' && (
        <div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: 16, alignItems: 'start' }}>
          {/* Waiting Room Dock (Draggable) */}
          <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', padding: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: '#0F172A', marginBottom: 4 }}>
              ⏳ ED Waiting Room ({waitingRoomPatients.length})
            </div>
            <div style={{ fontSize: 11, color: '#64748B', marginBottom: 12 }}>
              Drag any patient card onto an <strong>AVAILABLE</strong> ED bay to room them immediately.
            </div>
            {waitingRoomPatients.length === 0 ? (
              <div style={{ fontSize: 12, color: '#94A3B8', padding: 20, textAlign: 'center', background: '#F8FAFC', borderRadius: 10 }}>
                No patients waiting for a bay.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {waitingRoomPatients.map((p) => {
                  const esi = ESI_META[p.esiLevel];
                  return (
                    <div
                      key={p.id}
                      draggable
                      onDragStart={() => setDraggingEncounterId(p.id)}
                      onDragEnd={() => {
                        setDraggingEncounterId(null);
                        setDragOverBayId(null);
                      }}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: `1.5px solid ${esi.border}`,
                        background: esi.bg,
                        cursor: 'grab',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 10, fontWeight: 900, padding: '2px 6px', borderRadius: 4, background: esi.color, color: '#FFF' }}>
                          {esi.short}
                        </span>
                        <span style={{ fontSize: 10.5, fontWeight: 700, color: '#475569' }}>
                          AI → {p.aiRecommendedZone}
                        </span>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: '#0F172A', marginTop: 4 }}>{p.patientName}</div>
                      <div style={{ fontSize: 11, color: '#475569' }}>{p.chiefComplaint.slice(0, 50)}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4-Zone Bay Topology Grid */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {(['RESUS', 'ACUTE', 'FAST_TRACK', 'OBSERVATION'] as const).map((zoneKey) => {
              const zm = ZONE_META[zoneKey];
              const zoneBays = bays.filter((b) => b.zone === zoneKey);
              return (
                <div key={zoneKey} style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 900, color: zm.accent }}>{zm.title}</span>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#64748B' }}>
                      {zoneBays.filter((b) => b.status === 'AVAILABLE').length} / {zoneBays.length} Available
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 }}>
                    {zoneBays.map((bay) => {
                      const isOver = dragOverBayId === bay.id;
                      const statusColors = {
                        AVAILABLE: { bg: '#ECFDF5', border: '#6EE7B7', text: '#047857' },
                        OCCUPIED: { bg: '#EFF6FF', border: '#93C5FD', text: '#1D4ED8' },
                        DIRTY: { bg: '#FEF3C7', border: '#FCD34D', text: '#B45309' },
                        BLOCKED: { bg: '#F1F5F9', border: '#CBD5E1', text: '#475569' },
                      }[bay.status];

                      return (
                        <div
                          key={bay.id}
                          onDragOver={(e) => {
                            if (bay.status === 'AVAILABLE') {
                              e.preventDefault();
                              setDragOverBayId(bay.id);
                            }
                          }}
                          onDragLeave={() => setDragOverBayId(null)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOverBayId(null);
                            if (draggingEncounterId && bay.status === 'AVAILABLE') {
                              handleRoomIntoBay(draggingEncounterId, bay.id);
                            }
                          }}
                          style={{
                            borderRadius: 12,
                            border: isOver ? '2.5px dashed #2563EB' : `1.5px solid ${statusColors.border}`,
                            background: isOver ? '#DBEAFE' : statusColors.bg,
                            padding: 12,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: 13.5, fontWeight: 900, color: '#0F172A' }}>{bay.bayCode}</span>
                            <span style={{ fontSize: 10, fontWeight: 800, color: statusColors.text, background: '#FFF', padding: '2px 7px', borderRadius: 999 }}>
                              {bay.status}
                            </span>
                          </div>

                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {bay.capabilities.map((cap) => (
                              <span key={cap} style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 5px', borderRadius: 4, background: 'rgba(255,255,255,0.8)', color: '#475569' }}>
                                {cap.replace('_', ' ')}
                              </span>
                            ))}
                          </div>

                          {bay.status === 'OCCUPIED' && bay.patientName ? (
                            <div
                              onClick={() => {
                                if (bay.encounterId) {
                                  setSelectedId(bay.encounterId);
                                  setViewTab('trackboard');
                                }
                              }}
                              style={{ background: '#FFF', borderRadius: 8, padding: '6px 8px', cursor: 'pointer', marginTop: 2 }}
                            >
                              <div style={{ fontSize: 12, fontWeight: 800, color: '#0F172A' }}>{bay.patientName}</div>
                              <div style={{ fontSize: 10.5, color: '#2563EB', fontWeight: 700 }}>
                                {bay.esiLevel ? `ESI ${bay.esiLevel} · ` : ''}Open Chart →
                              </div>
                            </div>
                          ) : bay.status === 'DIRTY' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEdBayStatus(facilityId, bay.id, 'AVAILABLE', actorName);
                                reload();
                                flash(`🧹 ${bay.bayCode} cleaned & marked AVAILABLE.`);
                              }}
                              style={{ marginTop: 4, padding: '6px 8px', borderRadius: 7, border: 'none', background: '#D97706', color: '#FFF', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                            >
                              🧹 Mark Clean (Available)
                            </button>
                          ) : bay.status === 'AVAILABLE' ? (
                            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                              {waitingRoomPatients[0] && (
                                <button
                                  type="button"
                                  onClick={() => handleRoomIntoBay(waitingRoomPatients[0].id, bay.id)}
                                  style={{ flex: 1, padding: '5px 8px', borderRadius: 7, border: 'none', background: '#059669', color: '#FFF', fontSize: 10.5, fontWeight: 800, cursor: 'pointer' }}
                                >
                                  Room Next
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEdBayStatus(facilityId, bay.id, 'BLOCKED', actorName);
                                  reload();
                                }}
                                style={{ padding: '5px 7px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#FFF', color: '#64748B', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}
                                title="Block bay"
                              >
                                <Lock size={12} />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEdBayStatus(facilityId, bay.id, 'AVAILABLE', actorName);
                                reload();
                              }}
                              style={{ marginTop: 4, padding: '5px 8px', borderRadius: 7, border: '1px solid #94A3B8', background: '#FFF', color: '#334155', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                            >
                              <Unlock size={12} style={{ display: 'inline', marginRight: 4 }} /> Unblock Bay
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════════
          VIEW 3: INPATIENT BOARDING & HL7 ADT-A01 BED MANAGEMENT QUEUE
         ══════════════════════════════════════════════════════════════════════════════ */}
      {viewTab === 'boarding' && (
        <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', padding: 18 }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: '#0F172A', marginBottom: 4 }}>
            Inpatient Bed Request Queue (HL7 ADT-A01 Handoff &amp; ED Boarding)
          </div>
          <div style={{ fontSize: 12, color: '#64748B', marginBottom: 14 }}>
            Admitted ED patients stay in <strong>BOARDING</strong> until physical ward transfer completes. Completing transfer admits to Bed Board &amp; flips ED bay to <strong>DIRTY</strong>.
          </div>

          {bedRequests.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', background: '#F8FAFC', borderRadius: 12, color: '#64748B', fontSize: 13 }}>
              No inpatient admission requests in the queue. Place an Admit Order from any encounter&apos;s Disposition tab.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {bedRequests.map((req) => {
                const availInWard = availableBeds(facilityId, req.targetWard);
                const boardingMin = edElapsedMins(req.requestedAt);
                return (
                  <div
                    key={req.id}
                    style={{
                      border: '1px solid #E2E8F0',
                      borderLeft: `4px solid ${req.status === 'TRANSFERRED' ? '#10B981' : '#BE185D'}`,
                      borderRadius: 12,
                      padding: 14,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>{req.patientName}</span>
                        <span style={{ fontSize: 11, color: '#64748B', fontWeight: 700 }}>{req.hospitalNumber}</span>
                        <span style={{ fontSize: 10, fontWeight: 800, background: '#EDE9FE', color: '#6D28D9', padding: '2px 7px', borderRadius: 5 }}>
                          {req.hl7AdtMessageId}
                        </span>
                        <span style={{ fontSize: 10, fontWeight: 800, background: req.status === 'TRANSFERRED' ? '#DCFCE7' : '#FCE7F3', color: req.status === 'TRANSFERRED' ? '#15803D' : '#BE185D', padding: '2px 7px', borderRadius: 5 }}>
                          {req.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: '#334155', marginTop: 4 }}>
                        Target Ward: <strong>{req.targetWard}</strong> ({availInWard.length} beds open) · Dx: <strong>{req.icd10Code}</strong> {req.admittingDiagnosis}
                      </div>
                      <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                        Requested by {req.requestedBy} · {req.status === 'TRANSFERRED' ? `Transferred to ${req.assignedWardBedNo}` : `Boarding: ${boardingMin} mins`}
                      </div>
                    </div>

                    {req.status !== 'TRANSFERRED' && (
                      <button
                        type="button"
                        onClick={() => handleCompleteWardTransfer(req.id, availInWard[0]?.id)}
                        style={{
                          padding: '9px 16px',
                          borderRadius: 9,
                          border: 'none',
                          background: '#0F766E',
                          color: '#FFF',
                          fontSize: 12,
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <ArrowRight size={14} /> Assign Ward Bed &amp; Complete Transfer
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════════
          VIEW 4: PROVIDER WORKLOAD & AI ACUITY-WEIGHTED LOAD BALANCER
         ══════════════════════════════════════════════════════════════════════════════ */}
      {viewTab === 'providers' && (
        <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', padding: 18 }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: '#0F172A', marginBottom: 4 }}>
            ED Provider Workload &amp; AI Acuity-Weighted Load Balancer
          </div>
          <div style={{ fontSize: 12, color: '#64748B', marginBottom: 14 }}>
            AI Auto-Assign computes live acuity weights (ESI 1 = 5 pts, ESI 2 = 3 pts, ESI 3 = 2 pts, ESI 4–5 = 1 pt) to balance incoming patients automatically.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 12 }}>
            {providerLoads.map((doc, idx) => (
              <div
                key={doc.id}
                style={{
                  borderRadius: 12,
                  border: idx === 0 ? '2px solid #10B981' : '1px solid #E2E8F0',
                  background: idx === 0 ? '#ECFDF5' : '#F8FAFC',
                  padding: 14,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>{doc.name}</span>
                  {idx === 0 && (
                    <span style={{ fontSize: 10, fontWeight: 900, background: '#10B981', color: '#FFF', padding: '2px 7px', borderRadius: 999 }}>
                      NEXT IN QUEUE
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>{doc.role}</div>
                <div style={{ display: 'flex', gap: 10, marginTop: 10, fontSize: 12, fontWeight: 700 }}>
                  <span>Active: <strong>{doc.activeCount}</strong></span>
                  <span>Acuity Load: <strong style={{ color: '#2563EB' }}>{doc.acuityLoadScore} pts</strong></span>
                  <span>ESI 1–2: <strong style={{ color: '#DC2626' }}>{doc.esi1Count + doc.esi2Count}</strong></span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── MODAL: QUICK ED ARRIVAL & TRAUMA ALIAS REGISTRATION ────────────────────── */}
      {showQuickRegModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 99999, background: 'rgba(15,23,42,0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#FFF', borderRadius: 16, width: '100%', maxWidth: 560, overflow: 'hidden', boxShadow: '0 24px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ background: '#0B1220', color: '#FFF', padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 15, fontWeight: 800 }}>ED Quick Arrival Registration</div>
              <button type="button" onClick={() => setShowQuickRegModal(false)} style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleQuickRegisterSubmit} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA', fontSize: 12, fontWeight: 800, color: '#991B1B', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={quickRegForm.isTraumaAlias}
                  onChange={(e) => setQuickRegForm({ ...quickRegForm, isTraumaAlias: e.target.checked })}
                />
                Unconscious / Critical — Register as Temporary Trauma Alias (John/Jane Doe)
              </label>

              {!quickRegForm.isTraumaAlias && (
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: '#64748B', display: 'block', marginBottom: 4 }}>Patient Full Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Utibe Akpan"
                    value={quickRegForm.patientName}
                    onChange={(e) => setQuickRegForm({ ...quickRegForm, patientName: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13 }}
                  />
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: '#64748B', display: 'block', marginBottom: 4 }}>Age (yrs)</label>
                  <input type="number" value={quickRegForm.age} onChange={(e) => setQuickRegForm({ ...quickRegForm, age: e.target.value })} style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13 }} />
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: '#64748B', display: 'block', marginBottom: 4 }}>Sex</label>
                  <select value={quickRegForm.sex} onChange={(e) => setQuickRegForm({ ...quickRegForm, sex: e.target.value as any })} style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13 }}>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: '#64748B', display: 'block', marginBottom: 4 }}>Arrival Mode</label>
                  <select value={quickRegForm.arrivalMode} onChange={(e) => setQuickRegForm({ ...quickRegForm, arrivalMode: e.target.value as any })} style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13 }}>
                    <option value="walk_in">Walk-in</option>
                    <option value="ambulance">Ambulance / EMS</option>
                    <option value="police_ems">Police / Rescue</option>
                    <option value="referral">Facility Referral</option>
                  </select>
                </div>
              </div>

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#64748B', display: 'block', marginBottom: 4 }}>SNOMED CT Chief Complaint *</label>
                <select
                  value={quickRegForm.snomedCode}
                  onChange={(e) => {
                    const hit = SNOMED_CHIEF_COMPLAINTS.find((c) => c.snomedCode === e.target.value);
                    setQuickRegForm({
                      ...quickRegForm,
                      snomedCode: e.target.value,
                      chiefComplaint: hit ? hit.label : quickRegForm.chiefComplaint,
                    });
                  }}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700 }}
                >
                  {SNOMED_CHIEF_COMPLAINTS.map((c) => (
                    <option key={c.snomedCode} value={c.snomedCode}>
                      [{c.snomedCode}] {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <input type="number" placeholder="BP Sys (opt)" value={quickRegForm.bpSystolic} onChange={(e) => setQuickRegForm({ ...quickRegForm, bpSystolic: e.target.value })} style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 12 }} />
                <input type="number" placeholder="HR bpm (opt)" value={quickRegForm.pulse} onChange={(e) => setQuickRegForm({ ...quickRegForm, pulse: e.target.value })} style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 12 }} />
                <input type="number" placeholder="SpO2 % (opt)" value={quickRegForm.spo2} onChange={(e) => setQuickRegForm({ ...quickRegForm, spo2: e.target.value })} style={{ padding: '7px 8px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 12 }} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <button type="button" onClick={() => setShowQuickRegModal(false)} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFF', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Cancel</button>
                <button type="submit" style={{ padding: '8px 18px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#FFF', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>
                  Register &amp; Issue Barcode Wristband
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL: PRE-ASSIGNED BARCODE WRISTBAND ─────────────────────────────────── */}
      {wristbandEncounter && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 99999, background: 'rgba(15,23,42,0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#FFF', borderRadius: 16, width: '100%', maxWidth: 460, padding: 20, boxShadow: '0 24px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span style={{ fontSize: 15, fontWeight: 900, color: '#0F172A' }}>ED Barcode Wristband Issued</span>
              <button type="button" onClick={() => setWristbandEncounter(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}>
                <X size={18} />
              </button>
            </div>
            <div style={{ border: '2px dashed #CBD5E1', borderRadius: 12, padding: 14, background: '#F8FAFC', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 900, color: ESI_META[wristbandEncounter.esiLevel].color }}>
                  {ESI_META[wristbandEncounter.esiLevel].label}
                </div>
                <div style={{ fontSize: 16, fontWeight: 900, color: '#0F172A', marginTop: 2 }}>{wristbandEncounter.patientName}</div>
                <div style={{ fontSize: 11.5, color: '#475569' }}>MRN: <strong>{wristbandEncounter.hospitalNumber}</strong></div>
                <div style={{ fontSize: 11.5, color: '#0F766E', fontWeight: 800 }}>Barcode: {wristbandEncounter.barcodeWristbandId}</div>
              </div>
              <ScannableQrCode
                value={buildVerifyUrl({
                  k: 'triage',
                  id: wristbandEncounter.barcodeWristbandId,
                  mrn: wristbandEncounter.hospitalNumber,
                  f: facilityId,
                  sub: `ED ESI ${wristbandEncounter.esiLevel}`,
                  iss: new Date().toISOString().slice(0, 10),
                })}
                size={72}
                level="M"
                fgColor="#0F172A"
                bgColor="#FFFFFF"
                quietZone={4}
                ariaLabel={`ED Wristband ${wristbandEncounter.barcodeWristbandId}`}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" onClick={() => window.print()} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #0D9488', background: '#F0FDFA', color: '#0F766E', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                Print Wristband
              </button>
              <button type="button" onClick={() => setWristbandEncounter(null)} style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: '#0F172A', color: '#FFF', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmergencyTriageSuite;
