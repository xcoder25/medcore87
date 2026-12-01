'use client';

/**
 * NurseDeskHome — Realtime Clinical Nursing Office Desk.
 * Office desk workflow: Zero hero banner · Quick actions at top · Live telemetry KPIs · Realtime clinical tools.
 */
import React, { useEffect, useMemo, useState, useCallback } from 'react';
import type { UserSession } from '../auth/AuthScreen';
import {
  Heart, Activity, CheckCircle2, Clock, Pill,
  FileText, Search, User, ShieldCheck, AlertTriangle, Plus, X,
  BedDouble, Users, RefreshCw, Stethoscope, ChevronRight,
  TrendingUp, Send, Check, Sparkles, Brain, Eye, UserCheck, Flame, PhoneCall, Thermometer, Wind, AlertCircle, ArrowRight, Pencil
} from 'lucide-react';
import { InBasketPanel } from '../clinical-core/InBasketPanel';
import { SharedBedStrip } from '../beds/SharedBedStrip';
import { NursingTriageStation } from '../clinical-core/NursingTriageStation';
import { useFormDraft } from '../../lib/formDraftStore';
import {
  todayVisits,
  subscribeReceptionOps,
  updateVisitStatus,
  assignVisitTriageAndDepartment,
  type ReceptionVisit,
} from '../../lib/receptionOpsStore';
import {
  listOrders,
  subscribeOrders,
  updateOrderStatus,
  type ClinicalOrder,
} from '../../lib/clinicalEventBus';
import {
  listVitals,
  saveVitals,
  getVitalsForVisit,
  subscribeVitals,
  type VitalsRecord,
} from '../../lib/nursingVitalsStore';
import { RECEPTION_DEPTS } from '../../lib/receptionConstants';
import { listStaffCards } from '../../lib/staffCardStore';
import { pushNotification } from '../../lib/notificationEngine';
import {
  listBeds,
  occupiedBeds,
  availableBeds,
  type BedRecord,
  upsertBed,
} from '../../lib/bedBoardStore';
import {
  listNursingCareItems,
  addNursingCareItem,
  signMedicationAdministration,
  updateCareItemStatus,
  computeEffectiveKardexStatus,
  syncRxOrderToKardex,
  subscribeNursingKardex,
  listSbarHandoffs,
  addSbarHandoff,
  subscribeSbar,
  type NursingCareItem,
  type KardexItemStatus,
  type NursingSbarHandoff,
} from '../../lib/nursingKardexStore';
import { listPatients } from '../../lib/patientRegistryStore';
import { VerifiedPatientField } from '../common/VerifiedPatientField';
import { verifyPatientExists, formatFullPatientName } from '../../lib/patientVerification';
import { emitLiveAction } from '../../lib/liveActions';
import { useOpdSync, broadcastOpdStage } from '../../hooks/useOpdSync';

export type NurseDeskTool = 'queue' | 'emar' | 'beds' | 'orders' | 'sbar' | 'triage_station';

interface Props {
  session: UserSession;
  onNavigate: (moduleKey: string) => void;
  initialTool?: NurseDeskTool;
}

const C = {
  navy: '#0B1220',
  text: '#0F172A',
  muted: '#64748B',
  border: '#E2E8F0',
  blue: '#2563EB',
  blueLight: '#EFF6FF',
  teal: '#0D9488',
  tealLight: '#F0FDFA',
  green: '#10B981',
  greenLight: '#ECFDF5',
  amber: '#D97706',
  amberLight: '#FEF3C7',
  red: '#DC2626',
  redLight: '#FEE2E2',
  cardBg: '#FFFFFF',
};

function waitMins(iso: string): number {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
}

function calculateNews2(sys: number, hr: number, rr: number, temp: number, spo2: number): {
  score: number;
  risk: 'Low' | 'Medium' | 'High';
  color: string;
} {
  let score = 0;
  if (rr <= 8 || rr >= 25) score += 3;
  else if (rr >= 21) score += 2;
  else if (rr >= 9 && rr <= 11) score += 1;

  if (spo2 <= 91) score += 3;
  else if (spo2 <= 93) score += 2;
  else if (spo2 <= 95) score += 1;

  if (sys <= 90 || sys >= 220) score += 3;
  else if (sys <= 100) score += 2;
  else if (sys <= 110) score += 1;

  if (hr <= 40 || hr >= 131) score += 3;
  else if (hr >= 111) score += 2;
  else if (hr >= 91 || hr <= 50) score += 1;

  if (temp <= 35.0) score += 3;
  else if (temp >= 39.1) score += 2;
  else if (temp <= 36.0 || temp >= 38.1) score += 1;

  if (score >= 7) return { score, risk: 'High', color: '#DC2626' };
  if (score >= 5) return { score, risk: 'Medium', color: '#D97706' };
  return { score, risk: 'Low', color: '#10B981' };
}

export const NurseDeskHome: React.FC<Props> = ({ session, onNavigate, initialTool = 'queue' }) => {
  const facilityId = session.hospitalId || 'IGH-EKT';
  const nurseName = session.name || 'Duty Nurse';
  const nurseBadge = session.badgeId || 'NUR-01';

  // Active workspace tool tab
  const [activeTool, setActiveTool] = useState<NurseDeskTool>(initialTool);
  const [kardexFilter, setKardexFilter] = useState<'all' | 'pending' | 'overdue' | 'held' | 'refused' | 'completed'>('all');
  const [selectedWard, setSelectedWard] = useState<string>('all');
  const [notice, setNotice] = useState<string | null>(null);
  const [taskPatientId, setTaskPatientId] = useState('');
  const [taskPatientError, setTaskPatientError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<Date>(new Date());

  // Realtime tick sync via OPD synchronization
  const { tick } = useOpdSync({ heartbeatMs: 15_000 });
  const [dataVersion, setDataVersion] = useState(0);
  const reload = useCallback(() => {
    setDataVersion((v) => v + 1);
    setLastSync(new Date());
  }, []);

  useEffect(() => {
    const u1 = subscribeReceptionOps(reload);
    const u2 = subscribeOrders(reload);
    const u3 = subscribeVitals(reload);
    const u4 = subscribeNursingKardex(reload);
    const u5 = subscribeSbar(reload);

    const onBedBoard = () => reload();
    window.addEventListener('medcore-bed-board', onBedBoard);
    window.addEventListener('medcore-vitals', onBedBoard);
    window.addEventListener('medcore-reception-ops', onBedBoard);
    window.addEventListener('storage', onBedBoard);

    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('medcore_triage');
      bc.onmessage = () => reload();
    } catch { /* ignore */ }

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      window.removeEventListener('medcore-bed-board', onBedBoard);
      window.removeEventListener('medcore-vitals', onBedBoard);
      window.removeEventListener('medcore-reception-ops', onBedBoard);
      window.removeEventListener('storage', onBedBoard);
      bc?.close();
    };
  }, [reload]);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3500);
  };

  // Live Data Queries
  const visits = useMemo(() => todayVisits(facilityId), [facilityId, tick, dataVersion]);
  const orders = useMemo(() => listOrders(facilityId), [facilityId, tick, dataVersion]);
  const beds = useMemo(() => listBeds(facilityId), [facilityId, tick, dataVersion]);
  const careItems = useMemo(() => listNursingCareItems(facilityId), [facilityId, tick, dataVersion]);
  const allVitals = useMemo(() => listVitals(facilityId), [facilityId, tick, dataVersion]);
  const sbars = useMemo(() => listSbarHandoffs(facilityId), [facilityId, tick, dataVersion]);

  // Derived Metrics: Triage queue holds patients awaiting nurse assessment (scoped per visit)
  const waitingVisits = useMemo(() => {
    return visits.filter((v) => {
      if (v.status !== 'waiting' && v.status !== 'called') return false;
      const hasThisVisitVitals = Boolean(getVitalsForVisit(facilityId, v));
      if (hasThisVisitVitals) return false;
      return (
        v.encounterStatus === 'WAITING_FOR_TRIAGE' ||
        v.encounterStatus === 'TRIAGE_IN_PROGRESS' ||
        !v.encounterStatus
      );
    });
  }, [visits, allVitals, facilityId]);

  const calledVisits = useMemo(
    () => waitingVisits.filter((v) => v.status === 'called'),
    [waitingVisits]
  );

  const uncalledWaitingVisits = useMemo(
    () => waitingVisits.filter((v) => v.status === 'waiting'),
    [waitingVisits]
  );

  const [activeCalledVisitId, setActiveCalledVisitId] = useState<string | null>(null);
  const [callCounts, setCallCounts] = useState<Record<string, number>>({});
  const [lastCalledAt, setLastCalledAt] = useState<Record<string, string>>({});

  const activeCalledVisit = useMemo(() => {
    if (activeCalledVisitId) {
      const hit = calledVisits.find((v) => v.id === activeCalledVisitId);
      if (hit) return hit;
    }
    return calledVisits[0] || null;
  }, [calledVisits, activeCalledVisitId]);

  const nextToCallVisit = uncalledWaitingVisits[0] || activeCalledVisit || null;

  // Visits already triaged today — vitals can only be edited (not logged twice) unless patient re-enters triage on a new visit
  const triagedVisits = useMemo(() => {
    return visits.filter((v) => {
      if (v.status === 'cancelled' || v.status === 'no_show') return false;
      return Boolean(getVitalsForVisit(facilityId, v));
    });
  }, [visits, allVitals, facilityId]);

  const triageQueueAll = useMemo(
    () => [...waitingVisits, ...triagedVisits],
    [waitingVisits, triagedVisits]
  );

  const [triageQueueFilter, setTriageQueueFilter] = useState<'all' | 'pending' | 'triaged'>('all');

  const visibleTriageQueue = useMemo(() => {
    if (triageQueueFilter === 'pending') return waitingVisits;
    if (triageQueueFilter === 'triaged') return triagedVisits;
    return triageQueueAll;
  }, [triageQueueFilter, waitingVisits, triagedVisits, triageQueueAll]);

  const facilityDoctors = useMemo(() => {
    const CLINICAL = new Set(['doctor', 'surgeon', 'medical_director', 'consultant']);
    return listStaffCards()
      .filter(
        (c) =>
          (c.facilityId === facilityId || !c.facilityId) &&
          c.status === 'ACTIVE' &&
          (CLINICAL.has((c.roleKey || '').toLowerCase()) ||
            /doctor|surgeon|consultant|physician/i.test(c.role || c.title || ''))
      )
      .map((c) => c.fullName)
      .filter(Boolean);
  }, [facilityId, dataVersion]);

  const triageDestinations = useMemo(() => {
    const extras = ['Observation Bay', 'Inpatient Admission (Ward)', 'Isolation Unit'];
    const base: string[] = [...RECEPTION_DEPTS];
    for (const ex of extras) {
      if (!base.includes(ex)) base.push(ex);
    }
    return base;
  }, []);

  const occBeds = useMemo(() => {
    return beds.filter((b) => b.status === 'occupied' || b.status === 'isolation');
  }, [beds]);

  const pendingCareItems = useMemo(() => {
    return careItems.filter((i) => i.status === 'pending');
  }, [careItems]);

  const overdueCareItems = useMemo(() => {
    return careItems.filter((i) => computeEffectiveKardexStatus(i) === 'overdue');
  }, [careItems]);

  const activeDoctorOrders = useMemo(() => {
    return orders.filter((o) => o.status === 'ordered' || o.status === 'in_progress');
  }, [orders]);

  // Modals state
  const [showTriageModal, setShowTriageModal] = useState(false);
  const [triageModalPatient, setTriageModalPatient] = useState<ReceptionVisit | null>(null);
  const [triageDestination, setTriageDestination] = useState<string>('General OPD');
  const [triageDoctor, setTriageDoctor] = useState<string>('Any available');
  const [vitalsForm, setVitalsForm] = useState({
    bpSystolic: '',
    bpDiastolic: '',
    pulse: '',
    tempC: '',
    spo2: '',
    respRate: '',
    weightKg: '',
    heightCm: '',
    glucose: '',
    notes: '',
  });

  // Existing logged vitals for the currently selected triage visit (if any -> Edit Mode only)
  const existingModalVitals = useMemo(() => {
    if (!triageModalPatient) return undefined;
    return getVitalsForVisit(facilityId, triageModalPatient);
  }, [facilityId, triageModalPatient, allVitals]);

  const [showAddTaskModal, setShowAddTaskModal] = useState(false);
  const [newTask, setNewTask] = useState({
    bedNumber: 'Bed 08',
    ward: 'Male Medical',
    patientName: '',
    hospitalNumber: '',
    careActivity: '',
    dose: '',
    route: 'Oral',
    frequency: 'Q8H',
    nextScheduledTime: '14:00',
    notes: '',
  });

  const [showSbarModal, setShowSbarModal] = useState(false);
  const [sbarForm, setSbarForm] = useState({
    ward: 'Male Medical',
    shift: 'Morning (08:00–16:00)' as NursingSbarHandoff['shift'],
    incomingNurse: '',
    situation: '',
    background: '',
    assessment: '',
    recommendation: '',
  });

  // Calculate live NEWS2 preview
  const liveNews2 = useMemo(() => {
    return calculateNews2(
      Number(vitalsForm.bpSystolic) || 120,
      Number(vitalsForm.pulse) || 76,
      Number(vitalsForm.respRate) || 16,
      Number(vitalsForm.tempC) || 36.8,
      Number(vitalsForm.spo2) || 98
    );
  }, [vitalsForm]);

  // Power-outage Cloud & On-Prem draft auto-save for Nurse Triage Vitals
  const vitalsDraft = useFormDraft({
    facilityId,
    formType: 'nurse_triage_vitals',
    draftId: triageModalPatient?.id || nurseBadge || 'triage',
    staffBadge: nurseBadge,
    data: { patientVisit: triageModalPatient, vitalsForm, triageDestination, triageDoctor },
    isDirty: (d) => Boolean(d?.patientVisit && d?.vitalsForm?.notes?.trim()),
    onRestore: (restored) => {
      if (restored?.patientVisit && !triageModalPatient) {
        setTriageModalPatient(restored.patientVisit);
        setShowTriageModal(true);
      }
      if (restored?.vitalsForm) {
        setVitalsForm(restored.vitalsForm);
      }
      if (restored?.triageDestination) {
        setTriageDestination(restored.triageDestination);
      }
      if (restored?.triageDoctor) {
        setTriageDoctor(restored.triageDoctor);
      }
      flash('✓ Unfinished triage vitals draft restored from Cloud / On-Prem.');
    },
  });

  // Soft non-intrusive OPD call chime (Web Audio API, fails silently if muted/blocked)
  const playOpdCallChime = () => {
    try {
      if (typeof window === 'undefined') return;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.06, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.3);
      });
    } catch {
      /* audio blocked */
    }
  };

  // Action handlers
  const handleCallPatient = (visit: ReceptionVisit, opts?: { focusQueue?: boolean }) => {
    const isRecall = visit.status === 'called';
    const nextCount = (callCounts[visit.id] || (isRecall ? 1 : 0)) + 1;
    const nowIso = new Date().toISOString();

    updateVisitStatus(visit.id, 'called');
    setActiveCalledVisitId(visit.id);
    setCallCounts((prev) => ({ ...prev, [visit.id]: nextCount }));
    setLastCalledAt((prev) => ({ ...prev, [visit.id]: nowIso }));
    if (opts?.focusQueue !== false) {
      setActiveTool('queue');
      setTriageQueueFilter((prev) => (prev === 'triaged' ? 'all' : prev));
    }
    playOpdCallChime();

    try {
      broadcastOpdStage('medcore_reception', {
        facilityId,
        patientId: visit.patientId,
        visitId: visit.id,
        hospitalNumber: visit.hospitalNumber,
        patientName: visit.patientName,
        queueNumber: visit.queueNumber,
        stage: 'called_to_triage',
        nurseName,
        recallCount: nextCount,
      });
    } catch {
      /* ignore broadcast error */
    }

    reload();
    emitLiveAction(
      `${isRecall ? 'Recalled' : 'Called'} patient ${visit.patientName} (${visit.queueNumber}) to OPD Triage Station`,
      { module: 'nursing' }
    );
    flash(
      isRecall
        ? `Recalled ${visit.patientName} (${visit.queueNumber}) to OPD Triage (${nextCount}×).`
        : `Now calling ${visit.patientName} (${visit.queueNumber}) to OPD Triage Station.`
    );
  };

  const handleCallNextOpd = () => {
    if (uncalledWaitingVisits.length > 0) {
      handleCallPatient(uncalledWaitingVisits[0], { focusQueue: true });
      return;
    }
    if (activeCalledVisit) {
      handleCallPatient(activeCalledVisit, { focusQueue: true });
      return;
    }
    setActiveTool('queue');
    flash('No patients currently waiting in OPD triage queue.');
  };

  const handleReturnCalledToWaiting = (visit: ReceptionVisit) => {
    updateVisitStatus(visit.id, 'waiting');
    if (activeCalledVisitId === visit.id) {
      setActiveCalledVisitId(null);
    }
    reload();
    emitLiveAction(`Returned ${visit.patientName} (${visit.queueNumber}) to OPD waiting queue`, {
      module: 'nursing',
    });
    flash(`Returned ${visit.patientName} (${visit.queueNumber}) to Waiting status.`);
  };

  const populateTriageFormForVisit = (visit: ReceptionVisit | null, opts?: { markCalled?: boolean }) => {
    setTriageModalPatient(visit);
    if (!visit) {
      setVitalsForm({
        bpSystolic: '',
        bpDiastolic: '',
        pulse: '',
        tempC: '',
        spo2: '',
        respRate: '',
        weightKg: '',
        heightCm: '',
        glucose: '',
        notes: '',
      });
      setTriageDestination('General OPD');
      setTriageDoctor('Any available');
      return;
    }

    const visitVitals = getVitalsForVisit(facilityId, visit);
    if (visitVitals) {
      // Edit mode: strictly load THIS visit's logged vitals & routing destination
      setVitalsForm({
        bpSystolic: visitVitals.bpSystolic !== undefined ? String(visitVitals.bpSystolic) : '',
        bpDiastolic: visitVitals.bpDiastolic !== undefined ? String(visitVitals.bpDiastolic) : '',
        pulse: visitVitals.pulse !== undefined ? String(visitVitals.pulse) : '',
        tempC: visitVitals.tempC !== undefined ? String(visitVitals.tempC) : '',
        spo2: visitVitals.spo2 !== undefined ? String(visitVitals.spo2) : '',
        respRate: visitVitals.respRate !== undefined ? String(visitVitals.respRate) : '',
        weightKg: visitVitals.weightKg !== undefined ? String(visitVitals.weightKg) : '',
        heightCm: visitVitals.heightCm !== undefined ? String(visitVitals.heightCm) : '',
        glucose: visitVitals.glucoseMgDl !== undefined ? String(visitVitals.glucoseMgDl) : '',
        notes: visitVitals.notes || '',
      });
      const routedDept =
        visitVitals.routedDepartment ||
        (visit.department && visit.department !== 'Triage' && visit.department !== 'OPD'
          ? visit.department
          : 'General OPD');
      setTriageDestination(routedDept);
      const routedDoc =
        visitVitals.routedDoctor ||
        (visit.doctor && visit.doctor !== 'Triage Nurse' ? visit.doctor : 'Any available');
      setTriageDoctor(routedDoc);
    } else {
      // New triage entry for this visit
      if (opts?.markCalled && visit.status === 'waiting') {
        updateVisitStatus(visit.id, 'called');
        reload();
      }
      setVitalsForm({
        bpSystolic: '',
        bpDiastolic: '',
        pulse: '',
        tempC: '',
        spo2: '',
        respRate: '',
        weightKg: '',
        heightCm: '',
        glucose: '',
        notes: '',
      });
      const defaultDept =
        visit.department && visit.department !== 'Triage' && visit.department !== 'OPD'
          ? visit.department
          : 'General OPD';
      setTriageDestination(defaultDept);
      const defaultDoc =
        visit.doctor && visit.doctor !== 'Triage Nurse' ? visit.doctor : 'Any available';
      setTriageDoctor(defaultDoc);
    }
  };

  const handleOpenTriage = (visit: ReceptionVisit) => {
    populateTriageFormForVisit(visit, { markCalled: true });
    setShowTriageModal(true);
  };

  const handleOpenQuickTriage = () => {
    setActiveTool('queue');
    populateTriageFormForVisit(null);
    setShowTriageModal(true);
  };

  const handleSaveVitals = (e: React.FormEvent) => {
    e.preventDefault();
    if (!triageModalPatient) {
      flash('Please select a patient from your triage queue first.');
      return;
    }
    const destination = (triageDestination || '').trim();
    if (!destination) {
      flash('Please select where to send the patient.');
      return;
    }

    const existingForVisit = getVitalsForVisit(facilityId, triageModalPatient);
    const isEditing = Boolean(existingForVisit);

    const summaryStr = [
      vitalsForm.bpSystolic && vitalsForm.bpDiastolic
        ? `BP ${vitalsForm.bpSystolic}/${vitalsForm.bpDiastolic}`
        : '',
      vitalsForm.pulse ? `HR ${vitalsForm.pulse}` : '',
      vitalsForm.tempC ? `${vitalsForm.tempC}°C` : '',
      vitalsForm.spo2 ? `SpO₂ ${vitalsForm.spo2}%` : '',
      vitalsForm.respRate ? `RR ${vitalsForm.respRate}` : '',
      `NEWS2 ${liveNews2.score}`,
    ]
      .filter(Boolean)
      .join(' · ');

    const saved = saveVitals({
      facilityId,
      patientId: triageModalPatient.patientId,
      visitId: triageModalPatient.id,
      encounterId: triageModalPatient.encounterId,
      existingVitalsId: existingForVisit?.id,
      hospitalNumber: triageModalPatient.hospitalNumber,
      patientName: triageModalPatient.patientName,
      bpSystolic: Number(vitalsForm.bpSystolic) || undefined,
      bpDiastolic: Number(vitalsForm.bpDiastolic) || undefined,
      pulse: Number(vitalsForm.pulse) || undefined,
      tempC: Number(vitalsForm.tempC) || undefined,
      spo2: Number(vitalsForm.spo2) || undefined,
      respRate: Number(vitalsForm.respRate) || undefined,
      weightKg: Number(vitalsForm.weightKg) || undefined,
      heightCm: Number(vitalsForm.heightCm) || undefined,
      glucoseMgDl: Number(vitalsForm.glucose) || undefined,
      routedDepartment: destination,
      routedDoctor: triageDoctor,
      notes: vitalsForm.notes.trim() || `NEWS2 Score: ${liveNews2.score} (${liveNews2.risk} Risk)`,
      recordedBy: `${nurseName} (${nurseBadge})`,
    });

    // Route visit to selected department & clinician
    assignVisitTriageAndDepartment({
      visitId: triageModalPatient.id,
      facilityId,
      department: destination,
      doctor: triageDoctor,
      triageUrgency: saved.urgency,
      vitalsSummary: summaryStr,
      vitalsBp:
        vitalsForm.bpSystolic && vitalsForm.bpDiastolic
          ? `${vitalsForm.bpSystolic}/${vitalsForm.bpDiastolic}`
          : undefined,
      vitalsPulse: Number(vitalsForm.pulse) || undefined,
      vitalsTemp: Number(vitalsForm.tempC) || undefined,
      vitalsSpo2: Number(vitalsForm.spo2) || undefined,
      vitalsWeight: Number(vitalsForm.weightKg) || undefined,
      triagedBy: `${nurseName} (${nurseBadge})`,
    });

    // Notify attending clinicians in the destination department
    try {
      pushNotification({
        facilityId,
        level: saved.urgency === 'critical' ? 'critical' : 'important',
        title: isEditing
          ? 'Triage Vitals Updated'
          : saved.urgency === 'critical'
            ? '🚨 STAT: Critical Triaged Patient'
            : 'Triaged Patient Routed',
        body: `${triageModalPatient.patientName} (${triageModalPatient.hospitalNumber}) sent to ${destination}${triageDoctor !== 'Any available' ? ` (Dr. ${triageDoctor.replace(/^Dr\.?\s*/i, '')})` : ''} · ${summaryStr}`,
        module: 'doctor-portal',
        roleHint: 'doctor',
        targetStaff: triageDoctor !== 'Any available' ? triageDoctor : undefined,
      });
    } catch {
      /* ignore */
    }

    // Notify doctor & reception boards via realtime OPD stage bus
    broadcastOpdStage('medcore_doctor', {
      facilityId,
      patientId: triageModalPatient.patientId,
      visitId: triageModalPatient.id,
      hospitalNumber: triageModalPatient.hospitalNumber,
      patientName: triageModalPatient.patientName,
      queueNumber: triageModalPatient.queueNumber,
      department: destination,
      doctor: triageDoctor,
      stage: 'vitals_done',
      edited: isEditing,
      urgency: saved.urgency,
      vitalsSummary: summaryStr,
      vitals: {
        bp: `${vitalsForm.bpSystolic}/${vitalsForm.bpDiastolic}`,
        hr: vitalsForm.pulse,
        temp: vitalsForm.tempC,
        spo2: vitalsForm.spo2,
      },
    });

    broadcastOpdStage('medcore_reception', {
      facilityId,
      patientId: triageModalPatient.patientId,
      visitId: triageModalPatient.id,
      stage: 'vitals_done',
      department: destination,
      urgency: saved.urgency,
    });

    reload();

    emitLiveAction(
      `${isEditing ? 'Vitals updated' : 'Vitals logged'} for ${triageModalPatient.patientName} · BP ${vitalsForm.bpSystolic}/${vitalsForm.bpDiastolic} · Sent to ${destination}`,
      { module: 'triage' }
    );

    const savedPatientName = triageModalPatient.patientName;
    setShowTriageModal(false);
    setTriageModalPatient(null);
    void vitalsDraft.clearCurrentDraft();
    flash(
      `${isEditing ? 'Vitals updated' : 'Vitals saved'} for ${savedPatientName} and routed to ${destination}${triageDoctor !== 'Any available' ? ` (Dr. ${triageDoctor.replace(/^Dr\.?\s*/i, '')})` : ''}.`
    );
  };

  const handleSignAdministration = (item: NursingCareItem) => {
    signMedicationAdministration(item.id, facilityId, `${nurseName} (${nurseBadge})`);
    reload();
    emitLiveAction(`e-MAR dose signed: ${item.careActivity} for ${item.patientName} (${item.bedNumber})`, {
      module: 'nursing',
    });
    flash(`Signed & verified: ${item.careActivity} administered to ${item.patientName}.`);
  };

  const handleHoldOrRefuseAdministration = (
    item: NursingCareItem,
    nextStatus: 'held' | 'refused'
  ) => {
    const label = nextStatus === 'held' ? 'Hold reason' : 'Refusal reason';
    const defaultReason =
      nextStatus === 'held' ? 'Clinical parameter hold / NPO' : 'Patient declined dose';
    const reason =
      typeof window !== 'undefined'
        ? window.prompt(`${label} for ${item.careActivity} (${item.patientName}):`, defaultReason)
        : defaultReason;
    if (reason === null) return;
    updateCareItemStatus(
      item.id,
      facilityId,
      nextStatus,
      `${nurseName} (${nurseBadge})`,
      reason.trim() || defaultReason
    );
    reload();
    emitLiveAction(
      `e-MAR ${nextStatus.toUpperCase()}: ${item.careActivity} for ${item.patientName}`,
      { module: 'nursing' }
    );
    flash(`Marked ${item.careActivity} as ${nextStatus.toUpperCase()}.`);
  };

  const handleCreateCareTask = (e: React.FormEvent) => {
    e.preventDefault();
    setTaskPatientError(null);
    if (!newTask.careActivity.trim()) return;

    const verif = verifyPatientExists(facilityId, {
      patientId: taskPatientId || undefined,
      hospitalNumber: newTask.hospitalNumber || undefined,
      patientName: newTask.patientName || undefined,
    });
    if (!verif.valid || !verif.patient) {
      setTaskPatientError(
        verif.error || 'Patient name or Hospital Number does not exist in the facility registry.'
      );
      return;
    }

    const verified = verif.patient;
    addNursingCareItem({
      facilityId,
      bedNumber: newTask.bedNumber,
      ward: newTask.ward,
      patientName: formatFullPatientName(verified),
      patientId: verified.id,
      hospitalNumber: verified.hospitalNumber || verified.id,
      careActivity: newTask.careActivity.trim(),
      dose: newTask.dose.trim() || undefined,
      route: newTask.route,
      frequency: newTask.frequency,
      nextScheduledTime: newTask.nextScheduledTime,
      status: 'pending',
      assignedNurse: `${nurseName} (${nurseBadge})`,
      notes: newTask.notes.trim() || undefined,
    });

    setShowAddTaskModal(false);
    setTaskPatientId('');
    setNewTask({
      bedNumber: 'Bed 08',
      ward: 'Male Medical',
      patientName: '',
      hospitalNumber: '',
      careActivity: '',
      dose: '',
      route: 'Oral',
      frequency: 'Q8H',
      nextScheduledTime: '14:00',
      notes: '',
    });
    reload();
    flash(`Care task added to e-MAR Kardex.`);
  };

  const handleSaveSbar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sbarForm.situation.trim() || !sbarForm.incomingNurse.trim()) return;

    addSbarHandoff({
      facilityId,
      ward: sbarForm.ward,
      shift: sbarForm.shift,
      outgoingNurse: `${nurseName} (${nurseBadge})`,
      incomingNurse: sbarForm.incomingNurse.trim(),
      situation: sbarForm.situation.trim(),
      background: sbarForm.background.trim(),
      assessment: sbarForm.assessment.trim(),
      recommendation: sbarForm.recommendation.trim(),
    });

    setShowSbarModal(false);
    setSbarForm({
      ward: 'Male Medical',
      shift: 'Morning (08:00–16:00)',
      incomingNurse: '',
      situation: '',
      background: '',
      assessment: '',
      recommendation: '',
    });
    reload();
    flash(`SBAR Shift Handoff recorded.`);
  };

  const effectiveCareItems = useMemo(() => {
    return careItems.map((item) => ({
      ...item,
      effectiveStatus: computeEffectiveKardexStatus(item),
    }));
  }, [careItems]);

  const filteredKardex = useMemo(() => {
    return effectiveCareItems.filter((item) => {
      if (kardexFilter === 'all') return true;
      return item.effectiveStatus === kardexFilter;
    });
  }, [effectiveCareItems, kardexFilter]);

  const filteredBeds = useMemo(() => {
    if (selectedWard === 'all') return beds;
    return beds.filter((b) => b.ward.toLowerCase().includes(selectedWard.toLowerCase()));
  }, [beds, selectedWard]);

  // If user opens the deep telemetry triage station view:
  if (activeTool === 'triage_station') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          background: '#fff', padding: '12px 18px', borderRadius: 14, border: `1px solid ${C.border}`
        }}>
          <button
            type="button"
            onClick={() => setActiveTool('queue')}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              background: '#F1F5F9', border: 'none', padding: '8px 14px',
              borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer', color: C.text
            }}
          >
            ← Return to Nursing Office Desk
          </button>
          <div style={{ fontSize: 13, color: C.muted, fontWeight: 600 }}>
            Deep OPD Triage Console · Realtime Telemetry
          </div>
        </div>
        <NursingTriageStation session={session} onClose={() => setActiveTool('queue')} />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 32 }}>
      {/* Toast Notification */}
      {notice && (
        <div style={{
          position: 'fixed', top: 22, right: 22, zIndex: 99999,
          background: '#0F172A', color: '#F8FAFC', border: '1px solid #10B981',
          borderRadius: 12, padding: '12px 18px', boxShadow: '0 12px 30px rgba(0,0,0,0.3)',
          display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.86rem', fontWeight: 600
        }}>
          <CheckCircle2 size={18} color="#10B981" />
          <span>{notice}</span>
        </div>
      )}

      {/* 1. Realtime Office Desk Header Bar (NO HERO BANNER!) */}
      <div style={{
        background: '#FFFFFF',
        borderRadius: 16,
        border: `1px solid ${C.border}`,
        padding: '16px 20px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
        boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: '#F0FDF4',
            border: '1px solid #BBF7D0',
            color: '#16A34A',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <Stethoscope size={24} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 18, fontWeight: 800, color: C.text, letterSpacing: -0.3 }}>
                Nursing Office Desk
              </span>
              <span style={{
                background: '#F1F5F9',
                color: '#475569',
                borderRadius: 6,
                padding: '2px 8px',
                fontSize: 11,
                fontWeight: 600,
              }}>
                {session.hospitalId || 'IGH-EKT'} · Inpatient & OPD
              </span>
            </div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
              Duty Nurse: <strong style={{ color: C.text }}>{nurseName}</strong> ({nurseBadge})
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: C.muted }}>Updated</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>
              {lastSync.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </div>
          </div>
          <button
            type="button"
            className="mc-btn-live"
            onClick={reload}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: '#F8FAFC',
              border: `1px solid ${C.border}`,
              padding: '8px 14px',
              borderRadius: 10,
              fontSize: 12,
              fontWeight: 700,
              color: C.text,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={13} color={C.blue} /> Sync Desk
          </button>
        </div>
      </div>

      {/* 2. InBasket Emergency / Stat Banner */}
      <InBasketPanel
        facilityId={facilityId}
        roleKey={session.roleKey}
        staffName={session.name}
        onNavigate={onNavigate}
      />

      {/* 3. QUICK ACTIONS COMES UP RIGHT AT THE TOP */}
      <div style={{
        background: '#FFFFFF',
        borderRadius: 16,
        border: `1px solid ${C.border}`,
        padding: '18px 20px',
        boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 800, color: C.text }}>Quick Actions</div>
            <div style={{ fontSize: 12, color: C.muted }}>Instant access to nurse workstation tools</div>
          </div>
          <span style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>Realtime Desk Triggers</span>
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))',
          gap: 10,
        }}>
          {/* Action 1: Triage Vitals */}
          <button
            type="button"
            className="mc-btn-live"
            onClick={handleOpenQuickTriage}
            style={{
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              background: '#F8FAFC',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
              transition: 'all 0.15s ease',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: '#FEE2E2', color: '#DC2626',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 8px',
            }}>
              <Heart size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>Triage / Vitals</div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>Select Queue Patient</div>
          </button>

          {/* Action 2: e-MAR Medication Pass */}
          <button
            type="button"
            className="mc-btn-live"
            onClick={() => setActiveTool('emar')}
            style={{
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              background: '#F8FAFC',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: '#EFF6FF', color: C.blue,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 8px',
            }}>
              <Pill size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>e-MAR Pass</div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>Administer Meds</div>
          </button>

          {/* Action 3: Ward Beds Census */}
          <button
            type="button"
            className="mc-btn-live"
            onClick={() => setActiveTool('beds')}
            style={{
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              background: '#F8FAFC',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: '#F0FDF4', color: '#16A34A',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 8px',
            }}>
              <BedDouble size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>Ward Bed Board</div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>{occBeds.length} Occupied Beds</div>
          </button>

          {/* Action 4: Call Next OPD (with Live Status Indicator) */}
          <button
            type="button"
            className="mc-btn-live"
            data-testid="nurse-call-next-opd-btn"
            onClick={handleCallNextOpd}
            style={{
              position: 'relative',
              border: activeCalledVisit
                ? '1.5px solid #F59E0B'
                : uncalledWaitingVisits.length > 0
                  ? '1.5px solid #10B981'
                  : `1px solid ${C.border}`,
              borderRadius: 14,
              background: activeCalledVisit
                ? '#FFFBEB'
                : uncalledWaitingVisits.length > 0
                  ? '#F0FDF4'
                  : '#F8FAFC',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
              boxShadow: activeCalledVisit
                ? '0 0 0 3px rgba(245, 158, 11, 0.16)'
                : undefined,
            }}
          >
            {/* Live Status Pill */}
            <span
              data-testid="call-opd-status-indicator"
              style={{
                position: 'absolute',
                top: 7,
                right: 7,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 9,
                fontWeight: 800,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                padding: '2px 6px',
                borderRadius: 999,
                background: activeCalledVisit
                  ? '#FEF3C7'
                  : uncalledWaitingVisits.length > 0
                    ? '#DCFCE7'
                    : '#E2E8F0',
                color: activeCalledVisit
                  ? '#B45309'
                  : uncalledWaitingVisits.length > 0
                    ? '#15803D'
                    : '#64748B',
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: activeCalledVisit
                    ? '#F59E0B'
                    : uncalledWaitingVisits.length > 0
                      ? '#10B981'
                      : '#94A3B8',
                  animation:
                    activeCalledVisit || uncalledWaitingVisits.length > 0
                      ? 'pulse 1.6s infinite'
                      : undefined,
                }}
              />
              {activeCalledVisit
                ? 'Calling'
                : uncalledWaitingVisits.length > 0
                  ? 'Ready'
                  : 'Clear'}
            </span>

            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: activeCalledVisit ? '#FDE68A' : '#FEF3C7',
              color: activeCalledVisit ? '#B45309' : '#D97706',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '6px auto 8px',
            }}>
              <PhoneCall size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>
              {activeCalledVisit && uncalledWaitingVisits.length === 0
                ? 'Recall OPD'
                : 'Call Next OPD'}
            </div>
            <div
              style={{
                fontSize: 10,
                fontWeight: activeCalledVisit ? 700 : 500,
                color: activeCalledVisit ? '#B45309' : C.muted,
                marginTop: 2,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {activeCalledVisit
                ? `${activeCalledVisit.queueNumber} · ${activeCalledVisit.patientName.split(' ')[0]}`
                : `${uncalledWaitingVisits.length} Waiting`}
            </div>
          </button>

          {/* Action 5: Add Care Task */}
          <button
            type="button"
            className="mc-btn-live"
            onClick={() => setShowAddTaskModal(true)}
            style={{
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              background: '#F8FAFC',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: '#F5F3FF', color: '#7C3AED',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 8px',
            }}>
              <Plus size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>Add Care Task</div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>Schedule Care / Med</div>
          </button>

          {/* Action 6: SBAR Shift Handover */}
          <button
            type="button"
            className="mc-btn-live"
            onClick={() => {
              setActiveTool('sbar');
              setShowSbarModal(true);
            }}
            style={{
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              background: '#F8FAFC',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: '#ECFEFF', color: '#0891B2',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 8px',
            }}>
              <UserCheck size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>Shift SBAR</div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>Handover Report</div>
          </button>

          {/* Action 7: Doctor Orders on Bus */}
          <button
            type="button"
            className="mc-btn-live"
            onClick={() => setActiveTool('orders')}
            style={{
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              background: '#F8FAFC',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: '#FFF1F2', color: '#E11D48',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 8px',
            }}>
              <Activity size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>Doctor Orders</div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>{activeDoctorOrders.length} On Bus</div>
          </button>

          {/* Action 8: Celestia AI Nursing */}
          <button
            type="button"
            className="mc-btn-live"
            onClick={() => onNavigate('m87-ai')}
            style={{
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              background: '#F5F3FF',
              padding: '14px 10px',
              cursor: 'pointer',
              textAlign: 'center',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: '#EDE9FE', color: '#7C3AED',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 8px',
            }}>
              <Brain size={20} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>Celestia AI</div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>Nursing Assistant</div>
          </button>
        </div>
      </div>

      {/* 3b. Live "Now Calling to OPD Triage" Status Banner (visible across all tabs when active) */}
      {activeCalledVisit && (
        <div
          data-testid="nurse-active-opd-call-banner"
          style={{
            background: 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)',
            border: '1.5px solid #F59E0B',
            borderRadius: 14,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            boxShadow: '0 6px 20px rgba(245, 158, 11, 0.14)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: '#F59E0B',
                color: '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <PhoneCall size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: '0.05em',
                    textTransform: 'uppercase',
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: '#D97706',
                    color: '#FFFFFF',
                  }}
                >
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: '#FEF08A',
                      animation: 'pulse 1.4s infinite',
                    }}
                  />
                  Now Calling to OPD Triage
                </span>
                <span style={{ fontSize: 12, fontWeight: 800, fontFamily: 'monospace', color: '#92400E' }}>
                  {activeCalledVisit.queueNumber}
                </span>
                {(callCounts[activeCalledVisit.id] || 1) > 1 && (
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: '#B45309' }}>
                    Recalled {callCounts[activeCalledVisit.id]}×
                  </span>
                )}
                {lastCalledAt[activeCalledVisit.id] && (
                  <span style={{ fontSize: 10.5, color: '#92400E' }}>
                    · {new Date(lastCalledAt[activeCalledVisit.id]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#0F172A', marginTop: 2 }}>
                {activeCalledVisit.patientName}{' '}
                <span style={{ fontSize: 12, fontWeight: 600, color: '#78350F', fontFamily: 'monospace' }}>
                  ({activeCalledVisit.hospitalNumber})
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mc-btn-live"
              onClick={() => handleOpenTriage(activeCalledVisit)}
              style={{
                padding: '8px 14px',
                borderRadius: 9,
                border: 'none',
                background: '#2563EB',
                color: '#FFFFFF',
                fontWeight: 800,
                fontSize: 12,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <Heart size={13} /> Log Vitals Now
            </button>
            <button
              type="button"
              className="mc-btn-live"
              onClick={() => handleCallPatient(activeCalledVisit, { focusQueue: true })}
              style={{
                padding: '8px 12px',
                borderRadius: 9,
                border: '1px solid #F59E0B',
                background: '#FFFFFF',
                color: '#B45309',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <PhoneCall size={13} /> Recall
            </button>
            {uncalledWaitingVisits.length > 0 && (
              <button
                type="button"
                className="mc-btn-live"
                onClick={() => handleCallPatient(uncalledWaitingVisits[0], { focusQueue: true })}
                style={{
                  padding: '8px 12px',
                  borderRadius: 9,
                  border: 'none',
                  background: '#059669',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                Call Next ({uncalledWaitingVisits[0].queueNumber}) →
              </button>
            )}
            <button
              type="button"
              onClick={() => handleReturnCalledToWaiting(activeCalledVisit)}
              style={{
                padding: '8px 10px',
                borderRadius: 9,
                border: '1px solid #D97706',
                background: 'transparent',
                color: '#92400E',
                fontWeight: 700,
                fontSize: 11.5,
                cursor: 'pointer',
              }}
            >
              Return to Waiting
            </button>
          </div>
        </div>
      )}

      {/* 4. Realtime KPI Telemetry Row */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: 12,
      }}>
        <div style={{
          background: '#fff', borderRadius: 14, border: `1px solid ${C.border}`,
          padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14
        }}>
          <div style={{
            width: 42, height: 42, borderRadius: 10, background: '#EFF6FF',
            color: C.blue, display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <Users size={20} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>Waiting for Triage</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: C.text }}>{waitingVisits.length}</div>
            <div style={{ fontSize: 11, color: waitingVisits.length > 0 ? '#2563EB' : C.muted, fontWeight: 600 }}>
              {waitingVisits.length > 0 ? 'OPD intake active' : 'Queue clear'}
            </div>
          </div>
        </div>

        <div style={{
          background: '#fff', borderRadius: 14, border: `1px solid ${C.border}`,
          padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14
        }}>
          <div style={{
            width: 42, height: 42, borderRadius: 10, background: '#ECFDF5',
            color: '#16A34A', display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <BedDouble size={20} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>Inpatient Bed Census</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: C.text }}>
              {occBeds.length} <span style={{ fontSize: 14, fontWeight: 500, color: C.muted }}>/ {beds.length}</span>
            </div>
            <div style={{ fontSize: 11, color: '#16A34A', fontWeight: 600 }}>
              {beds.length > 0 ? `${Math.round((occBeds.length / beds.length) * 100)}% Occupancy` : 'Active Wards'}
            </div>
          </div>
        </div>

        <div style={{
          background: '#fff', borderRadius: 14, border: `1px solid ${C.border}`,
          padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14
        }}>
          <div style={{
            width: 42, height: 42, borderRadius: 10,
            background: overdueCareItems.length > 0 ? '#FEE2E2' : '#FEF3C7',
            color: overdueCareItems.length > 0 ? '#DC2626' : '#D97706',
            display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <Pill size={20} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>e-MAR Med Passes</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: overdueCareItems.length > 0 ? '#DC2626' : C.text }}>
              {pendingCareItems.length} <span style={{ fontSize: 13, color: C.muted }}>Due</span>
            </div>
            <div style={{ fontSize: 11, color: overdueCareItems.length > 0 ? '#DC2626' : '#D97706', fontWeight: 600 }}>
              {overdueCareItems.length > 0 ? `${overdueCareItems.length} Overdue Attention` : 'All on schedule'}
            </div>
          </div>
        </div>

        <div style={{
          background: '#fff', borderRadius: 14, border: `1px solid ${C.border}`,
          padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14
        }}>
          <div style={{
            width: 42, height: 42, borderRadius: 10, background: '#F5F3FF',
            color: '#7C3AED', display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <Activity size={20} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>Doctor Orders on Bus</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: C.text }}>{activeDoctorOrders.length}</div>
            <div style={{ fontSize: 11, color: '#7C3AED', fontWeight: 600 }}>
              Stat Meds & Lab Draws
            </div>
          </div>
        </div>

        <div style={{
          background: '#fff', borderRadius: 14, border: `1px solid ${C.border}`,
          padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14
        }}>
          <div style={{
            width: 42, height: 42, borderRadius: 10, background: '#F0FDFA',
            color: '#0D9488', display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <Heart size={20} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>Vitals Taken Today</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: C.text }}>{allVitals.length}</div>
            <div style={{ fontSize: 11, color: '#0D9488', fontWeight: 600 }}>
              Logged into EMR
            </div>
          </div>
        </div>
      </div>

      {/* 5. WORKSTATION TOOLS FOR THEIR WORK (Interactive clinical tab strip) */}
      <div style={{
        background: '#fff',
        borderRadius: 16,
        border: `1px solid ${C.border}`,
        padding: '14px 18px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 10,
      }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setActiveTool('queue')}
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              border: 'none',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              background: activeTool === 'queue' ? C.blue : '#F8FAFC',
              color: activeTool === 'queue' ? '#fff' : C.text,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              transition: 'all 0.15s ease',
            }}
          >
            <Users size={16} />
            OPD Triage Queue
            <span style={{
              background: activeTool === 'queue' ? 'rgba(255,255,255,0.25)' : '#E2E8F0',
              padding: '2px 7px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 800,
            }}>
              {waitingVisits.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool('emar')}
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              border: 'none',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              background: activeTool === 'emar' ? '#2563EB' : '#F8FAFC',
              color: activeTool === 'emar' ? '#fff' : C.text,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Pill size={16} />
            e-MAR & Care Kardex
            <span style={{
              background: activeTool === 'emar' ? 'rgba(255,255,255,0.25)' : overdueCareItems.length > 0 ? '#FEE2E2' : '#E2E8F0',
              color: activeTool === 'emar' ? '#fff' : overdueCareItems.length > 0 ? '#DC2626' : C.text,
              padding: '2px 7px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 800,
            }}>
              {pendingCareItems.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool('beds')}
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              border: 'none',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              background: activeTool === 'beds' ? '#16A34A' : '#F8FAFC',
              color: activeTool === 'beds' ? '#fff' : C.text,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <BedDouble size={16} />
            Ward Beds & Board
            <span style={{
              background: activeTool === 'beds' ? 'rgba(255,255,255,0.25)' : '#E2E8F0',
              padding: '2px 7px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 800,
            }}>
              {occBeds.length}/{beds.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool('orders')}
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              border: 'none',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              background: activeTool === 'orders' ? '#7C3AED' : '#F8FAFC',
              color: activeTool === 'orders' ? '#fff' : C.text,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Activity size={16} />
            Doctor Orders
            <span style={{
              background: activeTool === 'orders' ? 'rgba(255,255,255,0.25)' : '#E2E8F0',
              padding: '2px 7px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 800,
            }}>
              {activeDoctorOrders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool('sbar')}
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              border: 'none',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              background: activeTool === 'sbar' ? '#0891B2' : '#F8FAFC',
              color: activeTool === 'sbar' ? '#fff' : C.text,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <UserCheck size={16} />
            Shift SBAR Log
            <span style={{
              background: activeTool === 'sbar' ? 'rgba(255,255,255,0.25)' : '#E2E8F0',
              padding: '2px 7px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 800,
            }}>
              {sbars.length}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setActiveTool('triage_station')}
          style={{
            padding: '7px 14px',
            borderRadius: 8,
            border: `1px solid #CBD5E1`,
            background: '#FFF',
            fontWeight: 700,
            fontSize: 12,
            color: '#0F172A',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Sparkles size={14} color="#7C3AED" /> Deep Waveform Console
        </button>
      </div>

      {/* ── TOOL VIEW 1: OPD TRIAGE & LIVE VITALS QUEUE ────────────────────────────────── */}
      {activeTool === 'queue' && (
        <div style={{
          background: '#fff',
          borderRadius: 16,
          border: `1px solid ${C.border}`,
          padding: 20,
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            flexWrap: 'wrap',
            gap: 10,
          }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: C.text }}>
                Live OPD Triage Queue
              </div>
              <div style={{ fontSize: 12, color: C.muted }}>
                Patients checked in at Reception awaiting vital signs and NEWS2 assessment
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 4, background: '#F1F5F9', padding: 3, borderRadius: 8 }}>
                {([
                  { key: 'all', label: `All (${triageQueueAll.length})` },
                  { key: 'pending', label: `Awaiting Vitals (${waitingVisits.length})` },
                  { key: 'triaged', label: `Triaged Today (${triagedVisits.length})` },
                ] as const).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setTriageQueueFilter(f.key)}
                    style={{
                      padding: '5px 10px',
                      borderRadius: 6,
                      border: 'none',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: triageQueueFilter === f.key ? '#FFF' : 'transparent',
                      color: triageQueueFilter === f.key ? C.blue : C.muted,
                      boxShadow: triageQueueFilter === f.key ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {nextToCallVisit && (
                <button
                  type="button"
                  className="mc-btn-live"
                  onClick={handleCallNextOpd}
                  style={{
                    background: uncalledWaitingVisits.length > 0 ? '#FEF3C7' : '#FFEDD5',
                    border: '1px solid #F59E0B',
                    color: '#B45309',
                    padding: '8px 14px',
                    borderRadius: 8,
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <PhoneCall size={14} />{' '}
                  {uncalledWaitingVisits.length > 0
                    ? `Call Next: ${uncalledWaitingVisits[0].patientName} (${uncalledWaitingVisits[0].queueNumber})`
                    : `Recall: ${nextToCallVisit.patientName} (${nextToCallVisit.queueNumber})`}
                </button>
              )}
            </div>
          </div>

          {visibleTriageQueue.length === 0 ? (
            <div style={{
              padding: '48px 24px',
              textAlign: 'center',
              background: '#F8FAFC',
              borderRadius: 12,
              border: `1px dashed ${C.border}`,
            }}>
              <Users size={36} color={C.muted} style={{ margin: '0 auto 10px', opacity: 0.6 }} />
              <div style={{ fontSize: 14, fontWeight: 700, color: C.text }}>
                {triageQueueFilter === 'triaged'
                  ? 'No Triaged Patients Recorded Today Yet'
                  : 'OPD Triage Queue is Clear'}
              </div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>
                {triageQueueFilter === 'triaged'
                  ? 'Logged triage vitals will appear here and can be edited if needed.'
                  : 'New reception check-ins appear here automatically in real time.'}
              </div>
            </div>
          ) : (
            <div className="os-table-wrap">
              <table className="os-table">
                <thead>
                  <tr>
                    <th>Queue #</th>
                    <th>Patient Name</th>
                    <th>Hospital Number</th>
                    <th>Destination / Dept</th>
                    <th>Wait Time</th>
                    <th>Assigned Clinician</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Nursing Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTriageQueue.map((v) => {
                    const mins = waitMins(v.checkedInAt);
                    const isLongWait = mins >= 15;
                    const visitVitals = getVitalsForVisit(facilityId, v);
                    const hasVitals = Boolean(visitVitals);

                    return (
                      <tr key={v.id}>
                        <td>
                          <span style={{
                            background: '#EFF6FF',
                            color: C.blue,
                            padding: '4px 8px',
                            borderRadius: 6,
                            fontWeight: 800,
                            fontSize: 12,
                          }}>
                            {v.queueNumber}
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 700, color: C.text }}>{v.patientName}</div>
                          <div style={{ fontSize: 11, color: C.muted }}>
                            {v.visitType}
                            {hasVitals && visitVitals?.bpSystolic && visitVitals?.bpDiastolic
                              ? ` · BP ${visitVitals.bpSystolic}/${visitVitals.bpDiastolic}${visitVitals.tempC ? ` · ${visitVitals.tempC}°C` : ''}`
                              : ''}
                          </div>
                        </td>
                        <td style={{ fontWeight: 600, color: '#334155' }}>{v.hospitalNumber}</td>
                        <td>
                          <span style={{
                            background: hasVitals ? '#F0FDF4' : '#F1F5F9',
                            color: hasVitals ? '#047857' : '#334155',
                            padding: '3px 8px',
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 700,
                          }}>
                            {hasVitals ? `→ ${visitVitals?.routedDepartment || v.department}` : v.department}
                          </span>
                        </td>
                        <td>
                          <span style={{
                            fontSize: 12,
                            fontWeight: 700,
                            color: !hasVitals && isLongWait ? '#DC2626' : C.text,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}>
                            <Clock size={12} color={!hasVitals && isLongWait ? '#DC2626' : C.muted} />
                            {mins} mins
                          </span>
                        </td>
                        <td style={{ fontSize: 12, color: '#334155' }}>
                          {visitVitals?.routedDoctor || v.doctor || 'Any available'}
                        </td>
                        <td>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '3px 8px',
                            borderRadius: 6,
                            background: hasVitals ? '#ECFDF5' : v.status === 'called' ? '#FEF3C7' : '#EFF6FF',
                            color: hasVitals ? '#047857' : v.status === 'called' ? '#B45309' : '#1D4ED8',
                          }}>
                            <span
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: '50%',
                                background: hasVitals ? '#10B981' : v.status === 'called' ? '#F59E0B' : '#3B82F6',
                                animation: !hasVitals && v.status === 'called' ? 'pulse 1.5s infinite' : undefined,
                              }}
                            />
                            {hasVitals
                              ? (visitVitals?.editCount ? 'Vitals Logged (Edited)' : 'Vitals Logged')
                              : v.status === 'called'
                                ? `Called to OPD${(callCounts[v.id] || 1) > 1 ? ` (${callCounts[v.id]}×)` : ''}`
                                : 'Waiting for Vitals'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            {!hasVitals && (
                              <button
                                type="button"
                                className="mc-btn-live"
                                onClick={() => handleCallPatient(v, { focusQueue: true })}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: 8,
                                  border: v.status === 'called' ? '1px solid #F59E0B' : '1px solid #CBD5E1',
                                  background: v.status === 'called' ? '#FFFBEB' : '#FFF',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  color: v.status === 'called' ? '#B45309' : C.text,
                                }}
                              >
                                {v.status === 'called' ? 'Recall' : 'Call'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="mc-btn-live"
                              onClick={() => handleOpenTriage(v)}
                              style={{
                                padding: '5px 12px',
                                borderRadius: 8,
                                border: hasVitals ? '1px solid #0D9488' : 'none',
                                background: hasVitals ? '#F0FDFA' : '#2563EB',
                                color: hasVitals ? '#0F766E' : '#FFF',
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              {hasVitals ? (
                                <>
                                  <Pencil size={12} /> Edit Vitals
                                </>
                              ) : (
                                <>
                                  <Heart size={12} /> Log Vitals
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── TOOL VIEW 2: e-MAR & WARD CARE KARDEX ───────────────────────────────────── */}
      {activeTool === 'emar' && (
        <div style={{
          background: '#fff',
          borderRadius: 16,
          border: `1px solid ${C.border}`,
          padding: 20,
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            flexWrap: 'wrap',
            gap: 10,
          }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: C.text }}>
                Electronic Medication Administration Record (e-MAR) & Digital Kardex
              </div>
              <div style={{ fontSize: 12, color: C.muted }}>
                Scheduled drug rounds, bedside care checklists, and nurse administration verifications
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 4, background: '#F1F5F9', padding: 3, borderRadius: 8, flexWrap: 'wrap' }}>
                {(['all', 'pending', 'overdue', 'held', 'refused', 'completed'] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setKardexFilter(filter)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: 'none',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: kardexFilter === filter ? '#FFF' : 'transparent',
                      color: kardexFilter === filter ? C.blue : C.muted,
                      boxShadow: kardexFilter === filter ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                      textTransform: 'capitalize',
                    }}
                  >
                    {filter}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="mc-btn-live"
                onClick={() => setShowAddTaskModal(true)}
                style={{
                  background: '#2563EB',
                  color: '#fff',
                  border: 'none',
                  padding: '7px 14px',
                  borderRadius: 8,
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Plus size={14} /> Add Task
              </button>
            </div>
          </div>

          <div className="os-table-wrap">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Bed / Ward</th>
                  <th>Patient Name</th>
                  <th>Prescribed Care / Medication</th>
                  <th>Dose & Route</th>
                  <th>Frequency</th>
                  <th>Scheduled Time</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Verification</th>
                </tr>
              </thead>
              <tbody>
                {filteredKardex.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 32, color: C.muted, fontSize: 13 }}>
                      No e-MAR medication rounds or care tasks in this filter yet. Click <strong>Add Task</strong> or acknowledge a physician order.
                    </td>
                  </tr>
                ) : (
                  filteredKardex.map((item) => {
                    const eff = item.effectiveStatus;
                    const badgeBg =
                      eff === 'completed'
                        ? '#ECFDF5'
                        : eff === 'overdue'
                          ? '#FEE2E2'
                          : eff === 'held'
                            ? '#FEF3C7'
                            : eff === 'refused'
                              ? '#FCE7F3'
                              : '#EFF6FF';
                    const badgeCol =
                      eff === 'completed'
                        ? '#047857'
                        : eff === 'overdue'
                          ? '#DC2626'
                          : eff === 'held'
                            ? '#B45309'
                            : eff === 'refused'
                              ? '#BE185D'
                              : '#1D4ED8';
                    return (
                      <tr key={item.id}>
                        <td>
                          <div style={{ fontWeight: 800, color: '#D97706' }}>{item.bedNumber}</div>
                          <div style={{ fontSize: 10, color: C.muted }}>{item.ward || 'Inpatient'}</div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 700, color: C.text }}>{item.patientName}</div>
                          <div style={{ fontSize: 11, color: C.muted }}>{item.hospitalNumber}</div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, color: '#1E293B' }}>{item.careActivity}</div>
                          {item.notes && <div style={{ fontSize: 11, color: '#64748B' }}>{item.notes}</div>}
                        </td>
                        <td style={{ fontSize: 12, color: '#334155' }}>
                          {item.dose || '—'} {item.route ? `(${item.route})` : ''}
                        </td>
                        <td style={{ color: C.muted, fontSize: 12, fontWeight: 600 }}>{item.frequency}</td>
                        <td>
                          <span style={{
                            fontWeight: 800,
                            fontSize: 12,
                            color: eff === 'overdue' ? '#DC2626' : C.text,
                          }}>
                            {item.nextScheduledTime}
                          </span>
                        </td>
                        <td>
                          <span style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '3px 8px',
                            borderRadius: 6,
                            background: badgeBg,
                            color: badgeCol,
                          }}>
                            {eff.toUpperCase()}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {eff !== 'completed' ? (
                            <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="mc-btn-live"
                                onClick={() => handleSignAdministration(item)}
                                style={{
                                  padding: '6px 11px',
                                  borderRadius: 8,
                                  border: 'none',
                                  background: '#10B981',
                                  color: '#FFF',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                }}
                              >
                                <CheckCircle2 size={13} /> Give / Sign
                              </button>
                              <button
                                type="button"
                                onClick={() => handleHoldOrRefuseAdministration(item, 'held')}
                                style={{
                                  padding: '6px 9px',
                                  borderRadius: 8,
                                  border: '1px solid #FCD34D',
                                  background: '#FFFBEB',
                                  color: '#B45309',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                Hold
                              </button>
                              <button
                                type="button"
                                onClick={() => handleHoldOrRefuseAdministration(item, 'refused')}
                                style={{
                                  padding: '6px 9px',
                                  borderRadius: 8,
                                  border: '1px solid #F9A8D4',
                                  background: '#FDF2F8',
                                  color: '#BE185D',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                Refused
                              </button>
                            </div>
                          ) : (
                            <div style={{ fontSize: 11, color: '#059669', fontWeight: 600 }}>
                              <CheckCircle2 size={13} style={{ display: 'inline', verticalAlign: -2, marginRight: 4 }} />
                              Verified by {item.administeredBy || 'Duty Nurse'}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TOOL VIEW 3: WARD BED BOARD & CENSUS ───────────────────────────────────── */}
      {activeTool === 'beds' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <SharedBedStrip
            facilityId={facilityId}
            wardFilter={['Male Medical', 'Female Medical', 'Surgical', 'ICU', 'Paediatrics', 'Maternity']}
            title="Shared Realtime Bed Board (Synced with Operating Theatre & Maternity)"
          />

          <div style={{
            background: '#fff',
            borderRadius: 16,
            border: `1px solid ${C.border}`,
            padding: 20,
          }}>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 16,
              flexWrap: 'wrap',
              gap: 10,
            }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 800, color: C.text }}>
                  Clinical Bed Occupancy & Inpatient Census
                </div>
                <div style={{ fontSize: 12, color: C.muted }}>
                  Realtime ward bed placements, patient admissions, and discharge tracking
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {['all', 'Male Medical', 'Female Medical', 'Surgical', 'ICU', 'Paediatrics'].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setSelectedWard(w)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      border: `1px solid ${selectedWard === w ? '#2563EB' : C.border}`,
                      background: selectedWard === w ? '#EFF6FF' : '#FFF',
                      color: selectedWard === w ? '#2563EB' : C.text,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {w === 'all' ? 'All Wards' : w}
                  </button>
                ))}
              </div>
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: 12,
            }}>
              {filteredBeds.map((bed) => {
                const isOccupied = bed.status === 'occupied' || bed.status === 'isolation';
                return (
                  <div
                    key={bed.id}
                    style={{
                      border: `1px solid ${isOccupied ? '#CBD5E1' : '#E2E8F0'}`,
                      borderRadius: 12,
                      padding: 14,
                      background: isOccupied ? '#FFFFFF' : '#F8FAFC',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: 14, color: C.text }}>{bed.bedNo}</div>
                        <div style={{ fontSize: 11, color: C.muted }}>{bed.ward}</div>
                      </div>
                      <span style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background:
                          bed.status === 'occupied'
                            ? '#EFF6FF'
                            : bed.status === 'available'
                              ? '#ECFDF5'
                              : bed.status === 'isolation'
                                ? '#FEF3C7'
                                : '#F1F5F9',
                        color:
                          bed.status === 'occupied'
                            ? '#1D4ED8'
                            : bed.status === 'available'
                              ? '#047857'
                              : bed.status === 'isolation'
                                ? '#B45309'
                                : '#475569',
                        textTransform: 'uppercase',
                      }}>
                        {bed.status}
                      </span>
                    </div>

                    {isOccupied && bed.patient ? (
                      <div style={{ background: '#F1F5F9', padding: '8px 10px', borderRadius: 8 }}>
                        <div style={{ fontWeight: 700, fontSize: 12, color: C.text }}>{bed.patient}</div>
                        <div style={{ fontSize: 10, color: C.muted }}>
                          {bed.hospitalNumber || 'No MRN'} · Dr. {bed.doctor || 'Attending'}
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: '#10B981', fontWeight: 600, padding: '8px 0' }}>
                        Ready for Admission
                      </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTop: `1px solid ${C.border}` }}>
                      <span style={{ fontSize: 10, color: C.muted }}>
                        {bed.updatedAt ? new Date(bed.updatedAt).toLocaleDateString() : 'Active'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (isOccupied) {
                            setKardexFilter('all');
                            setActiveTool('emar');
                            flash(`Opened e-MAR for ${bed.patient} (${bed.bedNo}).`);
                          } else {
                            setNewTask((prev) => ({ ...prev, ward: bed.ward, bedNumber: bed.bedNo }));
                            setShowAddTaskModal(true);
                          }
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: C.blue,
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {isOccupied ? 'Open e-MAR' : 'Schedule Task'} →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── TOOL VIEW 4: DOCTOR ORDERS ON CLINICAL BUS ──────────────────────────────── */}
      {activeTool === 'orders' && (
        <div style={{
          background: '#fff',
          borderRadius: 16,
          border: `1px solid ${C.border}`,
          padding: 20,
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            flexWrap: 'wrap',
            gap: 10,
          }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: C.text }}>
                Physician Orders on Clinical Event Bus
              </div>
              <div style={{ fontSize: 12, color: C.muted }}>
                Live orders requiring nursing action: Stat meds, IV fluid orders, lab specimen collections, vitals frequency
              </div>
            </div>
            <span style={{ fontSize: 12, color: C.muted, fontWeight: 600 }}>
              {activeDoctorOrders.length} Pending Nursing Action
            </span>
          </div>

          {activeDoctorOrders.length === 0 ? (
            <div style={{ padding: '36px 20px', textAlign: 'center', color: C.muted, fontSize: 13, background: '#F8FAFC', borderRadius: 12 }}>
              No active doctor orders pending on the clinical bus right now.
            </div>
          ) : (
            <div className="os-table-wrap">
              <table className="os-table">
                <thead>
                  <tr>
                    <th>Priority</th>
                    <th>Patient Name</th>
                    <th>Order Type</th>
                    <th>Prescription / Procedure</th>
                    <th>Ordered By</th>
                    <th>Time Placed</th>
                    <th>Payment</th>
                    <th style={{ textAlign: 'right' }}>Nurse Action</th>
                  </tr>
                </thead>
                <tbody>
                  {activeDoctorOrders.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <span style={{
                          fontSize: 11,
                          fontWeight: 800,
                          padding: '3px 8px',
                          borderRadius: 6,
                          background: o.priority === 'stat' ? '#FEE2E2' : o.priority === 'urgent' ? '#FEF3C7' : '#EFF6FF',
                          color: o.priority === 'stat' ? '#DC2626' : o.priority === 'urgent' ? '#B45309' : '#1D4ED8',
                          textTransform: 'uppercase',
                        }}>
                          {o.priority}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 700, color: C.text }}>{o.patientName}</div>
                        <div style={{ fontSize: 11, color: C.muted }}>{o.hospitalNumber}</div>
                      </td>
                      <td>
                        <span style={{
                          fontSize: 11,
                          fontWeight: 600,
                          background: '#F1F5F9',
                          padding: '2px 8px',
                          borderRadius: 6,
                          textTransform: 'uppercase',
                        }}>
                          {o.type}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, color: '#0F172A' }}>{o.name}</div>
                        {o.notes && <div style={{ fontSize: 11, color: C.muted }}>{o.notes}</div>}
                      </td>
                      <td style={{ fontSize: 12, color: '#334155' }}>
                        {o.orderedBy}
                      </td>
                      <td style={{ fontSize: 11, color: C.muted }}>
                        {new Date(o.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td>
                        <span style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: o.paymentCleared ? '#10B981' : '#D97706',
                        }}>
                          {o.paymentCleared ? 'Cleared' : 'Pending Pay'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="mc-btn-live"
                          onClick={() => {
                            updateOrderStatus(o.id, 'in_progress');
                            if (o.type === 'rx') {
                              const patientBed = occBeds.find(
                                (b) =>
                                  (o.patientId && b.patientId === o.patientId) ||
                                  (o.hospitalNumber && b.hospitalNumber === o.hospitalNumber)
                              );
                              syncRxOrderToKardex({
                                facilityId,
                                orderId: o.id,
                                patientName: o.patientName,
                                patientId: o.patientId,
                                hospitalNumber: o.hospitalNumber,
                                bedNumber: patientBed?.bedNo || 'Ward Bed',
                                ward: patientBed?.ward || 'Inpatient',
                                summary: o.name,
                                assignedNurse: `${nurseName} (${nurseBadge})`,
                              });
                            }
                            reload();
                            flash(`Order ${o.name} acknowledged${o.type === 'rx' ? ' & added to e-MAR' : ''} for ${o.patientName}.`);
                          }}
                          style={{
                            padding: '5px 12px',
                            borderRadius: 8,
                            border: 'none',
                            background: '#7C3AED',
                            color: '#FFF',
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Acknowledge &amp; Act
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── TOOL VIEW 5: SHIFT SBAR & HANDOVER LOG ─────────────────────────────────── */}
      {activeTool === 'sbar' && (
        <div style={{
          background: '#fff',
          borderRadius: 16,
          border: `1px solid ${C.border}`,
          padding: 20,
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            flexWrap: 'wrap',
            gap: 10,
          }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: C.text }}>
                Nursing Shift Handover Reports (SBAR Protocol)
              </div>
              <div style={{ fontSize: 12, color: C.muted }}>
                Standardized Situation · Background · Assessment · Recommendation clinical shift transitions
              </div>
            </div>

            <button
              type="button"
              className="mc-btn-live"
              onClick={() => setShowSbarModal(true)}
              style={{
                background: '#0891B2',
                color: '#fff',
                border: 'none',
                padding: '7px 14px',
                borderRadius: 8,
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Plus size={14} /> New Shift Handoff
            </button>
          </div>

          {sbars.length === 0 ? (
            <div style={{ padding: '36px 20px', textAlign: 'center', color: C.muted, fontSize: 13, background: '#F8FAFC', borderRadius: 12 }}>
              No shift handovers logged yet for today. Click &quot;New Shift Handoff&quot; to submit SBAR.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {sbars.map((s) => (
                <div
                  key={s.id}
                  style={{
                    border: `1px solid ${C.border}`,
                    borderRadius: 12,
                    padding: 16,
                    background: '#F8FAFC',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <span style={{ fontWeight: 800, color: C.text, fontSize: 14 }}>{s.ward}</span>
                      <span style={{ margin: '0 8px', color: C.muted }}>•</span>
                      <span style={{ fontSize: 12, color: '#0891B2', fontWeight: 700 }}>{s.shift}</span>
                    </div>
                    <div style={{ fontSize: 11, color: C.muted }}>
                      Outgoing: <strong>{s.outgoingNurse}</strong> → Incoming: <strong>{s.incomingNurse}</strong> •{' '}
                      {new Date(s.recordedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, fontSize: 12 }}>
                    <div style={{ background: '#FFF', padding: 10, borderRadius: 8, border: `1px solid ${C.border}` }}>
                      <div style={{ fontWeight: 800, color: '#DC2626', marginBottom: 2 }}>S - Situation</div>
                      <div style={{ color: '#334155', lineHeight: 1.4 }}>{s.situation}</div>
                    </div>
                    <div style={{ background: '#FFF', padding: 10, borderRadius: 8, border: `1px solid ${C.border}` }}>
                      <div style={{ fontWeight: 800, color: '#D97706', marginBottom: 2 }}>B - Background</div>
                      <div style={{ color: '#334155', lineHeight: 1.4 }}>{s.background}</div>
                    </div>
                    <div style={{ background: '#FFF', padding: 10, borderRadius: 8, border: `1px solid ${C.border}` }}>
                      <div style={{ fontWeight: 800, color: '#2563EB', marginBottom: 2 }}>A - Assessment</div>
                      <div style={{ color: '#334155', lineHeight: 1.4 }}>{s.assessment}</div>
                    </div>
                    <div style={{ background: '#FFF', padding: 10, borderRadius: 8, border: `1px solid ${C.border}` }}>
                      <div style={{ fontWeight: 800, color: '#16A34A', marginBottom: 2 }}>R - Recommendation</div>
                      <div style={{ color: '#334155', lineHeight: 1.4 }}>{s.recommendation}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── MODAL: RAPID VITALS & OPD TRIAGE ENTRY ─────────────────────────────────── */}
      {showTriageModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 99999,
          background: 'rgba(15,23,42,0.65)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}>
          <div style={{
            background: '#FFFFFF', borderRadius: 16, width: '100%', maxWidth: 640,
            maxHeight: '92vh', display: 'flex', flexDirection: 'column',
            boxShadow: '0 24px 60px rgba(0,0,0,0.3)', overflow: 'hidden',
          }}>
            <div style={{
              background: '#0B1220', color: '#FFF', padding: '16px 20px',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              flexShrink: 0,
            }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 16, fontWeight: 800 }}>
                    OPD Triage & Vital Signs Entry
                  </span>
                  {existingModalVitals && (
                    <span style={{
                      fontSize: 10, fontWeight: 800, textTransform: 'uppercase',
                      background: '#0D9488', color: '#FFF', padding: '2px 8px', borderRadius: 999,
                    }}>
                      Edit Mode
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: '#94A3B8', marginTop: 2 }}>
                  {triageModalPatient
                    ? `${triageModalPatient.patientName} · Queue ${triageModalPatient.queueNumber} · ${triageModalPatient.hospitalNumber}`
                    : 'Select a patient from your OPD triage queue below to log or edit vitals'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowTriageModal(false);
                  setTriageModalPatient(null);
                }}
                style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <form
              onSubmit={handleSaveVitals}
              style={{
                padding: 20, display: 'flex', flexDirection: 'column', gap: 14,
                overflowY: 'auto',
              }}
            >
              {/* Triage Queue Patient Selector */}
              <div style={{
                background: '#F8FAFC',
                border: `1.5px solid ${triageModalPatient ? '#CBD5E1' : '#3B82F6'}`,
                borderRadius: 12,
                padding: '12px 14px',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label
                    htmlFor="triage-queue-patient-select"
                    style={{ fontSize: 11, fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.03em' }}
                  >
                    Patient in Triage Queue *
                  </label>
                  <span style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>
                    {waitingVisits.length} awaiting · {triagedVisits.length} triaged today
                  </span>
                </div>

                {triageQueueAll.length === 0 ? (
                  <div style={{
                    padding: '10px 12px', borderRadius: 8, background: '#FFF',
                    border: `1px dashed ${C.border}`, fontSize: 12, color: C.muted,
                  }}>
                    No patients are currently in your OPD triage queue. New Reception check-ins appear here in real time.
                  </div>
                ) : (
                  <select
                    id="triage-queue-patient-select"
                    required
                    value={triageModalPatient?.id || ''}
                    onChange={(e) => {
                      const picked = triageQueueAll.find((v) => v.id === e.target.value) || null;
                      populateTriageFormForVisit(picked, { markCalled: true });
                    }}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      borderRadius: 8,
                      border: `1px solid ${C.border}`,
                      background: '#FFFFFF',
                      fontSize: 13,
                      fontWeight: 700,
                      color: C.text,
                      cursor: 'pointer',
                    }}
                  >
                    <option value="">— Select a patient from your triage queue —</option>
                    {waitingVisits.length > 0 && (
                      <optgroup label={`Awaiting Triage Vitals (${waitingVisits.length})`}>
                        {waitingVisits.map((v) => (
                          <option key={v.id} value={v.id}>
                            [{v.queueNumber}] {v.patientName} ({v.hospitalNumber}) · {v.department} · Waiting {waitMins(v.checkedInAt)}m
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {triagedVisits.length > 0 && (
                      <optgroup label={`Already Triaged This Visit — Edit Only (${triagedVisits.length})`}>
                        {triagedVisits.map((v) => {
                          const existing = getVitalsForVisit(facilityId, v);
                          const dest = existing?.routedDepartment || v.department;
                          return (
                            <option key={v.id} value={v.id}>
                              [{v.queueNumber}] {v.patientName} ({v.hospitalNumber}) · Vitals Logged → {dest} [Edit]
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                  </select>
                )}
              </div>

              {/* Edit-Only Guard Banner when vitals are already logged for this triage visit */}
              {triageModalPatient && existingModalVitals && (
                <div style={{
                  background: '#F0FDFA',
                  border: '1.5px solid #5EEAD4',
                  borderRadius: 10,
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                }}>
                  <Pencil size={16} color="#0F766E" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div style={{ fontSize: 12, color: '#115E59', lineHeight: 1.45 }}>
                    <strong>Editing Existing Vitals (Duplicate Logging Blocked):</strong>{' '}
                    Vitals for <strong>{triageModalPatient.patientName}</strong> were already logged for this triage visit at{' '}
                    {new Date(existingModalVitals.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {existingModalVitals.recordedBy ? ` by ${existingModalVitals.recordedBy}` : ''}.
                    Saving updates this record instead of creating a duplicate. A fresh vital entry is only allowed when the patient enters triage again on another visit or day.
                  </div>
                </div>
              )}

              {!triageModalPatient ? (
                <div style={{
                  padding: '28px 16px',
                  textAlign: 'center',
                  background: '#F8FAFC',
                  borderRadius: 12,
                  border: `1px dashed ${C.border}`,
                  color: C.muted,
                  fontSize: 13,
                }}>
                  Select a patient in your triage queue above to enter vital signs and choose where to send them.
                </div>
              ) : (
                <>
                  {/* NEWS2 Score Ribbon & Quick Preset */}
                  <div style={{
                    background: `${liveNews2.color}15`,
                    border: `1px solid ${liveNews2.color}40`,
                    padding: '10px 14px',
                    borderRadius: 10,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Activity size={18} color={liveNews2.color} />
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 800, color: liveNews2.color }}>
                          National Early Warning Score (NEWS2): {liveNews2.score}
                        </div>
                        <div style={{ fontSize: 11, color: C.muted }}>
                          Clinical Risk: {liveNews2.risk}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {!existingModalVitals && (
                        <button
                          type="button"
                          onClick={() =>
                            setVitalsForm((prev) => ({
                              ...prev,
                              bpSystolic: '120',
                              bpDiastolic: '80',
                              pulse: '76',
                              tempC: '36.8',
                              spo2: '98',
                              respRate: '16',
                            }))
                          }
                          style={{
                            padding: '4px 10px',
                            borderRadius: 6,
                            border: `1px solid ${C.border}`,
                            background: '#FFFFFF',
                            color: C.text,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Normal Adult Preset
                        </button>
                      )}
                      <span style={{
                        background: liveNews2.color, color: '#FFF',
                        padding: '3px 10px', borderRadius: 999, fontSize: 11, fontWeight: 800,
                      }}>
                        {liveNews2.risk.toUpperCase()} RISK
                      </span>
                    </div>
                  </div>

                  {/* Vitals Input Grid */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        BP Systolic (mmHg) *
                      </label>
                      <input
                        type="number"
                        required
                        placeholder="120"
                        value={vitalsForm.bpSystolic}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, bpSystolic: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, fontWeight: 700 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        BP Diastolic (mmHg) *
                      </label>
                      <input
                        type="number"
                        required
                        placeholder="80"
                        value={vitalsForm.bpDiastolic}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, bpDiastolic: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, fontWeight: 700 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        Heart Rate (bpm) *
                      </label>
                      <input
                        type="number"
                        required
                        placeholder="76"
                        value={vitalsForm.pulse}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, pulse: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, fontWeight: 700 }}
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        Temp (°C) *
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        required
                        placeholder="36.8"
                        value={vitalsForm.tempC}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, tempC: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, fontWeight: 700 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        SpO2 (%) *
                      </label>
                      <input
                        type="number"
                        required
                        placeholder="98"
                        value={vitalsForm.spo2}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, spo2: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, fontWeight: 700 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        Resp Rate (/min) *
                      </label>
                      <input
                        type="number"
                        required
                        placeholder="16"
                        value={vitalsForm.respRate}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, respRate: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, fontWeight: 700 }}
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        Weight (kg)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        placeholder="68"
                        value={vitalsForm.weightKg}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, weightKg: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        Blood Glucose (mg/dL)
                      </label>
                      <input
                        type="number"
                        placeholder="95"
                        value={vitalsForm.glucose}
                        onChange={(e) => setVitalsForm({ ...vitalsForm, glucose: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                        Duty Nurse
                      </label>
                      <input
                        type="text"
                        disabled
                        value={nurseName}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, background: '#F1F5F9', fontSize: 12 }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                      Triage Notes / Observations
                    </label>
                    <textarea
                      rows={2}
                      placeholder="e.g. Patient alert, oriented x3, complains of severe fever since last night"
                      value={vitalsForm.notes}
                      onChange={(e) => setVitalsForm({ ...vitalsForm, notes: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 12, resize: 'none' }}
                    />
                  </div>

                  {/* Destination / Routing Selector: Where to send the patient */}
                  <div style={{
                    background: 'linear-gradient(135deg, #F0F9FF 0%, #E0F2FE 100%)',
                    border: '1.5px solid #7DD3FC',
                    borderRadius: 12,
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: '#0369A1', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Send size={14} /> Where to Send Patient (Destination &amp; Clinician) *
                      </span>
                      {liveNews2.risk === 'High' && triageDestination !== 'Emergency' && (
                        <button
                          type="button"
                          onClick={() => setTriageDestination('Emergency')}
                          style={{
                            padding: '3px 9px',
                            borderRadius: 999,
                            border: 'none',
                            background: '#DC2626',
                            color: '#FFF',
                            fontSize: 10,
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          High NEWS2 → Route to Emergency
                        </button>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      <div>
                        <label
                          htmlFor="triage-destination-select"
                          style={{ fontSize: 11, fontWeight: 800, color: '#0369A1', display: 'block', marginBottom: 4 }}
                        >
                          Send Patient To (Department / Unit) *
                        </label>
                        <select
                          id="triage-destination-select"
                          required
                          value={triageDestination}
                          onChange={(e) => setTriageDestination(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '8px 10px',
                            borderRadius: 8,
                            border: '1.5px solid #38BDF8',
                            background: '#FFFFFF',
                            fontSize: 13,
                            fontWeight: 700,
                            color: '#0F172A',
                            cursor: 'pointer',
                          }}
                        >
                          {triageDestinations.map((dept) => (
                            <option key={dept} value={dept}>
                              {dept}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="triage-doctor-select"
                          style={{ fontSize: 11, fontWeight: 800, color: '#0369A1', display: 'block', marginBottom: 4 }}
                        >
                          Assign Doctor / Clinician
                        </label>
                        <select
                          id="triage-doctor-select"
                          value={triageDoctor}
                          onChange={(e) => setTriageDoctor(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '8px 10px',
                            borderRadius: 8,
                            border: '1.5px solid #38BDF8',
                            background: '#FFFFFF',
                            fontSize: 13,
                            fontWeight: 600,
                            color: '#0F172A',
                            cursor: 'pointer',
                          }}
                        >
                          <option value="Any available">Any Available Doctor ({triageDestination} Pool)</option>
                          {facilityDoctors.map((doc) => (
                            <option key={doc} value={doc}>
                              Dr. {doc.replace(/^Dr\.?\s*/i, '')}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div style={{ fontSize: 11, color: '#0369A1', fontWeight: 600 }}>
                      Patient <strong>{triageModalPatient.patientName}</strong> will be routed to{' '}
                      <strong>{triageDestination}</strong>
                      {triageDoctor !== 'Any available' ? ` (Dr. ${triageDoctor.replace(/^Dr\.?\s*/i, '')})` : ' (Open Pool)'}.
                    </div>
                  </div>
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => {
                    setShowTriageModal(false);
                    setTriageModalPatient(null);
                  }}
                  style={{
                    padding: '8px 16px', borderRadius: 8, border: `1px solid ${C.border}`,
                    background: '#FFF', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!triageModalPatient || !triageDestination}
                  style={{
                    padding: '8px 20px', borderRadius: 8, border: 'none',
                    background: !triageModalPatient ? '#94A3B8' : existingModalVitals ? '#0D9488' : '#2563EB',
                    color: '#FFF', fontWeight: 700, fontSize: 13,
                    cursor: !triageModalPatient ? 'not-allowed' : 'pointer',
                    display: 'inline-flex', alignItems: 'center', gap: 6,
                  }}
                >
                  {existingModalVitals ? (
                    <>
                      <Pencil size={15} /> Update Vitals &amp; Send to {triageDestination}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={16} /> Save Vitals &amp; Send to {triageDestination}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL: ADD CARE / MEDICATION TASK ───────────────────────────────────────── */}
      {showAddTaskModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 99999,
          background: 'rgba(15,23,42,0.65)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}>
          <div style={{
            background: '#FFFFFF', borderRadius: 16, width: '100%', maxWidth: 480,
            boxShadow: '0 24px 60px rgba(0,0,0,0.3)', overflow: 'hidden',
          }}>
            <div style={{
              background: '#0B1220', color: '#FFF', padding: '16px 20px',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <div style={{ fontSize: 15, fontWeight: 800 }}>
                Schedule Care / Medication Task
              </div>
              <button
                type="button"
                onClick={() => setShowAddTaskModal(false)}
                style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleCreateCareTask} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <VerifiedPatientField
                facilityId={facilityId}
                selectedPatientId={taskPatientId}
                required
                label="Verified Patient (Name or Hospital No.)"
                error={taskPatientError}
                onSelect={(p) => {
                  setTaskPatientError(null);
                  setTaskPatientId(p?.id || '');
                  setNewTask((prev) => ({
                    ...prev,
                    patientName: p ? formatFullPatientName(p) : '',
                    hospitalNumber: p ? (p.hospitalNumber || p.id) : '',
                  }));
                }}
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                    Ward *
                  </label>
                  <select
                    value={newTask.ward}
                    onChange={(e) => setNewTask({ ...newTask, ward: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                  >
                    <option>Male Medical</option>
                    <option>Female Medical</option>
                    <option>Surgical Ward</option>
                    <option>ICU</option>
                    <option>Paediatrics</option>
                    <option>Maternity</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                    Bed Location *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Bed 08"
                    value={newTask.bedNumber}
                    onChange={(e) => setNewTask({ ...newTask, bedNumber: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                  Care Activity / Drug Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. IV Ceftriaxone 1g in 100ml NS"
                  value={newTask.careActivity}
                  onChange={(e) => setNewTask({ ...newTask, careActivity: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                    Route
                  </label>
                  <select
                    value={newTask.route}
                    onChange={(e) => setNewTask({ ...newTask, route: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                  >
                    <option>Oral</option>
                    <option>IV Push</option>
                    <option>IV Infusion</option>
                    <option>IM Injection</option>
                    <option>Subcutaneous</option>
                    <option>Topical / Dressing</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                    Scheduled Time
                  </label>
                  <input
                    type="time"
                    value={newTask.nextScheduledTime}
                    onChange={(e) => setNewTask({ ...newTask, nextScheduledTime: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setShowAddTaskModal(false)}
                  style={{
                    padding: '8px 16px', borderRadius: 8, border: `1px solid ${C.border}`,
                    background: '#FFF', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    padding: '8px 18px', borderRadius: 8, border: 'none',
                    background: '#2563EB', color: '#FFF', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                  }}
                >
                  Add to Kardex
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL: SBAR SHIFT HANDOVER ─────────────────────────────────────────────── */}
      {showSbarModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 99999,
          background: 'rgba(15,23,42,0.65)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}>
          <div style={{
            background: '#FFFFFF', borderRadius: 16, width: '100%', maxWidth: 540,
            boxShadow: '0 24px 60px rgba(0,0,0,0.3)', overflow: 'hidden',
          }}>
            <div style={{
              background: '#0B1220', color: '#FFF', padding: '16px 20px',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <div style={{ fontSize: 15, fontWeight: 800 }}>
                Record SBAR Shift Handover
              </div>
              <button
                type="button"
                onClick={() => setShowSbarModal(false)}
                style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveSbar} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                    Ward *
                  </label>
                  <select
                    value={sbarForm.ward}
                    onChange={(e) => setSbarForm({ ...sbarForm, ward: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                  >
                    <option>Male Medical</option>
                    <option>Female Medical</option>
                    <option>Surgical Ward</option>
                    <option>ICU</option>
                    <option>Paediatrics</option>
                    <option>Maternity</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: C.muted, display: 'block', marginBottom: 4 }}>
                    Incoming Nurse *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Nurse Blessing (NO II)"
                    value={sbarForm.incomingNurse}
                    onChange={(e) => setSbarForm({ ...sbarForm, incomingNurse: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13 }}
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#DC2626', display: 'block', marginBottom: 2 }}>
                  S - Situation *
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Total patients on ward, unstable patients, pending admissions..."
                  value={sbarForm.situation}
                  onChange={(e) => setSbarForm({ ...sbarForm, situation: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 12, resize: 'none' }}
                />
              </div>

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#D97706', display: 'block', marginBottom: 2 }}>
                  B - Background *
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Key diagnoses, surgeries done today, antibiotic courses..."
                  value={sbarForm.background}
                  onChange={(e) => setSbarForm({ ...sbarForm, background: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 12, resize: 'none' }}
                />
              </div>

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#2563EB', display: 'block', marginBottom: 2 }}>
                  A - Assessment *
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Vitals stability, high NEWS2 alerts, drain outputs, IV lines..."
                  value={sbarForm.assessment}
                  onChange={(e) => setSbarForm({ ...sbarForm, assessment: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 12, resize: 'none' }}
                />
              </div>

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#16A34A', display: 'block', marginBottom: 2 }}>
                  R - Recommendation *
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Tasks due for incoming shift, stat meds, lab follow-ups..."
                  value={sbarForm.recommendation}
                  onChange={(e) => setSbarForm({ ...sbarForm, recommendation: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 12, resize: 'none' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setShowSbarModal(false)}
                  style={{
                    padding: '8px 16px', borderRadius: 8, border: `1px solid ${C.border}`,
                    background: '#FFF', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    padding: '8px 20px', borderRadius: 8, border: 'none',
                    background: '#0891B2', color: '#FFF', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                  }}
                >
                  Save SBAR Handoff
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default NurseDeskHome;
