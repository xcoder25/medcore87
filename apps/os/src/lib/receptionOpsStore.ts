/**
 * Reception operations — visits, queue, appointments, POS payments (local realtime)
 */
import { publishFacilityData, FACILITY_KEYS } from './roleSyncBus';
import { getActiveFacilityId } from './adminRealtimeStore';
import { listPatients, type FacilityPatient } from './patientRegistryStore';
import {
  autoBindAppointmentToHealthCard,
  autoBindVisitToHealthCard,
  markBoundAppointmentConfirmed,
} from './healthCardAiBinding';

export const RECEPTION_OPS_KEY = 'medcore_os_reception_ops_v2';

export type VisitType = 'appointment' | 'walkin' | 'emergency' | 'referral';

export type EncounterStatus =
  | 'REGISTERED'
  | 'WAITING_FOR_TRIAGE'
  | 'TRIAGE_IN_PROGRESS'
  | 'TRIAGE_COMPLETED'
  | 'WAITING_FOR_DOCTOR'
  | 'IN_CONSULTATION'
  | 'ADMITTED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export type QueueStatus =
  | 'waiting'
  | 'called'
  | 'with_provider'
  | 'admitted'
  | 'completed'
  | 'no_show'
  | 'cancelled'
  | EncounterStatus
  | 'registered'
  | 'waiting_for_triage'
  | 'triage_in_progress'
  | 'triage_completed'
  | 'waiting_for_doctor'
  | 'in_consultation';

export type PaymentStatus = 'pending' | 'paid' | 'hmo' | 'waived' | 'partial';
export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'pos' | 'hmo' | 'waiver';

export interface ReceptionVisit {
  id: string;
  encounterId?: string;
  encounterStatus?: EncounterStatus;
  patientId: string;
  hospitalNumber: string;
  patientName: string;
  facilityId: string;
  department: string;
  doctor: string;
  visitType: VisitType;
  category?: string;
  priority?: 'normal' | 'urgent' | 'emergency';
  reason?: string;
  paymentStatus: PaymentStatus;
  amount?: number;
  queueNumber: string;
  status: QueueStatus;
  checkedInAt: string;
  estimatedWaitMin?: number;
  appointmentTime?: string;
  appointmentId?: string;
  aiReminderSent?: boolean;
  triageUrgency?: 'routine' | 'urgent' | 'critical';
  vitalsSummary?: string;
  vitalsBp?: string;
  vitalsPulse?: number;
  vitalsTemp?: number;
  vitalsSpo2?: number;
  vitalsWeight?: number;
  triagedAt?: string;
  triagedBy?: string;
  presentingComplaints?: string;
  initialNursingAssessment?: string;
  admittedWard?: string;
  admittedBed?: string;
  admittedAt?: string;
  completedAt?: string;
}

export interface ReceptionAppointment {
  id: string;
  patientId: string;
  hospitalNumber: string;
  patientName: string;
  facilityId: string;
  department: string;
  doctor: string;
  scheduledAt: string; // ISO
  reason?: string;
  status: 'booked' | 'arrived' | 'cancelled' | 'completed' | 'no_show';
  createdAt: string;
}

export interface ReceptionPayment {
  id: string;
  facilityId: string;
  patientId: string;
  patientName: string;
  hospitalNumber: string;
  visitId?: string;
  amount: number;
  method: PaymentMethod;
  purpose: string;
  reference: string;
  status: 'success' | 'failed' | 'pending';
  createdAt: string;
  cashier?: string;
}

export interface ReceptionDayStats {
  patientsHandled: number;
  appointments: number;
  waiting: number;
  checkIns: number;
  completed: number;
  collected: number;
  bookedToday: number;
}

type OpsState = {
  visits: ReceptionVisit[];
  queueSeq: Record<string, number>;
  appointments: ReceptionAppointment[];
  payments: ReceptionPayment[];
};

function load(): OpsState {
  if (typeof window === 'undefined') {
    return { visits: [], queueSeq: {}, appointments: [], payments: [] };
  }
  try {
    const raw = localStorage.getItem(RECEPTION_OPS_KEY);
    if (!raw) return { visits: [], queueSeq: {}, appointments: [], payments: [] };
    const p = JSON.parse(raw);
    return {
      visits: Array.isArray(p.visits) ? p.visits : [],
      queueSeq: p.queueSeq || {},
      appointments: Array.isArray(p.appointments) ? p.appointments : [],
      payments: Array.isArray(p.payments) ? p.payments : [],
    };
  } catch {
    return { visits: [], queueSeq: {}, appointments: [], payments: [] };
  }
}

function save(state: OpsState) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(RECEPTION_OPS_KEY, JSON.stringify(state));
  window.dispatchEvent(new CustomEvent('medcore-reception-ops', { detail: state }));
  window.dispatchEvent(new CustomEvent('medcore-admin-sync', { detail: { key: RECEPTION_OPS_KEY } }));
  const fid =
    state.visits[0]?.facilityId ||
    state.appointments[0]?.facilityId ||
    (typeof getActiveFacilityId === 'function' ? getActiveFacilityId() : '') ||
    'IGH-EKT';
  publishFacilityData(fid, FACILITY_KEYS.reception, state);
  try {
    const bc = new BroadcastChannel('medcore_reception');
    bc.postMessage({ type: 'ops', state });
    bc.close();
  } catch { /* ignore */ }
}

function normFac(v?: string | null): string {
  return String(v || '').trim().toUpperCase();
}

export function listVisits(facilityId: string): ReceptionVisit[] {
  const fid = normFac(facilityId);
  return load().visits.filter((v) => normFac(v.facilityId) === fid);
}

export function todayVisits(facilityId: string): ReceptionVisit[] {
  const day = new Date().toISOString().slice(0, 10);
  return listVisits(facilityId).filter((v) => v.checkedInAt.slice(0, 10) === day);
}

export function dayStats(facilityId: string): ReceptionDayStats {
  const tvs = todayVisits(facilityId);
  const day = new Date().toISOString().slice(0, 10);
  const appts = load().appointments.filter(
    (a) => a.facilityId === facilityId && a.scheduledAt.slice(0, 10) === day
  );
  return {
    patientsHandled: tvs.length,
    appointments: tvs.filter((v) => v.visitType === 'appointment').length,
    waiting: tvs.filter((v) => v.status === 'waiting' || v.status === 'called').length,
    checkIns: tvs.length,
    completed: tvs.filter((v) => v.status === 'completed').length,
    collected: load()
      .payments.filter(
        (p) => p.facilityId === facilityId && p.createdAt.slice(0, 10) === day && p.status === 'success'
      )
      .reduce((s, p) => s + p.amount, 0),
    bookedToday: appts.filter((a) => a.status === 'booked' || a.status === 'arrived').length,
  };
}

function nextQueue(department: string): string {
  const state = load();
  const letter = (department || 'OPD').replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase() || 'A';
  const key = letter;
  const n = (state.queueSeq[key] || 0) + 1;
  state.queueSeq[key] = n;
  save(state);
  return `${letter}-${String(n).padStart(3, '0')}`;
}

export function createPatientEncounter(input: {
  patient: FacilityPatient;
  facilityId: string;
  department?: string;
  doctor?: string;
  visitType?: VisitType;
  category?: string;
  priority?: 'normal' | 'urgent' | 'emergency';
  reason?: string;
  paymentStatus?: ReceptionVisit['paymentStatus'];
  amount?: number;
  appointmentTime?: string;
  appointmentId?: string;
}): ReceptionVisit {
  const state = load();
  const dept = input.department || 'General OPD';
  const queueNumber = nextQueue(dept);
  const now = new Date();
  const year = now.getFullYear();
  const seq = Math.floor(10000 + Math.random() * 90000);
  const encounterId = `ENC-${year}-${seq}`;
  const isEmergency = input.priority === 'emergency' || input.visitType === 'emergency';

  const visit: ReceptionVisit = {
    id: `V-${Date.now().toString(36).toUpperCase()}`,
    encounterId,
    encounterStatus: 'WAITING_FOR_TRIAGE',
    patientId: input.patient.id,
    hospitalNumber: input.patient.hospitalNumber,
    patientName: [input.patient.firstName, input.patient.lastName].filter(Boolean).join(' '),
    facilityId: input.facilityId,
    department: dept,
    doctor: input.doctor || 'Any available',
    visitType: input.visitType || (isEmergency ? 'emergency' : 'walkin'),
    category: input.category || (isEmergency ? 'Emergency (A&E)' : 'Outpatient (OPD)'),
    priority: input.priority || (isEmergency ? 'emergency' : 'normal'),
    reason: input.reason || (isEmergency ? 'Emergency Presentation' : 'General Consultation'),
    paymentStatus: input.paymentStatus || (isEmergency ? 'waived' : 'pending'),
    amount: input.amount ?? (isEmergency ? 10000 : 5000),
    queueNumber,
    status: 'waiting',
    checkedInAt: now.toISOString(),
    estimatedWaitMin: isEmergency ? 0 : input.priority === 'urgent' ? 5 : 12,
    appointmentTime: input.appointmentTime,
    appointmentId: input.appointmentId,
    aiReminderSent: false,
    triageUrgency: isEmergency ? 'critical' : input.priority === 'urgent' ? 'urgent' : 'routine',
  };

  state.visits = [visit, ...state.visits];
  if (input.appointmentId) {
    state.appointments = state.appointments.map((a) =>
      a.id === input.appointmentId ? { ...a, status: 'arrived' as const } : a
    );
  }
  save(state);
  try {
    autoBindVisitToHealthCard(visit);
  } catch { /* ignore */ }
  return visit;
}

export function checkInPatient(input: {
  patient: FacilityPatient;
  facilityId: string;
  department: string;
  doctor: string;
  visitType: VisitType;
  category?: string;
  priority?: 'normal' | 'urgent' | 'emergency';
  reason?: string;
  paymentStatus: ReceptionVisit['paymentStatus'];
  amount?: number;
  appointmentTime?: string;
  appointmentId?: string;
}): ReceptionVisit {
  return createPatientEncounter(input);
}

export function updateVisitStatus(visitId: string, status: QueueStatus) {
  const state = load();
  let changedVisit: ReceptionVisit | undefined;
  const now = new Date().toISOString();
  state.visits = state.visits.map((v) => {
    if (v.id !== visitId) return v;
    const nextEncounterStatus: EncounterStatus | undefined =
      status === 'with_provider' || status === 'in_consultation' || status === 'IN_CONSULTATION'
        ? 'IN_CONSULTATION'
        : status === 'completed' || status === 'COMPLETED'
          ? 'COMPLETED'
          : status === 'admitted' || status === 'ADMITTED'
            ? 'ADMITTED'
            : status === 'cancelled' || status === 'CANCELLED'
              ? 'CANCELLED'
              : status === 'no_show' || status === 'NO_SHOW'
                ? 'NO_SHOW'
                : v.encounterStatus;
    changedVisit = {
      ...v,
      status,
      encounterStatus: nextEncounterStatus,
      completedAt:
        status === 'completed' || status === 'COMPLETED' ? v.completedAt || now : v.completedAt,
    };
    return changedVisit;
  });
  save(state);
  if (changedVisit) {
    try {
      autoBindVisitToHealthCard(changedVisit);
    } catch { /* ignore */ }
  }
}

/**
 * Nigerian OPD stage automation (public hospital pattern):
 * waiting → called (desk) → with_provider (doctor opens consult) → completed (consult/orders done)
 * Payment is a gate (Accounts), not a queue-stage button on the clinical path.
 */
export function markPatientWithProvider(
  facilityId: string,
  patientRef: string,
  doctorName?: string
): ReceptionVisit | null {
  const state = load();
  const fid = normFac(facilityId);
  const ref = (patientRef || '').trim().toLowerCase();
  let updated: ReceptionVisit | null = null;
  state.visits = state.visits.map((v) => {
    if (normFac(v.facilityId) !== fid) return v;
    if (v.status === 'completed' || v.status === 'cancelled' || v.status === 'no_show') return v;
    const match =
      v.id.toLowerCase() === ref ||
      v.patientId.toLowerCase() === ref ||
      v.hospitalNumber.toLowerCase() === ref ||
      v.patientName.toLowerCase() === ref;
    if (!match) return v;
    if (v.status === 'waiting' || v.status === 'called' || v.status === 'with_provider') {
      updated = {
        ...v,
        status: 'with_provider',
        encounterStatus: 'IN_CONSULTATION',
        doctor: doctorName?.trim() || v.doctor,
      };
      return updated;
    }
    return v;
  });
  if (updated) {
    save(state);
    try {
      autoBindVisitToHealthCard(updated);
    } catch { /* ignore */ }
  }
  return updated;
}

/**
 * Automated OPD encounter progression:
 * waiting -> in triage -> waiting doctor -> with doctor -> admitted / completed.
 * Never regresses a visit once admitted or completed.
 */
export function autoAdvancePatientVisitStage(
  facilityId: string,
  patientRef: string,
  targetStatus: 'in_consultation' | 'with_provider' | 'admitted' | 'completed',
  meta?: {
    visitId?: string;
    ward?: string;
    bed?: string;
    doctor?: string;
  }
): ReceptionVisit | null {
  const state = load();
  const ref = String(patientRef || '').trim().toLowerCase();
  const vid = String(meta?.visitId || '').trim();
  if (!ref && !vid) return null;

  const now = new Date().toISOString();
  const todayStr = now.slice(0, 10);
  let updated: ReceptionVisit | null = null;

  state.visits = state.visits.map((v) => {
    if (v.facilityId !== facilityId) return v;
    const isToday = (v.checkedInAt || '').slice(0, 10) === todayStr;
    const matchById = Boolean(vid && (v.id === vid || v.encounterId === vid));
    const matchByPatient =
      Boolean(ref) &&
      isToday &&
      (v.patientId.toLowerCase() === ref ||
        v.hospitalNumber.toLowerCase() === ref ||
        v.patientName.toLowerCase() === ref);

    if (!matchById && !matchByPatient) return v;

    const curLower = String(v.status || '').toLowerCase();
    // Terminal / ward admission guard: never regress completed/cancelled/no_show, and never downgrade admitted -> with_provider
    if (curLower === 'completed' || curLower === 'cancelled' || curLower === 'no_show') return v;
    if (curLower === 'admitted' && targetStatus !== 'admitted' && targetStatus !== 'completed') return v;

    updated = {
      ...v,
      status: targetStatus,
      encounterStatus:
        targetStatus === 'admitted'
          ? 'ADMITTED'
          : targetStatus === 'completed'
            ? 'COMPLETED'
            : 'IN_CONSULTATION',
      doctor: meta?.doctor?.trim() || v.doctor,
      admittedWard: targetStatus === 'admitted' ? (meta?.ward || v.admittedWard) : v.admittedWard,
      admittedBed: targetStatus === 'admitted' ? (meta?.bed || v.admittedBed) : v.admittedBed,
      admittedAt: targetStatus === 'admitted' ? (v.admittedAt || now) : v.admittedAt,
      completedAt: targetStatus === 'completed' ? now : v.completedAt,
    };
    return updated;
  });

  if (updated) {
    save(state);
    try {
      autoBindVisitToHealthCard(updated);
    } catch { /* ignore */ }
  }
  return updated;
}

/** After consult / prescription — complete active visit for patient */
export function markPatientConsultComplete(
  facilityId: string,
  patientRef: string
): ReceptionVisit | null {
  const state = load();
  const ref = (patientRef || '').toLowerCase();
  let updated: ReceptionVisit | null = null;
  state.visits = state.visits.map((v) => {
    if (v.facilityId !== facilityId) return v;
    if (v.status === 'completed' || v.status === 'admitted' || v.status === 'cancelled' || v.status === 'no_show') return v;
    const match =
      v.patientId.toLowerCase() === ref ||
      v.hospitalNumber.toLowerCase() === ref;
    if (!match) return v;
    if (v.status === 'with_provider' || v.status === 'called' || v.status === 'waiting') {
      updated = { ...v, status: 'completed', completedAt: new Date().toISOString() };
      return updated;
    }
    return v;
  });
  if (updated) {
    save(state);
    try {
      autoBindVisitToHealthCard(updated);
    } catch { /* ignore */ }
  }
  return updated;
}

/** Nurse Triage: attach recorded vitals & urgency directly to active visit */
export function attachVitalsToVisit(
  facilityId: string,
  patientRef: string,
  vitals: {
    triageUrgency: 'routine' | 'urgent' | 'critical';
    vitalsSummary: string;
    vitalsBp?: string;
    vitalsPulse?: number;
    vitalsTemp?: number;
    vitalsSpo2?: number;
    vitalsWeight?: number;
  },
  visitId?: string
): void {
  const state = load();
  const ref = (patientRef || '').toLowerCase();
  let changed = false;
  state.visits = state.visits.map((v) => {
    if (v.facilityId !== facilityId) return v;
    if (v.status === 'completed' || v.status === 'cancelled') return v;
    const match = visitId
      ? v.id === visitId
      : v.patientId.toLowerCase() === ref || v.hospitalNumber.toLowerCase() === ref;
    if (!match) return v;
    changed = true;
    return {
      ...v,
      triageUrgency: vitals.triageUrgency,
      vitalsSummary: vitals.vitalsSummary,
      vitalsBp: vitals.vitalsBp,
      vitalsPulse: vitals.vitalsPulse,
      vitalsTemp: vitals.vitalsTemp,
      vitalsSpo2: vitals.vitalsSpo2,
      vitalsWeight: vitals.vitalsWeight,
    };
  });
  if (changed) save(state);
}

/** Sync paymentStatus on visits when Accounts marks paid */
export function syncVisitPaymentFromAccounts(
  facilityId: string,
  patientRef: string,
  paymentStatus: PaymentStatus = 'paid'
): void {
  const state = load();
  const ref = (patientRef || '').toLowerCase();
  let changed = false;
  state.visits = state.visits.map((v) => {
    if (v.facilityId !== facilityId) return v;
    const match =
      v.patientId.toLowerCase() === ref || v.hospitalNumber.toLowerCase() === ref;
    if (!match) return v;
    if (v.paymentStatus === paymentStatus) return v;
    changed = true;
    return { ...v, paymentStatus };
  });
  if (changed) save(state);
}

/** Normalize doctor names for matching (Dr. X vs X) */
export function normalizeDoctorName(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/^dr\.?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whether a visit is assigned to this doctor (or open pool "Any available") */
export function visitAssignedToDoctor(visit: ReceptionVisit, doctorName: string): boolean {
  const assigned = normalizeDoctorName(visit.doctor);
  if (!assigned || assigned === 'any available' || assigned === 'any') return true;
  const me = normalizeDoctorName(doctorName);
  if (!me) return false;
  return assigned === me || assigned.includes(me) || me.includes(assigned);
}

/** Today's visits for a specific doctor (includes open-pool assignments) */
export function visitsForDoctor(facilityId: string, doctorName: string): ReceptionVisit[] {
  return todayVisits(facilityId).filter((v) => visitAssignedToDoctor(v, doctorName));
}

/** Re-assign a waiting visit to another doctor */
export function assignVisitDoctor(visitId: string, doctor: string): ReceptionVisit | null {
  const state = load();
  let updated: ReceptionVisit | null = null;
  state.visits = state.visits.map((v) => {
    if (v.id !== visitId) return v;
    updated = { ...v, doctor: doctor.trim() || 'Any available' };
    return updated;
  });
  if (updated) save(state);
  return updated;
}

export function markAiReminder(visitId: string) {
  const state = load();
  state.visits = state.visits.map((v) =>
    v.id === visitId ? { ...v, aiReminderSent: true } : v
  );
  save(state);
}

export function bookAppointment(input: Omit<ReceptionAppointment, 'id' | 'createdAt' | 'status'>): ReceptionAppointment {
  const state = load();
  const appt: ReceptionAppointment = {
    ...input,
    id: `AP-${Date.now().toString(36).toUpperCase()}`,
    status: 'booked',
    createdAt: new Date().toISOString(),
  };
  state.appointments = [appt, ...state.appointments];
  save(state);
  try {
    autoBindAppointmentToHealthCard(appt, {
      source: input.doctor && input.doctor !== 'Any available' ? 'doctor' : 'reception',
    });
  } catch { /* ignore */ }
  return appt;
}

export function updateAppointmentStatus(
  id: string,
  status: ReceptionAppointment['status']
): ReceptionAppointment | null {
  const state = load();
  let updated: ReceptionAppointment | null = null;
  state.appointments = state.appointments.map((a) => {
    if (a.id !== id) return a;
    updated = { ...a, status };
    return updated;
  });
  if (updated) {
    save(state);
    try {
      autoBindAppointmentToHealthCard(updated);
    } catch { /* ignore */ }
  }
  return updated;
}

export function listPatientAppointments(
  facilityId: string,
  ref: { patientId?: string; hospitalNumber?: string }
): ReceptionAppointment[] {
  const pid = (ref.patientId || '').trim().toUpperCase();
  const hn = (ref.hospitalNumber || '').trim().toUpperCase();
  return load()
    .appointments.filter(
      (a) =>
        a.facilityId === facilityId &&
        a.status !== 'cancelled' &&
        ((pid && (a.patientId || '').toUpperCase() === pid) ||
          (hn && (a.hospitalNumber || '').toUpperCase() === hn))
    )
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

/**
 * Scan-to-confirm an AI-bound appointment right from Reception Scan ID/QR:
 * marks the appointment arrived, checks patient into the OPD queue, and updates the Health Card binding.
 */
export function confirmAndCheckInBoundAppointment(
  facilityId: string,
  appointmentId: string
): { ok: boolean; appointment?: ReceptionAppointment; visit?: ReceptionVisit; error?: string } {
  const state = load();
  const appt = state.appointments.find(
    (a) => a.facilityId === facilityId && a.id === appointmentId
  );
  if (!appt) {
    return { ok: false, error: 'Appointment not found for this facility.' };
  }
  if (appt.status === 'cancelled') {
    return { ok: false, error: 'Cannot confirm a cancelled appointment.' };
  }

  const patients = listPatients(facilityId);
  const pt =
    patients.find(
      (p) =>
        p.id === appt.patientId ||
        (appt.hospitalNumber && p.hospitalNumber.toUpperCase() === appt.hospitalNumber.toUpperCase())
    ) ||
    ({
      id: appt.patientId || appt.hospitalNumber,
      hospitalNumber: appt.hospitalNumber || appt.patientId,
      firstName: appt.patientName.split(' ')[0] || appt.patientName,
      lastName: appt.patientName.split(' ').slice(1).join(' '),
      sex: 'Other',
      dob: '',
      phone: '',
      address: '',
      lga: '',
      facilityId,
      facilityName: facilityId,
      status: 'active',
      registeredAt: new Date().toISOString(),
    } as FacilityPatient);

  const arrivedAppt: ReceptionAppointment = { ...appt, status: 'arrived' };
  state.appointments = state.appointments.map((a) => (a.id === appt.id ? arrivedAppt : a));
  save(state);

  const visit = createPatientEncounter({
    patient: pt,
    facilityId,
    department: appt.department || 'General OPD',
    doctor: appt.doctor || 'Any available',
    visitType: 'appointment',
    reason: appt.reason || 'Confirmed Appointment Check-In',
    appointmentId: appt.id,
    appointmentTime: appt.scheduledAt?.slice(11, 16) || '',
    paymentStatus: 'pending',
  });

  try {
    autoBindAppointmentToHealthCard(arrivedAppt);
    markBoundAppointmentConfirmed(facilityId, appt.id, pt.id);
  } catch { /* ignore */ }

  return { ok: true, appointment: arrivedAppt, visit };
}

export function listAppointments(facilityId: string, day?: string): ReceptionAppointment[] {
  const d = day || new Date().toISOString().slice(0, 10);
  return load()
    .appointments.filter((a) => a.facilityId === facilityId && a.scheduledAt.slice(0, 10) === d)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

export function cancelAppointment(id: string) {
  const state = load();
  state.appointments = state.appointments.map((a) =>
    a.id === id ? { ...a, status: 'cancelled' as const } : a
  );
  save(state);
}

export function recordPayment(input: Omit<ReceptionPayment, 'id' | 'createdAt' | 'status' | 'reference'> & { reference?: string }): ReceptionPayment {
  const state = load();
  const pay: ReceptionPayment = {
    ...input,
    id: `PAY-${Date.now().toString(36).toUpperCase()}`,
    reference: input.reference || `POS-${Date.now().toString(36).toUpperCase()}`,
    status: 'success',
    createdAt: new Date().toISOString(),
  };
  state.payments = [pay, ...state.payments];
  if (input.visitId) {
    state.visits = state.visits.map((v) =>
      v.id === input.visitId
        ? {
          ...v,
          paymentStatus: input.method === 'hmo' ? 'hmo' : input.method === 'waiver' ? 'waived' : 'paid',
          amount: input.amount,
        }
        : v
    );
  }
  save(state);
  return pay;
}


/** When Accounts clears a patient, flip pending visits → paid (Front Desk queue badges) */
export function markVisitsPaidForPatient(
  facilityId: string,
  patientId: string,
  opts?: { hospitalNumber?: string; method?: PaymentStatus }
): void {
  const state = load();
  const method = opts?.method || 'paid';
  let changed = false;
  state.visits = state.visits.map((v) => {
    if (v.facilityId !== facilityId) return v;
    const match =
      v.patientId === patientId ||
      (!!opts?.hospitalNumber && v.hospitalNumber === opts.hospitalNumber);
    if (!match) return v;
    if (v.paymentStatus === 'paid' || v.paymentStatus === 'hmo' || v.paymentStatus === 'waived') return v;
    if (v.status === 'completed' || v.status === 'cancelled') return v;
    changed = true;
    return { ...v, paymentStatus: method };
  });
  if (changed) save(state);
}

export function todayPayments(facilityId: string): ReceptionPayment[] {
  const day = new Date().toISOString().slice(0, 10);
  return load().payments.filter(
    (p) => p.facilityId === facilityId && p.createdAt.slice(0, 10) === day
  );
}

export function subscribeReceptionOps(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => { };
  const fn = () => cb();
  window.addEventListener('medcore-reception-ops', fn);
  window.addEventListener('storage', fn);
  window.addEventListener('medcore-admin-sync', fn);
  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel('medcore_reception');
    bc.onmessage = () => cb();
  } catch { /* ignore */ }
  return () => {
    window.removeEventListener('medcore-reception-ops', fn);
    window.removeEventListener('storage', fn);
    window.removeEventListener('medcore-admin-sync', fn);
    try { bc?.close(); } catch { /* ignore */ }
  };
}

export function resetReceptionOps() {
  save({ visits: [], queueSeq: {}, appointments: [], payments: [] });
}


/** Disposition: complete visit with optional reason (home / referral / other) */
export function dischargePatientVisit(
  facilityId: string,
  patientRef: string,
  disposition: 'home' | 'referral' | 'left' | 'other' = 'home'
): ReceptionVisit | null {
  const v = markPatientConsultComplete(facilityId, patientRef);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('medcore-opd-stage', {
          detail: {
            facilityId,
            patientRef,
            stage: 'disposition',
            disposition,
          },
        })
      );
    }
  } catch {
    /* ignore */
  }
  return v;
}


/** Align visit paymentStatus with Accounts PAID rows (fixes stale pending badges) */
export function reconcileVisitPaymentsFromAccounts(
  facilityId: string,
  paidPatientRefs: string[]
): number {
  const refs = new Set(
    paidPatientRefs.map((r) => String(r || '').toLowerCase()).filter(Boolean)
  );
  if (!refs.size) return 0;
  const state = load();
  let n = 0;
  state.visits = state.visits.map((v) => {
    if (v.facilityId !== facilityId) return v;
    const hit =
      refs.has(v.patientId.toLowerCase()) ||
      refs.has(v.hospitalNumber.toLowerCase());
    if (!hit) return v;
    if (v.paymentStatus === 'paid' || v.paymentStatus === 'hmo' || v.paymentStatus === 'waived') {
      return v;
    }
    n += 1;
    return { ...v, paymentStatus: 'paid' as PaymentStatus };
  });
  if (n) save(state);
  return n;
}

/**
 * Super-intelligent handoff: when Accounts marks payment as PAID,
 * automatically ensure patient exists in the Triage Queue for nurse vitals & dept routing.
 */
export function ensureTriageVisitOnPaymentPaid(input: {
  facilityId: string;
  patientId: string;
  hospitalNumber: string;
  patientName: string;
  invoiceNumber?: string;
  amountNgn?: number;
}): ReceptionVisit {
  const state = load();
  const day = new Date().toISOString().slice(0, 10);
  const fid = input.facilityId || 'IGH-EKT';

  // Check if today visit already exists
  const existingIndex = state.visits.findIndex(
    (v) =>
      v.facilityId === fid &&
      (v.patientId === input.patientId || v.hospitalNumber === input.hospitalNumber) &&
      v.checkedInAt.slice(0, 10) === day &&
      v.status !== 'cancelled' &&
      v.status !== 'completed'
  );

  if (existingIndex >= 0) {
    const existing = state.visits[existingIndex];
    const updated: ReceptionVisit = {
      ...existing,
      paymentStatus: 'paid',
      status: existing.status === 'with_provider' ? 'with_provider' : 'waiting',
      department: existing.department && existing.department !== 'OPD' ? existing.department : 'Triage',
    };
    state.visits[existingIndex] = updated;
    save(state);
    return updated;
  }

  // Create new visit awaiting triage
  const letter = 'T';
  const n = (state.queueSeq[letter] || 0) + 1;
  state.queueSeq[letter] = n;
  const queueNumber = `T-${String(n).padStart(3, '0')}`;

  const newVisit: ReceptionVisit = {
    id: `V-TRG-${Date.now().toString(36).toUpperCase()}`,
    patientId: input.patientId,
    hospitalNumber: input.hospitalNumber,
    patientName: input.patientName,
    facilityId: fid,
    department: 'Triage',
    doctor: 'Triage Nurse',
    visitType: 'walkin',
    reason: 'Initial vitals collection & department routing',
    paymentStatus: 'paid',
    amount: input.amountNgn || 5000,
    queueNumber,
    status: 'waiting',
    checkedInAt: new Date().toISOString(),
    estimatedWaitMin: 6,
    triageUrgency: 'routine',
  };

  state.visits = [newVisit, ...state.visits];
  save(state);
  return newVisit;
}

/**
 * Triage nurse assigns collected vitals and routes patient to specific Department & Doctor.
 * Moves patient from Triage to Doctor's live consult queue.
 */
export function assignVisitTriageAndDepartment(input: {
  visitId: string;
  facilityId: string;
  department: string;
  doctor?: string;
  triageUrgency?: 'routine' | 'urgent' | 'critical';
  vitalsSummary?: string;
  vitalsBp?: string;
  vitalsPulse?: number;
  vitalsTemp?: number;
  vitalsSpo2?: number;
  vitalsWeight?: number;
  triagedBy?: string;
}): ReceptionVisit | null {
  const state = load();
  let updated: ReceptionVisit | null = null;
  const targetDept = (input.department || 'General OPD').trim();
  const targetDoctor = (input.doctor || 'Any available').trim();

  const hasExactVisitId = state.visits.some(
    (v) => v.facilityId === input.facilityId && v.id === input.visitId
  );

  state.visits = state.visits.map((v) => {
    if (v.facilityId !== input.facilityId) return v;
    const isTarget = hasExactVisitId
      ? v.id === input.visitId
      : (v.id === input.visitId || v.patientId === input.visitId || v.hospitalNumber === input.visitId) &&
        v.status !== 'completed' &&
        v.status !== 'cancelled' &&
        v.status !== 'no_show';
    if (!isTarget) {
      return v;
    }
    const preserveActiveStatus =
      v.status === 'with_provider' || v.status === 'admitted' || v.status === 'completed';
    const nextEncounterStatus: EncounterStatus =
      v.encounterStatus === 'IN_CONSULTATION' ||
      v.encounterStatus === 'ADMITTED' ||
      v.encounterStatus === 'COMPLETED'
        ? v.encounterStatus
        : 'WAITING_FOR_DOCTOR';
    updated = {
      ...v,
      department: targetDept,
      doctor: targetDoctor,
      encounterStatus: nextEncounterStatus,
      triageUrgency: input.triageUrgency || v.triageUrgency || 'routine',
      vitalsSummary: input.vitalsSummary || v.vitalsSummary,
      vitalsBp: input.vitalsBp || v.vitalsBp,
      vitalsPulse: input.vitalsPulse !== undefined ? input.vitalsPulse : v.vitalsPulse,
      vitalsTemp: input.vitalsTemp !== undefined ? input.vitalsTemp : v.vitalsTemp,
      vitalsSpo2: input.vitalsSpo2 !== undefined ? input.vitalsSpo2 : v.vitalsSpo2,
      vitalsWeight: input.vitalsWeight !== undefined ? input.vitalsWeight : v.vitalsWeight,
      triagedAt: v.triagedAt || new Date().toISOString(),
      triagedBy: input.triagedBy || v.triagedBy || 'Triage Nurse',
      status: preserveActiveStatus ? v.status : 'waiting', // now in doctor/destination queue waiting to be attended
    };
    return updated;
  });

  if (updated) {
    save(state);
    try {
      autoBindVisitToHealthCard(updated);
    } catch { /* ignore */ }
  }
  return updated;
}

