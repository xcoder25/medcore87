import type { StaffSession } from '../components/auth/StaffAuthScreen';

export type { StaffSession };

export interface LinkedHospitalInfo {
  facilityId: string;
  facilityName: string;
  shid: string;
  linkedAt?: string;
}

export interface PatientSession {
  persona: 'patient';
  patientId: string;
  careAccountId?: string;
  name: string;
  /** Official hospital-issued SHID — only populated if patient has visited/linked a MedCore hospital */
  shid?: string;
  hospitalIssued?: boolean;
  facilityId?: string;
  facility?: string;
  linkedHospitals?: LinkedHospitalInfo[];
  phone?: string;
  email?: string;
  emrSynced?: boolean;
}

export type AppSession =
  | (StaffSession & { persona: 'staff' })
  | PatientSession;
