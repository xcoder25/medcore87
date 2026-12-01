/**
 * Closed-Loop EMR Referral & Real-Time External Inter-Facility Transfer Engine
 * ----------------------------------------------------------------------------
 * Models two distinct, production EMR state machines:
 *  1) Outpatient / Specialist Referrals (INTERNAL | EXTERNAL) with Prior Auth,
 *     automated C-CDA / FHIR R4 ServiceRequest + Task bundling, SLA timers,
 *     and closed-loop consult note return & reconciliation.
 *  2) Real-Time External Inter-Facility Transfers with EMTALA / clinical stabilization
 *     compliance, regional capacity bed-locks, EMS transport & active IV drip continuity,
 *     DICOMweb imaging references, HL7 v2 ADT^A03 / ADT^A01 + FHIR IPS Document Bundles,
 *     and offline paramedic QR handoff summaries.
 *
 * Powered by a deterministic, zero-latency Super AI Clinical Routing, Prior-Auth
 * Risk Prediction, Facility Bed Matching, and Transport Safety Intelligence engine.
 */

import { FACILITY_KEYS, publishFacilityData } from './roleSyncBus';
import { subscribeLocal } from './hospitalSync';

// ─── Shared Enums & Interoperability Types ───────────────────────────────────

export type ReferralType = 'INTERNAL' | 'EXTERNAL';
export type ReferralPriority = 'ROUTINE' | 'URGENT' | 'STAT';

export type ReferralFsmStatus =
  | 'DRAFT'
  | 'PENDING_AUTH'
  | 'AUTHORIZED'
  | 'READY_TO_SCHEDULE'
  | 'SENT'
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export type ExternalTransferReason =
  | 'HIGHER_LEVEL_OF_CARE'
  | 'SPECIALTY_SERVICE'
  | 'BED_CAPACITY'
  | 'PATIENT_REQUEST'
  | 'INSURANCE_REPATRIATION';

export type TransferAcuityLevel =
  | 'CRITICAL_CARE'
  | 'ALS'
  | 'BLS'
  | 'NON_EMERGENT';

export type TransferFsmStatus =
  | 'INITIATED'
  | 'BED_REQUESTED'
  | 'ACCEPTED'
  | 'TRANSPORT_DISPATCHED'
  | 'IN_TRANSIT'
  | 'ARRIVED'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export type TransportMode =
  | 'GROUND_AMBULANCE'
  | 'AIR_AMBULANCE'
  | 'MOBILE_ICU'
  | 'PRIVATE';

export type TransmissionChannel =
  | 'INTERNAL_WORKQUEUE'
  | 'FHIR_HIE'
  | 'DIRECT_CCDA'
  | 'HL7_V2_EFAX';

export interface CodedConcept {
  code: string;
  system: 'ICD-10-CM' | 'SNOMED-CT' | 'NUCC';
  display: string;
}

export interface ReferralAuthorization {
  payerName: string;
  policyNumber?: string;
  requiresPreAuth: boolean;
  status: 'NOT_REQUIRED' | 'PENDING' | 'APPROVED' | 'DENIED';
  authNumber?: string;
  authorizedVisitsCount: number;
  validFrom?: string;
  validTo?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  aiApprovalProbability?: number;
  aiRiskNotes?: string[];
}

export interface ClinicalSummarySnapshot {
  capturedAt: string;
  patientName: string;
  hospitalNumber: string;
  patientShid?: string;
  nationalId?: string;
  ageSex?: string;
  phone?: string;
  problemList: CodedConcept[];
  allergies: string[];
  homeMedications: string[];
  recentVitals?: {
    bp?: string;
    hr?: number;
    rr?: number;
    spo2?: number;
    tempC?: number;
    news2?: number;
    shockIndex?: number;
  };
  recentLabs: string[];
  imagingLinks: Array<{
    studyUid: string;
    modality: string;
    description: string;
    dicomWebUrl: string;
  }>;
  attachments: Array<{
    id: string;
    title: string;
    kind: 'consult_note' | 'lab_pdf' | 'imaging_report' | 'scan';
    attachedAt: string;
  }>;
  consentFlags: {
    generalDataSharing: boolean;
    sensitiveBehavioralHealth: boolean;
    sensitiveHivRecords: boolean;
    consentToken: string;
  };
}

export interface ConsultNoteReturn {
  specialistName: string;
  specialistFacility: string;
  returnedAt: string;
  summary: string;
  recommendations: string[];
  followUpPlan: string;
  reconciled: boolean;
  reconciledBy?: string;
  reconciledAt?: string;
  carePlanUpdated?: boolean;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  fromStatus?: string;
  toStatus?: string;
  detail: string;
  idempotencyKey?: string;
}

export interface ReferralSuperAiInsights {
  recommendedPathway: 'OUTPATIENT_REFERRAL' | 'EXTERNAL_EMERGENCY_TRANSFER';
  suggestedPriority: ReferralPriority;
  suggestedSpecialty: CodedConcept;
  suggestedIcd10: CodedConcept[];
  redFlags: string[];
  authApprovalProbability: number;
  missingDocumentation: string[];
  sbarDraft: string;
  slaHours: number;
  confidenceScore: number;
}

export interface ReferralOrder {
  id: string;
  facilityId: string;
  facilityName: string;
  patientId: string;
  patientName: string;
  hospitalNumber: string;
  encounterId?: string;
  orderingProvider: string;
  referralType: ReferralType;
  targetDepartment?: string;
  targetProvider?: string;
  externalFacilityId?: string;
  externalFacilityName?: string;
  specialty: CodedConcept;
  priority: ReferralPriority;
  status: ReferralFsmStatus;
  clinicalReason: string;
  icd10Codes: CodedConcept[];
  expirationDate: string;
  slaDeadline: string;
  transmissionChannel: TransmissionChannel;
  transmissionAttempts: number;
  idempotencyKey: string;
  authorization: ReferralAuthorization;
  clinicalSnapshot: ClinicalSummarySnapshot;
  appointment?: {
    appointmentId: string;
    scheduledFor: string;
    location: string;
    bookedBy: string;
  };
  consultReturn?: ConsultNoteReturn;
  aiInsights: ReferralSuperAiInsights;
  events: AuditEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface ActiveInfusion {
  id: string;
  drugName: string;
  concentration: string;
  flowRate: string;
  remainingVolumeMl: number;
  startedAt: string;
}

export interface TransferCompliance {
  patientStabilized: boolean;
  risksBenefitsExplained: boolean;
  patientOrProxyConsentSigned: boolean;
  consentSignedBy?: string;
  consentTimestamp?: string;
  acceptingPhysicianConfirmed: boolean;
  acceptingPhysicianName?: string;
  acceptingPhysicianContact?: string;
  acceptingPhysicianTimestamp?: string;
  emergencyProtocolVerified: boolean;
}

export interface TransferTransportLogistics {
  transportMode: TransportMode;
  emsAgency: string;
  ambulanceUnit?: string;
  dispatchTime?: string;
  departureTime?: string;
  estimatedArrivalTime?: string;
  arrivedTime?: string;
  bedChargesSuspendedAt?: string;
  requiredEquipment: string[];
}

export interface TransferSuperAiInsights {
  deteriorationRiskScore: number; // 0-100
  recommendedAcuity: TransferAcuityLevel;
  recommendedTransport: TransportMode;
  requiredEquipment: string[];
  clinicalWarnings: string[];
  complianceBlockers: string[];
  recommendedFacilityId: string;
  recommendedFacilityName: string;
  facilityRationale: string;
  sbarHandoffSummary: string;
}

export interface ExternalTransferRequest {
  id: string;
  sourceFacilityId: string;
  sourceFacilityName: string;
  sourceEncounterId?: string;
  sourceBedLabel?: string;
  patientId: string;
  patientName: string;
  hospitalNumber: string;
  sendingProvider: string;
  receivingFacilityId: string;
  receivingFacilityName: string;
  receivingSpecialty: string;
  transferReason: ExternalTransferReason;
  acuityLevel: TransferAcuityLevel;
  status: TransferFsmStatus;
  clinicalSummary: string;
  bedLock?: {
    bedLockId: string;
    ward: string;
    bedCategory: string;
    reservedUntil: string;
    confirmedBy?: string;
  };
  compliance: TransferCompliance;
  transport: TransferTransportLogistics;
  activeInfusions: ActiveInfusion[];
  marDosesGiven: string[];
  handoffPacket: ClinicalSummarySnapshot;
  offlineBackupCode: string;
  receivingPortalLink: string;
  receivingOutcome?: {
    confirmedArrivedBy: string;
    arrivedAt: string;
    admittedWard: string;
    dischargeSummary?: string;
    closedAt?: string;
  };
  aiInsights: TransferSuperAiInsights;
  events: AuditEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface RegionalFacilityCapacity {
  facilityId: string;
  name: string;
  tier: 'Tertiary Teaching' | 'Quaternary Specialist' | 'General Hospital' | 'Trauma / Heart Center';
  distanceKm: number;
  etaMinutes: number;
  availableBeds: {
    icu: number;
    resus: number;
    maternity: number;
    nicu: number;
    general: number;
  };
  capabilities: string[];
  acceptingTransfers: boolean;
  onCallDeskPhone: string;
  fhirEndpoint: string;
}

export interface ReferralTransferState {
  referrals: ReferralOrder[];
  transfers: ExternalTransferRequest[];
  updatedAt: string;
}

// ─── Regional Capacity Directory (Akwa Ibom / Regional HIE Network) ───────────

export const REGIONAL_CAPACITY_NETWORK: RegionalFacilityCapacity[] = [
  {
    facilityId: 'UUTH-UYO',
    name: 'University of Uyo Teaching Hospital (UUTH)',
    tier: 'Tertiary Teaching',
    distanceKm: 42,
    etaMinutes: 48,
    availableBeds: { icu: 4, resus: 3, maternity: 6, nicu: 3, general: 18 },
    capabilities: ['Neurosurgery', 'Cardiology', 'Trauma Level 1', 'ICU', 'NICU', 'CT / MRI', 'High-Risk Obstetrics', 'Dialysis', 'Oncology'],
    acceptingTransfers: true,
    onCallDeskPhone: '+234-803-UUTH-911',
    fhirEndpoint: 'https://hie.uuth-uyo.ng/fhir/r4',
  },
  {
    facilityId: 'ISH-UYO',
    name: 'Ibom Specialist Hospital, Uyo',
    tier: 'Quaternary Specialist',
    distanceKm: 46,
    etaMinutes: 52,
    availableBeds: { icu: 5, resus: 2, maternity: 3, nicu: 2, general: 14 },
    capabilities: ['Cardiology', 'Cath Lab', 'Neurosurgery', 'Orthopaedics', 'ICU', 'CT / MRI', 'Dialysis', 'Vascular Surgery', 'Ophthalmology'],
    acceptingTransfers: true,
    onCallDeskPhone: '+234-809-ISH-4000',
    fhirEndpoint: 'https://hie.ibomspecialist.ng/fhir/r4',
  },
  {
    facilityId: 'IGH-EKT',
    name: 'Immanuel General Hospital, Eket',
    tier: 'General Hospital',
    distanceKm: 8,
    etaMinutes: 14,
    availableBeds: { icu: 1, resus: 4, maternity: 8, nicu: 2, general: 22 },
    capabilities: ['Emergency Resus', 'General Surgery', 'Obstetrics & Gynaecology', 'Paediatrics', 'Internal Medicine', 'Laboratory'],
    acceptingTransfers: true,
    onCallDeskPhone: '+234-802-IGH-2210',
    fhirEndpoint: 'https://hie.igh-eket.aks.gov.ng/fhir/r4',
  },
  {
    facilityId: 'GH-IKP',
    name: 'General Hospital, Ikot Ekpene',
    tier: 'General Hospital',
    distanceKm: 58,
    etaMinutes: 64,
    availableBeds: { icu: 1, resus: 2, maternity: 5, nicu: 1, general: 16 },
    capabilities: ['Emergency Resus', 'General Surgery', 'Obstetrics & Gynaecology', 'Orthopaedics', 'Paediatrics'],
    acceptingTransfers: true,
    onCallDeskPhone: '+234-805-GHIKP-112',
    fhirEndpoint: 'https://hie.gh-ikot-ekpene.aks.gov.ng/fhir/r4',
  },
  {
    facilityId: 'STL-ANUA',
    name: "St. Luke's Hospital, Anua (Uyo)",
    tier: 'General Hospital',
    distanceKm: 40,
    etaMinutes: 45,
    availableBeds: { icu: 2, resus: 3, maternity: 9, nicu: 4, general: 20 },
    capabilities: ['High-Risk Obstetrics', 'NICU', 'Paediatrics', 'General Surgery', 'Ophthalmology', 'Internal Medicine'],
    acceptingTransfers: true,
    onCallDeskPhone: '+234-803-ANUA-778',
    fhirEndpoint: 'https://hie.stlukesanua.ng/fhir/r4',
  },
];

// ─── Structured Specialties (SNOMED CT) & ICD-10 Library ─────────────────────

export const SPECIALTY_CATALOG: CodedConcept[] = [
  { code: '394579002', system: 'SNOMED-CT', display: 'Cardiology' },
  { code: '394610002', system: 'SNOMED-CT', display: 'Neurosurgery' },
  { code: '394585009', system: 'SNOMED-CT', display: 'Obstetrics & Gynaecology' },
  { code: '394588006', system: 'SNOMED-CT', display: 'Paediatrics & NICU' },
  { code: '394801008', system: 'SNOMED-CT', display: 'Orthopaedic & Trauma Surgery' },
  { code: '394609007', system: 'SNOMED-CT', display: 'General Surgery' },
  { code: '394589003', system: 'SNOMED-CT', display: 'Nephrology & Dialysis' },
  { code: '394591006', system: 'SNOMED-CT', display: 'Neurology & Stroke' },
  { code: '394594003', system: 'SNOMED-CT', display: 'Ophthalmology' },
  { code: '394587001', system: 'SNOMED-CT', display: 'Psychiatry & Behavioral Health' },
  { code: '394593009', system: 'SNOMED-CT', display: 'Medical Oncology' },
  { code: '394577000', system: 'SNOMED-CT', display: 'Critical Care / ICU' },
];

export const COMMON_ICD10_CATALOG: CodedConcept[] = [
  { code: 'I21.9', system: 'ICD-10-CM', display: 'Acute myocardial infarction (STEMI / ACS)' },
  { code: 'I63.9', system: 'ICD-10-CM', display: 'Acute ischaemic stroke / CVA' },
  { code: 'O15.0', system: 'ICD-10-CM', display: 'Eclampsia in pregnancy' },
  { code: 'O72.1', system: 'ICD-10-CM', display: 'Postpartum haemorrhage (PPH)' },
  { code: 'S06.5', system: 'ICD-10-CM', display: 'Traumatic subdural / head haemorrhage' },
  { code: 'A41.9', system: 'ICD-10-CM', display: 'Sepsis / Septic shock' },
  { code: 'N18.6', system: 'ICD-10-CM', display: 'End-stage renal disease requiring dialysis' },
  { code: 'E11.65', system: 'ICD-10-CM', display: 'Type 2 diabetes with hyperglycaemia / DKA' },
  { code: 'I10', system: 'ICD-10-CM', display: 'Essential hypertension (resistant / crisis)' },
  { code: 'P22.0', system: 'ICD-10-CM', display: 'Neonatal respiratory distress syndrome' },
  { code: 'K35.80', system: 'ICD-10-CM', display: 'Acute appendicitis / surgical abdomen' },
  { code: 'H25.9', system: 'ICD-10-CM', display: 'Senile cataract for surgical extraction' },
];

// ─── Strict Finite State Machine Transition Guards ───────────────────────────

export const REFERRAL_ALLOWED_TRANSITIONS: Record<ReferralFsmStatus, ReferralFsmStatus[]> = {
  DRAFT: ['PENDING_AUTH', 'READY_TO_SCHEDULE', 'SENT', 'CANCELLED'],
  PENDING_AUTH: ['AUTHORIZED', 'CANCELLED', 'EXPIRED'],
  AUTHORIZED: ['READY_TO_SCHEDULE', 'SENT', 'SCHEDULED', 'CANCELLED', 'EXPIRED'],
  READY_TO_SCHEDULE: ['SCHEDULED', 'CANCELLED', 'EXPIRED'],
  SENT: ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED'],
  SCHEDULED: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
};

export const TRANSFER_ALLOWED_TRANSITIONS: Record<TransferFsmStatus, TransferFsmStatus[]> = {
  INITIATED: ['BED_REQUESTED', 'ACCEPTED', 'REJECTED', 'CANCELLED'],
  BED_REQUESTED: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['TRANSPORT_DISPATCHED', 'CANCELLED'],
  TRANSPORT_DISPATCHED: ['IN_TRANSIT', 'CANCELLED'],
  IN_TRANSIT: ['ARRIVED', 'CANCELLED'],
  ARRIVED: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

export function canTransitionReferral(from: ReferralFsmStatus, to: ReferralFsmStatus): boolean {
  return REFERRAL_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canTransitionTransfer(from: TransferFsmStatus, to: TransferFsmStatus): boolean {
  return TRANSFER_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

// ─── Deterministic Helpers ───────────────────────────────────────────────────

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
}

function makeId(prefix: string, seed: string): string {
  return `${prefix}-${stableHash(`${seed}|${Date.now()}`)}`;
}

function slaHoursForPriority(priority: ReferralPriority): number {
  if (priority === 'STAT') return 4;
  if (priority === 'URGENT') return 24;
  return 72;
}

export function computeSlaStatus(
  slaDeadlineIso: string,
  status: ReferralFsmStatus,
  nowMs = Date.now()
): { status: 'ON_TRACK' | 'AT_RISK' | 'BREACHED' | 'MET'; hoursRemaining: number } {
  if (['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(status)) {
    return { status: 'MET', hoursRemaining: 0 };
  }
  const deadlineMs = Date.parse(slaDeadlineIso);
  if (!Number.isFinite(deadlineMs)) return { status: 'ON_TRACK', hoursRemaining: 24 };
  const diffHrs = (deadlineMs - nowMs) / 3_600_000;
  if (diffHrs <= 0) return { status: 'BREACHED', hoursRemaining: Math.round(diffHrs * 10) / 10 };
  if (diffHrs <= 4) return { status: 'AT_RISK', hoursRemaining: Math.round(diffHrs * 10) / 10 };
  return { status: 'ON_TRACK', hoursRemaining: Math.round(diffHrs * 10) / 10 };
}

// ─── SUPER AI INTELLIGENCE ENGINE ────────────────────────────────────────────

/**
 * Super AI Referral Triage, Coding, Pre-Auth Prediction & SBAR Compiler.
 */
export function analyzeReferralWithSuperAI(input: {
  clinicalReason: string;
  patientName?: string;
  payerName?: string;
  referralType?: ReferralType;
  vitals?: ClinicalSummarySnapshot['recentVitals'];
  hasLabsOrImaging?: boolean;
}): ReferralSuperAiInsights {
  const text = String(input.clinicalReason || '').toLowerCase();
  const v = input.vitals;

  const redFlags: string[] = [];
  const suggestedIcd10: CodedConcept[] = [];
  let suggestedSpecialty = SPECIALTY_CATALOG[0]; // Cardiology default fallback
  let suggestedPriority: ReferralPriority = 'ROUTINE';
  let recommendedPathway: 'OUTPATIENT_REFERRAL' | 'EXTERNAL_EMERGENCY_TRANSFER' = 'OUTPATIENT_REFERRAL';

  // Pattern detection across acute & specialty presentations
  if (/\b(stemi|chest pain|acs|mi\b|troponin|angina|cath|arrhythmia|heart failure)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Cardiology')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[0]);
    if (/\b(stemi|crushing|elevated troponin|hypotension|shock)\b/.test(text)) {
      suggestedPriority = 'STAT';
      recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
      redFlags.push('Acute Coronary Syndrome / STEMI window — consider immediate PCI/Cath Lab transfer');
    } else {
      suggestedPriority = 'URGENT';
    }
  } else if (/\b(stroke|cva|hemiparesis|aphasia|facial droop|thrombolysis|nihss)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Neurology & Stroke')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[1]);
    suggestedPriority = 'STAT';
    recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
    redFlags.push('Acute Stroke — urgent CT Head & thrombolysis eligibility window (< 4.5h)');
  } else if (/\b(subdural|head injury|tbi|gcs|intracranial|neurosurg|craniotomy|spine)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Neurosurgery')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[4]);
    suggestedPriority = 'STAT';
    recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
    redFlags.push('Neurosurgical emergency — elevated ICP / airway protection risk during transit');
  } else if (/\b(eclampsia|preeclampsia|pph|postpartum|placenta|obstructed labour|caesarean|obstet|matern)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Obstetrics & Gynaecology')!;
    suggestedIcd10.push(/\bpph|haemorrhage|bleeding\b/.test(text) ? COMMON_ICD10_CATALOG[3] : COMMON_ICD10_CATALOG[2]);
    if (/\b(eclampsia|seizure|pph|shock|rupture|massive)\b/.test(text)) {
      suggestedPriority = 'STAT';
      recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
      redFlags.push('Obstetric emergency — stabilize with MgSO4 / uterotonics & cross-matched blood before transit');
    } else {
      suggestedPriority = 'URGENT';
    }
  } else if (/\b(neonate|newborn|nicu|preterm|apgar|respiratory distress|paediatr)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Paediatrics & NICU')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[9]);
    suggestedPriority = /\b(distress|apnoea|sepsis|cyanosis|preterm)\b/.test(text) ? 'STAT' : 'URGENT';
    if (suggestedPriority === 'STAT') {
      recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
      redFlags.push('Neonatal critical distress — transport incubator + pulse oximetry mandatory');
    }
  } else if (/\b(dialysis|renal|ckd|esrd|creatinine|hyperkalaemia|uraemia)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Nephrology & Dialysis')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[6]);
    suggestedPriority = /\b(hyperkalaemia|pulmonary oedema|urgent|anuria)\b/.test(text) ? 'STAT' : 'URGENT';
  } else if (/\b(fracture|orthop|dislocation|amputation|trauma|rta)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Orthopaedic & Trauma Surgery')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[4]);
    suggestedPriority = /\b(open|vascular|polytrauma|rta)\b/.test(text) ? 'STAT' : 'URGENT';
  } else if (/\b(sepsis|septic|icu|ventilat|shock|vasopressor)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Critical Care / ICU')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[5]);
    suggestedPriority = 'STAT';
    recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
    redFlags.push('Septic shock / ICU escalation — maintain MAP >= 65 mmHg on infusion pump');
  } else if (/\b(cataract|glaucoma|eye|vision|ophthalm|retina)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Ophthalmology')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[11]);
    suggestedPriority = /\b(sudden loss|trauma|acute angle)\b/.test(text) ? 'URGENT' : 'ROUTINE';
  } else if (/\b(appendic|abdomen|hernia|cholecyst|bowel|surg)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'General Surgery')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[10]);
    suggestedPriority = /\b(peritonitis|obstruction|perforat|acute)\b/.test(text) ? 'URGENT' : 'ROUTINE';
  } else if (/\b(psych|suicid|psychosis|depress|behavioural)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Psychiatry & Behavioral Health')!;
    suggestedPriority = /\b(suicid|self-harm|violent|acute)\b/.test(text) ? 'STAT' : 'ROUTINE';
    if (suggestedPriority === 'STAT') redFlags.push('Behavioral health safety flag — enforce sensitive-record consent & 1:1 escort');
  } else if (/\b(cancer|tumour|chemo|oncol|biopsy|mass)\b/.test(text)) {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'Medical Oncology')!;
    suggestedPriority = 'URGENT';
  } else {
    suggestedSpecialty = SPECIALTY_CATALOG.find((s) => s.display === 'General Surgery')!;
    suggestedIcd10.push(COMMON_ICD10_CATALOG[8]);
  }

  // Vitals-driven red flags override
  if (v) {
    if (typeof v.spo2 === 'number' && v.spo2 < 90) {
      redFlags.push(`Critical hypoxaemia (SpO2 ${v.spo2}%) — immediate stabilization & ALS/Mobile ICU required`);
      suggestedPriority = 'STAT';
      recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
    }
    if (typeof v.hr === 'number' && v.hr > 130) {
      redFlags.push(`Severe tachycardia (HR ${v.hr} bpm) — haemodynamic instability risk`);
      if (suggestedPriority === 'ROUTINE') suggestedPriority = 'URGENT';
    }
    if (typeof v.news2 === 'number' && v.news2 >= 7) {
      redFlags.push(`High NEWS2 score (${v.news2}) — immediate critical care transfer recommended`);
      suggestedPriority = 'STAT';
      recommendedPathway = 'EXTERNAL_EMERGENCY_TRANSFER';
    }
  }

  // Prior-Auth Approval Predictor
  let authProb = 94;
  const missingDocumentation: string[] = [];
  const payer = String(input.payerName || '').toLowerCase();
  const isHmo = Boolean(payer && !/self|cash|out of pocket|none/.test(payer));

  if (text.trim().length < 25) {
    authProb -= 24;
    missingDocumentation.push('Detailed clinical justification (>25 chars) required to avoid HMO denial');
  }
  if (suggestedIcd10.length === 0) {
    authProb -= 18;
    missingDocumentation.push('Primary ICD-10 diagnosis code required for payer authorization');
  }
  if (isHmo && input.referralType === 'EXTERNAL' && !input.hasLabsOrImaging) {
    authProb -= 12;
    missingDocumentation.push('Attach supporting lab/imaging summary to accelerate HMO pre-authorization');
  }
  if (suggestedPriority === 'STAT') {
    authProb = Math.min(99, authProb + 6);
  }
  authProb = Math.max(40, Math.min(99, authProb));

  const vitalsLine = v
    ? `Latest Vitals: ${[v.bp ? `BP ${v.bp}` : '', v.hr ? `HR ${v.hr}` : '', v.spo2 ? `SpO2 ${v.spo2}%` : '', v.news2 !== undefined ? `NEWS2 ${v.news2}` : ''].filter(Boolean).join(', ')}.`
    : 'Vitals snapshot attached from EMR.';

  const sbarDraft = [
    `S (Situation): ${suggestedPriority} ${suggestedSpecialty.display} referral for ${input.patientName || 'patient'} — ${input.clinicalReason.trim() || 'specialist evaluation'}.`,
    `B (Background): Primary coded impression ${suggestedIcd10.map((c) => `${c.code} (${c.display})`).join(', ') || 'Pending coding'}.`,
    `A (Assessment): ${vitalsLine}${redFlags.length ? ` Red flags: ${redFlags[0]}.` : ' Stable for planned specialist workup.'}`,
    `R (Recommendation): Requesting ${suggestedPriority === 'STAT' ? 'immediate specialist review / emergency transfer' : `${suggestedSpecialty.display} consultation and closed-loop treatment plan return`}.`,
  ].join('\n');

  return {
    recommendedPathway,
    suggestedPriority,
    suggestedSpecialty,
    suggestedIcd10,
    redFlags,
    authApprovalProbability: authProb,
    missingDocumentation,
    sbarDraft,
    slaHours: slaHoursForPriority(suggestedPriority),
    confidenceScore: text.trim().length >= 15 ? 93 : 78,
  };
}

/**
 * Super AI Receiving Hospital Ranker based on specialty capability, live bed availability,
 * acuity, and travel ETA.
 */
export function rankReceivingFacilitiesWithAI(params: {
  sourceFacilityId: string;
  specialty: string;
  acuityLevel: TransferAcuityLevel;
}): Array<{
  facility: RegionalFacilityCapacity;
  matchScore: number;
  rationale: string;
  recommendedBedCategory: string;
}> {
  const specLower = String(params.specialty || '').toLowerCase();
  const candidates = REGIONAL_CAPACITY_NETWORK.filter(
    (f) => f.facilityId !== params.sourceFacilityId.toUpperCase() && f.acceptingTransfers
  );

  return candidates
    .map((fac) => {
      let score = 50;
      const reasons: string[] = [];

      const capMatch = fac.capabilities.some((c) => {
        const cl = c.toLowerCase();
        return (
          cl.includes(specLower) ||
          specLower.includes(cl) ||
          (/neuro/.test(specLower) && /neuro/.test(cl)) ||
          (/cardio|stemi/.test(specLower) && /cardio|cath/.test(cl)) ||
          (/obstet|matern|eclamp|pph/.test(specLower) && /obstet/.test(cl)) ||
          (/paed|nicu|neonat/.test(specLower) && /nicu|paed/.test(cl)) ||
          (/renal|dialys/.test(specLower) && /dialys/.test(cl)) ||
          (/icu|sepsis|critical/.test(specLower) && /icu/.test(cl))
        );
      });

      if (capMatch) {
        score += 30;
        reasons.push(`${params.specialty} capability confirmed`);
      }

      let recommendedBedCategory = 'General Ward';
      let relevantBeds = fac.availableBeds.general;
      if (params.acuityLevel === 'CRITICAL_CARE' || /icu|neuro|sepsis/.test(specLower)) {
        recommendedBedCategory = 'ICU';
        relevantBeds = fac.availableBeds.icu;
      } else if (/obstet|matern|eclamp|pph/.test(specLower)) {
        recommendedBedCategory = 'Maternity / Labour';
        relevantBeds = fac.availableBeds.maternity;
      } else if (/nicu|neonat/.test(specLower)) {
        recommendedBedCategory = 'NICU';
        relevantBeds = fac.availableBeds.nicu;
      } else if (params.acuityLevel === 'ALS') {
        recommendedBedCategory = 'Emergency Resus';
        relevantBeds = fac.availableBeds.resus;
      }

      if (relevantBeds >= 3) {
        score += 14;
        reasons.push(`${relevantBeds} open ${recommendedBedCategory} beds`);
      } else if (relevantBeds >= 1) {
        score += 7;
        reasons.push(`${relevantBeds} open ${recommendedBedCategory} bed`);
      } else {
        score -= 25;
        reasons.push(`No open ${recommendedBedCategory} beds`);
      }

      // ETA bonus (shorter transit is safer for CRITICAL_CARE/ALS)
      if (fac.etaMinutes <= 25) {
        score += 8;
        reasons.push(`Fast ETA (${fac.etaMinutes}m)`);
      } else if (fac.etaMinutes <= 50) {
        score += 4;
        reasons.push(`ETA ~${fac.etaMinutes}m`);
      }

      return {
        facility: fac,
        matchScore: Math.max(10, Math.min(99, score)),
        rationale: reasons.join(' · ') || 'Regional network facility',
        recommendedBedCategory,
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore);
}

/**
 * Super AI External Transfer Safety, Acuity, Equipment & Compliance Advisor.
 */
export function analyzeExternalTransferWithSuperAI(input: {
  sourceFacilityId: string;
  patientName: string;
  specialty: string;
  clinicalSummary: string;
  acuityLevel: TransferAcuityLevel;
  vitals?: ClinicalSummarySnapshot['recentVitals'];
  activeInfusions?: ActiveInfusion[];
  compliance?: Partial<TransferCompliance>;
}): TransferSuperAiInsights {
  const text = String(input.clinicalSummary || '').toLowerCase();
  const v = input.vitals;
  const drips = input.activeInfusions || [];

  let risk = 22;
  const equipment = new Set<string>(['PULSE_OXIMETER', 'OXYGEN_CYLINDER']);
  const warnings: string[] = [];
  let recommendedAcuity: TransferAcuityLevel = input.acuityLevel;
  let recommendedTransport: TransportMode = 'GROUND_AMBULANCE';

  if (input.acuityLevel === 'CRITICAL_CARE') {
    risk += 38;
    recommendedTransport = 'MOBILE_ICU';
    equipment.add('VENTILATOR');
    equipment.add('CARDIAC_MONITOR');
    equipment.add('DEFIBRILLATOR');
    equipment.add('SUCTION_UNIT');
  } else if (input.acuityLevel === 'ALS') {
    risk += 24;
    equipment.add('CARDIAC_MONITOR');
    equipment.add('DEFIBRILLATOR');
  }

  if (drips.length > 0) {
    risk += Math.min(20, drips.length * 10);
    equipment.add('INFUSION_PUMP');
    warnings.push(`${drips.length} active IV infusion(s) running — verify battery backup & pump calibration before departure`);
    if (drips.some((d) => /noradren|norepi|dopamine|adren|mgso4|insulin|heparin/i.test(d.drugName))) {
      recommendedAcuity = 'CRITICAL_CARE';
      recommendedTransport = 'MOBILE_ICU';
      equipment.add('CARDIAC_MONITOR');
      warnings.push('High-alert vasoactive / MgSO4 infusion active — physician or critical-care nurse escort required');
    }
  }

  if (v?.spo2 !== undefined && v.spo2 < 90) {
    risk += 22;
    recommendedAcuity = 'CRITICAL_CARE';
    recommendedTransport = 'MOBILE_ICU';
    equipment.add('VENTILATOR');
    equipment.add('AIRWAY_INTUBATION_KIT');
    warnings.push(`SpO2 ${v.spo2}% — secure airway/high-flow O2 before ambulance departure`);
  }
  if (v?.news2 !== undefined && v.news2 >= 7) {
    risk += 18;
    recommendedAcuity = 'CRITICAL_CARE';
    warnings.push(`NEWS2 ${v.news2} indicates high in-transit deterioration risk`);
  }
  if (/neonat|nicu|preterm/i.test(`${input.specialty} ${text}`)) {
    equipment.add('TRANSPORT_INCUBATOR');
    warnings.push('Neonatal transfer — pre-warm transport incubator & verify glucose prior to departure');
  }
  if (/subdural|gcs|intracranial|stroke/i.test(text)) {
    equipment.add('SUCTION_UNIT');
    equipment.add('AIRWAY_INTUBATION_KIT');
    warnings.push('Neurological deficit — keep head elevated 30° and transmit DICOM CT link ahead of arrival');
  }

  const complianceBlockers: string[] = [];
  const c = input.compliance;
  if (!c?.patientStabilized) complianceBlockers.push('Patient stabilization check not confirmed');
  if (!c?.risksBenefitsExplained) complianceBlockers.push('Transfer risks/benefits counseling not documented');
  if (!c?.patientOrProxyConsentSigned) complianceBlockers.push('Patient / proxy consent signature pending');
  if (!c?.acceptingPhysicianConfirmed) complianceBlockers.push('Accepting physician verbal/digital handoff not logged');

  const ranked = rankReceivingFacilitiesWithAI({
    sourceFacilityId: input.sourceFacilityId,
    specialty: input.specialty,
    acuityLevel: recommendedAcuity,
  });
  const topFac = ranked[0] || {
    facility: REGIONAL_CAPACITY_NETWORK[0],
    matchScore: 85,
    rationale: 'Primary tertiary referral center',
    recommendedBedCategory: 'ICU',
  };

  const dripSummary = drips.length
    ? `Active Infusions: ${drips.map((d) => `${d.drugName} @ ${d.flowRate} (${d.remainingVolumeMl}mL left)`).join('; ')}.`
    : 'No continuous IV infusions running.';

  const sbarHandoffSummary = [
    `TRANSFER HANDOFF (${recommendedAcuity}) — ${input.patientName}`,
    `Destination: ${topFac.facility.name} (${input.specialty} · ${topFac.recommendedBedCategory})`,
    `Clinical Reason: ${input.clinicalSummary}`,
    dripSummary,
    `Transport & Gear: ${recommendedTransport.replace(/_/g, ' ')} with ${Array.from(equipment).join(', ')}.`,
  ].join('\n');

  return {
    deteriorationRiskScore: Math.max(8, Math.min(98, risk)),
    recommendedAcuity,
    recommendedTransport,
    requiredEquipment: Array.from(equipment),
    clinicalWarnings: warnings,
    complianceBlockers,
    recommendedFacilityId: topFac.facility.facilityId,
    recommendedFacilityName: topFac.facility.name,
    facilityRationale: topFac.rationale,
    sbarHandoffSummary,
  };
}

// ─── HL7 FHIR R4 & HL7 v2 Interoperability Builders ──────────────────────────

/**
 * Generates an HL7 FHIR R4 Bundle containing ServiceRequest + Task (closed-loop)
 * + Patient (EMPI) + Conditions (ICD-10) + Observations + Consent.
 */
export function buildReferralFhirBundle(ref: ReferralOrder): Record<string, unknown> {
  const patientRef = `Patient/${ref.hospitalNumber.replace(/[^a-zA-Z0-9_-]/g, '') || 'PT'}`;
  const taskStatusMap: Record<ReferralFsmStatus, string> = {
    DRAFT: 'draft',
    PENDING_AUTH: 'requested',
    AUTHORIZED: 'ready',
    READY_TO_SCHEDULE: 'ready',
    SENT: 'requested',
    SCHEDULED: 'accepted',
    IN_PROGRESS: 'in-progress',
    COMPLETED: 'completed',
    CANCELLED: 'cancelled',
    EXPIRED: 'failed',
  };

  const entries: Array<{ resource: Record<string, unknown> }> = [
    {
      resource: {
        resourceType: 'Patient',
        id: patientRef.replace('Patient/', ''),
        identifier: [
          { system: 'urn:medcore:mrn', value: ref.hospitalNumber },
          ...(ref.clinicalSnapshot.patientShid
            ? [{ system: 'urn:aks:shid', value: ref.clinicalSnapshot.patientShid }]
            : []),
          ...(ref.clinicalSnapshot.nationalId
            ? [{ system: 'urn:ng:nin', value: ref.clinicalSnapshot.nationalId }]
            : []),
        ],
        name: [{ use: 'official', text: ref.patientName }],
      },
    },
    {
      resource: {
        resourceType: 'ServiceRequest',
        id: `sr-${ref.id.toLowerCase()}`,
        status: ref.status === 'COMPLETED' ? 'completed' : ref.status === 'CANCELLED' ? 'revoked' : 'active',
        intent: 'order',
        priority: ref.priority.toLowerCase(),
        category: [{ coding: [{ system: 'http://snomed.info/sct', code: '3457005', display: 'Patient referral' }] }],
        code: {
          coding: [{ system: 'http://snomed.info/sct', code: ref.specialty.code, display: ref.specialty.display }],
          text: `${ref.specialty.display} (${ref.referralType})`,
        },
        subject: { reference: patientRef, display: ref.patientName },
        authoredOn: ref.createdAt,
        requester: { display: `${ref.orderingProvider} · ${ref.facilityName}` },
        performer: [
          {
            display:
              ref.referralType === 'EXTERNAL'
                ? ref.externalFacilityName || 'External Specialist Facility'
                : `${ref.targetDepartment || ref.specialty.display}${ref.targetProvider ? ` (${ref.targetProvider})` : ''}`,
          },
        ],
        reasonCode: ref.icd10Codes.map((c) => ({
          coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: c.code, display: c.display }],
        })),
        note: [{ text: ref.clinicalReason }],
      },
    },
    {
      resource: {
        resourceType: 'Task',
        id: `task-${ref.id.toLowerCase()}`,
        status: taskStatusMap[ref.status],
        intent: 'order',
        priority: ref.priority.toLowerCase(),
        focus: { reference: `ServiceRequest/sr-${ref.id.toLowerCase()}` },
        for: { reference: patientRef, display: ref.patientName },
        authoredOn: ref.createdAt,
        lastModified: ref.updatedAt,
        businessStatus: { text: ref.status },
        ...(ref.consultReturn
          ? {
              output: [
                {
                  type: { text: 'Specialist Consultation Summary' },
                  valueString: ref.consultReturn.summary,
                },
              ],
            }
          : {}),
      },
    },
    {
      resource: {
        resourceType: 'Consent',
        id: `consent-${ref.id.toLowerCase()}`,
        status: 'active',
        scope: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/consentscope', code: 'patient-privacy' }] },
        patient: { reference: patientRef },
        provision: {
          type: 'permit',
          data: [{ meaning: 'related', reference: { display: ref.clinicalSnapshot.consentFlags.consentToken } }],
        },
      },
    },
  ];

  for (const cond of ref.icd10Codes) {
    entries.push({
      resource: {
        resourceType: 'Condition',
        clinicalStatus: { coding: [{ code: 'active' }] },
        code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: cond.code, display: cond.display }] },
        subject: { reference: patientRef },
      },
    });
  }

  return {
    resourceType: 'Bundle',
    id: `bundle-${ref.id.toLowerCase()}`,
    type: 'transaction',
    timestamp: ref.updatedAt,
    meta: {
      profile: ['http://hl7.org/fhir/us/bser/StructureDefinition/BSeR-ReferralRequestDocumentBundle'],
      tag: [
        { system: 'urn:medcore:idempotency', code: ref.idempotencyKey },
        { system: 'urn:medcore:transport', code: ref.transmissionChannel },
      ],
    },
    entry: entries,
  };
}

/**
 * Generates an HL7 FHIR R4 Document Bundle (IPS Transfer Summary) AND HL7 v2 ADT^A03 / ADT^A01
 * messages for an External Inter-Facility Transfer.
 */
export function buildExternalTransferInteropPayloads(tr: ExternalTransferRequest): {
  fhirDocumentBundle: Record<string, unknown>;
  hl7AdtA03Discharge: string;
  hl7AdtA01PreAdmit: string;
} {
  const ts = tr.updatedAt.replace(/[-:TZ.]/g, '').slice(0, 14);
  const patientRef = `Patient/${tr.hospitalNumber.replace(/[^a-zA-Z0-9_-]/g, '') || 'PT'}`;
  const cleanName = tr.patientName.trim().split(/\s+/);
  const hl7Name = `${(cleanName[cleanName.length - 1] || 'UNKNOWN').toUpperCase()}^${(cleanName[0] || 'PATIENT').toUpperCase()}`;

  const hl7AdtA03Discharge = [
    `MSH|^~\\&|MEDCORE_OS|${tr.sourceFacilityId}|HIE_TRANSFER_HUB|${tr.receivingFacilityId}|${ts}||ADT^A03|${tr.id}|P|2.5.1`,
    `EVN|A03|${ts}|||${tr.sendingProvider}`,
    `PID|1||${tr.hospitalNumber}^^^${tr.sourceFacilityId}^MR~${tr.handoffPacket.nationalId || 'UNVERIFIED'}^^^NG^NIN||${hl7Name}||19850101|U`,
    `PV1|1|I|${tr.sourceBedLabel || 'ED-BAY'}||||${tr.sendingProvider}|||||||||||${tr.sourceEncounterId || tr.id}||||||||||||||||||02|${tr.receivingFacilityId}||||||||${ts}`,
    `NTE|1|L|TRANSFER_REASON=${tr.transferReason};ACUITY=${tr.acuityLevel};BED_LOCK=${tr.bedLock?.bedLockId || 'PENDING'};EMS=${tr.transport.transportMode}`,
  ].join('\n');

  const hl7AdtA01PreAdmit = [
    `MSH|^~\\&|HIE_TRANSFER_HUB|${tr.sourceFacilityId}|RECEIVING_EMR|${tr.receivingFacilityId}|${ts}||ADT^A01|PRE-${tr.id}|P|2.5.1`,
    `EVN|A01|${ts}|||${tr.compliance.acceptingPhysicianName || 'ON_CALL_LEAD'}`,
    `PID|1||${tr.hospitalNumber}^^^${tr.sourceFacilityId}^MR~${tr.handoffPacket.patientShid || 'SHID-PENDING'}^^^AKS^SHID||${hl7Name}`,
    `PV1|1|E|${tr.bedLock?.ward || tr.receivingSpecialty}^^^${tr.receivingFacilityId}||||${tr.compliance.acceptingPhysicianName || 'RECEIVING_MD'}|||||||||||${tr.id}`,
  ].join('\n');

  const entries: Array<{ resource: Record<string, unknown> }> = [
    {
      resource: {
        resourceType: 'Composition',
        id: `comp-${tr.id.toLowerCase()}`,
        status: 'final',
        type: { coding: [{ system: 'http://loinc.org', code: '18761-7', display: 'Transfer summary note' }] },
        subject: { reference: patientRef, display: tr.patientName },
        date: tr.updatedAt,
        author: [{ display: `${tr.sendingProvider} (${tr.sourceFacilityName})` }],
        title: `Inter-Facility Transfer Summary (${tr.acuityLevel})`,
      },
    },
    {
      resource: {
        resourceType: 'Encounter',
        id: `enc-${tr.id.toLowerCase()}`,
        status: tr.status === 'IN_TRANSIT' || tr.status === 'ARRIVED' || tr.status === 'COMPLETED' ? 'finished' : 'in-progress',
        class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'EMER', display: 'emergency' },
        subject: { reference: patientRef },
        hospitalization: {
          dischargeDisposition: {
            coding: [{ system: 'http://terminology.hl7.org/CodeSystem/discharge-disposition', code: 'other-hcf', display: 'Transferred to another acute hospital (02)' }],
          },
          destination: { display: `${tr.receivingFacilityName} (${tr.receivingFacilityId})` },
        },
      },
    },
  ];

  for (const drip of tr.activeInfusions) {
    entries.push({
      resource: {
        resourceType: 'MedicationAdministration',
        id: `medadm-${drip.id.toLowerCase()}`,
        status: 'in-progress',
        medicationCodeableConcept: { text: `${drip.drugName} (${drip.concentration})` },
        subject: { reference: patientRef },
        dosage: {
          text: `Active IV Infusion @ ${drip.flowRate} — ${drip.remainingVolumeMl} mL remaining`,
        },
      },
    });
  }

  for (const img of tr.handoffPacket.imagingLinks) {
    entries.push({
      resource: {
        resourceType: 'DiagnosticReport',
        id: `img-${stableHash(img.studyUid).toLowerCase()}`,
        status: 'final',
        category: [{ text: img.modality }],
        code: { text: img.description },
        presentedForm: [{ contentType: 'application/dicom+json', url: img.dicomWebUrl }],
      },
    });
  }

  return {
    fhirDocumentBundle: {
      resourceType: 'Bundle',
      id: `ips-transfer-${tr.id.toLowerCase()}`,
      type: 'document',
      timestamp: tr.updatedAt,
      meta: {
        profile: ['http://hl7.org/fhir/uv/ips/StructureDefinition/Bundle-uv-ips'],
        tag: [
          { system: 'urn:medcore:offline-code', code: tr.offlineBackupCode },
          { system: 'urn:medcore:acuity', code: tr.acuityLevel },
        ],
      },
      entry: entries,
    },
    hl7AdtA03Discharge,
    hl7AdtA01PreAdmit,
  };
}

// ─── Storage & Realtime Cross-Role Sync ──────────────────────────────────────

function storageKey(facilityId: string): string {
  return `${FACILITY_KEYS.referrals}::${facilityId.trim().toUpperCase()}`;
}

function createInitialSeed(facilityId: string, facilityName: string): ReferralTransferState {
  const now = Date.now();
  const isoAgo = (hrs: number) => new Date(now - hrs * 3_600_000).toISOString();
  const isoAhead = (hrs: number) => new Date(now + hrs * 3_600_000).toISOString();

  const ref1Ai = analyzeReferralWithSuperAI({
    clinicalReason: 'Persistent exertional chest pain with ST depression on ECG; requires urgent Cardiology & echocardiography evaluation.',
    patientName: 'Chief Bassey Ekpo',
    payerName: 'AKSHIA State Health Scheme',
    referralType: 'EXTERNAL',
    vitals: { bp: '164/96', hr: 98, spo2: 96, tempC: 36.8, news2: 3 },
    hasLabsOrImaging: true,
  });

  const ref2Ai = analyzeReferralWithSuperAI({
    clinicalReason: 'Uncontrolled hypertension and progressive CKD stage 4 (eGFR 22); internal Nephrology & Dialysis clinic review.',
    patientName: 'Mrs. Grace Udoh',
    payerName: 'NHIA Federal Civil Service',
    referralType: 'INTERNAL',
    vitals: { bp: '172/102', hr: 84, spo2: 98, tempC: 36.6, news2: 2 },
    hasLabsOrImaging: true,
  });

  const tr1Infusions: ActiveInfusion[] = [
    {
      id: 'INF-MG01',
      drugName: 'Magnesium Sulfate (MgSO4)',
      concentration: '20g in 500mL Normal Saline',
      flowRate: '1 g/hr (25 mL/hr)',
      remainingVolumeMl: 340,
      startedAt: isoAgo(1.5),
    },
    {
      id: 'INF-LAB02',
      drugName: 'IV Labetalol Titration',
      concentration: '200mg in 200mL D5W',
      flowRate: '2 mg/min',
      remainingVolumeMl: 145,
      startedAt: isoAgo(1),
    },
  ];

  const tr1Compliance: TransferCompliance = {
    patientStabilized: true,
    risksBenefitsExplained: true,
    patientOrProxyConsentSigned: true,
    consentSignedBy: 'Mr. Okon Etim (Spouse / Next-of-Kin)',
    consentTimestamp: isoAgo(0.8),
    acceptingPhysicianConfirmed: true,
    acceptingPhysicianName: 'Dr. Imeobong Akpan (Consultant O&G, UUTH)',
    acceptingPhysicianContact: '+234-803-555-0192',
    acceptingPhysicianTimestamp: isoAgo(0.7),
    emergencyProtocolVerified: true,
  };

  const tr1Ai = analyzeExternalTransferWithSuperAI({
    sourceFacilityId: facilityId,
    patientName: 'Mrs. Patience Okon',
    specialty: 'High-Risk Obstetrics',
    clinicalSummary: '34-week primigravida with severe eclampsia (2 witnessed tonic-clonic seizures), BP 188/116, proteinuria 3+. Stabilized on MgSO4 + IV Labetalol; requires tertiary High-Risk O&G + NICU backup.',
    acuityLevel: 'CRITICAL_CARE',
    vitals: { bp: '162/100', hr: 114, rr: 22, spo2: 95, tempC: 37.1, news2: 7 },
    activeInfusions: tr1Infusions,
    compliance: tr1Compliance,
  });

  const referrals: ReferralOrder[] = [
    {
      id: 'REF-CL-4012',
      facilityId,
      facilityName,
      patientId: 'PT-1042',
      patientName: 'Chief Bassey Ekpo',
      hospitalNumber: 'IGH-PT-1042',
      encounterId: 'ENC-2026-882',
      orderingProvider: 'Dr. Emeka Okafor',
      referralType: 'EXTERNAL',
      externalFacilityId: 'ISH-UYO',
      externalFacilityName: 'Ibom Specialist Hospital, Uyo',
      specialty: SPECIALTY_CATALOG[0],
      priority: 'URGENT',
      status: 'PENDING_AUTH',
      clinicalReason: 'Persistent exertional chest pain with ST depression on ECG; requires urgent Cardiology & echocardiography evaluation.',
      icd10Codes: [COMMON_ICD10_CATALOG[0], COMMON_ICD10_CATALOG[8]],
      expirationDate: isoAhead(24 * 30),
      slaDeadline: isoAhead(3.2),
      transmissionChannel: 'FHIR_HIE',
      transmissionAttempts: 1,
      idempotencyKey: 'IDEMP-REF-CL-4012',
      authorization: {
        payerName: 'AKSHIA State Health Scheme',
        policyNumber: 'AKSHIA-EKT-883920',
        requiresPreAuth: true,
        status: 'PENDING',
        authorizedVisitsCount: 2,
        aiApprovalProbability: ref1Ai.authApprovalProbability,
        aiRiskNotes: ref1Ai.missingDocumentation,
      },
      clinicalSnapshot: {
        capturedAt: isoAgo(20),
        patientName: 'Chief Bassey Ekpo',
        hospitalNumber: 'IGH-PT-1042',
        patientShid: 'AKS-SHID-772190',
        nationalId: 'NIN-4482-9910-221',
        ageSex: '58y · M',
        phone: '+234-803-412-9081',
        problemList: [COMMON_ICD10_CATALOG[0], COMMON_ICD10_CATALOG[8]],
        allergies: ['Penicillin (Rash)'],
        homeMedications: ['Amlodipine 10mg OD', 'Aspirin 75mg OD', 'Atorvastatin 40mg ON'],
        recentVitals: { bp: '164/96', hr: 98, rr: 18, spo2: 96, tempC: 36.8, news2: 3 },
        recentLabs: ['Troponin I: 0.14 ng/mL (Borderline)', 'Lipid Panel: LDL 162 mg/dL', 'HbA1c: 6.4%'],
        imagingLinks: [
          {
            studyUid: '1.2.840.113619.2.55.3.604688119.868',
            modality: 'ECG / CXR',
            description: '12-Lead ECG & PA Chest X-Ray',
            dicomWebUrl: 'https://pacs.medcore.ng/dicom-web/studies/1.2.840.113619.2.55.3',
          },
        ],
        attachments: [
          { id: 'ATT-1', title: '12-Lead ECG Tracing PDF', kind: 'imaging_report', attachedAt: isoAgo(20) },
        ],
        consentFlags: {
          generalDataSharing: true,
          sensitiveBehavioralHealth: false,
          sensitiveHivRecords: false,
          consentToken: 'CONSENT-AK8821',
        },
      },
      aiInsights: ref1Ai,
      events: [
        {
          id: 'EVT-1',
          timestamp: isoAgo(20),
          actor: 'Dr. Emeka Okafor',
          action: 'ORDER_CREATED',
          fromStatus: 'DRAFT',
          toStatus: 'PENDING_AUTH',
          detail: 'External Cardiology referral created; routed to Financial Clearance workqueue for AKSHIA pre-auth.',
          idempotencyKey: 'IDEMP-REF-CL-4012',
        },
      ],
      createdAt: isoAgo(20),
      updatedAt: isoAgo(20),
    },
    {
      id: 'REF-CL-4019',
      facilityId,
      facilityName,
      patientId: 'PT-2098',
      patientName: 'Mrs. Grace Udoh',
      hospitalNumber: 'IGH-PT-2098',
      encounterId: 'ENC-2026-904',
      orderingProvider: 'Dr. Nsikak Udo',
      referralType: 'INTERNAL',
      targetDepartment: 'Nephrology & Dialysis Clinic',
      targetProvider: 'Dr. Uduak Essien',
      specialty: SPECIALTY_CATALOG[6],
      priority: 'ROUTINE',
      status: 'IN_PROGRESS',
      clinicalReason: 'Uncontrolled hypertension and progressive CKD stage 4 (eGFR 22); internal Nephrology & Dialysis clinic review.',
      icd10Codes: [COMMON_ICD10_CATALOG[6], COMMON_ICD10_CATALOG[8]],
      expirationDate: isoAhead(24 * 60),
      slaDeadline: isoAhead(48),
      transmissionChannel: 'INTERNAL_WORKQUEUE',
      transmissionAttempts: 1,
      idempotencyKey: 'IDEMP-REF-CL-4019',
      authorization: {
        payerName: 'NHIA Federal Civil Service',
        policyNumber: 'NHIA-99102-AK',
        requiresPreAuth: false,
        status: 'APPROVED',
        authNumber: 'NHIA-AUT-55192',
        authorizedVisitsCount: 4,
        validFrom: isoAgo(48),
        validTo: isoAhead(24 * 60),
        aiApprovalProbability: 98,
        aiRiskNotes: [],
      },
      clinicalSnapshot: {
        capturedAt: isoAgo(48),
        patientName: 'Mrs. Grace Udoh',
        hospitalNumber: 'IGH-PT-2098',
        patientShid: 'AKS-SHID-551204',
        ageSex: '63y · F',
        problemList: [COMMON_ICD10_CATALOG[6]],
        allergies: ['NKDA'],
        homeMedications: ['Lisinopril 20mg OD', 'Furosemide 40mg OD', 'Erythropoietin SC weekly'],
        recentVitals: { bp: '172/102', hr: 84, spo2: 98, tempC: 36.6, news2: 2 },
        recentLabs: ['Serum Creatinine: 3.4 mg/dL', 'eGFR: 22 mL/min', 'Potassium: 5.1 mmol/L'],
        imagingLinks: [],
        attachments: [],
        consentFlags: {
          generalDataSharing: true,
          sensitiveBehavioralHealth: false,
          sensitiveHivRecords: false,
          consentToken: 'CONSENT-NH5519',
        },
      },
      appointment: {
        appointmentId: 'APT-2026-772',
        scheduledFor: isoAgo(2),
        location: 'Renal Clinic Room 3',
        bookedBy: 'Front Desk Coordinator',
      },
      consultReturn: {
        specialistName: 'Dr. Uduak Essien (Consultant Nephrologist)',
        specialistFacility: facilityName,
        returnedAt: isoAgo(0.5),
        summary: 'CKD Stage 4 confirmed. Initiated sodium bicarbonate, adjusted antihypertensives, and scheduled AV fistula vein mapping in 2 weeks.',
        recommendations: [
          'Hold NSAIDs & nephrotoxic contrast strictly',
          'Add Nifedipine XL 30mg OD; repeat U&E + K+ in 7 days',
          'Prepare patient for vascular access counseling',
        ],
        followUpPlan: 'Return to Nephrology Clinic in 14 days with repeat renal panel.',
        reconciled: false,
      },
      aiInsights: ref2Ai,
      events: [
        {
          id: 'EVT-2A',
          timestamp: isoAgo(48),
          actor: 'Dr. Nsikak Udo',
          action: 'ORDER_CREATED',
          fromStatus: 'DRAFT',
          toStatus: 'READY_TO_SCHEDULE',
          detail: 'Internal Nephrology referral routed to Renal Clinic scheduling queue.',
        },
        {
          id: 'EVT-2B',
          timestamp: isoAgo(36),
          actor: 'Front Desk Coordinator',
          action: 'APPOINTMENT_BOOKED',
          fromStatus: 'READY_TO_SCHEDULE',
          toStatus: 'SCHEDULED',
          detail: 'Linked Appointment APT-2026-772 in Renal Clinic Room 3.',
        },
        {
          id: 'EVT-2C',
          timestamp: isoAgo(0.5),
          actor: 'Dr. Uduak Essien',
          action: 'CONSULT_NOTE_RETURNED',
          fromStatus: 'SCHEDULED',
          toStatus: 'IN_PROGRESS',
          detail: 'Specialist consultation note returned to referring clinician inbox awaiting reconciliation.',
        },
      ],
      createdAt: isoAgo(48),
      updatedAt: isoAgo(0.5),
    },
  ];

  const transfers: ExternalTransferRequest[] = [
    {
      id: 'XFER-2026-901',
      sourceFacilityId: facilityId,
      sourceFacilityName: facilityName,
      sourceEncounterId: 'ED-ENC-7741',
      sourceBedLabel: 'Resus Bay 1',
      patientId: 'PT-8831',
      patientName: 'Mrs. Patience Okon',
      hospitalNumber: 'IGH-PT-8831',
      sendingProvider: 'Dr. Iniobong Effiong (ED Lead)',
      receivingFacilityId: 'UUTH-UYO',
      receivingFacilityName: 'University of Uyo Teaching Hospital (UUTH)',
      receivingSpecialty: 'High-Risk Obstetrics',
      transferReason: 'HIGHER_LEVEL_OF_CARE',
      acuityLevel: 'CRITICAL_CARE',
      status: 'ACCEPTED',
      clinicalSummary: '34-week primigravida with severe eclampsia (2 witnessed tonic-clonic seizures), BP 188/116, proteinuria 3+. Stabilized on MgSO4 + IV Labetalol; requires tertiary High-Risk O&G + NICU backup.',
      bedLock: {
        bedLockId: 'BED-LOCK-UUTH901',
        ward: 'High-Risk Labour & Obstetric HDU',
        bedCategory: 'Maternity / Labour',
        reservedUntil: isoAhead(3.5),
        confirmedBy: 'Dr. Imeobong Akpan (UUTH Transfer Desk)',
      },
      compliance: tr1Compliance,
      transport: {
        transportMode: 'MOBILE_ICU',
        emsAgency: 'Akwa Ibom Emergency Ambulance Service (AKEAS)',
        ambulanceUnit: 'MICU-AKS-04',
        requiredEquipment: tr1Ai.requiredEquipment,
      },
      activeInfusions: tr1Infusions,
      marDosesGiven: [
        'MgSO4 4g IV loading dose over 20 mins (completed)',
        'Hydralazine 5mg IV stat (1 hr ago)',
        'Dexamethasone 6mg IM (1st dose for fetal lung maturity)',
      ],
      handoffPacket: {
        capturedAt: isoAgo(0.6),
        patientName: 'Mrs. Patience Okon',
        hospitalNumber: 'IGH-PT-8831',
        patientShid: 'AKS-SHID-992014',
        nationalId: 'NIN-7712-4031-889',
        ageSex: '27y · F (34w GA)',
        phone: '+234-806-229-8831',
        problemList: [COMMON_ICD10_CATALOG[2]],
        allergies: ['NKDA'],
        homeMedications: ['Folic acid 5mg OD', 'Ferrous sulphate 200mg OD'],
        recentVitals: { bp: '162/100', hr: 114, rr: 22, spo2: 95, tempC: 37.1, news2: 7 },
        recentLabs: ['Urine Dipstick: Protein 3+', 'Platelets: 118 x10^9/L', 'Hb: 10.4 g/dL', 'Blood Group: O Rh Positive'],
        imagingLinks: [
          {
            studyUid: '1.2.840.113619.2.99.OBS.34W',
            modality: 'OB-US / CTG',
            description: 'Bedside Obstetric Ultrasound & Fetal CTG Strip (FHR 144 bpm)',
            dicomWebUrl: 'https://pacs.medcore.ng/dicom-web/studies/1.2.840.113619.2.99.OBS',
          },
        ],
        attachments: [
          { id: 'ATT-X1', title: 'Signed Emergency Transfer Consent & MAR Sheet', kind: 'scan', attachedAt: isoAgo(0.6) },
        ],
        consentFlags: {
          generalDataSharing: true,
          sensitiveBehavioralHealth: false,
          sensitiveHivRecords: false,
          consentToken: 'CONSENT-XFER-901',
        },
      },
      offlineBackupCode: 'MCX-UUTH-901A7',
      receivingPortalLink: 'https://hie.medcore.ng/transfer-confirm/XFER-2026-901?token=MCX-UUTH-901A7',
      aiInsights: tr1Ai,
      events: [
        {
          id: 'XEVT-1',
          timestamp: isoAgo(0.9),
          actor: 'Dr. Iniobong Effiong',
          action: 'TRANSFER_INITIATED',
          toStatus: 'INITIATED',
          detail: 'Emergency inter-facility transfer initiated from Resus Bay 1 for severe eclampsia.',
        },
        {
          id: 'XEVT-2',
          timestamp: isoAgo(0.8),
          actor: 'Transfer Coordinator',
          action: 'BED_REQUESTED',
          fromStatus: 'INITIATED',
          toStatus: 'BED_REQUESTED',
          detail: 'Requested High-Risk Obstetric HDU + NICU backup at UUTH Uyo.',
        },
        {
          id: 'XEVT-3',
          timestamp: isoAgo(0.7),
          actor: 'Dr. Imeobong Akpan (UUTH)',
          action: 'TRANSFER_ACCEPTED',
          fromStatus: 'BED_REQUESTED',
          toStatus: 'ACCEPTED',
          detail: 'Accepted by Consultant O&G; Bed BED-LOCK-UUTH901 locked & ADT^A01 pre-registration issued.',
        },
      ],
      createdAt: isoAgo(0.9),
      updatedAt: isoAgo(0.7),
    },
  ];

  return { referrals, transfers, updatedAt: new Date(now).toISOString() };
}

export function loadReferralTransferState(
  facilityId: string,
  facilityName = 'Immanuel General Hospital, Eket'
): ReferralTransferState {
  const fid = (facilityId || 'IGH-EKT').trim().toUpperCase();
  if (typeof window === 'undefined') {
    return createInitialSeed(fid, facilityName);
  }
  try {
    const raw = window.localStorage.getItem(storageKey(fid));
    if (raw) {
      const parsed = JSON.parse(raw) as ReferralTransferState;
      if (parsed && Array.isArray(parsed.referrals) && Array.isArray(parsed.transfers)) {
        return parsed;
      }
    }
  } catch {
    /* fallback to seed */
  }
  const seed = createInitialSeed(fid, facilityName);
  saveReferralTransferState(fid, seed);
  return seed;
}

export function saveReferralTransferState(facilityId: string, state: ReferralTransferState): void {
  const fid = (facilityId || 'IGH-EKT').trim().toUpperCase();
  const next: ReferralTransferState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey(fid), JSON.stringify(next));
      publishFacilityData(fid, FACILITY_KEYS.referrals, next);
      window.dispatchEvent(new CustomEvent('medcore:referrals-updated', { detail: { facilityId: fid } }));
    } catch {
      /* ignore quota error */
    }
  }
}

export function subscribeReferralTransferUpdates(facilityId: string, cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const fid = (facilityId || 'IGH-EKT').trim().toUpperCase();
  const onLocal = () => cb();
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === storageKey(fid)) cb();
  };
  window.addEventListener('medcore:referrals-updated', onLocal);
  window.addEventListener('storage', onStorage);
  const unsubBus = subscribeLocal(fid, (key) => {
    if (key === FACILITY_KEYS.referrals) cb();
  });
  return () => {
    window.removeEventListener('medcore:referrals-updated', onLocal);
    window.removeEventListener('storage', onStorage);
    unsubBus();
  };
}

// ─── State Machine Mutations: Closed-Loop Referrals ──────────────────────────

export function createReferralOrder(
  facilityId: string,
  facilityName: string,
  input: {
    patientId: string;
    patientName: string;
    hospitalNumber: string;
    orderingProvider: string;
    referralType: ReferralType;
    specialty: CodedConcept;
    priority: ReferralPriority;
    clinicalReason: string;
    icd10Codes: CodedConcept[];
    targetDepartment?: string;
    targetProvider?: string;
    externalFacilityId?: string;
    externalFacilityName?: string;
    payerName?: string;
    policyNumber?: string;
    requiresPreAuth?: boolean;
    transmissionChannel?: TransmissionChannel;
    vitals?: ClinicalSummarySnapshot['recentVitals'];
    allergies?: string[];
    homeMedications?: string[];
    recentLabs?: string[];
    sensitiveBehavioralHealth?: boolean;
    sensitiveHivRecords?: boolean;
    patientShid?: string;
    nationalId?: string;
  }
): ReferralOrder {
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const id = makeId('REF', `${facilityId}|${input.hospitalNumber}|${input.specialty.code}`);
  const idempotencyKey = `IDEMP-${id}`;
  const aiInsights = analyzeReferralWithSuperAI({
    clinicalReason: input.clinicalReason,
    patientName: input.patientName,
    payerName: input.payerName,
    referralType: input.referralType,
    vitals: input.vitals,
    hasLabsOrImaging: Boolean(input.recentLabs?.length),
  });

  const requiresPreAuth = Boolean(input.requiresPreAuth);
  const initialStatus: ReferralFsmStatus = requiresPreAuth
    ? 'PENDING_AUTH'
    : input.referralType === 'INTERNAL'
      ? 'READY_TO_SCHEDULE'
      : 'SENT';

  const channel: TransmissionChannel =
    input.transmissionChannel ||
    (input.referralType === 'INTERNAL' ? 'INTERNAL_WORKQUEUE' : 'FHIR_HIE');

  const slaHours = slaHoursForPriority(input.priority);
  const order: ReferralOrder = {
    id,
    facilityId,
    facilityName,
    patientId: input.patientId,
    patientName: input.patientName,
    hospitalNumber: input.hospitalNumber,
    orderingProvider: input.orderingProvider,
    referralType: input.referralType,
    targetDepartment: input.targetDepartment,
    targetProvider: input.targetProvider,
    externalFacilityId: input.externalFacilityId,
    externalFacilityName: input.externalFacilityName,
    specialty: input.specialty,
    priority: input.priority,
    status: initialStatus,
    clinicalReason: input.clinicalReason,
    icd10Codes: input.icd10Codes.length ? input.icd10Codes : aiInsights.suggestedIcd10,
    expirationDate: new Date(nowMs + 30 * 86_400_000).toISOString(),
    slaDeadline: new Date(nowMs + slaHours * 3_600_000).toISOString(),
    transmissionChannel: channel,
    transmissionAttempts: 1,
    idempotencyKey,
    authorization: {
      payerName: input.payerName || 'Self-Pay / Direct',
      policyNumber: input.policyNumber,
      requiresPreAuth,
      status: requiresPreAuth ? 'PENDING' : 'NOT_REQUIRED',
      authorizedVisitsCount: 2,
      aiApprovalProbability: aiInsights.authApprovalProbability,
      aiRiskNotes: aiInsights.missingDocumentation,
    },
    clinicalSnapshot: {
      capturedAt: nowIso,
      patientName: input.patientName,
      hospitalNumber: input.hospitalNumber,
      patientShid: input.patientShid,
      nationalId: input.nationalId,
      problemList: input.icd10Codes.length ? input.icd10Codes : aiInsights.suggestedIcd10,
      allergies: input.allergies?.length ? input.allergies : ['NKDA'],
      homeMedications: input.homeMedications || [],
      recentVitals: input.vitals,
      recentLabs: input.recentLabs || [],
      imagingLinks: [],
      attachments: [],
      consentFlags: {
        generalDataSharing: true,
        sensitiveBehavioralHealth: Boolean(input.sensitiveBehavioralHealth),
        sensitiveHivRecords: Boolean(input.sensitiveHivRecords),
        consentToken: `CONSENT-${stableHash(`${input.hospitalNumber}|${nowIso}`)}`,
      },
    },
    aiInsights,
    events: [
      {
        id: makeId('EVT', id),
        timestamp: nowIso,
        actor: input.orderingProvider,
        action: 'ORDER_CREATED',
        fromStatus: 'DRAFT',
        toStatus: initialStatus,
        detail: requiresPreAuth
          ? `Routed to Financial Clearance Workqueue for ${input.payerName || 'HMO'} pre-authorization.`
          : input.referralType === 'INTERNAL'
            ? `Dropped into internal ${input.targetDepartment || input.specialty.display} scheduling workqueue.`
            : `Assembled FHIR R4 ServiceRequest + Task bundle and transmitted via ${channel}.`,
        idempotencyKey,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const state = loadReferralTransferState(facilityId, facilityName);
  saveReferralTransferState(facilityId, {
    ...state,
    referrals: [order, ...state.referrals],
  });
  return order;
}

export function transitionReferralOrder(
  facilityId: string,
  referralId: string,
  nextStatus: ReferralFsmStatus,
  meta: {
    actor: string;
    detail?: string;
    authNumber?: string;
    scheduledFor?: string;
    location?: string;
    consultReturn?: Omit<ConsultNoteReturn, 'reconciled'>;
    reconcileCarePlan?: boolean;
  }
): { ok: boolean; order?: ReferralOrder; error?: string } {
  const state = loadReferralTransferState(facilityId);
  const idx = state.referrals.findIndex((r) => r.id === referralId);
  if (idx === -1) return { ok: false, error: `Referral ${referralId} not found.` };

  const current = state.referrals[idx];
  if (!canTransitionReferral(current.status, nextStatus)) {
    return {
      ok: false,
      error: `Invalid state transition: ${current.status} → ${nextStatus}.`,
    };
  }

  const nowIso = new Date().toISOString();
  const updated: ReferralOrder = {
    ...current,
    status: nextStatus,
    updatedAt: nowIso,
    authorization:
      nextStatus === 'AUTHORIZED'
        ? {
            ...current.authorization,
            status: 'APPROVED',
            authNumber: meta.authNumber || `AUTH-${stableHash(`${referralId}|${nowIso}`)}`,
            validFrom: nowIso,
            validTo: new Date(Date.now() + 60 * 86_400_000).toISOString(),
            reviewedBy: meta.actor,
            reviewedAt: nowIso,
          }
        : current.authorization,
    appointment:
      nextStatus === 'SCHEDULED'
        ? {
            appointmentId: `APT-${stableHash(`${referralId}|APT|${nowIso}`)}`,
            scheduledFor: meta.scheduledFor || new Date(Date.now() + 24 * 3_600_000).toISOString(),
            location:
              meta.location ||
              current.externalFacilityName ||
              current.targetDepartment ||
              `${current.specialty.display} Clinic`,
            bookedBy: meta.actor,
          }
        : current.appointment,
    consultReturn: meta.consultReturn
      ? { ...meta.consultReturn, reconciled: false }
      : nextStatus === 'COMPLETED' && current.consultReturn
        ? {
            ...current.consultReturn,
            reconciled: true,
            reconciledBy: meta.actor,
            reconciledAt: nowIso,
            carePlanUpdated: meta.reconcileCarePlan ?? true,
          }
        : current.consultReturn,
    events: [
      {
        id: makeId('EVT', `${referralId}|${nextStatus}`),
        timestamp: nowIso,
        actor: meta.actor,
        action: `STATUS_${nextStatus}`,
        fromStatus: current.status,
        toStatus: nextStatus,
        detail: meta.detail || `Referral transitioned from ${current.status} to ${nextStatus}.`,
      },
      ...current.events,
    ],
  };

  const nextList = [...state.referrals];
  nextList[idx] = updated;
  saveReferralTransferState(facilityId, { ...state, referrals: nextList });
  return { ok: true, order: updated };
}

// ─── State Machine Mutations: External Inter-Facility Transfers ──────────────

export function createExternalTransfer(
  facilityId: string,
  facilityName: string,
  input: {
    patientId: string;
    patientName: string;
    hospitalNumber: string;
    sourceEncounterId?: string;
    sourceBedLabel?: string;
    sendingProvider: string;
    receivingFacilityId: string;
    receivingFacilityName: string;
    receivingSpecialty: string;
    transferReason: ExternalTransferReason;
    acuityLevel: TransferAcuityLevel;
    clinicalSummary: string;
    transportMode: TransportMode;
    emsAgency?: string;
    activeInfusions?: ActiveInfusion[];
    marDosesGiven?: string[];
    vitals?: ClinicalSummarySnapshot['recentVitals'];
    allergies?: string[];
    recentLabs?: string[];
    imagingLinks?: ClinicalSummarySnapshot['imagingLinks'];
    compliance?: Partial<TransferCompliance>;
    requestBedLock?: boolean;
    bedCategory?: string;
    patientShid?: string;
    nationalId?: string;
  }
): ExternalTransferRequest {
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const id = makeId('XFER', `${facilityId}|${input.receivingFacilityId}|${input.hospitalNumber}`);
  const offlineBackupCode = `MCX-${stableHash(`${id}|OFFLINE`)}`;

  const compliance: TransferCompliance = {
    patientStabilized: Boolean(input.compliance?.patientStabilized),
    risksBenefitsExplained: Boolean(input.compliance?.risksBenefitsExplained),
    patientOrProxyConsentSigned: Boolean(input.compliance?.patientOrProxyConsentSigned),
    consentSignedBy: input.compliance?.consentSignedBy,
    consentTimestamp: input.compliance?.patientOrProxyConsentSigned ? nowIso : undefined,
    acceptingPhysicianConfirmed: Boolean(input.compliance?.acceptingPhysicianConfirmed),
    acceptingPhysicianName: input.compliance?.acceptingPhysicianName,
    acceptingPhysicianContact: input.compliance?.acceptingPhysicianContact,
    acceptingPhysicianTimestamp: input.compliance?.acceptingPhysicianConfirmed ? nowIso : undefined,
    emergencyProtocolVerified: Boolean(
      input.compliance?.patientStabilized && input.compliance?.risksBenefitsExplained
    ),
  };

  const aiInsights = analyzeExternalTransferWithSuperAI({
    sourceFacilityId: facilityId,
    patientName: input.patientName,
    specialty: input.receivingSpecialty,
    clinicalSummary: input.clinicalSummary,
    acuityLevel: input.acuityLevel,
    vitals: input.vitals,
    activeInfusions: input.activeInfusions,
    compliance,
  });

  const initialStatus: TransferFsmStatus = input.requestBedLock ? 'BED_REQUESTED' : 'INITIATED';

  const transfer: ExternalTransferRequest = {
    id,
    sourceFacilityId: facilityId,
    sourceFacilityName: facilityName,
    sourceEncounterId: input.sourceEncounterId,
    sourceBedLabel: input.sourceBedLabel,
    patientId: input.patientId,
    patientName: input.patientName,
    hospitalNumber: input.hospitalNumber,
    sendingProvider: input.sendingProvider,
    receivingFacilityId: input.receivingFacilityId,
    receivingFacilityName: input.receivingFacilityName,
    receivingSpecialty: input.receivingSpecialty,
    transferReason: input.transferReason,
    acuityLevel: input.acuityLevel,
    status: initialStatus,
    clinicalSummary: input.clinicalSummary,
    bedLock: input.requestBedLock
      ? {
          bedLockId: `BED-LOCK-${stableHash(`${id}|BED`)}`,
          ward: `${input.receivingSpecialty} Receiving Bay`,
          bedCategory: input.bedCategory || (input.acuityLevel === 'CRITICAL_CARE' ? 'ICU' : 'Emergency Resus'),
          reservedUntil: new Date(nowMs + 4 * 3_600_000).toISOString(),
        }
      : undefined,
    compliance,
    transport: {
      transportMode: input.transportMode || aiInsights.recommendedTransport,
      emsAgency: input.emsAgency || 'Akwa Ibom Emergency Ambulance Service (AKEAS)',
      requiredEquipment: aiInsights.requiredEquipment,
    },
    activeInfusions: input.activeInfusions || [],
    marDosesGiven: input.marDosesGiven || [],
    handoffPacket: {
      capturedAt: nowIso,
      patientName: input.patientName,
      hospitalNumber: input.hospitalNumber,
      patientShid: input.patientShid,
      nationalId: input.nationalId,
      problemList: [],
      allergies: input.allergies?.length ? input.allergies : ['NKDA'],
      homeMedications: [],
      recentVitals: input.vitals,
      recentLabs: input.recentLabs || [],
      imagingLinks: input.imagingLinks || [],
      attachments: [],
      consentFlags: {
        generalDataSharing: true,
        sensitiveBehavioralHealth: false,
        sensitiveHivRecords: false,
        consentToken: `CONSENT-${stableHash(`${id}|${input.hospitalNumber}`)}`,
      },
    },
    offlineBackupCode,
    receivingPortalLink: `https://hie.medcore.ng/transfer-confirm/${id}?code=${offlineBackupCode}`,
    aiInsights,
    events: [
      {
        id: makeId('XEVT', id),
        timestamp: nowIso,
        actor: input.sendingProvider,
        action: 'TRANSFER_CREATED',
        toStatus: initialStatus,
        detail: `Inter-facility ${input.acuityLevel} transfer request sent to ${input.receivingFacilityName}.`,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const state = loadReferralTransferState(facilityId, facilityName);
  saveReferralTransferState(facilityId, {
    ...state,
    transfers: [transfer, ...state.transfers],
  });
  return transfer;
}

export function transitionExternalTransfer(
  facilityId: string,
  transferId: string,
  nextStatus: TransferFsmStatus,
  meta: {
    actor: string;
    detail?: string;
    acceptingPhysicianName?: string;
    acceptingPhysicianContact?: string;
    ward?: string;
    ambulanceUnit?: string;
    etaMinutes?: number;
    dischargeSummary?: string;
    forceOverrideCompliance?: boolean;
  }
): { ok: boolean; transfer?: ExternalTransferRequest; error?: string } {
  const state = loadReferralTransferState(facilityId);
  const idx = state.transfers.findIndex((t) => t.id === transferId);
  if (idx === -1) return { ok: false, error: `Transfer ${transferId} not found.` };

  const current = state.transfers[idx];
  if (!canTransitionTransfer(current.status, nextStatus)) {
    return { ok: false, error: `Invalid transfer transition: ${current.status} → ${nextStatus}.` };
  }

  // Enforce EMTALA / safety compliance gate before transport dispatch unless explicitly overridden
  if (nextStatus === 'TRANSPORT_DISPATCHED' && !meta.forceOverrideCompliance) {
    const c = current.compliance;
    if (!c.patientStabilized || !c.risksBenefitsExplained || !c.patientOrProxyConsentSigned || !c.acceptingPhysicianConfirmed) {
      return {
        ok: false,
        error: 'Complete the Transfer Safety & Consent Checklist (stabilization, risks/benefits, consent, and accepting physician) before dispatching EMS.',
      };
    }
  }

  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const updatedCompliance: TransferCompliance =
    nextStatus === 'ACCEPTED'
      ? {
          ...current.compliance,
          acceptingPhysicianConfirmed: true,
          acceptingPhysicianName:
            meta.acceptingPhysicianName || current.compliance.acceptingPhysicianName || `${meta.actor} (Receiving MD)`,
          acceptingPhysicianContact:
            meta.acceptingPhysicianContact || current.compliance.acceptingPhysicianContact || '+234-803-ONCALL',
          acceptingPhysicianTimestamp: nowIso,
        }
      : current.compliance;

  const updatedTransport: TransferTransportLogistics = {
    ...current.transport,
    ...(nextStatus === 'TRANSPORT_DISPATCHED'
      ? {
          ambulanceUnit: meta.ambulanceUnit || current.transport.ambulanceUnit || 'MICU-AKS-04',
          dispatchTime: nowIso,
        }
      : {}),
    ...(nextStatus === 'IN_TRANSIT'
      ? {
          departureTime: nowIso,
          bedChargesSuspendedAt: nowIso,
          estimatedArrivalTime: new Date(nowMs + (meta.etaMinutes || 45) * 60_000).toISOString(),
        }
      : {}),
    ...(nextStatus === 'ARRIVED'
      ? {
          arrivedTime: nowIso,
        }
      : {}),
  };

  const updatedBedLock =
    nextStatus === 'ACCEPTED'
      ? {
          bedLockId: current.bedLock?.bedLockId || `BED-LOCK-${stableHash(`${transferId}|${nowIso}`)}`,
          ward: meta.ward || current.bedLock?.ward || `${current.receivingSpecialty} Receiving Unit`,
          bedCategory: current.bedLock?.bedCategory || (current.acuityLevel === 'CRITICAL_CARE' ? 'ICU' : 'Emergency Resus'),
          reservedUntil: new Date(nowMs + 4 * 3_600_000).toISOString(),
          confirmedBy: meta.acceptingPhysicianName || meta.actor,
        }
      : current.bedLock;

  const updatedOutcome =
    nextStatus === 'ARRIVED'
      ? {
          confirmedArrivedBy: meta.actor,
          arrivedAt: nowIso,
          admittedWard: meta.ward || updatedBedLock?.ward || 'Receiving Acute Bay',
        }
      : nextStatus === 'COMPLETED'
        ? {
            confirmedArrivedBy: current.receivingOutcome?.confirmedArrivedBy || meta.actor,
            arrivedAt: current.receivingOutcome?.arrivedAt || nowIso,
            admittedWard: current.receivingOutcome?.admittedWard || updatedBedLock?.ward || 'Receiving Ward',
            dischargeSummary:
              meta.dischargeSummary ||
              `Definitive tertiary management completed at ${current.receivingFacilityName}. Patient stabilized and discharged with counter-referral summary.`,
            closedAt: nowIso,
          }
        : current.receivingOutcome;

  const recomputedAi = analyzeExternalTransferWithSuperAI({
    sourceFacilityId: current.sourceFacilityId,
    patientName: current.patientName,
    specialty: current.receivingSpecialty,
    clinicalSummary: current.clinicalSummary,
    acuityLevel: current.acuityLevel,
    vitals: current.handoffPacket.recentVitals,
    activeInfusions: current.activeInfusions,
    compliance: updatedCompliance,
  });

  const updated: ExternalTransferRequest = {
    ...current,
    status: nextStatus,
    updatedAt: nowIso,
    compliance: updatedCompliance,
    transport: updatedTransport,
    bedLock: updatedBedLock,
    receivingOutcome: updatedOutcome,
    aiInsights: recomputedAi,
    events: [
      {
        id: makeId('XEVT', `${transferId}|${nextStatus}`),
        timestamp: nowIso,
        actor: meta.actor,
        action: `TRANSFER_${nextStatus}`,
        fromStatus: current.status,
        toStatus: nextStatus,
        detail:
          meta.detail ||
          (nextStatus === 'IN_TRANSIT'
            ? `Patient departed facility; sending bed charges auto-suspended & ADT^A03 emitted.`
            : `External transfer transitioned from ${current.status} to ${nextStatus}.`),
      },
      ...current.events,
    ],
  };

  const nextList = [...state.transfers];
  nextList[idx] = updated;
  saveReferralTransferState(facilityId, { ...state, transfers: nextList });
  return { ok: true, transfer: updated };
}

export function updateTransferCompliance(
  facilityId: string,
  transferId: string,
  patch: Partial<TransferCompliance>,
  actor: string
): ExternalTransferRequest | null {
  const state = loadReferralTransferState(facilityId);
  const idx = state.transfers.findIndex((t) => t.id === transferId);
  if (idx === -1) return null;
  const current = state.transfers[idx];
  const nowIso = new Date().toISOString();
  const nextCompliance: TransferCompliance = {
    ...current.compliance,
    ...patch,
    ...(patch.patientOrProxyConsentSigned && !current.compliance.consentTimestamp
      ? { consentTimestamp: nowIso }
      : {}),
    ...(patch.acceptingPhysicianConfirmed && !current.compliance.acceptingPhysicianTimestamp
      ? { acceptingPhysicianTimestamp: nowIso }
      : {}),
  };
  nextCompliance.emergencyProtocolVerified = Boolean(
    nextCompliance.patientStabilized &&
      nextCompliance.risksBenefitsExplained &&
      nextCompliance.patientOrProxyConsentSigned &&
      nextCompliance.acceptingPhysicianConfirmed
  );

  const updated: ExternalTransferRequest = {
    ...current,
    compliance: nextCompliance,
    aiInsights: analyzeExternalTransferWithSuperAI({
      sourceFacilityId: current.sourceFacilityId,
      patientName: current.patientName,
      specialty: current.receivingSpecialty,
      clinicalSummary: current.clinicalSummary,
      acuityLevel: current.acuityLevel,
      vitals: current.handoffPacket.recentVitals,
      activeInfusions: current.activeInfusions,
      compliance: nextCompliance,
    }),
    updatedAt: nowIso,
    events: [
      {
        id: makeId('XEVT', `${transferId}|COMP`),
        timestamp: nowIso,
        actor,
        action: 'COMPLIANCE_UPDATED',
        detail: `Updated transfer safety & consent compliance (${nextCompliance.emergencyProtocolVerified ? 'All gates cleared' : 'In progress'}).`,
      },
      ...current.events,
    ],
  };

  const nextList = [...state.transfers];
  nextList[idx] = updated;
  saveReferralTransferState(facilityId, { ...state, transfers: nextList });
  return updated;
}
