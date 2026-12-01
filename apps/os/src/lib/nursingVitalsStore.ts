/**
 * Nursing vitals / triage — Nigerian OPD stage 2–3.
 * Saving vitals routes patient toward doctor queue and can escalate urgency.
 */
import { publishFacilityData } from './roleSyncBus';
import { pushNotification } from './notificationEngine';
import { markPatientWithProvider, attachVitalsToVisit } from './receptionOpsStore';
import { addVital } from './clinicalUxStores';
import { evaluateVitalDeterioration } from './clinicalSafetyEngine';
import { getPatient } from './patientRegistryStore';

const KEY = 'medcore_os_nursing_vitals_v1';

export type VitalsRecord = {
  id: string;
  facilityId: string;
  patientId: string;
  visitId?: string;
  encounterId?: string;
  hospitalNumber: string;
  patientName: string;
  bpSystolic?: number;
  bpDiastolic?: number;
  pulse?: number;
  tempC?: number;
  weightKg?: number;
  heightCm?: number;
  spo2?: number;
  respRate?: number;
  glucoseMgDl?: number;
  painScore?: number;
  avpu?: 'Alert' | 'Voice' | 'Pain' | 'Unresponsive';
  supplementalO2?: boolean;
  routedDepartment?: string;
  routedDoctor?: string;
  notes?: string;
  urgency: 'routine' | 'urgent' | 'critical';
  news2Score?: number;
  news2Risk?: string;
  qsofaScore?: number;
  shockIndex?: number;
  deteriorationAlerts?: string[];
  recordedBy?: string;
  recordedAt: string;
  updatedAt?: string;
  updatedBy?: string;
  editCount?: number;
};

function read(): VitalsRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function write(list: VitalsRecord[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, 3000)));
  window.dispatchEvent(new CustomEvent('medcore-vitals', { detail: list }));
  window.dispatchEvent(new CustomEvent('medcore-admin-sync', { detail: { key: KEY } }));
  const fid = list[0]?.facilityId || 'IGH-EKT';
  try {
    // Publish under both the canonical KEY (for cloud sync listener matching)
    // and the legacy 'clinical_vitals' alias — both are registered in facilityCloudSync KEY_EVENTS
    publishFacilityData(fid, KEY, list);
    publishFacilityData(fid, 'clinical_vitals', list);
  } catch {
    /* ignore */
  }
  // Cross-tab broadcast so same-PC Triage → Doctor updates instantly
  try {
    const bc = new BroadcastChannel('medcore_triage');
    bc.postMessage({ type: 'vitals', facilityId: fid, at: new Date().toISOString() });
    bc.close();
  } catch { /* ignore */ }
}

function scoreUrgency(v: Partial<VitalsRecord>): VitalsRecord['urgency'] {
  const sys = Number(v.bpSystolic) || 0;
  const dia = Number(v.bpDiastolic) || 0;
  const pulse = Number(v.pulse) || 0;
  const temp = Number(v.tempC) || 0;
  const spo2 = Number(v.spo2) || 100;
  if (sys >= 180 || dia >= 120 || pulse >= 130 || temp >= 40 || spo2 < 90) return 'critical';
  if (sys >= 160 || dia >= 100 || pulse >= 110 || temp >= 38.5 || spo2 < 94) return 'urgent';
  return 'routine';
}

export function listVitals(facilityId: string, patientId?: string): VitalsRecord[] {
  let list = read().filter((r) => r.facilityId === facilityId);
  if (patientId) list = list.filter((r) => r.patientId === patientId);
  return list.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

/**
 * Find the logged vitals record belonging to a specific triage visit.
 * Matches strictly by visitId first, with a legacy fallback only when the visit
 * was already triaged (triagedAt set) and a pre-visitId record was recorded
 * after this visit's check-in time. A patient re-entering triage on another
 * visit or day will have a new visit.id and return undefined so fresh vitals
 * can be logged.
 */
export function getVitalsForVisit(
  facilityId: string,
  visit: {
    id: string;
    patientId: string;
    checkedInAt?: string;
    triagedAt?: string;
  }
): VitalsRecord | undefined {
  const facilityVitals = listVitals(facilityId);
  const byVisitId = facilityVitals.find((r) => r.visitId && r.visitId === visit.id);
  if (byVisitId) return byVisitId;

  if (visit.triagedAt) {
    return facilityVitals.find(
      (r) =>
        !r.visitId &&
        r.patientId === visit.patientId &&
        (!visit.checkedInAt || r.recordedAt >= visit.checkedInAt)
    );
  }
  return undefined;
}

export type SaveVitalsInput = {
  facilityId: string;
  patientId: string;
  visitId?: string;
  encounterId?: string;
  existingVitalsId?: string;
  hospitalNumber: string;
  patientName: string;
  bpSystolic?: number;
  bpDiastolic?: number;
  pulse?: number;
  tempC?: number;
  weightKg?: number;
  heightCm?: number;
  spo2?: number;
  respRate?: number;
  glucoseMgDl?: number;
  painScore?: number;
  avpu?: 'Alert' | 'Voice' | 'Pain' | 'Unresponsive';
  supplementalO2?: boolean;
  routedDepartment?: string;
  routedDoctor?: string;
  notes?: string;
  recordedBy?: string;
};

export function saveVitals(input: SaveVitalsInput): VitalsRecord {
  const all = read();

  // Enforce single vitals entry per triage visit: edit in-place if this visit already has logged vitals.
  let existingIndex = -1;
  if (input.existingVitalsId) {
    existingIndex = all.findIndex(
      (r) => r.facilityId === input.facilityId && r.id === input.existingVitalsId
    );
  }
  if (existingIndex === -1 && input.visitId) {
    existingIndex = all.findIndex(
      (r) => r.facilityId === input.facilityId && r.visitId === input.visitId
    );
  }
  const existing = existingIndex >= 0 ? all[existingIndex] : undefined;

  const prior = all
    .filter(
      (r) =>
        r.facilityId === input.facilityId &&
        r.patientId === input.patientId &&
        (!existing || r.id !== existing.id)
    )
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
    .slice(0, 5);

  let patientCtx: { dob?: string; sex?: string; chronicConditions?: string[] } | undefined;
  try {
    const p = getPatient(input.patientId);
    if (p) {
      patientCtx = {
        dob: p.dob,
        sex: p.sex,
        chronicConditions: p.chronicConditions,
      };
    }
  } catch {
    /* ignore */
  }

  const assessment = evaluateVitalDeterioration(
    {
      bpSystolic: input.bpSystolic,
      bpDiastolic: input.bpDiastolic,
      pulse: input.pulse,
      tempC: input.tempC,
      spo2: input.spo2,
      respRate: input.respRate,
      avpu: input.avpu,
      supplementalO2: input.supplementalO2,
    },
    prior.map((p) => ({
      bpSystolic: p.bpSystolic,
      bpDiastolic: p.bpDiastolic,
      pulse: p.pulse,
      tempC: p.tempC,
      spo2: p.spo2,
      respRate: p.respRate,
      avpu: p.avpu,
      supplementalO2: p.supplementalO2,
      recordedAt: p.recordedAt,
    })),
    patientCtx
  );

  const urgency = assessment.urgency;
  const nowIso = new Date().toISOString();
  const row: VitalsRecord = existing
    ? {
        ...existing,
        visitId: input.visitId || existing.visitId,
        encounterId: input.encounterId || existing.encounterId,
        hospitalNumber: input.hospitalNumber || existing.hospitalNumber,
        patientName: input.patientName || existing.patientName,
        bpSystolic: input.bpSystolic,
        bpDiastolic: input.bpDiastolic,
        pulse: input.pulse,
        tempC: input.tempC,
        weightKg: input.weightKg,
        heightCm: input.heightCm !== undefined ? input.heightCm : existing.heightCm,
        spo2: input.spo2,
        respRate: input.respRate,
        glucoseMgDl: input.glucoseMgDl !== undefined ? input.glucoseMgDl : existing.glucoseMgDl,
        painScore: input.painScore !== undefined ? input.painScore : existing.painScore,
        avpu: input.avpu !== undefined ? input.avpu : existing.avpu,
        supplementalO2:
          input.supplementalO2 !== undefined ? input.supplementalO2 : existing.supplementalO2,
        routedDepartment: input.routedDepartment || existing.routedDepartment,
        routedDoctor: input.routedDoctor || existing.routedDoctor,
        notes: input.notes,
        urgency,
        news2Score: assessment.news2.total,
        news2Risk: assessment.news2.riskLevel,
        qsofaScore: assessment.qsofa.score,
        shockIndex: assessment.shockIndex ?? undefined,
        deteriorationAlerts: assessment.alerts,
        updatedAt: nowIso,
        updatedBy: input.recordedBy || existing.recordedBy,
        editCount: (existing.editCount || 0) + 1,
      }
    : {
        id: `VIT-${Date.now().toString(36).toUpperCase()}`,
        facilityId: input.facilityId,
        patientId: input.patientId,
        visitId: input.visitId,
        encounterId: input.encounterId,
        hospitalNumber: input.hospitalNumber,
        patientName: input.patientName,
        bpSystolic: input.bpSystolic,
        bpDiastolic: input.bpDiastolic,
        pulse: input.pulse,
        tempC: input.tempC,
        weightKg: input.weightKg,
        heightCm: input.heightCm,
        spo2: input.spo2,
        respRate: input.respRate,
        glucoseMgDl: input.glucoseMgDl,
        painScore: input.painScore,
        avpu: input.avpu,
        supplementalO2: input.supplementalO2,
        routedDepartment: input.routedDepartment,
        routedDoctor: input.routedDoctor,
        notes: input.notes,
        urgency,
        news2Score: assessment.news2.total,
        news2Risk: assessment.news2.riskLevel,
        qsofaScore: assessment.qsofa.score,
        shockIndex: assessment.shockIndex ?? undefined,
        deteriorationAlerts: assessment.alerts,
        recordedBy: input.recordedBy,
        recordedAt: nowIso,
      };

  if (existingIndex >= 0) {
    const nextList = [...all];
    nextList[existingIndex] = row;
    write(nextList);
  } else {
    write([row, ...all]);
  }

  // Attach to active ReceptionVisit on the live queue
  const bpStr =
    input.bpSystolic && input.bpDiastolic ? `${input.bpSystolic}/${input.bpDiastolic}` : undefined;
  const summaryParts: string[] = [];
  if (bpStr) summaryParts.push(`BP ${bpStr}`);
  if (input.pulse) summaryParts.push(`HR ${input.pulse}`);
  if (input.tempC) summaryParts.push(`${input.tempC}°C`);
  if (input.spo2) summaryParts.push(`SpO₂ ${input.spo2}%`);
  if (input.weightKg) summaryParts.push(`${input.weightKg}kg`);
  summaryParts.push(`NEWS2 ${assessment.news2.total}`);
  if (assessment.qsofa.score >= 2) summaryParts.push(`qSOFA ${assessment.qsofa.score}/3`);

  try {
    attachVitalsToVisit(
      input.facilityId,
      input.patientId,
      {
        triageUrgency: urgency,
        vitalsSummary: summaryParts.join(' · ') || 'Vitals on file',
        vitalsBp: bpStr,
        vitalsPulse: input.pulse,
        vitalsTemp: input.tempC,
        vitalsSpo2: input.spo2,
        vitalsWeight: input.weightKg,
      },
      input.visitId
    );
  } catch {
    /* ignore */
  }

  // Attach to longitudinal clinical chart (addVital upserts by id so edits do not duplicate)
  try {
    addVital({
      id: row.id,
      facilityId: input.facilityId,
      patientId: input.patientId,
      at: row.updatedAt || row.recordedAt,
      bpSys: input.bpSystolic,
      bpDia: input.bpDiastolic,
      hr: input.pulse,
      rr: input.respRate,
      temp: input.tempC,
      spo2: input.spo2,
      weightKg: input.weightKg,
      recordedBy: input.recordedBy || row.recordedBy || 'Nurse',
    });
  } catch {
    /* ignore */
  }

  // Route: vitals done → doctor can take patient (still waiting until Call/open)
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('medcore-opd-stage', {
          detail: {
            facilityId: input.facilityId,
            patientId: input.patientId,
            visitId: input.visitId,
            hospitalNumber: input.hospitalNumber,
            stage: 'vitals_done',
            edited: Boolean(existing),
            department: row.routedDepartment,
            doctor: row.routedDoctor,
            urgency,
            news2Score: assessment.news2.total,
            qsofaScore: assessment.qsofa.score,
          },
        })
      );
    }
  } catch {
    /* ignore */
  }

  if (urgency === 'critical' || urgency === 'urgent') {
    const leadAlert = assessment.alerts[0] ? ` · ${assessment.alerts[0]}` : '';
    try {
      pushNotification({
        facilityId: input.facilityId,
        level: urgency === 'critical' ? 'critical' : 'important',
        title: `${urgency === 'critical' ? 'CRITICAL Deterioration' : 'Urgent vitals'} (NEWS2 ${assessment.news2.total})`,
        body: `${input.patientName} · ${input.hospitalNumber} — ${summaryParts.join(' · ')}${leadAlert}`,
        module: 'doctor-portal',
        roleHint: 'doctor',
        patientId: input.patientId,
      });
    } catch {
      /* ignore */
    }

    // Server-side safety audit & real-time clinician escalation
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      void fetch('/api/ai/clinical-safety', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'evaluate_vitals',
          facilityId: input.facilityId,
          patientId: input.patientId,
          hospitalNumber: input.hospitalNumber,
          patientName: input.patientName,
          vitals: {
            bpSystolic: input.bpSystolic,
            bpDiastolic: input.bpDiastolic,
            pulse: input.pulse,
            tempC: input.tempC,
            spo2: input.spo2,
            respRate: input.respRate,
            avpu: input.avpu,
            supplementalO2: input.supplementalO2,
          },
          priorVitals: prior.slice(0, 3),
          patientContext: patientCtx,
        }),
      }).catch(() => {});
    }
  }

  return row;
}

/** Explicitly edit an already-logged vitals record by ID */
export function updateVitals(
  vitalsId: string,
  input: Omit<SaveVitalsInput, 'existingVitalsId'>
): VitalsRecord {
  return saveVitals({ ...input, existingVitalsId: vitalsId });
}

export function subscribeVitals(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const fn = () => cb();
  window.addEventListener('medcore-vitals', fn);
  window.addEventListener('medcore-admin-sync', fn);
  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel('medcore_triage');
    bc.onmessage = (e) => { if (e.data?.type === 'vitals') cb(); };
  } catch { /* ignore */ }
  return () => {
    window.removeEventListener('medcore-vitals', fn);
    window.removeEventListener('medcore-admin-sync', fn);
    try { bc?.close(); } catch { /* ignore */ }
  };
}
