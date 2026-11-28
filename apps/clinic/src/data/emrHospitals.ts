/**
 * Complete canonical EMR hospital registry matching MedCore OS (39 Akwa Ibom facilities)
 * + runtime fetch helper from /api/care/hospitals for dynamically onboarded facilities.
 */
import { getEmrBaseUrl } from '../services/emrSyncClient';

export interface EmrHospital {
  id: string;
  name: string;
  short: string;
  location: string;
  type: string;
  domain: string;
}

export const EMR_HOSPITALS: EmrHospital[] = [
  { id: 'IGH-EKT', name: 'Immanuel General Hospital, Eket', short: 'IGH Eket', location: 'Eket, Akwa Ibom', type: 'General Hospital', domain: 'igh-eket.medcore.ng' },
  { id: 'GH-IKE', name: 'General Hospital, Ikot Ekpene', short: 'GH Ikot Ekpene', location: 'Ikot Ekpene, Akwa Ibom', type: 'General Hospital', domain: 'gh-ikotekpene.medcore.ng' },
  { id: 'GH-IQU', name: 'General Hospital, Iquita Oron', short: 'GH Oron', location: 'Oron, Akwa Ibom', type: 'General Hospital', domain: 'gh-iquita.medcore.ng' },
  { id: 'MGH-ITM', name: 'Methodist General Hospital, Ituk Mbang', short: 'MGH Ituk Mbang', location: 'Ituk Mbang, Akwa Ibom', type: 'Mission Hospital', domain: 'mgh-itukmbang.medcore.ng' },
  { id: 'GH-ETN', name: 'General Hospital, Etinan', short: 'GH Etinan', location: 'Etinan, Akwa Ibom', type: 'General Hospital', domain: 'gh-etinan.medcore.ng' },
  { id: 'GH-UAB', name: 'General Hospital, Ukpom Abak', short: 'GH Ukpom Abak', location: 'Abak, Akwa Ibom', type: 'General Hospital', domain: 'gh-ukpomabak.medcore.ng' },
  { id: 'GH-AWA', name: 'General Hospital, Awa', short: 'GH Awa', location: 'Awa, Akwa Ibom', type: 'General Hospital', domain: 'gh-awa.medcore.ng' },
  { id: 'GH-IKO', name: 'General Hospital, Ikot Okoro', short: 'GH Ikot Okoro', location: 'Ikot Okoro, Akwa Ibom', type: 'General Hospital', domain: 'gh-ikotokoro.medcore.ng' },
  { id: 'GH-IKN', name: 'General Hospital, Ikono', short: 'GH Ikono', location: 'Ikono, Akwa Ibom', type: 'General Hospital', domain: 'gh-ikono.medcore.ng' },
  { id: 'GH-AMM', name: 'General Hospital, Amammong Okobo', short: 'GH Okobo', location: 'Okobo, Akwa Ibom', type: 'General Hospital', domain: 'gh-amammong.medcore.ng' },
  { id: 'MCH-AKU', name: 'Mount Carmel Hospital, Akpa Utong', short: 'Mount Carmel', location: 'Akpa Utong, Akwa Ibom', type: 'Mission Hospital', domain: 'mch-akpautong.medcore.ng' },
  { id: 'GH-URO', name: 'General Hospital, Urue-Offong/Oruko', short: 'GH Urue-Offong', location: 'Urue-Offong, Akwa Ibom', type: 'General Hospital', domain: 'gh-urueoffong.medcore.ng' },
  { id: 'GH-IPA', name: 'General Hospital, Ikpe Annang', short: 'GH Ikpe Annang', location: 'Ikpe Annang, Akwa Ibom', type: 'General Hospital', domain: 'gh-ikpeannang.medcore.ng' },
  { id: 'GH-INI', name: 'General Hospital, Ini', short: 'GH Ini', location: 'Ini, Akwa Ibom', type: 'General Hospital', domain: 'gh-ini.medcore.ng' },
  { id: 'GH-IAB', name: 'General Hospital, Ikot Abasi', short: 'GH Ikot Abasi', location: 'Ikot Abasi, Akwa Ibom', type: 'General Hospital', domain: 'gh-ikotabasi.medcore.ng' },
  { id: 'GH-MB2', name: 'General Hospital, Mbioto 2', short: 'GH Mbioto 2', location: 'Mbioto, Akwa Ibom', type: 'General Hospital', domain: 'gh-mbioto2.medcore.ng' },
  { id: 'MSG-ITU', name: 'Mary Slessor General Hospital, Itu', short: 'MSG Itu', location: 'Itu, Akwa Ibom', type: 'Mission Hospital', domain: 'msg-itu.medcore.ng' },
  { id: 'GH-UAI', name: 'General Hospital, Uruk Ata Ikot Ekpor', short: 'GH Uruk Ata', location: 'Ikot Ekpor, Akwa Ibom', type: 'General Hospital', domain: 'gh-urukataekpor.medcore.ng' },
  { id: 'ISH-UYO', name: 'Ibom Specialist Hospital, Uyo', short: 'ISH Uyo', location: 'Uyo, Akwa Ibom', type: 'Specialist Hospital', domain: 'ish-uyo.medcore.ng' },
  { id: 'UUTH-UYO', name: 'University of Uyo Teaching Hospital (UUTH)', short: 'UUTH Uyo', location: 'Uyo, Akwa Ibom', type: 'Federal Tertiary Hospital', domain: 'uuth-uyo.medcore.ng' },
  { id: 'QIC-EPO', name: 'QIC Leprosy Hospital, Ekpene Obom', short: 'QIC Ekpene Obom', location: 'Ekpene Obom, Akwa Ibom', type: 'Specialist Hospital', domain: 'qic-ekpeneobom.medcore.ng' },
  { id: 'IDH-IKE', name: 'Infectious Disease Hospital, Ikot Ekpene', short: 'IDH Ikot Ekpene', location: 'Ikot Ekpene, Akwa Ibom', type: 'Specialist Hospital', domain: 'idh-ikotekpene.medcore.ng' },
  { id: 'PSY-EKT', name: 'Psychiatric Hospital, Eket', short: 'Psychiatric Eket', location: 'Eket, Akwa Ibom', type: 'Specialist Hospital', domain: 'psy-eket.medcore.ng' },
  { id: 'PHC-UYO', name: 'Primary Health Centre, Uyo (AKSPHCDA)', short: 'PHC Uyo', location: 'Uyo, Akwa Ibom', type: 'Primary Health Centre', domain: 'phc-uyo.medcore.ng' },
  { id: 'PHC-EKT', name: 'Primary Health Centre, Eket (AKSPHCDA)', short: 'PHC Eket', location: 'Eket, Akwa Ibom', type: 'Primary Health Centre', domain: 'phc-eket.medcore.ng' },
  { id: 'CH-UKA', name: 'Cottage Hospital, Ukana', short: 'CH Ukana', location: 'Ukana, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ukana.medcore.ng' },
  { id: 'CH-IBN', name: 'Cottage Hospital, Ibeno', short: 'CH Ibeno', location: 'Ibeno, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ibeno.medcore.ng' },
  { id: 'CH-IAB', name: 'Cottage Hospital, Ikot Abia', short: 'CH Ikot Abia', location: 'Ikot Abia, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ikotabia.medcore.ng' },
  { id: 'CH-IEP', name: 'Cottage Hospital, Ikot Ekpaw', short: 'CH Ikot Ekpaw', location: 'Ikot Ekpaw, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ikotekpaw.medcore.ng' },
  { id: 'CH-ASO', name: 'Cottage Hospital, Asong', short: 'CH Asong', location: 'Asong, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-asong.medcore.ng' },
  { id: 'CH-EPO', name: 'Cottage Hospital, Ekpene Obo', short: 'CH Ekpene Obo', location: 'Ekpene Obo, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ekpeneobo.medcore.ng' },
  { id: 'CH-IEI', name: 'Cottage Hospital, Ikot Eko Ibon', short: 'CH Ikot Eko Ibon', location: 'Ikot Eko Ibon, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ikotekoinbon.medcore.ng' },
  { id: 'CH-EOB', name: 'Cottage Hospital, Eastern Obolo', short: 'CH Eastern Obolo', location: 'Eastern Obolo, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-easternobolo.medcore.ng' },
  { id: 'CH-IEU', name: 'Cottage Hospital, Ikot Ekpene Udo', short: 'CH Ikot Ekpene Udo', location: 'Ikot Ekpene Udo, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ikotekpeneudo.medcore.ng' },
  { id: 'RCH-IBS', name: 'Redeemer Cottage Hospital, Ibesit', short: 'RCH Ibesit', location: 'Ibesit, Akwa Ibom', type: 'Cottage Hospital', domain: 'rch-ibesit.medcore.ng' },
  { id: 'CH-AKU', name: 'Cottage Hospital, Akai Ubium', short: 'CH Akai Ubium', location: 'Akai Ubium, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-akaiubium.medcore.ng' },
  { id: 'CH-IKA', name: 'Cottage Hospital, Ika', short: 'CH Ika', location: 'Ika, Akwa Ibom', type: 'Cottage Hospital', domain: 'ch-ika.medcore.ng' },
  { id: 'CHC-NTE', name: 'Comprehensive Health Care Centre, Nto Edino', short: 'CHC Nto Edino', location: 'Nto Edino, Akwa Ibom', type: 'Health Care Centre', domain: 'chc-ntoedino.medcore.ng' },
  { id: 'CHC-MBU', name: 'Comprehensive Health Care Centre, Mbiaya Uruan', short: 'CHC Mbiaya Uruan', location: 'Mbiaya Uruan, Akwa Ibom', type: 'Health Care Centre', domain: 'chc-mbiayauruan.medcore.ng' },
];

export function getHospitalById(facilityId?: string): EmrHospital {
  const up = String(facilityId || '').trim().toUpperCase();
  return EMR_HOSPITALS.find((h) => h.id.toUpperCase() === up) || EMR_HOSPITALS[0];
}

let cachedHospitals: EmrHospital[] | null = null;

export async function fetchEmrHospitals(): Promise<EmrHospital[]> {
  if (cachedHospitals && cachedHospitals.length >= EMR_HOSPITALS.length) {
    return cachedHospitals;
  }
  const base = getEmrBaseUrl();
  if (!base) return EMR_HOSPITALS;
  try {
    const res = await fetch(`${base}/api/care/hospitals`);
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      hospitals?: EmrHospital[];
    };
    if (res.ok && json.ok && Array.isArray(json.hospitals) && json.hospitals.length > 0) {
      cachedHospitals = json.hospitals;
      return json.hospitals;
    }
  } catch {
    /* fallback to canonical catalog */
  }
  return EMR_HOSPITALS;
}
