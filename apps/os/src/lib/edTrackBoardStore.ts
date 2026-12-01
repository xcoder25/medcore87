/**
 * ED Track Board Engine & Emergency Encounter State Machine.
 *
 * Implements the full 5-stage EMR Emergency Department architecture:
 *  1. Encounter State Machine (FHIR Emergency Encounter) + immutable KPI timestamps
 *     + Quick Registration & Trauma Alias ("John/Jane Doe") + safe MRN Merge.
 *  2. Location Topology (Facility -> ED -> Care Zones -> Bays with status & capabilities)
 *     + real-time Track Board flags & LOS threshold engine.
 *  3. Structured Triage (LOINC vitals, SNOMED CT complaints) + Super AI Acuity (ESI 1-5, NEWS2, qSOFA)
 *     + Provider Pull ("Assign Me") & AI Load-Balanced Round-Robin Push.
 *  4. Event-Driven Order Sets -> clinicalEventBus (Lab/Rad/Pharmacy) + nursingKardexStore tasks
 *     + Continuous Best Practice Advisories (BPAs: Sepsis, STEMI/ACS, Stroke, Trauma, Pre-Eclampsia, Severe Malaria).
 *  5. Disposition & Bed Management Integration:
 *     - Discharge completion gates (orders cleared, ICD-10 coded, med rec signed) -> ED bay DIRTY.
 *     - Admit Order -> Inpatient Bed Request Queue (HL7 ADT-A01) + ED BOARDING sub-state -> Ward Transfer -> ED bay DIRTY.
 */

import { publishFacilityData, FACILITY_KEYS } from './roleSyncBus';
import {
  createPatientEncounter,
  assignVisitTriageAndDepartment,
  autoAdvancePatientVisitStage,
  dischargePatientVisit,
  RECEPTION_OPS_KEY,
  type ReceptionVisit,
} from './receptionOpsStore';
import {
  saveVitals,
  getVitalsForVisit,
  listVitals,
  type VitalsRecord,
} from './nursingVitalsStore';
import {
  listPatients,
  upsertPatient,
  getPatient,
  type FacilityPatient,
} from './patientRegistryStore';
import {
  listOrders,
  placeOrder,
  updateOrderStatus,
  type ClinicalOrder,
} from './clinicalEventBus';
import {
  listNursingCareItems,
  addNursingCareItem,
  signMedicationAdministration,
  type NursingCareItem,
} from './nursingKardexStore';
import {
  ensureDefaultBeds,
  availableBeds,
  admitToBed,
  type BedRecord,
} from './bedBoardStore';
import { listStaffCards } from './staffCardStore';
import { pushNotification } from './notificationEngine';
import { appendAudit } from './auditLogStore';
import { evaluateVitalDeterioration } from './clinicalSafetyEngine';
import { autonomousTriageScore } from './clinicalAiAutomations';
import { matchAndImportAlert, type EpcrPreArrivalAlert } from './epcrBridgeStore';

export const ED_TRACKBOARD_KEY = FACILITY_KEYS.edTrackBoard;
const ED_EVENT = 'medcore-ed-trackboard';
const ED_CHANNEL = 'medcore_ed_trackboard';

/* ------------------------------------------------------------------
 * 1. Discrete Standards: LOINC Vitals & SNOMED CT Chief Complaints
 * ------------------------------------------------------------------ */
export const LOINC_VITALS = {
  bpSystolic: { code: '8480-6', label: 'Systolic BP', unit: 'mmHg' },
  bpDiastolic: { code: '8462-4', label: 'Diastolic BP', unit: 'mmHg' },
  pulse: { code: '8867-4', label: 'Heart Rate', unit: 'bpm' },
  respRate: { code: '9279-1', label: 'Respiratory Rate', unit: '/min' },
  tempC: { code: '8310-5', label: 'Body Temperature', unit: '°C' },
  spo2: { code: '59408-5', label: 'Oxygen Saturation (SpO2)', unit: '%' },
  painScore: { code: '72514-3', label: 'Pain Severity (0-10)', unit: '/10' },
  glucose: { code: '2339-0', label: 'Blood Glucose', unit: 'mg/dL' },
  lactate: { code: '2524-7', label: 'Serum Lactate', unit: 'mmol/L' },
} as const;

export interface SnomedComplaintOption {
  snomedCode: string;
  label: string;
  defaultIcd10: string;
  defaultIcd10Label: string;
  redFlag?: boolean;
  recommendedZone: EdZone;
  suggestedOrderSetId?: string;
}

export const SNOMED_CHIEF_COMPLAINTS: SnomedComplaintOption[] = [
  {
    snomedCode: '29857009',
    label: 'Acute Chest Pain / Tightness',
    defaultIcd10: 'R07.9',
    defaultIcd10Label: 'Chest pain, unspecified',
    redFlag: true,
    recommendedZone: 'RESUS',
    suggestedOrderSetId: 'chest_pain_acs',
  },
  {
    snomedCode: '417746004',
    label: 'Polytrauma / Road Traffic Accident (MVC)',
    defaultIcd10: 'T07',
    defaultIcd10Label: 'Unspecified multiple injuries',
    redFlag: true,
    recommendedZone: 'RESUS',
    suggestedOrderSetId: 'trauma_resus',
  },
  {
    snomedCode: '91302008',
    label: 'Suspected Sepsis / High Fever with Rigors',
    defaultIcd10: 'A41.9',
    defaultIcd10Label: 'Sepsis, unspecified organism',
    redFlag: true,
    recommendedZone: 'ACUTE',
    suggestedOrderSetId: 'sepsis_1hr',
  },
  {
    snomedCode: '267036007',
    label: 'Severe Dyspnea / Respiratory Distress',
    defaultIcd10: 'R06.02',
    defaultIcd10Label: 'Shortness of breath',
    redFlag: true,
    recommendedZone: 'RESUS',
    suggestedOrderSetId: 'respiratory_distress',
  },
  {
    snomedCode: '230690007',
    label: 'Acute Focal Neuro Deficit / Suspected Stroke',
    defaultIcd10: 'I63.9',
    defaultIcd10Label: 'Cerebral infarction, unspecified',
    redFlag: true,
    recommendedZone: 'RESUS',
    suggestedOrderSetId: 'code_stroke',
  },
  {
    snomedCode: '46764007',
    label: 'Obstetric Emergency / Severe Pre-Eclampsia',
    defaultIcd10: 'O14.1',
    defaultIcd10Label: 'Severe pre-eclampsia',
    redFlag: true,
    recommendedZone: 'RESUS',
    suggestedOrderSetId: 'obstetric_eclampsia',
  },
  {
    snomedCode: '41497008',
    label: 'Pediatric Febrile Convulsion / Severe Malaria',
    defaultIcd10: 'B50.9',
    defaultIcd10Label: 'Plasmodium falciparum malaria',
    redFlag: true,
    recommendedZone: 'ACUTE',
    suggestedOrderSetId: 'severe_malaria_ed',
  },
  {
    snomedCode: '9209005',
    label: 'Acute Severe Abdominal Pain',
    defaultIcd10: 'R10.0',
    defaultIcd10Label: 'Acute abdomen',
    redFlag: false,
    recommendedZone: 'ACUTE',
    suggestedOrderSetId: 'acute_abdomen',
  },
  {
    snomedCode: '25064002',
    label: 'Minor Laceration / Limb Injury',
    defaultIcd10: 'S91.3',
    defaultIcd10Label: 'Open wound of extremity',
    redFlag: false,
    recommendedZone: 'FAST_TRACK',
  },
  {
    snomedCode: '386661006',
    label: 'Uncomplicated Fever / Viral URI',
    defaultIcd10: 'R50.9',
    defaultIcd10Label: 'Fever, unspecified',
    redFlag: false,
    recommendedZone: 'FAST_TRACK',
  },
];

/* ------------------------------------------------------------------
 * 2. Types: Encounter State Machine, Location Topology, Order Sets, BPAs
 * ------------------------------------------------------------------ */
export type EdEncounterState =
  | 'ARRIVED'
  | 'TRIAGED'
  | 'ROOMED'
  | 'DISPOSITIONED'
  | 'BOARDING'
  | 'DISCHARGED'
  | 'ADMITTED'
  | 'TRANSFERRED'
  | 'LWBS';

export type EdZone = 'RESUS' | 'ACUTE' | 'FAST_TRACK' | 'OBSERVATION' | 'WAITING_ROOM';
export type EdBedStatus = 'AVAILABLE' | 'OCCUPIED' | 'DIRTY' | 'BLOCKED';
export type EdBedCapability =
  | 'TRAUMA'
  | 'TELEMETRY'
  | 'NEGATIVE_PRESSURE'
  | 'PEDIATRIC'
  | 'OBSTETRIC'
  | 'OXYGEN_WALL';

export interface EdBay {
  id: string;
  facilityId: string;
  zone: Exclude<EdZone, 'WAITING_ROOM'>;
  bayCode: string;
  label: string;
  status: EdBedStatus;
  capabilities: EdBedCapability[];
  encounterId?: string;
  patientName?: string;
  esiLevel?: 1 | 2 | 3 | 4 | 5;
  dirtySince?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface EdEncounterTimestamps {
  doorTime: string;
  triageStartTime?: string;
  triagedTime?: string;
  roomedTime?: string;
  providerAssignedTime?: string;
  firstOrderTime?: string;
  dispositionTime?: string;
  boardingStartTime?: string;
  departureTime?: string;
}

export interface EdVitalsSnapshot {
  bpSystolic?: number;
  bpDiastolic?: number;
  pulse?: number;
  respRate?: number;
  tempC?: number;
  spo2?: number;
  painScore?: number;
  glucoseMgDl?: number;
  lactateMmol?: number;
  avpu: 'Alert' | 'Voice' | 'Pain' | 'Unresponsive';
  supplementalO2?: boolean;
  recordedAt?: string;
  recordedBy?: string;
}

export interface EdBpaAlert {
  id: string;
  code: 'SEPSIS' | 'STEMI_ACS' | 'STROKE' | 'TRAUMA_SHOCK' | 'PRE_ECLAMPSIA' | 'SEVERE_MALARIA' | 'CRITICAL_LAB' | 'LOS_OVERDUE';
  severity: 'CRITICAL' | 'WARNING';
  title: string;
  rationale: string;
  recommendedOrderSetId?: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  triggeredAt: string;
}

export interface EdOrderSetDefinition {
  id: string;
  title: string;
  category: 'Cardiology' | 'Sepsis' | 'Trauma' | 'Neurology' | 'Obstetric' | 'Infectious' | 'Respiratory' | 'Surgical';
  priority: 'stat' | 'urgent';
  guideline: string;
  orders: Array<{
    type: 'lab' | 'imaging' | 'rx' | 'procedure';
    code: string;
    name: string;
    loinc?: string;
    notes?: string;
  }>;
  nursingTasks: Array<{
    careActivity: string;
    route: string;
    frequency: string;
    dose?: string;
  }>;
}

export interface EdInpatientBedRequest {
  id: string;
  facilityId: string;
  encounterId: string;
  patientId: string;
  patientName: string;
  hospitalNumber: string;
  targetWard: string;
  priority: 'stat' | 'urgent' | 'routine';
  isolationRequired: boolean;
  admittingDiagnosis: string;
  icd10Code: string;
  requestedBy: string;
  requestedAt: string;
  status: 'PENDING_BED' | 'BED_ASSIGNED' | 'TRANSFERRED' | 'CANCELLED';
  assignedWardBedId?: string;
  assignedWardBedNo?: string;
  hl7AdtMessageId: string;
  transferredAt?: string;
}

export interface EdDischargeSummary {
  icd10Code: string;
  diagnosisText: string;
  medRecSigned: boolean;
  medRecSignedBy?: string;
  instructions: string;
  followUpClinic: string;
  followUpDays: number;
  ePrescriptions: string[];
  overrideOpenOrdersReason?: string;
  dischargedBy: string;
  dischargedAt: string;
}

export interface EdEncounter {
  id: string;
  fhirEncounterId: string;
  visitId: string;
  facilityId: string;
  patientId: string;
  hospitalNumber: string;
  patientName: string;
  age: number;
  sex: 'Male' | 'Female' | 'Other';
  isPregnant?: boolean;
  isTraumaAlias: boolean;
  aliasLabel?: string;
  barcodeWristbandId: string;
  mergedFromPatientId?: string;
  mergedAt?: string;
  mergedBy?: string;

  arrivalMode: 'walk_in' | 'ambulance' | 'police_ems' | 'referral';
  chiefComplaint: string;
  snomedCode?: string;
  allergies: string[];
  redFlags: string[];
  epcrAlertId?: string;
  emsUnit?: string;
  ekgRhythm?: string;
  stemiAlert?: boolean;

  state: EdEncounterState;
  esiLevel: 1 | 2 | 3 | 4 | 5;
  news2Score: number;
  qsofaScore: number;
  shockIndex: number | null;
  aiConfidencePct: number;
  aiSummary: string;
  aiRecommendedZone: Exclude<EdZone, 'WAITING_ROOM'>;
  aiRecommendedOrderSetId?: string;

  zone: EdZone;
  bayId?: string;
  bayCode?: string;

  assignedProviderId?: string;
  assignedProviderName?: string;
  assignmentModel?: 'pull' | 'ai_load_balanced' | 'manual';
  assignedNurse?: string;
  careTeam: Array<{ role: 'doctor' | 'nurse' | 'specialist'; name: string; assignedAt: string }>;

  vitals: EdVitalsSnapshot;
  vitalsRecordId?: string;
  launchedOrderSets: string[];
  acknowledgedBpaIds: string[];

  timestamps: EdEncounterTimestamps;
  stateHistory: Array<{
    from: EdEncounterState | null;
    to: EdEncounterState;
    at: string;
    actor: string;
    note?: string;
  }>;

  admitRequestId?: string;
  dischargeSummary?: EdDischargeSummary;
  notes?: string;
}

export interface EdProviderLoad {
  id: string;
  name: string;
  role: string;
  activeCount: number;
  acuityLoadScore: number;
  esi1Count: number;
  esi2Count: number;
}

export interface EdAiRecommendation {
  suggestedEsi: 1 | 2 | 3 | 4 | 5;
  esiRationale: string[];
  news2Score: number;
  qsofaScore: number;
  shockIndex: number | null;
  recommendedZone: Exclude<EdZone, 'WAITING_ROOM'>;
  requiredCapabilities: EdBedCapability[];
  bestAvailableBay?: EdBay;
  recommendedProvider?: EdProviderLoad;
  recommendedOrderSet?: EdOrderSetDefinition;
  activeBpas: EdBpaAlert[];
  predictedDisposition: 'ADMIT_ICU' | 'ADMIT_WARD' | 'OBSERVATION' | 'DISCHARGE_HOME';
  predictedDispositionConfidence: number;
  losThresholdMin: number;
  aiSummary: string;
}

export interface EdDischargeGateResult {
  canDischarge: boolean;
  blockers: string[];
  openOrders: ClinicalOrder[];
  pendingNursingTasks: NursingCareItem[];
}

export interface EdKpiMetrics {
  activeTotal: number;
  waitingRoomCount: number;
  roomedCount: number;
  boardingCount: number;
  esi1Count: number;
  esi2Count: number;
  avgDoorToTriageMin: number;
  avgDoorToDocMin: number;
  avgEdLosMin: number;
  avgBoardingMin: number;
  lwbsCount: number;
  lwbsRatePct: number;
  availableBayCount: number;
  occupiedBayCount: number;
  dirtyBayCount: number;
  blockedBayCount: number;
  bedUtilizationPct: number;
  activeCriticalBpaCount: number;
}

type EdStoreState = {
  encounters: EdEncounter[];
  bays: EdBay[];
  bedRequests: EdInpatientBedRequest[];
  aliasSeq: number;
  encounterSeq: number;
};

/* ------------------------------------------------------------------
 * 3. Order Sets Catalog (Epic ASAP / Cerner FirstNet Evidence Protocols)
 * ------------------------------------------------------------------ */
export const ED_ORDER_SETS: Record<string, EdOrderSetDefinition> = {
  sepsis_1hr: {
    id: 'sepsis_1hr',
    title: 'Sepsis 1-Hour Resuscitation Bundle',
    category: 'Sepsis',
    priority: 'stat',
    guideline: 'Surviving Sepsis Campaign 1-Hr Bundle + FMOH',
    orders: [
      { type: 'lab', code: 'LOINC-2524-7', name: 'Serum Lactate STAT', loinc: '2524-7', notes: 'Sepsis 1-Hr Bundle' },
      { type: 'lab', code: 'LOINC-600-7', name: 'Blood Culture x2 Sets (Aerobic & Anaerobic)', loinc: '600-7', notes: 'Draw before first antibiotic dose' },
      { type: 'lab', code: 'LOINC-58410-2', name: 'Full Blood Count + E/U/Cr + LFT', loinc: '58410-2' },
      { type: 'rx', code: 'RX-CEFTRIAX', name: 'IV Ceftriaxone 2g STAT Broad-Spectrum', notes: 'Administer within 60 mins of door time' },
      { type: 'rx', code: 'RX-RINGERS', name: 'IV Ringer Lactate 30 mL/kg Crystalloid Bolus', notes: 'Reassess MAP & perfusion' },
    ],
    nursingTasks: [
      { careActivity: 'Establish 2x Large-Bore IV Cannulae & Draw Blood Cultures', route: 'IV Push', frequency: 'STAT' },
      { careActivity: 'Administer IV Ceftriaxone 2g + Crystalloid Bolus (30mL/kg)', route: 'IV Infusion', frequency: 'STAT', dose: '2g / 1000mL' },
      { careActivity: 'Repeat Vitals & MAP Check (Sepsis Monitor)', route: 'Oral', frequency: 'Q15M' },
    ],
  },
  chest_pain_acs: {
    id: 'chest_pain_acs',
    title: 'Chest Pain / Acute Coronary Syndrome (ACS) Protocol',
    category: 'Cardiology',
    priority: 'stat',
    guideline: 'AHA/ESC Door-to-ECG < 10 min Protocol',
    orders: [
      { type: 'procedure', code: 'PROC-ECG12', name: '12-Lead ECG STAT (Door-to-ECG <10m)' },
      { type: 'lab', code: 'LOINC-49563-0', name: 'High-Sensitivity Troponin I (0h & 2h)', loinc: '49563-0' },
      { type: 'lab', code: 'LOINC-58410-2', name: 'FBC + Electrolytes + Coagulation Profile', loinc: '58410-2' },
      { type: 'imaging', code: 'RAD-CXR-PORT', name: 'Portable Chest X-Ray (Bedside AP)' },
      { type: 'rx', code: 'RX-ASA300', name: 'Aspirin 300mg Chewable PO STAT', notes: 'Verify no GI bleed/allergy' },
      { type: 'rx', code: 'RX-GTN', name: 'Sublingual Glyceryl Trinitrate 0.5mg PRN Chest Pain' },
    ],
    nursingTasks: [
      { careActivity: 'Attach Continuous 5-Lead Cardiac Telemetry & 12-Lead ECG', route: 'Topical / Dressing', frequency: 'STAT' },
      { careActivity: 'Administer Chewable Aspirin 300mg PO (Barcode Verify)', route: 'Oral', frequency: 'STAT', dose: '300mg' },
      { careActivity: 'Repeat Pain Score & BP Q15M', route: 'Oral', frequency: 'Q15M' },
    ],
  },
  trauma_resus: {
    id: 'trauma_resus',
    title: 'Major Trauma / ATLS Resuscitation Bundle',
    category: 'Trauma',
    priority: 'stat',
    guideline: 'ATLS 10th Ed Primary Survey & Hemorrhage Control',
    orders: [
      { type: 'lab', code: 'LOINC-882-1', name: 'Blood Group, Crossmatch & Hold (4 Units PRBC)', loinc: '882-1' },
      { type: 'lab', code: 'LOINC-58410-2', name: 'Trauma Panel (FBC, PCV, Lactate, Coags)', loinc: '58410-2' },
      { type: 'imaging', code: 'RAD-EFAST', name: 'Bedside eFAST Ultrasound + Portable CXR / Pelvis' },
      { type: 'rx', code: 'RX-TXA1G', name: 'IV Tranexamic Acid (TXA) 1g over 10 mins', notes: 'Within 3 hours of injury' },
      { type: 'rx', code: 'RX-NSWARM', name: 'Warmed Normal Saline 1000mL IV Rapid Infuser' },
    ],
    nursingTasks: [
      { careActivity: 'C-Spine Immobilization + 2x 16G IV Access + Warmed Fluids', route: 'IV Infusion', frequency: 'STAT', dose: '1000mL' },
      { careActivity: 'Administer IV Tranexamic Acid 1g (Barcode Verify)', route: 'IV Infusion', frequency: 'STAT', dose: '1g' },
      { careActivity: 'Neurovascular & GCS Check Q15M', route: 'Oral', frequency: 'Q15M' },
    ],
  },
  code_stroke: {
    id: 'code_stroke',
    title: 'Code Stroke — Acute Neurologic Deficit Bundle',
    category: 'Neurology',
    priority: 'stat',
    guideline: 'AHA/ASA Door-to-CT < 25 min Protocol',
    orders: [
      { type: 'imaging', code: 'RAD-CTHEAD', name: 'STAT Non-Contrast CT Brain (Door-to-CT <25m)' },
      { type: 'lab', code: 'LOINC-2339-0', name: 'Point-of-Care Blood Glucose STAT', loinc: '2339-0' },
      { type: 'lab', code: 'LOINC-5902-2', name: 'PT / INR / aPTT + Platelets STAT', loinc: '5902-2' },
      { type: 'procedure', code: 'PROC-NIHSS', name: 'Document NIH Stroke Scale & Last Known Well Time' },
    ],
    nursingTasks: [
      { careActivity: 'Bedside Fingerstick Glucose + NIHSS Baseline', route: 'Oral', frequency: 'STAT' },
      { careActivity: 'Maintain NPO & Keep Head of Bed Elevated 30°', route: 'Oral', frequency: 'Q30M' },
    ],
  },
  obstetric_eclampsia: {
    id: 'obstetric_eclampsia',
    title: 'Severe Pre-Eclampsia / Eclampsia Rescue Protocol',
    category: 'Obstetric',
    priority: 'stat',
    guideline: 'WHO / FMOH Maternal Emergency Rescue Protocol',
    orders: [
      { type: 'rx', code: 'RX-MGSO4', name: 'IV Magnesium Sulfate 4g Loading Dose (Pritchard/Zuspan)', notes: 'Seizure prophylaxis' },
      { type: 'rx', code: 'RX-LABET', name: 'IV Labetalol 20mg Slow Bolus (Target BP <150/100)' },
      { type: 'lab', code: 'LOINC-HELLP', name: 'HELLP Panel (Platelets, AST/ALT, LDH, Urine Protein)' },
      { type: 'imaging', code: 'RAD-OBUS', name: 'Bedside Obstetric Ultrasound & Continuous Fetal CTG' },
    ],
    nursingTasks: [
      { careActivity: 'Administer IV MgSO4 4g Loading + Monitor Patellar Reflexes & RR', route: 'IV Infusion', frequency: 'STAT', dose: '4g' },
      { careActivity: 'Continuous Fetal Heart Rate & Strict Urine Output (Foley)', route: 'Oral', frequency: 'Q15M' },
    ],
  },
  severe_malaria_ed: {
    id: 'severe_malaria_ed',
    title: 'Severe Malaria & Febrile Convulsion ED Bundle',
    category: 'Infectious',
    priority: 'stat',
    guideline: 'WHO & Akwa Ibom State Severe Malaria Protocol',
    orders: [
      { type: 'lab', code: 'LOINC-MP', name: 'Malaria Parasite Microscopy (Thick & Thin Film) STAT' },
      { type: 'lab', code: 'LOINC-2339-0', name: 'Bedside Blood Glucose & PCV STAT', loinc: '2339-0' },
      { type: 'rx', code: 'RX-ARTESUN', name: 'IV Artesunate 2.4 mg/kg STAT (0h, 12h, 24h)' },
      { type: 'rx', code: 'RX-PCMIV', name: 'IV Paracetamol 15 mg/kg Antipyretic' },
    ],
    nursingTasks: [
      { careActivity: 'Administer IV Artesunate 2.4 mg/kg (Barcode Verify)', route: 'IV Push', frequency: 'STAT', dose: '2.4 mg/kg' },
      { careActivity: 'Check Blood Glucose & GCS/Blantyre Coma Score Q2H', route: 'Oral', frequency: 'Q2H' },
    ],
  },
  respiratory_distress: {
    id: 'respiratory_distress',
    title: 'Acute Hypoxia / Respiratory Distress Bundle',
    category: 'Respiratory',
    priority: 'stat',
    guideline: 'BTS Oxygen & Acute Bronchospasm Emergency Protocol',
    orders: [
      { type: 'imaging', code: 'RAD-CXR', name: 'Portable Chest X-Ray STAT' },
      { type: 'lab', code: 'LOINC-ABG', name: 'Arterial Blood Gas (ABG) + FBC + D-Dimer' },
      { type: 'rx', code: 'RX-SALBNEB', name: 'Nebulized Salbutamol 5mg + Ipratropium 500mcg O2-Driven' },
      { type: 'rx', code: 'RX-HYDROCORT', name: 'IV Hydrocortisone 200mg STAT' },
    ],
    nursingTasks: [
      { careActivity: 'Titrate High-Flow O2 to Target SpO2 ≥ 94% + Continuous Pulse Ox', route: 'IV Infusion', frequency: 'STAT' },
      { careActivity: 'Administer Nebulized Salbutamol 5mg', route: 'Oral', frequency: 'STAT', dose: '5mg' },
    ],
  },
  acute_abdomen: {
    id: 'acute_abdomen',
    title: 'Acute Abdomen / Surgical Evaluation Bundle',
    category: 'Surgical',
    priority: 'urgent',
    guideline: 'Emergency General Surgery Acute Abdomen Pathway',
    orders: [
      { type: 'lab', code: 'LOINC-58410-2', name: 'FBC + E/U/Cr + Serum Amylase/Lipase + Pregnancy Test (if F)', loinc: '58410-2' },
      { type: 'imaging', code: 'RAD-ABDUSS', name: 'Abdominopelvic Ultrasound / Erect CXR' },
      { type: 'rx', code: 'RX-IVFLUID', name: 'IV Normal Saline 1000mL + Analgesia IV Paracetamol 1g' },
    ],
    nursingTasks: [
      { careActivity: 'Keep Patient Strictly NPO & Start IV Maintenance Fluids', route: 'IV Infusion', frequency: 'STAT', dose: '1000mL' },
    ],
  },
};

/* ------------------------------------------------------------------
 * 4. Persistence & Multi-Tab / Cloud Realtime Sync
 * ------------------------------------------------------------------ */
function loadState(): EdStoreState {
  if (typeof window === 'undefined') {
    return { encounters: [], bays: [], bedRequests: [], aliasSeq: 0, encounterSeq: 0 };
  }
  try {
    const raw = localStorage.getItem(ED_TRACKBOARD_KEY);
    if (!raw) return { encounters: [], bays: [], bedRequests: [], aliasSeq: 0, encounterSeq: 0 };
    const parsed = JSON.parse(raw);
    return {
      encounters: Array.isArray(parsed.encounters) ? parsed.encounters : [],
      bays: Array.isArray(parsed.bays) ? parsed.bays : [],
      bedRequests: Array.isArray(parsed.bedRequests) ? parsed.bedRequests : [],
      aliasSeq: Number(parsed.aliasSeq) || 0,
      encounterSeq: Number(parsed.encounterSeq) || 0,
    };
  } catch {
    return { encounters: [], bays: [], bedRequests: [], aliasSeq: 0, encounterSeq: 0 };
  }
}

function saveState(state: EdStoreState, facilityId: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(ED_TRACKBOARD_KEY, JSON.stringify(state));
  window.dispatchEvent(new CustomEvent(ED_EVENT, { detail: { facilityId, state } }));
  window.dispatchEvent(new CustomEvent('medcore-admin-sync', { detail: { key: ED_TRACKBOARD_KEY } }));
  try {
    publishFacilityData(facilityId, ED_TRACKBOARD_KEY, state);
  } catch {
    /* ignore */
  }
  try {
    const bc = new BroadcastChannel(ED_CHANNEL);
    bc.postMessage({ type: 'ed_trackboard_sync', facilityId, at: new Date().toISOString() });
    bc.close();
  } catch {
    /* ignore */
  }
}

export function subscribeEdTrackBoard(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const fn = () => cb();
  window.addEventListener(ED_EVENT, fn);
  window.addEventListener('storage', fn);
  window.addEventListener('medcore-admin-sync', fn);
  window.addEventListener('medcore-clinical-orders', fn);
  window.addEventListener('medcore-vitals', fn);
  window.addEventListener('medcore-bed-board', fn);
  window.addEventListener('medcore-nursing-kardex', fn);
  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel(ED_CHANNEL);
    bc.onmessage = () => cb();
  } catch {
    /* ignore */
  }
  return () => {
    window.removeEventListener(ED_EVENT, fn);
    window.removeEventListener('storage', fn);
    window.removeEventListener('medcore-admin-sync', fn);
    window.removeEventListener('medcore-clinical-orders', fn);
    window.removeEventListener('medcore-vitals', fn);
    window.removeEventListener('medcore-bed-board', fn);
    window.removeEventListener('medcore-nursing-kardex', fn);
    try {
      bc?.close();
    } catch {
      /* ignore */
    }
  };
}

/* ------------------------------------------------------------------
 * 5. Location Topology (Facility -> ED -> Zones -> Bays)
 * ------------------------------------------------------------------ */
export function ensureEdTopology(facilityId: string): EdBay[] {
  const state = loadState();
  const existing = state.bays.filter((b) => b.facilityId === facilityId);
  if (existing.length > 0) return existing;

  const now = new Date().toISOString();
  const seed: Array<Omit<EdBay, 'id' | 'facilityId' | 'status' | 'updatedAt'>> = [
    { zone: 'RESUS', bayCode: 'RESUS-1', label: 'Resuscitation Bay 1', capabilities: ['TRAUMA', 'TELEMETRY', 'OXYGEN_WALL'] },
    { zone: 'RESUS', bayCode: 'RESUS-2', label: 'Resuscitation Bay 2 (Iso)', capabilities: ['TRAUMA', 'TELEMETRY', 'NEGATIVE_PRESSURE', 'OXYGEN_WALL'] },
    { zone: 'ACUTE', bayCode: 'ACUTE-1', label: 'Acute Care Bay 1', capabilities: ['TELEMETRY', 'OXYGEN_WALL'] },
    { zone: 'ACUTE', bayCode: 'ACUTE-2', label: 'Acute Care Bay 2 (Peds)', capabilities: ['TELEMETRY', 'PEDIATRIC', 'OXYGEN_WALL'] },
    { zone: 'ACUTE', bayCode: 'ACUTE-3', label: 'Acute Care Bay 3 (Iso)', capabilities: ['NEGATIVE_PRESSURE', 'OXYGEN_WALL'] },
    { zone: 'ACUTE', bayCode: 'ACUTE-4', label: 'Acute Care Bay 4', capabilities: ['TELEMETRY', 'OXYGEN_WALL'] },
    { zone: 'FAST_TRACK', bayCode: 'FT-1', label: 'Fast-Track Cubicle 1', capabilities: ['OXYGEN_WALL'] },
    { zone: 'FAST_TRACK', bayCode: 'FT-2', label: 'Fast-Track Cubicle 2', capabilities: ['OXYGEN_WALL'] },
    { zone: 'FAST_TRACK', bayCode: 'FT-3', label: 'Fast-Track Cubicle 3', capabilities: ['PEDIATRIC', 'OXYGEN_WALL'] },
    { zone: 'OBSERVATION', bayCode: 'OBS-1', label: 'ED Observation Bay 1', capabilities: ['TELEMETRY', 'OBSTETRIC', 'OXYGEN_WALL'] },
    { zone: 'OBSERVATION', bayCode: 'OBS-2', label: 'ED Observation Bay 2', capabilities: ['TELEMETRY', 'OXYGEN_WALL'] },
  ];

  const created: EdBay[] = seed.map((s) => ({
    ...s,
    id: `${facilityId}-ED-${s.bayCode}`,
    facilityId,
    status: 'AVAILABLE',
    updatedAt: now,
  }));

  state.bays = [...created, ...state.bays.filter((b) => b.facilityId !== facilityId)];
  saveState(state, facilityId);
  return created;
}

export function listEdBays(facilityId: string): EdBay[] {
  return ensureEdTopology(facilityId);
}

export function listEdEncounters(facilityId: string, opts?: { activeOnly?: boolean }): EdEncounter[] {
  const all = loadState().encounters.filter((e) => e.facilityId === facilityId);
  const filtered = opts?.activeOnly
    ? all.filter((e) => !['DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'].includes(e.state))
    : all;
  return filtered.sort((a, b) => {
    if (a.esiLevel !== b.esiLevel) return a.esiLevel - b.esiLevel;
    return a.timestamps.doorTime.localeCompare(b.timestamps.doorTime);
  });
}

export function listEdBedRequests(facilityId: string): EdInpatientBedRequest[] {
  return loadState()
    .bedRequests.filter((r) => r.facilityId === facilityId)
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}

/* ------------------------------------------------------------------
 * 6. Strict Encounter State Machine Transition Guard
 * ------------------------------------------------------------------ */
const ALLOWED_TRANSITIONS: Record<EdEncounterState, EdEncounterState[]> = {
  ARRIVED: ['TRIAGED', 'ROOMED', 'LWBS'],
  TRIAGED: ['ROOMED', 'DISPOSITIONED', 'BOARDING', 'DISCHARGED', 'TRANSFERRED', 'LWBS'],
  ROOMED: ['DISPOSITIONED', 'BOARDING', 'DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'],
  DISPOSITIONED: ['BOARDING', 'DISCHARGED', 'ADMITTED', 'TRANSFERRED'],
  BOARDING: ['ADMITTED', 'TRANSFERRED', 'DISCHARGED'],
  DISCHARGED: [],
  ADMITTED: [],
  TRANSFERRED: [],
  LWBS: [],
};

export function canTransitionEdState(from: EdEncounterState, to: EdEncounterState): boolean {
  if (from === to) return true;
  return (ALLOWED_TRANSITIONS[from] || []).includes(to);
}

/* ------------------------------------------------------------------
 * 7. Super AI Autonomous Clinical Decision, Workload & BPA Engine
 * ------------------------------------------------------------------ */
export function computeEdProviderLoads(facilityId: string): EdProviderLoad[] {
  const activeEncounters = listEdEncounters(facilityId, { activeOnly: true });
  const CLINICAL = new Set(['doctor', 'surgeon', 'medical_director', 'consultant']);
  const staffDoctors = listStaffCards()
    .filter(
      (c) =>
        (c.facilityId === facilityId || !c.facilityId) &&
        c.status === 'ACTIVE' &&
        (CLINICAL.has((c.roleKey || '').toLowerCase()) ||
          /doctor|surgeon|consultant|physician/i.test(c.role || c.title || ''))
    )
    .map((c) => ({
      id: c.badgeId || c.id || c.fullName,
      name: c.fullName.startsWith('Dr.') ? c.fullName : `Dr. ${c.fullName}`,
      role: c.role || c.title || 'ED Physician',
    }));

  const pool =
    staffDoctors.length > 0
      ? staffDoctors
      : [
          { id: 'ED-MD-01', name: 'Dr. E. Bassey (ED Lead)', role: 'Emergency Physician' },
          { id: 'ED-MD-02', name: 'Dr. U. Okon (Acute)', role: 'Emergency Physician' },
          { id: 'ED-MD-03', name: 'Dr. N. Udoh (Trauma)', role: 'Trauma Officer' },
        ];

  const weightForEsi = (esi: number) => (esi === 1 ? 5 : esi === 2 ? 3 : esi === 3 ? 2 : 1);

  return pool
    .map((doc) => {
      const mine = activeEncounters.filter(
        (e) =>
          e.assignedProviderId === doc.id ||
          (e.assignedProviderName || '').toLowerCase() === doc.name.toLowerCase()
      );
      return {
        id: doc.id,
        name: doc.name,
        role: doc.role,
        activeCount: mine.length,
        acuityLoadScore: mine.reduce((sum, e) => sum + weightForEsi(e.esiLevel), 0),
        esi1Count: mine.filter((e) => e.esiLevel === 1).length,
        esi2Count: mine.filter((e) => e.esiLevel === 2).length,
      };
    })
    .sort((a, b) => a.acuityLoadScore - b.acuityLoadScore || a.activeCount - b.activeCount);
}

export function runEdSuperAiEngine(
  facilityId: string,
  enc: EdEncounter,
  ordersForPatient?: ClinicalOrder[]
): EdAiRecommendation {
  const bays = ensureEdTopology(facilityId);
  const orders = ordersForPatient || listOrders(facilityId, { patientId: enc.patientId });
  const v = enc.vitals || { avpu: 'Alert' as const };
  const complaintLower = `${enc.chiefComplaint} ${(enc.redFlags || []).join(' ')}`.toLowerCase();

  // 1. Clinical Safety Engine (NEWS2, qSOFA, Shock Index)
  const safety = evaluateVitalDeterioration(
    {
      bpSystolic: v.bpSystolic,
      bpDiastolic: v.bpDiastolic,
      pulse: v.pulse,
      tempC: v.tempC,
      spo2: v.spo2,
      respRate: v.respRate,
      avpu: v.avpu || 'Alert',
      supplementalO2: v.supplementalO2,
    },
    [],
    { sex: enc.sex }
  );

  // 2. Autonomous ESI Score
  const baseTriage = autonomousTriageScore({
    ageYears: enc.age || 35,
    bpSystolic: v.bpSystolic || 120,
    bpDiastolic: v.bpDiastolic || 80,
    pulseRate: v.pulse || 80,
    tempC: v.tempC || 37.0,
    spo2: v.spo2 || 98,
    respRate: v.respRate || 16,
    isPregnant: enc.isPregnant,
    chiefComplaint: `${enc.chiefComplaint} ${(enc.redFlags || []).join(', ')}`,
  });

  let suggestedEsi: 1 | 2 | 3 | 4 | 5 = baseTriage.esiScore;
  const esiRationale: string[] = [];

  if (v.spo2 !== undefined && v.spo2 > 0 && v.spo2 < 90) {
    suggestedEsi = 1;
    esiRationale.push(`Critical hypoxia SpO2 ${v.spo2}% (<90%) → ESI 1`);
  }
  if (v.bpSystolic !== undefined && v.bpSystolic > 0 && v.bpSystolic <= 85) {
    suggestedEsi = 1;
    esiRationale.push(`Hemodynamic shock SBP ${v.bpSystolic} mmHg → ESI 1`);
  }
  if (v.pulse !== undefined && v.pulse >= 135) {
    suggestedEsi = suggestedEsi > 2 ? 2 : suggestedEsi;
    esiRationale.push(`Severe tachycardia HR ${v.pulse} bpm → ESI ≤ 2`);
  }
  if (v.avpu && v.avpu !== 'Alert') {
    suggestedEsi = 1;
    esiRationale.push(`Altered mental status (${v.avpu}) → ESI 1`);
  }
  if (enc.stemiAlert) {
    suggestedEsi = 1;
    esiRationale.push('Pre-hospital ST-Elevation (STEMI) alert → ESI 1');
  }
  if (safety.news2.total >= 7 && suggestedEsi > 1) {
    suggestedEsi = 1;
    esiRationale.push(`NEWS2 ${safety.news2.total} (Critical) → ESI 1`);
  } else if (safety.news2.total >= 5 && suggestedEsi > 2) {
    suggestedEsi = 2;
    esiRationale.push(`NEWS2 ${safety.news2.total} (High Risk) → ESI 2`);
  }
  if (esiRationale.length === 0) {
    esiRationale.push(`ESI ${suggestedEsi} derived from vitals, NEWS2 (${safety.news2.total}), and complaint`);
  }

  // 3. Best Practice Advisories (BPAs) — Vitals + Incoming Lab Results (ORU)
  const activeBpas: EdBpaAlert[] = [];
  const nowIso = new Date().toISOString();

  // Check resulted labs for elevated lactate / troponin / critical values
  let labLactate = v.lactateMmol || 0;
  let criticalLabHits: string[] = [];
  for (const o of orders) {
    if (o.status === 'resulted' && o.resultSummary) {
      const txt = o.resultSummary.toLowerCase();
      const lacMatch = txt.match(/lactate[^0-9]*(\d+(?:\.\d+)?)/i);
      if (lacMatch) {
        const val = parseFloat(lacMatch[1]);
        if (val > labLactate) labLactate = val;
      }
      if (/critical|panic|stemi|elevated troponin|troponin.*[1-9]\d{2}|potassium\s*[6-9]|glucose\s*<[45]0|positive.*lassa|positive.*malaria.*\+\+\+/i.test(txt)) {
        criticalLabHits.push(`${o.name}: ${o.resultSummary}`);
      }
    }
  }

  // Sepsis BPA: Lactate > 2.0 OR qSOFA >= 2 OR SIRS >= 2 with fever/infection
  const sirsCount =
    ((v.tempC && (v.tempC > 38.0 || v.tempC < 36.0)) ? 1 : 0) +
    ((v.pulse && v.pulse > 90) ? 1 : 0) +
    ((v.respRate && v.respRate > 20) ? 1 : 0);
  const sepsisTriggered =
    labLactate > 2.0 ||
    safety.qsofa.score >= 2 ||
    (sirsCount >= 2 && /fever|sepsis|rigor|chills|infection|abscess/i.test(complaintLower));

  if (sepsisTriggered) {
    if (suggestedEsi > 2) suggestedEsi = 2;
    activeBpas.push({
      id: `BPA-SEPSIS-${enc.id}`,
      code: 'SEPSIS',
      severity: 'CRITICAL',
      title: '🚨 Sepsis BPA — Initiate 1-Hour Sepsis Bundle',
      rationale: [
        labLactate > 2.0 ? `Lactate ${labLactate} mmol/L (>2.0)` : '',
        safety.qsofa.score >= 2 ? `qSOFA ${safety.qsofa.score}/3` : '',
        sirsCount >= 2 ? `SIRS ${sirsCount}/3 (T ${v.tempC ?? '—'}°C, HR ${v.pulse ?? '—'}, RR ${v.respRate ?? '—'})` : '',
      ]
        .filter(Boolean)
        .join(' + '),
      recommendedOrderSetId: 'sepsis_1hr',
      triggeredAt: nowIso,
    });
  }

  // ACS / Chest Pain / STEMI BPA
  if (enc.stemiAlert || /chest pain|angina|stemi|coronary|tightness|mi\b/i.test(complaintLower)) {
    if (suggestedEsi > 2) suggestedEsi = 2;
    activeBpas.push({
      id: `BPA-ACS-${enc.id}`,
      code: 'STEMI_ACS',
      severity: 'CRITICAL',
      title: enc.stemiAlert ? '🚨 STEMI ALERT — Cath Lab / Door-to-ECG Protocol' : '⚡ Chest Pain / ACS Protocol Triggered',
      rationale: enc.stemiAlert
        ? `Pre-hospital EKG rhythm: ${enc.ekgRhythm || 'ST Elevation'}`
        : 'Acute chest pain requires 12-Lead ECG < 10 min & serial Troponin I',
      recommendedOrderSetId: 'chest_pain_acs',
      triggeredAt: nowIso,
    });
  }

  // Trauma / Hemorrhagic Shock BPA
  if (
    /trauma|mvc|accident|polytrauma|gunshot|stab|fall|bleeding|fracture/i.test(complaintLower) ||
    (safety.shockIndex !== null && safety.shockIndex >= 1.0)
  ) {
    if (suggestedEsi > 2) suggestedEsi = 2;
    activeBpas.push({
      id: `BPA-TRAUMA-${enc.id}`,
      code: 'TRAUMA_SHOCK',
      severity: 'CRITICAL',
      title: '🚨 Trauma Resuscitation / Hemorrhage Alert',
      rationale:
        safety.shockIndex !== null && safety.shockIndex >= 1.0
          ? `Elevated Shock Index (${safety.shockIndex}) — activate ATLS bundle & TXA`
          : 'High-energy trauma mechanism — activate eFAST + Crossmatch',
      recommendedOrderSetId: 'trauma_resus',
      triggeredAt: nowIso,
    });
  }

  // Stroke Code BPA
  if (/stroke|slurred|hemiparesis|facial droop|neuro deficit|weakness one side/i.test(complaintLower)) {
    if (suggestedEsi > 2) suggestedEsi = 2;
    activeBpas.push({
      id: `BPA-STROKE-${enc.id}`,
      code: 'STROKE',
      severity: 'CRITICAL',
      title: '🧠 Code Stroke BPA — Door-to-CT < 25 min',
      rationale: 'Acute focal neurologic deficit — STAT non-contrast Head CT & POC Glucose',
      recommendedOrderSetId: 'code_stroke',
      triggeredAt: nowIso,
    });
  }

  // Severe Pre-Eclampsia / Obstetric BPA
  if (
    (enc.isPregnant && ((v.bpSystolic || 0) >= 150 || (v.bpDiastolic || 0) >= 100)) ||
    /eclampsia|pregnancy bleeding|obstetric/i.test(complaintLower)
  ) {
    suggestedEsi = 1;
    activeBpas.push({
      id: `BPA-OB-${enc.id}`,
      code: 'PRE_ECLAMPSIA',
      severity: 'CRITICAL',
      title: '🚨 Obstetric Emergency — Severe Pre-Eclampsia / Eclampsia BPA',
      rationale: `BP ${v.bpSystolic ?? '—'}/${v.bpDiastolic ?? '—'} mmHg in obstetric presentation — MgSO4 & Labetalol rescue`,
      recommendedOrderSetId: 'obstetric_eclampsia',
      triggeredAt: nowIso,
    });
  }

  // Severe Malaria / Pediatric Febrile Convulsion BPA
  if (/malaria|convulsion|seizure/i.test(complaintLower) && ((v.tempC || 0) >= 38.5 || enc.age <= 12)) {
    if (suggestedEsi > 2) suggestedEsi = 2;
    activeBpas.push({
      id: `BPA-MALARIA-${enc.id}`,
      code: 'SEVERE_MALARIA',
      severity: 'WARNING',
      title: '🦟 Severe Malaria / Febrile Convulsion Protocol',
      rationale: `Temp ${v.tempC ?? '—'}°C with convulsion/malaria red flags — STAT MP film + IV Artesunate`,
      recommendedOrderSetId: 'severe_malaria_ed',
      triggeredAt: nowIso,
    });
  }

  // Critical Lab Result BPA
  if (criticalLabHits.length > 0) {
    activeBpas.push({
      id: `BPA-CRITLAB-${enc.id}`,
      code: 'CRITICAL_LAB',
      severity: 'CRITICAL',
      title: '🧪 Unread Critical Lab Result Alert',
      rationale: criticalLabHits.join(' · '),
      triggeredAt: nowIso,
    });
  }

  // Filter out acknowledged BPAs
  const ackSet = new Set(enc.acknowledgedBpaIds || []);
  const unackedBpas = activeBpas.filter((b) => !ackSet.has(b.id));

  // 4. Optimal Care Zone & Bay Capability Matching
  const requiredCapabilities: EdBedCapability[] = [];
  if (/trauma|mvc|resus|bleed/i.test(complaintLower) || suggestedEsi === 1) {
    requiredCapabilities.push('TRAUMA');
  }
  if (suggestedEsi <= 2 || /chest pain|stemi|sepsis|stroke|dyspnea/i.test(complaintLower)) {
    requiredCapabilities.push('TELEMETRY');
  }
  if (/lassa|cholera|tuberculosis|tb\b|hemorrhagic|isolation|mpox|jaundice.*diarrhea/i.test(complaintLower)) {
    requiredCapabilities.push('NEGATIVE_PRESSURE');
  }
  if (enc.age > 0 && enc.age <= 12) {
    requiredCapabilities.push('PEDIATRIC');
  }
  if (enc.isPregnant || /eclampsia|obstetric|labor/i.test(complaintLower)) {
    requiredCapabilities.push('OBSTETRIC');
  }

  let recommendedZone: Exclude<EdZone, 'WAITING_ROOM'> = 'ACUTE';
  if (suggestedEsi === 1 || enc.stemiAlert || requiredCapabilities.includes('TRAUMA')) {
    recommendedZone = 'RESUS';
  } else if (suggestedEsi <= 3) {
    recommendedZone = 'ACUTE';
  } else if (suggestedEsi >= 4) {
    recommendedZone = 'FAST_TRACK';
  }

  // Score available bays for best match
  const availBays = bays.filter((b) => b.status === 'AVAILABLE');
  const bestAvailableBay = [...availBays].sort((a, b) => {
    const scoreBay = (bay: EdBay) => {
      let s = bay.zone === recommendedZone ? 10 : 0;
      for (const cap of requiredCapabilities) {
        if (bay.capabilities.includes(cap)) s += 5;
      }
      return s;
    };
    return scoreBay(b) - scoreBay(a);
  })[0];

  // 5. Load-Balanced Provider Recommendation
  const providerLoads = computeEdProviderLoads(facilityId);
  const recommendedProvider = providerLoads[0];

  // 6. Recommended Order Set (prioritize complaint-specific acute pathway before general qSOFA sepsis)
  const complaintOpt = SNOMED_CHIEF_COMPLAINTS.find((c) => c.snomedCode === enc.snomedCode);
  const bpaPriorityOrder: EdBpaAlert['code'][] = [
    'PRE_ECLAMPSIA',
    'STEMI_ACS',
    'TRAUMA_SHOCK',
    'STROKE',
    'SEPSIS',
    'SEVERE_MALARIA',
  ];
  const prioritizedBpa = bpaPriorityOrder
    .map((code) => unackedBpas.find((b) => b.code === code) || activeBpas.find((b) => b.code === code))
    .find((b) => Boolean(b?.recommendedOrderSetId));
  const recSetId =
    (labLactate > 2.0 ? 'sepsis_1hr' : undefined) ||
    prioritizedBpa?.recommendedOrderSetId ||
    complaintOpt?.suggestedOrderSetId ||
    (/dyspnea|breath|hypox|asthma/i.test(complaintLower) ? 'respiratory_distress' : undefined);
  const recommendedOrderSet = recSetId ? ED_ORDER_SETS[recSetId] : undefined;

  // 7. Predicted Disposition & LOS Threshold
  let predictedDisposition: EdAiRecommendation['predictedDisposition'] = 'DISCHARGE_HOME';
  let predictedDispositionConfidence = 78;
  if (suggestedEsi === 1 || safety.news2.total >= 7) {
    predictedDisposition = 'ADMIT_ICU';
    predictedDispositionConfidence = 91;
  } else if (suggestedEsi === 2 || activeBpas.some((b) => b.severity === 'CRITICAL')) {
    predictedDisposition = 'ADMIT_WARD';
    predictedDispositionConfidence = 84;
  } else if (suggestedEsi === 3) {
    predictedDisposition = 'OBSERVATION';
    predictedDispositionConfidence = 74;
  }

  const losThresholdMin = suggestedEsi === 1 ? 60 : suggestedEsi === 2 ? 120 : suggestedEsi === 3 ? 180 : 90;

  const aiSummary = [
    `ESI ${suggestedEsi} · NEWS2 ${safety.news2.total}`,
    `Zone: ${recommendedZone}${bestAvailableBay ? ` (${bestAvailableBay.bayCode} ready)` : ''}`,
    recommendedOrderSet ? `Protocol: ${recommendedOrderSet.title}` : '',
    recommendedProvider ? `Next MD: ${recommendedProvider.name} (load ${recommendedProvider.acuityLoadScore})` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    suggestedEsi,
    esiRationale,
    news2Score: safety.news2.total,
    qsofaScore: safety.qsofa.score,
    shockIndex: safety.shockIndex,
    recommendedZone,
    requiredCapabilities,
    bestAvailableBay,
    recommendedProvider,
    recommendedOrderSet,
    activeBpas: unackedBpas,
    predictedDisposition,
    predictedDispositionConfidence,
    losThresholdMin,
    aiSummary,
  };
}

/* ------------------------------------------------------------------
 * 8. Stage 1 Actions: Quick Registration, Trauma Alias, ePCR Import, MRN Merge
 * ------------------------------------------------------------------ */
export function quickRegisterEdArrival(input: {
  facilityId: string;
  facilityName?: string;
  actor: string;
  isTraumaAlias?: boolean;
  existingPatientId?: string;
  patientName?: string;
  age?: number;
  sex?: 'Male' | 'Female' | 'Other';
  isPregnant?: boolean;
  chiefComplaint: string;
  snomedCode?: string;
  arrivalMode?: EdEncounter['arrivalMode'];
  allergies?: string[];
  redFlags?: string[];
  initialVitals?: Partial<EdVitalsSnapshot>;
  epcrAlertId?: string;
  emsUnit?: string;
  ekgRhythm?: string;
  stemiAlert?: boolean;
}): EdEncounter {
  const state = loadState();
  ensureEdTopology(input.facilityId);
  const reloaded = loadState();

  const now = new Date().toISOString();
  reloaded.encounterSeq += 1;
  const encSeqStr = String(reloaded.encounterSeq).padStart(4, '0');

  let patient: FacilityPatient | undefined = input.existingPatientId
    ? getPatient(input.existingPatientId)
    : undefined;

  let isTraumaAlias = Boolean(input.isTraumaAlias);
  let aliasLabel: string | undefined;

  if (!patient) {
    const sex = input.sex || 'Male';
    if (isTraumaAlias || !(input.patientName || '').trim()) {
      isTraumaAlias = true;
      reloaded.aliasSeq += 1;
      const aliasNum = String(reloaded.aliasSeq).padStart(3, '0');
      const doeName = sex === 'Female' ? `JANE DOE #${aliasNum}` : `JOHN DOE #${aliasNum}`;
      aliasLabel = `TRAUMA ALIAS · ${doeName}`;
      const tempId = `PT-TRAUMA-${Date.now().toString(36).toUpperCase()}`;
      const tempMrn = `ED-ALIAS-${aliasNum}`;
      const approxYear = new Date().getFullYear() - (input.age || 35);
      patient = upsertPatient({
        id: tempId,
        hospitalNumber: tempMrn,
        firstName: sex === 'Female' ? 'JANE' : 'JOHN',
        lastName: `DOE #${aliasNum}`,
        dob: `${approxYear}-01-01`,
        sex,
        phone: 'UNKNOWN-TRAUMA',
        facilityId: input.facilityId,
        facilityName: input.facilityName || input.facilityId,
        status: 'active',
        emergencyFlag: true,
        allergies: input.allergies?.length ? input.allergies : ['UNKNOWN (TRAUMA ALIAS)'],
        registeredAt: now,
        notesAdmin: `Temporary Trauma Alias generated at ED arrival (${now}). Merge MRN once identity confirmed.`,
      });
    } else {
      const parts = input.patientName!.trim().split(/\s+/);
      const firstName = parts[0] || 'Emergency';
      const lastName = parts.slice(1).join(' ') || 'Patient';
      const approxYear = new Date().getFullYear() - (input.age || 35);
      const newId = `PT-ED-${Date.now().toString(36).toUpperCase()}`;
      const newMrn = `ED-${new Date().getFullYear().toString().slice(-2)}-${encSeqStr}`;
      patient = upsertPatient({
        id: newId,
        hospitalNumber: newMrn,
        firstName,
        lastName,
        dob: `${approxYear}-01-01`,
        sex,
        phone: '',
        facilityId: input.facilityId,
        facilityName: input.facilityName || input.facilityId,
        status: 'active',
        emergencyFlag: true,
        allergies: input.allergies || [],
        registeredAt: now,
      });
    }
  }

  // Create linked ReceptionVisit so OPD/Doctor/Billing/HealthCard stay 100% synchronized
  const visit: ReceptionVisit = createPatientEncounter({
    patient,
    facilityId: input.facilityId,
    department: 'Emergency',
    doctor: 'Any available',
    visitType: 'emergency',
    category: 'Emergency (A&E)',
    priority: isTraumaAlias || input.stemiAlert ? 'emergency' : 'urgent',
    reason: input.chiefComplaint,
    paymentStatus: 'waived',
  });

  const barcodeWristbandId = `ED-WB-${new Date().getFullYear().toString().slice(-2)}${encSeqStr}-${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;

  const draftEncounter: EdEncounter = {
    id: `ED-${Date.now().toString(36).toUpperCase()}-${encSeqStr}`,
    fhirEncounterId: `Encounter/EMER-${new Date().getFullYear()}-${encSeqStr}`,
    visitId: visit.id,
    facilityId: input.facilityId,
    patientId: patient.id,
    hospitalNumber: patient.hospitalNumber,
    patientName: `${patient.firstName} ${patient.lastName}`.trim(),
    age:
      input.age ||
      (patient.dob ? Math.max(0, new Date().getFullYear() - new Date(patient.dob).getFullYear()) : 35),
    sex: patient.sex || input.sex || 'Male',
    isPregnant: input.isPregnant,
    isTraumaAlias,
    aliasLabel,
    barcodeWristbandId,
    arrivalMode: input.arrivalMode || (input.epcrAlertId ? 'ambulance' : 'walk_in'),
    chiefComplaint: input.chiefComplaint.trim() || 'Emergency Presentation',
    snomedCode: input.snomedCode,
    allergies: input.allergies?.length ? input.allergies : patient.allergies || [],
    redFlags: input.redFlags || [],
    epcrAlertId: input.epcrAlertId,
    emsUnit: input.emsUnit,
    ekgRhythm: input.ekgRhythm,
    stemiAlert: input.stemiAlert,
    state: 'ARRIVED',
    esiLevel: isTraumaAlias || input.stemiAlert ? 1 : 3,
    news2Score: 0,
    qsofaScore: 0,
    shockIndex: null,
    aiConfidencePct: 92,
    aiSummary: '',
    aiRecommendedZone: isTraumaAlias ? 'RESUS' : 'ACUTE',
    zone: 'WAITING_ROOM',
    careTeam: [],
    vitals: {
      bpSystolic: input.initialVitals?.bpSystolic,
      bpDiastolic: input.initialVitals?.bpDiastolic,
      pulse: input.initialVitals?.pulse,
      respRate: input.initialVitals?.respRate,
      tempC: input.initialVitals?.tempC,
      spo2: input.initialVitals?.spo2,
      painScore: input.initialVitals?.painScore,
      glucoseMgDl: input.initialVitals?.glucoseMgDl,
      lactateMmol: input.initialVitals?.lactateMmol,
      avpu: input.initialVitals?.avpu || 'Alert',
      supplementalO2: input.initialVitals?.supplementalO2,
      recordedAt: input.initialVitals?.bpSystolic ? now : undefined,
      recordedBy: input.initialVitals?.bpSystolic ? input.actor : undefined,
    },
    launchedOrderSets: [],
    acknowledgedBpaIds: [],
    timestamps: {
      doorTime: now,
    },
    stateHistory: [
      {
        from: null,
        to: 'ARRIVED',
        at: now,
        actor: input.actor,
        note: isTraumaAlias
          ? `Trauma Alias registered (${barcodeWristbandId})`
          : `ED Quick Registration (${input.arrivalMode || 'walk_in'})`,
      },
    ],
  };

  // Run Super AI on arrival immediately
  const ai = runEdSuperAiEngine(input.facilityId, draftEncounter, []);
  draftEncounter.esiLevel = ai.suggestedEsi;
  draftEncounter.news2Score = ai.news2Score;
  draftEncounter.qsofaScore = ai.qsofaScore;
  draftEncounter.shockIndex = ai.shockIndex;
  draftEncounter.aiRecommendedZone = ai.recommendedZone;
  draftEncounter.aiRecommendedOrderSetId = ai.recommendedOrderSet?.id;
  draftEncounter.aiSummary = ai.aiSummary;

  reloaded.encounters = [draftEncounter, ...reloaded.encounters];
  saveState(reloaded, input.facilityId);

  appendAudit({
    facilityId: input.facilityId,
    actor: input.actor,
    action: isTraumaAlias ? 'ed_trauma_alias_registered' : 'ed_quick_arrival_registered',
    entity: 'ed_encounter',
    entityId: draftEncounter.id,
    detail: `${draftEncounter.patientName} (${draftEncounter.hospitalNumber}) · Wristband ${barcodeWristbandId} · ESI ${draftEncounter.esiLevel}`,
  });

  if (draftEncounter.esiLevel <= 2) {
    pushNotification({
      facilityId: input.facilityId,
      level: 'critical',
      title: `🚨 ED ESI ${draftEncounter.esiLevel} Arrival`,
      body: `${draftEncounter.patientName} (${draftEncounter.chiefComplaint}) · AI recommends ${ai.recommendedZone}${ai.bestAvailableBay ? ` (${ai.bestAvailableBay.bayCode})` : ''}`,
      module: 'emergency',
      roleHint: 'doctor',
      patientId: draftEncounter.patientId,
    });
  }

  return draftEncounter;
}

/** 1-Click ePCR Ambulance Pre-Arrival Ingestion into the real ED State Machine */
export function ingestEpcrToEdTrackBoard(
  facilityId: string,
  alert: EpcrPreArrivalAlert,
  actor: string
): EdEncounter {
  matchAndImportAlert(alert.id, actor);
  const bpParts = (alert.vitals.bp || '').split('/');
  const sys = Number(bpParts[0]) || undefined;
  const dia = Number(bpParts[1]) || undefined;
  const isUnknown = /unknown|john doe|jane doe/i.test(alert.patient.fullName || '');

  const enc = quickRegisterEdArrival({
    facilityId,
    actor,
    isTraumaAlias: isUnknown,
    patientName: isUnknown ? undefined : alert.patient.fullName,
    age: alert.patient.age || 38,
    sex: alert.patient.gender === 'F' ? 'Female' : 'Male',
    chiefComplaint: `${alert.incidentType}: ${alert.accidentNarrative}`,
    snomedCode: alert.ekgTelemetry.stElevation ? '29857009' : '417746004',
    arrivalMode: 'ambulance',
    redFlags: [alert.incidentType, ...(alert.ekgTelemetry.stElevation ? ['STEMI'] : [])],
    initialVitals: {
      bpSystolic: sys,
      bpDiastolic: dia,
      pulse: alert.vitals.pulse,
      respRate: alert.vitals.rr,
      tempC: alert.vitals.temp,
      spo2: alert.vitals.spo2,
      painScore: alert.vitals.painScale,
      avpu: alert.vitals.spo2 < 90 ? 'Voice' : 'Alert',
    },
    epcrAlertId: alert.id,
    emsUnit: alert.emsUnit,
    ekgRhythm: alert.ekgTelemetry.rhythm,
    stemiAlert: alert.ekgTelemetry.stElevation,
  });

  // Immediately record official triage vitals on the visit so it's triaged on arrival
  return recordEdTriage(facilityId, enc.id, {
    vitals: enc.vitals,
    esiOverride: alert.ekgTelemetry.stElevation || alert.vitals.spo2 < 92 ? 1 : 2,
    actor,
    notes: `1-Click HL7/FHIR ePCR Ingestion from ${alert.emsUnit} (${alert.protocol})`,
  }) || enc;
}

/**
 * Reconcile a temporary Trauma Alias ("John/Jane Doe") into a verified permanent patient MRN
 * WITHOUT breaking active Lab, Imaging, Pharmacy orders, Vitals, or Nursing Kardex tasks.
 */
export function mergeTraumaAliasEncounter(input: {
  facilityId: string;
  encounterId: string;
  targetPatientId: string;
  actor: string;
}): { ok: boolean; encounter?: EdEncounter; relinkedOrders: number; relinkedVitals: number; relinkedTasks: number; error?: string } {
  const state = loadState();
  const idx = state.encounters.findIndex(
    (e) => e.id === input.encounterId && e.facilityId === input.facilityId
  );
  if (idx < 0) return { ok: false, relinkedOrders: 0, relinkedVitals: 0, relinkedTasks: 0, error: 'Encounter not found.' };

  const enc = state.encounters[idx];
  const target = getPatient(input.targetPatientId);
  if (!target) return { ok: false, relinkedOrders: 0, relinkedVitals: 0, relinkedTasks: 0, error: 'Target verified patient not found.' };

  const oldPatientId = enc.patientId;
  const newFullName = `${target.firstName} ${target.lastName}`.trim();
  const now = new Date().toISOString();

  let relinkedOrders = 0;
  let relinkedVitals = 0;
  let relinkedTasks = 0;

  if (typeof window !== 'undefined') {
    // 1. Re-link active Clinical Orders without cancelling or duplicating
    try {
      const ordersKey = FACILITY_KEYS.clinical;
      const raw = localStorage.getItem(ordersKey);
      if (raw) {
        const arr = JSON.parse(raw) as ClinicalOrder[];
        const next = arr.map((o) => {
          if (o.facilityId === input.facilityId && o.patientId === oldPatientId) {
            relinkedOrders += 1;
            return {
              ...o,
              patientId: target.id,
              patientName: newFullName,
              hospitalNumber: target.hospitalNumber,
              updatedAt: now,
            };
          }
          return o;
        });
        if (relinkedOrders > 0) {
          localStorage.setItem(ordersKey, JSON.stringify(next));
          window.dispatchEvent(new CustomEvent('medcore-clinical-orders', { detail: next }));
        }
      }
    } catch { /* ignore */ }

    // 2. Re-link Nursing Vitals records
    try {
      const vitalsKey = FACILITY_KEYS.vitals;
      const raw = localStorage.getItem(vitalsKey);
      if (raw) {
        const arr = JSON.parse(raw) as VitalsRecord[];
        const next = arr.map((v) => {
          if (v.facilityId === input.facilityId && v.patientId === oldPatientId) {
            relinkedVitals += 1;
            return {
              ...v,
              patientId: target.id,
              patientName: newFullName,
              hospitalNumber: target.hospitalNumber,
            };
          }
          return v;
        });
        if (relinkedVitals > 0) {
          localStorage.setItem(vitalsKey, JSON.stringify(next));
          window.dispatchEvent(new CustomEvent('medcore-vitals', { detail: next }));
        }
      }
    } catch { /* ignore */ }

    // 3. Re-link Nursing Kardex / e-MAR tasks
    try {
      const kardexKey = FACILITY_KEYS.nursingKardex;
      const raw = localStorage.getItem(kardexKey);
      if (raw) {
        const arr = JSON.parse(raw) as NursingCareItem[];
        const next = arr.map((k) => {
          if (k.facilityId === input.facilityId && k.patientId === oldPatientId) {
            relinkedTasks += 1;
            return {
              ...k,
              patientId: target.id,
              patientName: newFullName,
              hospitalNumber: target.hospitalNumber,
            };
          }
          return k;
        });
        if (relinkedTasks > 0) {
          localStorage.setItem(kardexKey, JSON.stringify(next));
          window.dispatchEvent(new CustomEvent('medcore-nursing-kardex', { detail: next }));
        }
      }
    } catch { /* ignore */ }

    // 4. Re-link Reception Visit
    try {
      const raw = localStorage.getItem(RECEPTION_OPS_KEY);
      if (raw) {
        const ops = JSON.parse(raw);
        if (Array.isArray(ops.visits)) {
          ops.visits = ops.visits.map((v: ReceptionVisit) =>
            v.id === enc.visitId || v.patientId === oldPatientId
              ? { ...v, patientId: target.id, patientName: newFullName, hospitalNumber: target.hospitalNumber }
              : v
          );
          localStorage.setItem(RECEPTION_OPS_KEY, JSON.stringify(ops));
          window.dispatchEvent(new CustomEvent('medcore-reception-ops', { detail: ops }));
        }
      }
    } catch { /* ignore */ }
  }

  // 5. Update ED Encounter & Bay label & Bed Requests
  const updated: EdEncounter = {
    ...enc,
    patientId: target.id,
    hospitalNumber: target.hospitalNumber,
    patientName: newFullName,
    age: target.dob ? Math.max(0, new Date().getFullYear() - new Date(target.dob).getFullYear()) : enc.age,
    sex: target.sex || enc.sex,
    allergies: target.allergies?.length ? target.allergies : enc.allergies,
    isTraumaAlias: false,
    mergedFromPatientId: oldPatientId,
    mergedAt: now,
    mergedBy: input.actor,
    stateHistory: [
      ...enc.stateHistory,
      {
        from: enc.state,
        to: enc.state,
        at: now,
        actor: input.actor,
        note: `MRN Merge: ${enc.hospitalNumber} → ${target.hospitalNumber} (${relinkedOrders} orders, ${relinkedVitals} vitals, ${relinkedTasks} tasks reconciled)`,
      },
    ],
  };

  state.encounters[idx] = updated;
  state.bays = state.bays.map((b) =>
    b.encounterId === enc.id ? { ...b, patientName: newFullName, updatedAt: now } : b
  );
  state.bedRequests = state.bedRequests.map((r) =>
    r.encounterId === enc.id
      ? { ...r, patientId: target.id, patientName: newFullName, hospitalNumber: target.hospitalNumber }
      : r
  );
  saveState(state, input.facilityId);

  appendAudit({
    facilityId: input.facilityId,
    actor: input.actor,
    action: 'ed_trauma_alias_merged',
    entity: 'ed_encounter',
    entityId: enc.id,
    detail: `Merged Trauma Alias ${enc.patientName} (${enc.hospitalNumber}) → ${newFullName} (${target.hospitalNumber}). Relinked ${relinkedOrders} orders, ${relinkedVitals} vitals, ${relinkedTasks} tasks.`,
  });

  return { ok: true, encounter: updated, relinkedOrders, relinkedVitals, relinkedTasks };
}

/* ------------------------------------------------------------------
 * 9. Stage 2 & 3 Actions: Triage (No Duplicate Vitals!), Bed Routing, Provider Pull/Auto-Push
 * ------------------------------------------------------------------ */
export function recordEdTriage(
  facilityId: string,
  encounterId: string,
  input: {
    vitals: Partial<EdVitalsSnapshot>;
    chiefComplaint?: string;
    snomedCode?: string;
    allergies?: string[];
    redFlags?: string[];
    esiOverride?: 1 | 2 | 3 | 4 | 5;
    actor: string;
    notes?: string;
  }
): EdEncounter | null {
  const state = loadState();
  const idx = state.encounters.findIndex((e) => e.id === encounterId && e.facilityId === facilityId);
  if (idx < 0) return null;

  const cur = state.encounters[idx];
  const now = new Date().toISOString();

  const mergedVitals: EdVitalsSnapshot = {
    ...cur.vitals,
    ...input.vitals,
    avpu: input.vitals.avpu || cur.vitals.avpu || 'Alert',
    recordedAt: now,
    recordedBy: input.actor,
  };

  // Persist into nursingVitalsStore strictly scoped by visitId (edits in-place, never duplicates!)
  const existingVitals = getVitalsForVisit(facilityId, {
    id: cur.visitId,
    patientId: cur.patientId,
    checkedInAt: cur.timestamps.doorTime,
    triagedAt: cur.timestamps.triagedTime,
  });

  const savedVital = saveVitals({
    facilityId,
    patientId: cur.patientId,
    visitId: cur.visitId,
    encounterId: cur.fhirEncounterId,
    existingVitalsId: existingVitals?.id || cur.vitalsRecordId,
    hospitalNumber: cur.hospitalNumber,
    patientName: cur.patientName,
    bpSystolic: mergedVitals.bpSystolic,
    bpDiastolic: mergedVitals.bpDiastolic,
    pulse: mergedVitals.pulse,
    tempC: mergedVitals.tempC,
    spo2: mergedVitals.spo2,
    respRate: mergedVitals.respRate,
    glucoseMgDl: mergedVitals.glucoseMgDl,
    painScore: mergedVitals.painScore,
    avpu: mergedVitals.avpu,
    supplementalO2: mergedVitals.supplementalO2,
    routedDepartment: 'Emergency',
    routedDoctor: cur.assignedProviderName || 'Any available',
    notes: input.notes || cur.chiefComplaint,
    recordedBy: input.actor,
  });

  const candidate: EdEncounter = {
    ...cur,
    chiefComplaint: input.chiefComplaint?.trim() || cur.chiefComplaint,
    snomedCode: input.snomedCode || cur.snomedCode,
    allergies: input.allergies || cur.allergies,
    redFlags: input.redFlags || cur.redFlags,
    vitals: mergedVitals,
    vitalsRecordId: savedVital.id,
    assignedNurse: input.actor,
    notes: input.notes ?? cur.notes,
  };

  const ai = runEdSuperAiEngine(facilityId, candidate);
  const finalEsi = input.esiOverride || ai.suggestedEsi;
  const nextState: EdEncounterState = cur.state === 'ARRIVED' ? 'TRIAGED' : cur.state;

  const updated: EdEncounter = {
    ...candidate,
    state: nextState,
    esiLevel: finalEsi,
    news2Score: ai.news2Score,
    qsofaScore: ai.qsofaScore,
    shockIndex: ai.shockIndex,
    aiRecommendedZone: ai.recommendedZone,
    aiRecommendedOrderSetId: ai.recommendedOrderSet?.id,
    aiSummary: ai.aiSummary,
    timestamps: {
      ...cur.timestamps,
      triageStartTime: cur.timestamps.triageStartTime || now,
      triagedTime: cur.timestamps.triagedTime || now,
    },
    careTeam: cur.careTeam.some((c) => c.role === 'nurse' && c.name === input.actor)
      ? cur.careTeam
      : [...cur.careTeam, { role: 'nurse', name: input.actor, assignedAt: now }],
    stateHistory:
      nextState !== cur.state
        ? [
            ...cur.stateHistory,
            { from: cur.state, to: nextState, at: now, actor: input.actor, note: `ESI ${finalEsi} · NEWS2 ${ai.news2Score}` },
          ]
        : cur.stateHistory,
  };

  state.encounters[idx] = updated;
  state.bays = state.bays.map((b) =>
    b.encounterId === updated.id ? { ...b, esiLevel: updated.esiLevel, updatedAt: now } : b
  );
  saveState(state, facilityId);

  assignVisitTriageAndDepartment({
    visitId: updated.visitId,
    facilityId,
    department: 'Emergency',
    doctor: updated.assignedProviderName || 'Any available',
    triageUrgency: finalEsi <= 2 ? 'critical' : finalEsi === 3 ? 'urgent' : 'routine',
    vitalsSummary: `ESI ${finalEsi} · BP ${mergedVitals.bpSystolic ?? '—'}/${mergedVitals.bpDiastolic ?? '—'} · SpO2 ${mergedVitals.spo2 ?? '—'}% · NEWS2 ${ai.news2Score}`,
    vitalsBp:
      mergedVitals.bpSystolic && mergedVitals.bpDiastolic
        ? `${mergedVitals.bpSystolic}/${mergedVitals.bpDiastolic}`
        : undefined,
    vitalsPulse: mergedVitals.pulse,
    vitalsTemp: mergedVitals.tempC,
    vitalsSpo2: mergedVitals.spo2,
    triagedBy: input.actor,
  });

  return updated;
}

/** Drag-and-drop or 1-click rooming of a patient from Waiting Room (or another bay) onto an ED Bay */
export function assignEdBed(input: {
  facilityId: string;
  encounterId: string;
  bayId: string;
  actor: string;
}): { ok: boolean; encounter?: EdEncounter; bay?: EdBay; error?: string } {
  const state = loadState();
  const encIdx = state.encounters.findIndex((e) => e.id === input.encounterId && e.facilityId === input.facilityId);
  if (encIdx < 0) return { ok: false, error: 'Encounter not found.' };

  const bayIdx = state.bays.findIndex((b) => b.id === input.bayId && b.facilityId === input.facilityId);
  if (bayIdx < 0) return { ok: false, error: 'ED Bay not found.' };

  const bay = state.bays[bayIdx];
  const enc = state.encounters[encIdx];

  if (bay.status !== 'AVAILABLE' && bay.encounterId !== enc.id) {
    return { ok: false, error: `${bay.bayCode} is currently ${bay.status}. Clean or unblock first.` };
  }

  const now = new Date().toISOString();

  // If transferring from a previous bay, flip the old bay to DIRTY for housekeeping turnover
  if (enc.bayId && enc.bayId !== bay.id) {
    state.bays = state.bays.map((b) =>
      b.id === enc.bayId
        ? {
            ...b,
            status: 'DIRTY',
            encounterId: undefined,
            patientName: undefined,
            esiLevel: undefined,
            dirtySince: now,
            updatedAt: now,
            updatedBy: input.actor,
          }
        : b
    );
  }

  const nextState: EdEncounterState =
    enc.state === 'ARRIVED' || enc.state === 'TRIAGED' ? 'ROOMED' : enc.state;

  const updatedBay: EdBay = {
    ...bay,
    status: 'OCCUPIED',
    encounterId: enc.id,
    patientName: enc.patientName,
    esiLevel: enc.esiLevel,
    dirtySince: undefined,
    updatedAt: now,
    updatedBy: input.actor,
  };
  state.bays[bayIdx] = updatedBay;

  const updatedEnc: EdEncounter = {
    ...enc,
    state: nextState,
    zone: bay.zone,
    bayId: bay.id,
    bayCode: bay.bayCode,
    timestamps: {
      ...enc.timestamps,
      roomedTime: enc.timestamps.roomedTime || now,
    },
    stateHistory: [
      ...enc.stateHistory,
      {
        from: enc.state,
        to: nextState,
        at: now,
        actor: input.actor,
        note: `Roomed in ${bay.bayCode} (${bay.zone})`,
      },
    ],
  };

  state.encounters[encIdx] = updatedEnc;
  saveState(state, input.facilityId);

  appendAudit({
    facilityId: input.facilityId,
    actor: input.actor,
    action: 'ed_bed_assigned',
    entity: 'ed_encounter',
    entityId: enc.id,
    detail: `${enc.patientName} placed in ${bay.bayCode} (${bay.zone})`,
  });

  return { ok: true, encounter: updatedEnc, bay: updatedBay };
}

/** Housekeeping / Turnover control for ED bays */
export function setEdBayStatus(
  facilityId: string,
  bayId: string,
  status: 'AVAILABLE' | 'DIRTY' | 'BLOCKED',
  actor: string
): EdBay | null {
  const state = loadState();
  const idx = state.bays.findIndex((b) => b.id === bayId && b.facilityId === facilityId);
  if (idx < 0) return null;
  if (state.bays[idx].status === 'OCCUPIED') return null;

  const now = new Date().toISOString();
  const next: EdBay = {
    ...state.bays[idx],
    status,
    dirtySince: status === 'DIRTY' ? now : undefined,
    updatedAt: now,
    updatedBy: actor,
  };
  state.bays[idx] = next;
  saveState(state, facilityId);
  return next;
}

/** Provider Pull ("Assign Me") or Manual Assignment */
export function assignEdProvider(input: {
  facilityId: string;
  encounterId: string;
  providerId: string;
  providerName: string;
  model: 'pull' | 'ai_load_balanced' | 'manual';
  actor: string;
}): EdEncounter | null {
  const state = loadState();
  const idx = state.encounters.findIndex((e) => e.id === input.encounterId && e.facilityId === input.facilityId);
  if (idx < 0) return null;

  const cur = state.encounters[idx];
  const now = new Date().toISOString();
  const updated: EdEncounter = {
    ...cur,
    assignedProviderId: input.providerId,
    assignedProviderName: input.providerName,
    assignmentModel: input.model,
    timestamps: {
      ...cur.timestamps,
      providerAssignedTime: cur.timestamps.providerAssignedTime || now,
    },
    careTeam: cur.careTeam.some((c) => c.role === 'doctor' && c.name === input.providerName)
      ? cur.careTeam
      : [...cur.careTeam, { role: 'doctor', name: input.providerName, assignedAt: now }],
    stateHistory: [
      ...cur.stateHistory,
      {
        from: cur.state,
        to: cur.state,
        at: now,
        actor: input.actor,
        note: `Provider assigned (${input.model}): ${input.providerName}`,
      },
    ],
  };

  state.encounters[idx] = updated;
  saveState(state, input.facilityId);

  autoAdvancePatientVisitStage(input.facilityId, cur.patientId, 'in_consultation', {
    visitId: cur.visitId,
    doctor: input.providerName,
  });

  return updated;
}

/** AI Acuity-Weighted Round-Robin Auto-Assignment */
export function autoAssignEdProvider(
  facilityId: string,
  encounterId: string,
  actor: string
): { encounter: EdEncounter | null; chosen?: EdProviderLoad } {
  const loads = computeEdProviderLoads(facilityId);
  const chosen = loads[0];
  if (!chosen) return { encounter: null };
  const enc = assignEdProvider({
    facilityId,
    encounterId,
    providerId: chosen.id,
    providerName: chosen.name,
    model: 'ai_load_balanced',
    actor,
  });
  return { encounter: enc, chosen };
}

/* ------------------------------------------------------------------
 * 10. Stage 4 Actions: Event-Driven Order Sets, Nursing Tasks, Barcode Sign-off & Super AI Autopilot
 * ------------------------------------------------------------------ */
export function launchEdOrderSet(input: {
  facilityId: string;
  encounterId: string;
  orderSetId: string;
  actor: string;
  actorBadge?: string;
}): { ok: boolean; ordersCreated: number; tasksCreated: number; orderSetTitle?: string } {
  const state = loadState();
  const idx = state.encounters.findIndex((e) => e.id === input.encounterId && e.facilityId === input.facilityId);
  if (idx < 0) return { ok: false, ordersCreated: 0, tasksCreated: 0 };

  const enc = state.encounters[idx];
  const set = ED_ORDER_SETS[input.orderSetId];
  if (!set) return { ok: false, ordersCreated: 0, tasksCreated: 0 };

  let ordersCreated = 0;
  let tasksCreated = 0;
  const now = new Date().toISOString();

  for (const item of set.orders) {
    placeOrder({
      facilityId: input.facilityId,
      patientId: enc.patientId,
      patientName: enc.patientName,
      hospitalNumber: enc.hospitalNumber,
      type: item.type,
      code: item.code,
      name: item.name,
      orderedBy: input.actor,
      orderedByBadge: input.actorBadge,
      priority: set.priority,
      notes: item.notes ? `${set.title} · ${item.notes}` : `ED Order Set: ${set.title}`,
    });
    ordersCreated += 1;
  }

  for (const t of set.nursingTasks) {
    addNursingCareItem({
      facilityId: input.facilityId,
      bedNumber: enc.bayCode || 'ED Waiting',
      ward: `ED ${enc.zone}`,
      patientName: enc.patientName,
      patientId: enc.patientId,
      hospitalNumber: enc.hospitalNumber,
      careActivity: t.careActivity,
      dose: t.dose,
      route: t.route,
      frequency: t.frequency,
      nextScheduledTime: new Date().toTimeString().slice(0, 5),
      status: 'pending',
      assignedNurse: enc.assignedNurse || input.actor,
      notes: `Barcode Wristband: ${enc.barcodeWristbandId} · ${set.title}`,
    });
    tasksCreated += 1;
  }

  const updated: EdEncounter = {
    ...enc,
    launchedOrderSets: Array.from(new Set([...(enc.launchedOrderSets || []), set.id])),
    timestamps: {
      ...enc.timestamps,
      firstOrderTime: enc.timestamps.firstOrderTime || now,
    },
    stateHistory: [
      ...enc.stateHistory,
      {
        from: enc.state,
        to: enc.state,
        at: now,
        actor: input.actor,
        note: `Order Set launched: ${set.title} (${ordersCreated} orders, ${tasksCreated} nursing tasks)`,
      },
    ],
  };
  state.encounters[idx] = updated;
  saveState(state, input.facilityId);

  appendAudit({
    facilityId: input.facilityId,
    actor: input.actor,
    action: 'ed_order_set_launched',
    entity: 'ed_encounter',
    entityId: enc.id,
    detail: `${set.title} for ${enc.patientName}: ${ordersCreated} orders routed to LIS/RIS/Pharmacy, ${tasksCreated} bedside nursing tasks queued.`,
  });

  return { ok: true, ordersCreated, tasksCreated, orderSetTitle: set.title };
}

/** Verify patient wristband barcode and sign off a pending ED nursing / e-MAR task */
export function scanBarcodeVerifyEdTask(input: {
  facilityId: string;
  encounterId: string;
  scannedBarcode: string;
  taskId: string;
  actor: string;
}): { ok: boolean; error?: string } {
  const state = loadState();
  const enc = state.encounters.find((e) => e.id === input.encounterId && e.facilityId === input.facilityId);
  if (!enc) return { ok: false, error: 'Encounter not found.' };

  const scanned = input.scannedBarcode.trim().toUpperCase();
  const validCodes = [enc.barcodeWristbandId.toUpperCase(), enc.hospitalNumber.toUpperCase()];
  if (!validCodes.includes(scanned)) {
    return {
      ok: false,
      error: `Barcode mismatch! Scanned "${scanned}" does not match wristband ${enc.barcodeWristbandId} or MRN ${enc.hospitalNumber}.`,
    };
  }

  signMedicationAdministration(input.taskId, input.facilityId, input.actor);
  appendAudit({
    facilityId: input.facilityId,
    actor: input.actor,
    action: 'ed_barcode_med_verified',
    entity: 'ed_encounter',
    entityId: enc.id,
    detail: `BCMA verified (${scanned}) for ${enc.patientName} — task ${input.taskId} administered.`,
  });
  return { ok: true };
}

/** Acknowledge a BPA alert on an encounter */
export function acknowledgeEdBpa(
  facilityId: string,
  encounterId: string,
  bpaId: string,
  actor: string
): void {
  const state = loadState();
  const idx = state.encounters.findIndex((e) => e.id === encounterId && e.facilityId === facilityId);
  if (idx < 0) return;
  const cur = state.encounters[idx];
  state.encounters[idx] = {
    ...cur,
    acknowledgedBpaIds: Array.from(new Set([...(cur.acknowledgedBpaIds || []), bpaId])),
    stateHistory: [
      ...cur.stateHistory,
      { from: cur.state, to: cur.state, at: new Date().toISOString(), actor, note: `BPA acknowledged: ${bpaId}` },
    ],
  };
  saveState(state, facilityId);
}

/**
 * SUPER AI AUTOPILOT — 1-Click Autonomous ED Workflow Orchestration:
 * 1. Scores ESI/NEWS2/qSOFA & completes triage if still ARRIVED
 * 2. Rooms patient into AI-matched highest-capability AVAILABLE ED bay
 * 3. Load-balances & assigns lowest-acuity-load active ED physician
 * 4. Launches top AI-recommended BPA Order Set onto clinicalEventBus + nursingKardexStore
 */
export function executeEdSuperAiAutopilot(input: {
  facilityId: string;
  encounterId: string;
  actor: string;
}): {
  ok: boolean;
  actionsTaken: string[];
  encounter?: EdEncounter;
} {
  const actionsTaken: string[] = [];
  let enc = listEdEncounters(input.facilityId).find((e) => e.id === input.encounterId);
  if (!enc) return { ok: false, actionsTaken };

  const ai = runEdSuperAiEngine(input.facilityId, enc);

  // 1. Complete structured triage if still ARRIVED
  if (enc.state === 'ARRIVED') {
    const triaged = recordEdTriage(input.facilityId, enc.id, {
      vitals: enc.vitals,
      esiOverride: ai.suggestedEsi,
      actor: input.actor,
      notes: `Super AI Autopilot Triage: ESI ${ai.suggestedEsi} · NEWS2 ${ai.news2Score}`,
    });
    if (triaged) {
      enc = triaged;
      actionsTaken.push(`AI Triage scored ESI ${ai.suggestedEsi} (NEWS2 ${ai.news2Score})`);
    }
  }

  // 2. Auto-room into optimal available ED bay if still in Waiting Room
  if (!enc.bayId && ai.bestAvailableBay) {
    const roomed = assignEdBed({
      facilityId: input.facilityId,
      encounterId: enc.id,
      bayId: ai.bestAvailableBay.id,
      actor: `${input.actor} (AI Autopilot)`,
    });
    if (roomed.ok && roomed.encounter) {
      enc = roomed.encounter;
      actionsTaken.push(`Roomed into ${ai.bestAvailableBay.bayCode} (${ai.bestAvailableBay.zone})`);
    }
  }

  // 3. Load-balanced provider assignment if unassigned
  if (!enc.assignedProviderName) {
    const assigned = autoAssignEdProvider(input.facilityId, enc.id, `${input.actor} (AI Autopilot)`);
    if (assigned.encounter && assigned.chosen) {
      enc = assigned.encounter;
      actionsTaken.push(
        `Auto-assigned ${assigned.chosen.name} (lowest acuity load: ${assigned.chosen.acuityLoadScore})`
      );
    }
  }

  // 4. Launch recommended Order Set if not already launched
  if (ai.recommendedOrderSet && !enc.launchedOrderSets.includes(ai.recommendedOrderSet.id)) {
    const res = launchEdOrderSet({
      facilityId: input.facilityId,
      encounterId: enc.id,
      orderSetId: ai.recommendedOrderSet.id,
      actor: `${input.actor} (AI Autopilot)`,
    });
    if (res.ok) {
      actionsTaken.push(
        `Fired ${ai.recommendedOrderSet.title} (${res.ordersCreated} orders + ${res.tasksCreated} nursing tasks)`
      );
    }
  }

  enc = listEdEncounters(input.facilityId).find((e) => e.id === input.encounterId) || enc;
  return { ok: true, actionsTaken, encounter: enc };
}

/* ------------------------------------------------------------------
 * 11. Stage 5 Actions: Disposition (Discharge Completion Gates + Admission Boarding)
 * ------------------------------------------------------------------ */
export function evaluateDischargeReadiness(
  facilityId: string,
  encounter: EdEncounter,
  draft?: { icd10Code?: string; diagnosisText?: string; medRecSigned?: boolean; overrideOpenOrdersReason?: string }
): EdDischargeGateResult {
  const orders = listOrders(facilityId, { patientId: encounter.patientId });
  const openOrders = orders.filter((o) => o.status === 'ordered' || o.status === 'accepted' || o.status === 'in_progress');
  const pendingNursingTasks = listNursingCareItems(facilityId).filter(
    (k) => k.patientId === encounter.patientId && k.status === 'pending'
  );

  const blockers: string[] = [];
  if (openOrders.length > 0 && !(draft?.overrideOpenOrdersReason || '').trim()) {
    blockers.push(`${openOrders.length} open diagnostic/medication order(s) not yet resulted or discontinued`);
  }
  if (!draft?.icd10Code?.trim() || !draft?.diagnosisText?.trim()) {
    blockers.push('ICD-10 Discharge Diagnosis must be coded');
  }
  if (!draft?.medRecSigned) {
    blockers.push('Medication Reconciliation & Discharge Instructions must be signed');
  }

  return {
    canDischarge: blockers.length === 0,
    blockers,
    openOrders,
    pendingNursingTasks,
  };
}

export function dischargeEdEncounter(input: {
  facilityId: string;
  encounterId: string;
  icd10Code: string;
  diagnosisText: string;
  medRecSigned: boolean;
  instructions: string;
  followUpClinic: string;
  followUpDays: number;
  ePrescriptions?: string[];
  overrideOpenOrdersReason?: string;
  actor: string;
}): { ok: boolean; encounter?: EdEncounter; blockers?: string[] } {
  const state = loadState();
  const idx = state.encounters.findIndex((e) => e.id === input.encounterId && e.facilityId === input.facilityId);
  if (idx < 0) return { ok: false, blockers: ['Encounter not found'] };

  const enc = state.encounters[idx];
  const gate = evaluateDischargeReadiness(input.facilityId, enc, {
    icd10Code: input.icd10Code,
    diagnosisText: input.diagnosisText,
    medRecSigned: input.medRecSigned,
    overrideOpenOrdersReason: input.overrideOpenOrdersReason,
  });

  if (!gate.canDischarge) {
    return { ok: false, blockers: gate.blockers };
  }

  const now = new Date().toISOString();
  const summary: EdDischargeSummary = {
    icd10Code: input.icd10Code.trim().toUpperCase(),
    diagnosisText: input.diagnosisText.trim(),
    medRecSigned: true,
    medRecSignedBy: input.actor,
    instructions: input.instructions.trim() || 'Rest, hydrate, take prescribed medications, return immediately if symptoms worsen.',
    followUpClinic: input.followUpClinic.trim() || 'General OPD',
    followUpDays: input.followUpDays || 7,
    ePrescriptions: input.ePrescriptions || [],
    overrideOpenOrdersReason: input.overrideOpenOrdersReason?.trim() || undefined,
    dischargedBy: input.actor,
    dischargedAt: now,
  };

  // Free up ED Bay and automatically mark DIRTY for Housekeeping turnover
  if (enc.bayId) {
    state.bays = state.bays.map((b) =>
      b.id === enc.bayId
        ? {
            ...b,
            status: 'DIRTY',
            encounterId: undefined,
            patientName: undefined,
            esiLevel: undefined,
            dirtySince: now,
            updatedAt: now,
            updatedBy: input.actor,
          }
        : b
    );
  }

  const updated: EdEncounter = {
    ...enc,
    state: 'DISCHARGED',
    dischargeSummary: summary,
    timestamps: {
      ...enc.timestamps,
      dispositionTime: enc.timestamps.dispositionTime || now,
      departureTime: now,
    },
    stateHistory: [
      ...enc.stateHistory,
      {
        from: enc.state,
        to: 'DISCHARGED',
        at: now,
        actor: input.actor,
        note: `Discharged (${summary.icd10Code} ${summary.diagnosisText}) · Bay ${enc.bayCode || 'N/A'} marked DIRTY`,
      },
    ],
  };

  state.encounters[idx] = updated;
  saveState(state, input.facilityId);

  dischargePatientVisit(input.facilityId, enc.patientId, 'home');

  appendAudit({
    facilityId: input.facilityId,
    actor: input.actor,
    action: 'ed_patient_discharged',
    entity: 'ed_encounter',
    entityId: enc.id,
    detail: `Discharged ${enc.patientName} (${summary.icd10Code}). Bay ${enc.bayCode || 'Waiting'} flipped to DIRTY.`,
  });

  if (enc.bayCode) {
    pushNotification({
      facilityId: input.facilityId,
      level: 'info',
      title: `🧹 ED Bay Turnover Needed: ${enc.bayCode}`,
      body: `${enc.patientName} discharged from ${enc.bayCode}. Clean & reset bay to AVAILABLE.`,
      module: 'emergency',
      roleHint: 'nurse',
    });
  }

  return { ok: true, encounter: updated };
}

/** Mark Left Without Being Seen (LWBS) for accurate hospital KPI reporting */
export function markEdLwbs(facilityId: string, encounterId: string, actor: string): EdEncounter | null {
  const state = loadState();
  const idx = state.encounters.findIndex((e) => e.id === encounterId && e.facilityId === facilityId);
  if (idx < 0) return null;

  const enc = state.encounters[idx];
  const now = new Date().toISOString();
  if (enc.bayId) {
    state.bays = state.bays.map((b) =>
      b.id === enc.bayId
        ? { ...b, status: 'DIRTY', encounterId: undefined, patientName: undefined, esiLevel: undefined, dirtySince: now, updatedAt: now }
        : b
    );
  }
  const updated: EdEncounter = {
    ...enc,
    state: 'LWBS',
    timestamps: { ...enc.timestamps, departureTime: now },
    stateHistory: [
      ...enc.stateHistory,
      { from: enc.state, to: 'LWBS', at: now, actor, note: 'Patient Left Without Being Seen (LWBS)' },
    ],
  };
  state.encounters[idx] = updated;
  saveState(state, facilityId);
  dischargePatientVisit(facilityId, enc.patientId, 'left');
  return updated;
}

/**
 * Place Admit Order -> emits HL7 ADT-A01 Inpatient Bed Request
 * & keeps ED Encounter active in BOARDING sub-state until physical ward transfer occurs.
 */
export function placeEdAdmitOrder(input: {
  facilityId: string;
  encounterId: string;
  targetWard: string;
  admittingDiagnosis: string;
  icd10Code: string;
  priority?: 'stat' | 'urgent' | 'routine';
  isolationRequired?: boolean;
  actor: string;
}): { ok: boolean; encounter?: EdEncounter; bedRequest?: EdInpatientBedRequest; error?: string } {
  const state = loadState();
  const idx = state.encounters.findIndex((e) => e.id === input.encounterId && e.facilityId === input.facilityId);
  if (idx < 0) return { ok: false, error: 'Encounter not found.' };

  const enc = state.encounters[idx];
  const now = new Date().toISOString();
  const hl7AdtMessageId = `ADT-A01-${Date.now().toString(36).toUpperCase()}`;

  const bedRequest: EdInpatientBedRequest = {
    id: `REQ-${Date.now().toString(36).toUpperCase()}`,
    facilityId: input.facilityId,
    encounterId: enc.id,
    patientId: enc.patientId,
    patientName: enc.patientName,
    hospitalNumber: enc.hospitalNumber,
    targetWard: input.targetWard,
    priority: input.priority || (enc.esiLevel <= 2 ? 'stat' : 'urgent'),
    isolationRequired: Boolean(input.isolationRequired),
    admittingDiagnosis: input.admittingDiagnosis.trim() || enc.chiefComplaint,
    icd10Code: input.icd10Code.trim().toUpperCase() || 'R69',
    requestedBy: input.actor,
    requestedAt: now,
    status: 'PENDING_BED',
    hl7AdtMessageId,
  };

  const updated: EdEncounter = {
    ...enc,
    state: 'BOARDING',
    admitRequestId: bedRequest.id,
    timestamps: {
      ...enc.timestamps,
      dispositionTime: enc.timestamps.dispositionTime || now,
      boardingStartTime: enc.timestamps.boardingStartTime || now,
    },
    stateHistory: [
      ...enc.stateHistory,
      {
        from: enc.state,
        to: 'BOARDING',
        at: now,
        actor: input.actor,
        note: `Admit Order (${hl7AdtMessageId}) -> ${input.targetWard} (${bedRequest.icd10Code}). Boarding in ${enc.bayCode || 'ED'} pending ward transfer.`,
      },
    ],
  };

  state.encounters[idx] = updated;
  state.bedRequests = [bedRequest, ...state.bedRequests];
  saveState(state, input.facilityId);

  pushNotification({
    facilityId: input.facilityId,
    level: bedRequest.priority === 'stat' ? 'critical' : 'important',
    title: `🛏️ Inpatient Bed Request (${hl7AdtMessageId}) — ${input.targetWard}`,
    body: `ED Admit Order for ${enc.patientName} (${enc.hospitalNumber}) · ${bedRequest.admittingDiagnosis}. Patient boarding in ${enc.bayCode || 'ED'}.`,
    module: 'beds',
    roleHint: 'nurse',
    patientId: enc.patientId,
  });

  appendAudit({
    facilityId: input.facilityId,
    actor: input.actor,
    action: 'ed_admit_order_placed',
    entity: 'ed_encounter',
    entityId: enc.id,
    detail: `${hl7AdtMessageId}: Requested ${input.targetWard} bed for ${enc.patientName}. Encounter entered BOARDING.`,
  });

  return { ok: true, encounter: updated, bedRequest };
}

/**
 * Complete physical transfer from ED BOARDING -> Inpatient Ward Bed (bedBoardStore)
 * and automatically flip the ED bay to DIRTY.
 */
export function completeInpatientBedTransfer(input: {
  facilityId: string;
  bedRequestId: string;
  wardBedId?: string;
  actor: string;
}): { ok: boolean; encounter?: EdEncounter; wardBed?: BedRecord; error?: string } {
  const state = loadState();
  const reqIdx = state.bedRequests.findIndex(
    (r) => r.id === input.bedRequestId && r.facilityId === input.facilityId
  );
  if (reqIdx < 0) return { ok: false, error: 'Bed request not found.' };

  const req = state.bedRequests[reqIdx];
  const encIdx = state.encounters.findIndex((e) => e.id === req.encounterId);
  if (encIdx < 0) return { ok: false, error: 'Linked ED encounter not found.' };

  ensureDefaultBeds(input.facilityId);
  const wardAvail = availableBeds(input.facilityId, req.targetWard);
  const anyAvail = availableBeds(input.facilityId);
  const chosenBed =
    (input.wardBedId ? anyAvail.find((b) => b.id === input.wardBedId) : undefined) ||
    wardAvail[0] ||
    anyAvail[0];

  if (!chosenBed) {
    return { ok: false, error: `No available inpatient bed in ${req.targetWard} or overflow wards.` };
  }

  const enc = state.encounters[encIdx];
  const now = new Date().toISOString();

  // Admit onto real inpatient bedBoardStore
  admitToBed(chosenBed.id, {
    patient: enc.patientName,
    patientId: enc.patientId,
    hospitalNumber: enc.hospitalNumber,
    doctor: enc.assignedProviderName || req.requestedBy,
    diagnosis: `${req.icd10Code} · ${req.admittingDiagnosis}`,
    actor: input.actor,
    isolation: req.isolationRequired,
  });

  // Flip ED bay to DIRTY for housekeeping
  if (enc.bayId) {
    state.bays = state.bays.map((b) =>
      b.id === enc.bayId
        ? {
            ...b,
            status: 'DIRTY',
            encounterId: undefined,
            patientName: undefined,
            esiLevel: undefined,
            dirtySince: now,
            updatedAt: now,
            updatedBy: input.actor,
          }
        : b
    );
  }

  state.bedRequests[reqIdx] = {
    ...req,
    status: 'TRANSFERRED',
    assignedWardBedId: chosenBed.id,
    assignedWardBedNo: `${chosenBed.ward} · ${chosenBed.bedNo}`,
    transferredAt: now,
  };

  const updatedEnc: EdEncounter = {
    ...enc,
    state: 'ADMITTED',
    timestamps: {
      ...enc.timestamps,
      departureTime: now,
    },
    stateHistory: [
      ...enc.stateHistory,
      {
        from: enc.state,
        to: 'ADMITTED',
        at: now,
        actor: input.actor,
        note: `Transferred to ${chosenBed.ward} ${chosenBed.bedNo} · ED Bay ${enc.bayCode || 'N/A'} marked DIRTY`,
      },
    ],
  };

  state.encounters[encIdx] = updatedEnc;
  saveState(state, input.facilityId);

  pushNotification({
    facilityId: input.facilityId,
    level: 'important',
    title: `✅ ED Handoff Complete → ${chosenBed.ward} ${chosenBed.bedNo}`,
    body: `${enc.patientName} physically transferred from ED (${enc.bayCode || 'Holding'}) to ${chosenBed.ward} ${chosenBed.bedNo}. Receiving nurse notified.`,
    module: 'nursing',
    roleHint: 'nurse',
    patientId: enc.patientId,
  });

  return { ok: true, encounter: updatedEnc, wardBed: chosenBed };
}

/** Live CMS & Hospital ED Quality KPI Metrics Calculator */
export function computeEdMetrics(facilityId: string): EdKpiMetrics {
  const all = listEdEncounters(facilityId);
  const bays = ensureEdTopology(facilityId);
  const active = all.filter((e) => !['DISCHARGED', 'ADMITTED', 'TRANSFERRED', 'LWBS'].includes(e.state));

  const diffMin = (a?: string, b?: string) => {
    if (!a || !b) return null;
    return Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));
  };
  const avg = (nums: number[]) => (nums.length ? Math.round(nums.reduce((s, n) => s + n, 0) / nums.length) : 0);

  const d2t = all.map((e) => diffMin(e.timestamps.doorTime, e.timestamps.triagedTime)).filter((n): n is number => n !== null);
  const d2d = all
    .map((e) => diffMin(e.timestamps.doorTime, e.timestamps.providerAssignedTime))
    .filter((n): n is number => n !== null);
  const los = all
    .map((e) => diffMin(e.timestamps.doorTime, e.timestamps.departureTime || new Date().toISOString()))
    .filter((n): n is number => n !== null);
  const boarding = all
    .filter((e) => e.timestamps.boardingStartTime)
    .map((e) => diffMin(e.timestamps.boardingStartTime, e.timestamps.departureTime || new Date().toISOString()))
    .filter((n): n is number => n !== null);

  const lwbsCount = all.filter((e) => e.state === 'LWBS').length;
  const availableBayCount = bays.filter((b) => b.status === 'AVAILABLE').length;
  const occupiedBayCount = bays.filter((b) => b.status === 'OCCUPIED').length;
  const dirtyBayCount = bays.filter((b) => b.status === 'DIRTY').length;
  const blockedBayCount = bays.filter((b) => b.status === 'BLOCKED').length;

  let activeCriticalBpaCount = 0;
  for (const e of active) {
    const ai = runEdSuperAiEngine(facilityId, e);
    activeCriticalBpaCount += ai.activeBpas.filter((b) => b.severity === 'CRITICAL').length;
  }

  return {
    activeTotal: active.length,
    waitingRoomCount: active.filter((e) => e.zone === 'WAITING_ROOM').length,
    roomedCount: active.filter((e) => e.state === 'ROOMED').length,
    boardingCount: active.filter((e) => e.state === 'BOARDING').length,
    esi1Count: active.filter((e) => e.esiLevel === 1).length,
    esi2Count: active.filter((e) => e.esiLevel === 2).length,
    avgDoorToTriageMin: avg(d2t),
    avgDoorToDocMin: avg(d2d),
    avgEdLosMin: avg(los),
    avgBoardingMin: avg(boarding),
    lwbsCount,
    lwbsRatePct: all.length ? Number(((lwbsCount / all.length) * 100).toFixed(1)) : 0,
    availableBayCount,
    occupiedBayCount,
    dirtyBayCount,
    blockedBayCount,
    bedUtilizationPct: bays.length ? Math.round((occupiedBayCount / bays.length) * 100) : 0,
    activeCriticalBpaCount,
  };
}

/**
 * Helper to post a critical lab result directly onto an encounter's lab order
 * (for live ORU -> BPA verification & real-time clinician drills).
 */
export function postEdCriticalLabResult(
  facilityId: string,
  encounterId: string,
  labName: string,
  resultSummary: string,
  actor: string
): ClinicalOrder | null {
  const enc = listEdEncounters(facilityId).find((e) => e.id === encounterId);
  if (!enc) return null;

  const existing = listOrders(facilityId, { patientId: enc.patientId }).find(
    (o) => o.type === 'lab' && o.status !== 'resulted' && o.status !== 'cancelled'
  );
  const target =
    existing ||
    placeOrder({
      facilityId,
      patientId: enc.patientId,
      patientName: enc.patientName,
      hospitalNumber: enc.hospitalNumber,
      type: 'lab',
      code: 'LOINC-2524-7',
      name: labName,
      orderedBy: actor,
      priority: 'stat',
      notes: 'ED STAT Critical Lab',
    });

  const updated = updateOrderStatus(target.id, 'resulted', {
    resultSummary,
    resultedBy: `LIS Auto-Interface (${actor})`,
  });

  // Also parse lactate onto encounter snapshot if present
  const lacMatch = resultSummary.match(/lactate[^0-9]*(\d+(?:\.\d+)?)/i);
  if (lacMatch) {
    const val = parseFloat(lacMatch[1]);
    const st = loadState();
    const idx = st.encounters.findIndex((e) => e.id === encounterId);
    if (idx >= 0) {
      st.encounters[idx].vitals.lactateMmol = val;
      saveState(st, facilityId);
    }
  }

  pushNotification({
    facilityId,
    level: 'critical',
    title: `🧪 CRITICAL ED RESULT: ${enc.patientName}`,
    body: `${target.name}: ${resultSummary}`,
    module: 'emergency',
    roleHint: 'doctor',
    patientId: enc.patientId,
  });

  return updated || null;
}

/** Format minutes elapsed since ISO timestamp */
export function edElapsedMins(iso?: string): number {
  if (!iso) return 0;
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
}

export function resetEdTrackBoard(facilityId?: string) {
  if (typeof window === 'undefined') return;
  if (!facilityId) {
    localStorage.removeItem(ED_TRACKBOARD_KEY);
    return;
  }
  const st = loadState();
  st.encounters = st.encounters.filter((e) => e.facilityId !== facilityId);
  st.bays = st.bays.filter((b) => b.facilityId !== facilityId);
  st.bedRequests = st.bedRequests.filter((r) => r.facilityId !== facilityId);
  saveState(st, facilityId);
}
