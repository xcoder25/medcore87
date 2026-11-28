import { NextRequest, NextResponse } from 'next/server';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  recordAppointmentFromCarePortal,
  type CarePortalBooking,
} from '../../../../lib/careReminderScheduler';
import { runPatientTriageBot } from '../../../../lib/patientTriageBotEngine';
import {
  ensureSchema,
  isPostgresConfigured,
  withTenantClient,
} from '../../../../lib/db/postgres';
import { publishFacilitySseEvent } from '../../../../lib/sseBroker';
import { checkRateLimit, getClientIp } from '../../../../lib/rateLimit';
import { paystackFetch, resolvePaystackSecretKey } from '../../../../lib/paystackServer';
import { CANONICAL_EMR_HOSPITALS } from '../../../../lib/careHospitals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const BOOKINGS_VAULT = path.join(os.tmpdir(), 'medcore-care-bookings-v1.json');
const PATIENT_OTP_VAULT = path.join(os.tmpdir(), 'medcore-patient-otp-vault.json');
const CARE_ACCOUNTS_VAULT = path.join(os.tmpdir(), 'medcore-care-accounts-v1.json');

interface PatientOtpChallenge {
  key: string;
  identifier: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
}

export interface LinkedHospitalRecord {
  facilityId: string;
  facilityName: string;
  shid: string;
  linkedAt: string;
}

export interface CareAccountRecord {
  careAccountId: string;
  fullName: string;
  phone?: string;
  email?: string;
  shid?: string;
  hospitalIssued: boolean;
  facilityId?: string;
  facilityName?: string;
  linkedHospitals: LinkedHospitalRecord[];
  createdAt: string;
}

let memBookings: CarePortalBooking[] | null = null;
let memPatientOtps: Record<string, PatientOtpChallenge> | null = null;
let memCareAccounts: CareAccountRecord[] | null = null;

function readBookings(): CarePortalBooking[] {
  if (memBookings) return [...memBookings];
  try {
    if (fs.existsSync(BOOKINGS_VAULT)) {
      const parsed = JSON.parse(fs.readFileSync(BOOKINGS_VAULT, 'utf8'));
      if (Array.isArray(parsed)) {
        memBookings = parsed as CarePortalBooking[];
        return [...memBookings];
      }
    }
  } catch {
    // ignore
  }
  memBookings = [];
  return [];
}

function writeBookings(items: CarePortalBooking[]): void {
  memBookings = [...items];
  try {
    fs.writeFileSync(BOOKINGS_VAULT, JSON.stringify(items), 'utf8');
  } catch {
    // ignore
  }
}

function readOtpVault(): Record<string, PatientOtpChallenge> {
  if (memPatientOtps) return memPatientOtps;
  try {
    if (fs.existsSync(PATIENT_OTP_VAULT)) {
      const parsed = JSON.parse(fs.readFileSync(PATIENT_OTP_VAULT, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        memPatientOtps = parsed as Record<string, PatientOtpChallenge>;
        return memPatientOtps;
      }
    }
  } catch {
    // ignore
  }
  memPatientOtps = {};
  return memPatientOtps;
}

function writeOtpVault(map: Record<string, PatientOtpChallenge>): void {
  memPatientOtps = map;
  try {
    fs.writeFileSync(PATIENT_OTP_VAULT, JSON.stringify(map), 'utf8');
  } catch {
    // ignore
  }
}

function readCareAccounts(): CareAccountRecord[] {
  if (memCareAccounts) return [...memCareAccounts];
  try {
    if (fs.existsSync(CARE_ACCOUNTS_VAULT)) {
      const parsed = JSON.parse(fs.readFileSync(CARE_ACCOUNTS_VAULT, 'utf8'));
      if (Array.isArray(parsed)) {
        memCareAccounts = parsed as CareAccountRecord[];
        return [...memCareAccounts];
      }
    }
  } catch {
    // ignore
  }
  memCareAccounts = [];
  return [];
}

function writeCareAccounts(list: CareAccountRecord[]): void {
  memCareAccounts = [...list];
  try {
    fs.writeFileSync(CARE_ACCOUNTS_VAULT, JSON.stringify(list), 'utf8');
  } catch {
    // ignore
  }
}

function hashPatientOtp(otp: string, key: string): string {
  const secret = process.env.SESSION_SECRET || 'medcore-patient-otp-pepper-v1';
  return crypto.createHmac('sha256', secret).update(`${key}::${otp}`).digest('hex');
}

function maskTarget(id: string): string {
  const clean = id.trim();
  if (clean.includes('@')) {
    const [u, d] = clean.split('@');
    return `${u.slice(0, 2)}***@${d}`;
  }
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}***${clean.slice(-3)}`;
}

function normalizeDigits(val: unknown): string {
  return String(val || '').replace(/\D/g, '');
}

function findHospitalName(facilityId: string, fallback?: string): string {
  const up = facilityId.trim().toUpperCase();
  const hit = CANONICAL_EMR_HOSPITALS.find((h) => h.id.toUpperCase() === up);
  return hit?.name || fallback || up || 'MedCore EMR Hospital';
}

function findCareAccount(opts: {
  careAccountId?: string;
  identifier?: string;
  phone?: string;
  email?: string;
  shid?: string;
}): CareAccountRecord | undefined {
  const list = readCareAccounts();
  const idUp = String(opts.careAccountId || '').trim().toUpperCase();
  const shidUp = String(opts.shid || '').trim().toUpperCase();
  const emailLow = String(opts.email || '').trim().toLowerCase();
  const phoneDig = normalizeDigits(opts.phone);
  const ident = String(opts.identifier || '').trim();
  const identUp = ident.toUpperCase();
  const identLow = ident.toLowerCase();
  const identDig = normalizeDigits(ident);

  return list.find((a) => {
    if (idUp && a.careAccountId.toUpperCase() === idUp) return true;
    if (shidUp && a.shid && a.shid.toUpperCase() === shidUp) return true;
    if (emailLow && a.email?.toLowerCase() === emailLow) return true;
    if (phoneDig.length >= 7 && normalizeDigits(a.phone) === phoneDig) return true;
    if (identUp && a.careAccountId.toUpperCase() === identUp) return true;
    if (identUp && a.shid && a.shid.toUpperCase() === identUp) return true;
    if (identLow && a.email?.toLowerCase() === identLow) return true;
    if (identDig.length >= 7 && normalizeDigits(a.phone) === identDig) return true;
    return false;
  });
}

function saveCareAccount(acc: CareAccountRecord): void {
  const list = readCareAccounts();
  const next = [acc, ...list.filter((a) => a.careAccountId !== acc.careAccountId)].slice(0, 500);
  writeCareAccounts(next);
}

function matchesPatientRecord(
  item: Record<string, unknown>,
  shid: string,
  phone: string
): boolean {
  const sUp = shid.trim().toUpperCase();
  const pDig = normalizeDigits(phone);
  const candidates = [
    item.shid,
    item.hospitalNumber,
    item.patientId,
    item.patient_id,
    item.mrn,
  ]
    .map((v) => String(v || '').trim().toUpperCase())
    .filter(Boolean);
  if (sUp && candidates.includes(sUp)) return true;
  if (pDig.length >= 7) {
    const recPhone = normalizeDigits(item.phone || item.patientPhone || '');
    if (recPhone && recPhone === pDig) return true;
  }
  return false;
}

async function lookupExistingHospitalPatient(opts: {
  facilityId?: string;
  identifier?: string;
  phone?: string;
  email?: string;
  shid?: string;
}): Promise<{
  id: string;
  shid: string;
  fullName: string;
  phone?: string;
  email?: string;
  facilityId: string;
  facilityName: string;
} | null> {
  if (!isPostgresConfigured()) return null;
  const fid = String(opts.facilityId || '').trim().toUpperCase();
  const shid = String(opts.shid || '').trim();
  const phone = String(opts.phone || '').trim();
  const email = String(opts.email || '').trim().toLowerCase();
  const ident = String(opts.identifier || shid || phone || email).trim();
  if (!ident && !phone && !email && !shid) return null;

  try {
    await ensureSchema();
    let found: {
      id: string;
      shid: string;
      fullName: string;
      phone?: string;
      email?: string;
      facilityId: string;
      facilityName: string;
    } | null = null;
    await withTenantClient(fid || 'SYSTEM', async (c) => {
      const pRes = await c.query<{
        id: string;
        facility_id: string;
        facility_name: string;
        hospital_number: string;
        full_name: string;
        phone: string;
        email: string;
      }>(
        `SELECT id, facility_id, facility_name, hospital_number, full_name, phone, email
         FROM patients
         WHERE ($1 = '' OR UPPER(facility_id) = UPPER($1))
           AND (($2 <> '' AND (UPPER(hospital_number) = UPPER($2) OR UPPER(id) = UPPER($2)))
             OR ($3 <> '' AND LOWER(COALESCE(email,'')) = LOWER($3))
             OR ($4 <> '' AND regexp_replace(COALESCE(phone,''), '\\D', '', 'g') = regexp_replace($4, '\\D', '', 'g')))
         LIMIT 1`,
        [fid, shid || ident, email || ident, phone || ident]
      );
      const r = pRes.rows[0];
      if (r && r.hospital_number) {
        found = {
          id: r.id,
          shid: r.hospital_number,
          fullName: r.full_name,
          phone: r.phone || undefined,
          email: r.email || undefined,
          facilityId: String(r.facility_id || fid || 'IGH-EKT').toUpperCase(),
          facilityName: r.facility_name || findHospitalName(r.facility_id),
        };
      }
    });
    return found;
  } catch {
    return null;
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(req: NextRequest) {
  const careAccountId = (req.nextUrl.searchParams.get('careAccountId') || '').trim();
  const shidParam = (req.nextUrl.searchParams.get('shid') || '').trim();
  const phone = (req.nextUrl.searchParams.get('phone') || '').trim();
  const email = (req.nextUrl.searchParams.get('email') || '').trim().toLowerCase();
  const facilityParam = (req.nextUrl.searchParams.get('facilityId') || '').trim().toUpperCase();

  if (!shidParam && !phone && !email && !careAccountId) {
    return NextResponse.json(
      { ok: false, error: 'Care account ID, SHID, phone, or email is required for Care Portal sync.' },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const acct = findCareAccount({ careAccountId, shid: shidParam, phone, email });
  let shid = shidParam || acct?.shid || '';
  let facilityId = facilityParam || acct?.facilityId || acct?.linkedHospitals[0]?.facilityId || '';
  let hospitalIssued = Boolean(acct?.hospitalIssued || shid);
  const linkedHospitals = acct?.linkedHospitals ? [...acct.linkedHospitals] : [];

  const allBookings = readBookings();
  const labs: any[] = [];
  const prescriptions: any[] = [];
  const vitals: any[] = [];
  const summaries: any[] = [];
  const bills: any[] = [];
  let pgBookings: CarePortalBooking[] = [];

  if (isPostgresConfigured()) {
    try {
      await ensureSchema();
      const targetFac = facilityId || 'IGH-EKT';
      await withTenantClient(targetFac, async (c) => {
        if (facilityId) {
          const bRes = await c.query<{ payload: CarePortalBooking }>(
            `SELECT payload FROM care_bookings WHERE facility_id = $1 AND ($2 <> '' AND UPPER(shid) = UPPER($2) OR $3 <> '' AND regexp_replace(COALESCE(phone,''), '\\D', '', 'g') = regexp_replace($3, '\\D', '', 'g')) ORDER BY created_at DESC LIMIT 50`,
            [facilityId, shid, phone]
          );
          if (bRes.rows.length > 0) {
            pgBookings = bRes.rows.map((r) => r.payload);
          }
        }

        const patRes = await c.query<{
          id: string;
          facility_id: string;
          facility_name: string;
          hospital_number: string;
          full_name: string;
          phone: string;
          primary_diagnosis: string;
          updated_at: Date;
        }>(
          `SELECT id, facility_id, facility_name, hospital_number, full_name, phone, primary_diagnosis, updated_at
           FROM patients
           WHERE ($1 = '' OR UPPER(facility_id) = UPPER($1))
             AND (($2 <> '' AND (UPPER(id) = UPPER($2) OR UPPER(hospital_number) = UPPER($2)))
               OR ($3 <> '' AND regexp_replace(COALESCE(phone,''), '\\D', '', 'g') = regexp_replace($3, '\\D', '', 'g'))
               OR ($4 <> '' AND LOWER(COALESCE(email,'')) = LOWER($4)))
           LIMIT 3`,
          [facilityId, shid, phone, email]
        );
        const patIds = patRes.rows.map((r) => r.id);
        if (patRes.rows[0]?.hospital_number) {
          hospitalIssued = true;
          shid = patRes.rows[0].hospital_number;
          facilityId = facilityId || patRes.rows[0].facility_id;
          if (!linkedHospitals.some((l) => l.shid.toUpperCase() === shid.toUpperCase())) {
            linkedHospitals.push({
              facilityId: patRes.rows[0].facility_id,
              facilityName: patRes.rows[0].facility_name || findHospitalName(patRes.rows[0].facility_id),
              shid,
              linkedAt: new Date().toISOString(),
            });
          }
        }
        for (const p of patRes.rows) {
          if (p.primary_diagnosis) {
            summaries.push({
              id: `SUM-${p.id}`,
              title: p.primary_diagnosis,
              facilityId: p.facility_id,
              updatedAt: p.updated_at ? new Date(p.updated_at).toISOString() : new Date().toISOString(),
            });
          }
        }

        if (patIds.length > 0 && facilityId) {
          const vRes = await c.query<Record<string, unknown>>(
            `SELECT * FROM patient_vitals WHERE facility_id = $1 AND patient_id = ANY($2::text[]) ORDER BY recorded_at DESC LIMIT 8`,
            [facilityId, patIds]
          );
          vitals.push(...vRes.rows);

          const stateRes = await c.query<{ key: string; value: unknown }>(
            `SELECT key, value FROM facility_state WHERE facility_id = $1 AND key = ANY($2::text[])`,
            [
              facilityId,
              [
                'medcore_lab_orders_v1',
                'medcore_os_clinical_orders_v1',
                'medcore_prescriptions_v1',
                'medcore_billing_invoices_v1',
              ],
            ]
          );
          for (const row of stateRes.rows) {
            const list = Array.isArray(row.value) ? (row.value as Record<string, unknown>[]) : [];
            for (const item of list) {
              if (!matchesPatientRecord(item, patIds[0] || shid, phone)) continue;
              if (row.key.includes('prescription')) {
                prescriptions.push(item);
              } else if (row.key.includes('billing') || row.key.includes('invoice')) {
                bills.push(item);
              } else {
                labs.push(item);
              }
            }
          }
        }
      });
    } catch {
      // keep vault fallback
    }
  }

  const bookingSource = pgBookings.length > 0 ? pgBookings : allBookings;
  const patientBookings = bookingSource.filter((b) => {
    if (shid && b.shid && b.shid.toUpperCase() === shid.toUpperCase()) return true;
    if (phone && b.phone && normalizeDigits(b.phone) === normalizeDigits(phone)) return true;
    if (careAccountId && b.shid && b.shid.toUpperCase() === careAccountId.toUpperCase()) return true;
    return false;
  });

  // Only return hospital-issued AKSHIA coverage when a hospital SHID exists
  const coverage =
    hospitalIssued && shid
      ? runPatientTriageBot({
          text: `Check AKSHIA status ${shid}`,
          patient: { shid, akshiaId: shid, phone, lga: facilityId === 'IGH-EKT' ? 'Eket' : 'Uyo' },
        }).akshiaStatus
      : null;

  const checkinPrompt = runPatientTriageBot({
    text: 'ANC and hypertension check-in reminders',
    patient: { shid: shid || undefined, phone, isPregnant: false, chronicConditions: [] },
  }).careReminders;

  return NextResponse.json(
    {
      ok: true,
      careAccountId: acct?.careAccountId || careAccountId || undefined,
      hospitalIssued,
      shid: hospitalIssued && shid ? shid : undefined,
      facilityId: facilityId || undefined,
      linkedHospitals,
      akshiaCoverage: coverage,
      appointments: patientBookings,
      reminders: checkinPrompt || [],
      records: {
        labs: labs.slice(0, 15),
        prescriptions: prescriptions.slice(0, 15),
        vitals: vitals.slice(0, 10),
        summaries: summaries.slice(0, 10),
      },
      bills: bills.slice(0, 15),
      syncedAt: new Date().toISOString(),
    },
    { headers: CORS_HEADERS }
  );
}

export async function POST(req: NextRequest) {
  try {
    const ip = req?.headers && typeof req.headers.get === 'function' ? getClientIp(req.headers) : 'mobile-client';
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      careAccountId?: string;
      identifier?: string;
      code?: string;
      message?: string;
      amountNgn?: number;
      invoiceRef?: string;
      email?: string;
      patientId?: string;
      fullName?: string;
      facilityId?: string;
      facilityName?: string;
      patientName?: string;
      shid?: string;
      phone?: string;
      department?: string;
      preferredSlot?: string;
      bookingRef?: string;
      source?: CarePortalBooking['source'];
    };

    if (body.action === 'request_patient_otp') {
      const identifier = String(body.identifier || body.phone || body.email || body.shid || '').trim();
      if (identifier.length < 3) {
        return NextResponse.json(
          { ok: false, error: 'Phone number, email, or hospital SHID is required.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      const rl = checkRateLimit(`care-otp-send:${ip}:${identifier.toLowerCase()}`, 6, 5 * 60 * 1000);
      if (!rl.allowed) {
        return NextResponse.json(
          { ok: false, error: `Too many code requests. Retry in ${rl.retryAfterSeconds}s.` },
          { status: 429, headers: CORS_HEADERS }
        );
      }
      const key = `CARE::${identifier.toUpperCase()}`;
      const otp = String(crypto.randomInt(100000, 1000000));
      const vault = readOtpVault();
      vault[key] = {
        key,
        identifier,
        otpHash: hashPatientOtp(otp, key),
        expiresAt: Date.now() + 5 * 60 * 1000,
        attempts: 0,
      };
      writeOtpVault(vault);

      let channel: 'webhook' | 'console_fallback' = 'console_fallback';
      const webhookUrl = process.env.SMS_WEBHOOK_URL || process.env.EMAIL_WEBHOOK_URL || '';
      if (webhookUrl) {
        try {
          const wRes = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: identifier, otp, channel: 'patient_care_portal' }),
          });
          if (wRes.ok) channel = 'webhook';
        } catch {
          // keep console fallback
        }
      }

      return NextResponse.json(
        {
          ok: true,
          sent: true,
          channel,
          maskedTarget: maskTarget(identifier),
          expiresInSeconds: 300,
          ...(channel === 'console_fallback' ? { devPreviewCode: otp } : {}),
        },
        { headers: CORS_HEADERS }
      );
    }

    if (body.action === 'verify_patient_otp') {
      const identifier = String(body.identifier || body.phone || body.email || body.shid || '').trim();
      const cleanCode = String(body.code || '').replace(/\D/g, '').trim();

      if (!identifier || cleanCode.length !== 6) {
        return NextResponse.json(
          { ok: false, verified: false, error: 'Identifier and 6-digit verification code are required.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const key = `CARE::${identifier.toUpperCase()}`;
      const vault = readOtpVault();
      const rec = vault[key];
      if (!rec) {
        return NextResponse.json(
          { ok: false, verified: false, error: 'No active verification code found. Request a new code.' },
          { status: 404, headers: CORS_HEADERS }
        );
      }
      if (Date.now() > rec.expiresAt) {
        delete vault[key];
        writeOtpVault(vault);
        return NextResponse.json(
          { ok: false, verified: false, error: 'Verification code expired. Request a new code.' },
          { status: 401, headers: CORS_HEADERS }
        );
      }
      if (rec.attempts >= 5) {
        delete vault[key];
        writeOtpVault(vault);
        return NextResponse.json(
          { ok: false, verified: false, error: 'Too many invalid attempts. Request a new code.' },
          { status: 429, headers: CORS_HEADERS }
        );
      }
      if (hashPatientOtp(cleanCode, key) !== rec.otpHash) {
        rec.attempts += 1;
        vault[key] = rec;
        writeOtpVault(vault);
        return NextResponse.json(
          { ok: false, verified: false, error: 'Invalid verification code.' },
          { status: 401, headers: CORS_HEADERS }
        );
      }

      delete vault[key];
      writeOtpVault(vault);

      // Look up standalone Care account or an already-visited hospital patient — NEVER fabricate a new SHID
      const existingAcct = findCareAccount({ identifier });
      const existingHospitalPat = await lookupExistingHospitalPatient({ identifier });

      const isEmail = identifier.includes('@');
      const isShidInput = /^SHID[-_]/i.test(identifier);
      const isPhoneInput = !isEmail && !isShidInput && normalizeDigits(identifier).length >= 7;

      const careAccountId =
        existingAcct?.careAccountId ||
        existingHospitalPat?.id ||
        `CARE-${crypto.createHash('sha256').update(identifier.toLowerCase()).digest('hex').slice(0, 8).toUpperCase()}`;

      const linkedHospitals = existingAcct?.linkedHospitals ? [...existingAcct.linkedHospitals] : [];
      if (existingHospitalPat) {
        if (!linkedHospitals.some((h) => h.shid.toUpperCase() === existingHospitalPat.shid.toUpperCase())) {
          linkedHospitals.push({
            facilityId: existingHospitalPat.facilityId,
            facilityName: existingHospitalPat.facilityName,
            shid: existingHospitalPat.shid,
            linkedAt: new Date().toISOString(),
          });
        }
      }

      const resolvedShid = existingAcct?.shid || existingHospitalPat?.shid || undefined;
      const hospitalIssued = Boolean(resolvedShid);
      const fullName =
        existingAcct?.fullName ||
        existingHospitalPat?.fullName ||
        (isEmail ? identifier.split('@')[0] : 'MedCore Care Member');

      return NextResponse.json(
        {
          ok: true,
          verified: true,
          patient: {
            careAccountId,
            patientId: careAccountId,
            shid: resolvedShid,
            hospitalIssued,
            fullName,
            phone: existingAcct?.phone || existingHospitalPat?.phone || (isPhoneInput ? identifier : undefined),
            email: existingAcct?.email || existingHospitalPat?.email || (isEmail ? identifier.toLowerCase() : undefined),
            facilityId: existingAcct?.facilityId || existingHospitalPat?.facilityId,
            facilityName: existingAcct?.facilityName || existingHospitalPat?.facilityName,
            linkedHospitals,
          },
        },
        { headers: CORS_HEADERS }
      );
    }

    if (body.action === 'register_patient') {
      const fullName = String(body.fullName || body.patientName || '').trim();
      const phone = String(body.phone || '').trim();
      const email = String(body.email || '').trim().toLowerCase();

      if (fullName.length < 2) {
        return NextResponse.json(
          { ok: false, error: 'Full name (at least 2 characters) is required to sign up.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      if (normalizeDigits(phone).length < 7 && !email.includes('@')) {
        return NextResponse.json(
          { ok: false, error: 'A valid phone number or email address is required to create your personal account.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const registeredAt = new Date().toISOString();
      const existingAcct = findCareAccount({ phone, email });
      const existingHospitalPat = await lookupExistingHospitalPatient({ phone, email });

      const careAccountId =
        existingAcct?.careAccountId ||
        `CARE-${crypto.createHash('sha256').update(`${fullName}:${phone || email}`).digest('hex').slice(0, 8).toUpperCase()}`;

      const linkedHospitals = existingAcct?.linkedHospitals ? [...existingAcct.linkedHospitals] : [];
      if (existingHospitalPat) {
        if (!linkedHospitals.some((h) => h.shid.toUpperCase() === existingHospitalPat.shid.toUpperCase())) {
          linkedHospitals.push({
            facilityId: existingHospitalPat.facilityId,
            facilityName: existingHospitalPat.facilityName,
            shid: existingHospitalPat.shid,
            linkedAt: registeredAt,
          });
        }
      }

      const shid = existingAcct?.shid || existingHospitalPat?.shid || undefined;
      const hospitalIssued = Boolean(shid);

      const account: CareAccountRecord = {
        careAccountId,
        fullName,
        phone: phone || existingAcct?.phone,
        email: email || existingAcct?.email,
        shid,
        hospitalIssued,
        facilityId: existingAcct?.facilityId || existingHospitalPat?.facilityId,
        facilityName: existingAcct?.facilityName || existingHospitalPat?.facilityName,
        linkedHospitals,
        createdAt: existingAcct?.createdAt || registeredAt,
      };
      // Strictly stored in Care Accounts vault — NEVER creates a fake hospital EMR patient record
      saveCareAccount(account);

      return NextResponse.json(
        {
          ok: true,
          registered: true,
          patient: {
            careAccountId: account.careAccountId,
            patientId: account.careAccountId,
            shid: account.shid,
            hospitalIssued: account.hospitalIssued,
            fullName: account.fullName,
            phone: account.phone,
            email: account.email,
            facilityId: account.facilityId,
            facilityName: account.facilityName,
            linkedHospitals: account.linkedHospitals,
            registeredAt,
          },
        },
        { status: 201, headers: CORS_HEADERS }
      );
    }

    if (body.action === 'link_hospital_shid') {
      const shid = String(body.shid || '').trim().toUpperCase();
      const facilityId = String(body.facilityId || '').trim().toUpperCase();
      if (shid.length < 4 || !facilityId) {
        return NextResponse.json(
          { ok: false, error: 'Enter the Hospital ID / SHID issued by the hospital and choose the hospital.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const facilityName = findHospitalName(facilityId, body.facilityName);
      const pgPat = await lookupExistingHospitalPatient({ facilityId, shid });
      const resolvedShid = pgPat?.shid || shid;
      const existingAcct = findCareAccount({
        careAccountId: body.careAccountId,
        phone: body.phone,
        email: body.email,
      });

      const careAccountId =
        existingAcct?.careAccountId ||
        String(body.careAccountId || body.patientId || `CARE-${crypto.createHash('sha256').update(resolvedShid).digest('hex').slice(0, 8).toUpperCase()}`);

      const linkedHospitals = existingAcct?.linkedHospitals ? [...existingAcct.linkedHospitals] : [];
      if (!linkedHospitals.some((h) => h.facilityId.toUpperCase() === facilityId && h.shid.toUpperCase() === resolvedShid)) {
        linkedHospitals.push({
          facilityId,
          facilityName,
          shid: resolvedShid,
          linkedAt: new Date().toISOString(),
        });
      }

      const updated: CareAccountRecord = {
        careAccountId,
        fullName: existingAcct?.fullName || pgPat?.fullName || String(body.patientName || 'Care Member'),
        phone: existingAcct?.phone || body.phone || pgPat?.phone,
        email: existingAcct?.email || body.email || pgPat?.email,
        shid: resolvedShid,
        hospitalIssued: true,
        facilityId,
        facilityName,
        linkedHospitals,
        createdAt: existingAcct?.createdAt || new Date().toISOString(),
      };
      saveCareAccount(updated);

      return NextResponse.json(
        {
          ok: true,
          linked: true,
          shid: resolvedShid,
          facilityId,
          facilityName,
          hospitalIssued: true,
          linkedHospitals,
        },
        { headers: CORS_HEADERS }
      );
    }

    if (body.action === 'patient_triage') {
      const message = String(body.message || '').trim();
      const facilityId = String(body.facilityId || '').trim().toUpperCase();
      if (message.length < 2) {
        return NextResponse.json(
          { ok: false, error: 'Describe your symptoms to run triage.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      const triage = runPatientTriageBot({
        text: message,
        patient: {
          name: body.patientName,
          shid: body.shid,
          akshiaId: body.shid,
          phone: body.phone,
          lga: facilityId === 'IGH-EKT' ? 'Eket' : 'Uyo',
        },
      });
      return NextResponse.json(
        {
          ok: true,
          intent: triage.intent,
          urgency: triage.urgency,
          language: triage.language,
          reply: triage.replyText,
          voiceScript: triage.voiceScript,
          redFlags: triage.redFlags,
          recommendedDepartment: triage.appointmentDraft?.department || 'General Outpatient (GOPD)',
          suggestedQuickReplies: triage.suggestedQuickReplies,
          akshiaStatus: body.shid ? triage.akshiaStatus : undefined,
          careReminders: triage.careReminders,
        },
        { headers: CORS_HEADERS }
      );
    }

    if (body.action === 'init_patient_payment') {
      const amountNgn = Number(body.amountNgn || 0);
      const facilityId = String(body.facilityId || '').trim().toUpperCase();
      if (!Number.isFinite(amountNgn) || amountNgn < 1) {
        return NextResponse.json(
          { ok: false, error: 'Valid positive payment amount (NGN) is required.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      if (!facilityId) {
        return NextResponse.json(
          { ok: false, error: 'Select the hospital you are paying before initializing payment.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      const reference = String(
        body.invoiceRef || `MCR-PAY-${facilityId.slice(-3)}-${Date.now().toString(36).toUpperCase()}`
      ).trim();
      const payerEmail = String(body.email || `${(body.shid || 'patient').toLowerCase()}@medcore.ng`).trim();
      const secretKey = await resolvePaystackSecretKey(req, undefined, facilityId);

      let mode: 'paystack' | 'bank_transfer_mandate' = 'bank_transfer_mandate';
      let authorizationUrl: string | undefined;
      let accessCode: string | undefined;

      if (secretKey) {
        try {
          const { ok, data } = await paystackFetch(
            '/transaction/initialize',
            {
              method: 'POST',
              body: JSON.stringify({
                email: payerEmail,
                amount: Math.round(amountNgn * 100),
                currency: 'NGN',
                reference,
                channels: ['bank_transfer', 'ussd', 'bank'],
                metadata: {
                  facilityId,
                  shid: body.shid,
                  patientName: body.patientName,
                  source: 'care_mobile_app',
                },
              }),
            },
            secretKey
          );
          if (ok && data?.data?.authorization_url) {
            mode = 'paystack';
            authorizationUrl = data.data.authorization_url;
            accessCode = data.data.access_code;
          }
        } catch {
          // fall back cleanly
        }
      }

      try {
        publishFacilitySseEvent({
          facilityId,
          key: 'care_payment_initiated',
          value: { reference, amountNgn, shid: body.shid, mode },
        });
      } catch {
        // ignore SSE failure
      }

      return NextResponse.json(
        {
          ok: true,
          mode,
          reference,
          amountNgn,
          facilityId,
          authorizationUrl,
          accessCode,
          instructions:
            mode === 'paystack'
              ? 'Complete payment via Paystack checkout URL or USSD.'
              : `Pay NGN ${amountNgn.toLocaleString()} via Bank Transfer / AkwaRemit quoting reference ${reference} at ${findHospitalName(facilityId)}.`,
        },
        { status: 201, headers: CORS_HEADERS }
      );
    }

    // Default: Appointment booking routed to a chosen Hospital EMR Reception queue
    const facilityId = String(body.facilityId || '').trim().toUpperCase();
    if (!facilityId) {
      return NextResponse.json(
        { ok: false, error: 'Choose a hospital facility before booking an appointment.' },
        { status: 400, headers: CORS_HEADERS }
      );
    }
    if (!body.patientName && !body.shid && !body.phone) {
      return NextResponse.json(
        { ok: false, error: 'patientName, shid, or phone is required to book an appointment.' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const facilityName = findHospitalName(facilityId, body.facilityName);
    const booking = recordAppointmentFromCarePortal({
      bookingRef: body.bookingRef,
      facilityId,
      facilityName,
      patientName: String(body.patientName || body.shid || 'MedCore Care Member'),
      shid: body.shid,
      phone: body.phone,
      department: String(body.department || 'General Outpatient Department (GOPD)'),
      preferredSlot: String(body.preferredSlot || 'Tomorrow · 09:00 AM'),
      source: body.source || 'care_mobile_app',
    });

    const current = readBookings();
    const next = [booking, ...current.filter((b) => b.bookingRef !== booking.bookingRef)].slice(0, 300);
    writeBookings(next);

    if (isPostgresConfigured()) {
      try {
        await ensureSchema();
        await withTenantClient(facilityId, async (c) => {
          await c.query(
            `INSERT INTO care_bookings (
               id, booking_ref, facility_id, facility_name, patient_name, shid,
               phone, department, preferred_slot, source, status, payload, created_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::timestamptz)
             ON CONFLICT (facility_id, id) DO UPDATE SET
               status = EXCLUDED.status,
               preferred_slot = EXCLUDED.preferred_slot,
               payload = EXCLUDED.payload`,
            [
              booking.id,
              booking.bookingRef,
              facilityId,
              booking.facilityName,
              booking.patientName,
              booking.shid || null,
              booking.phone || null,
              booking.department,
              booking.preferredSlot,
              booking.source,
              booking.status,
              JSON.stringify(booking),
              booking.createdAt,
            ]
          );
        });
      } catch {
        // ignore DB mirror failure
      }
    }

    try {
      publishFacilitySseEvent({
        facilityId,
        key: 'care_portal_booking',
        value: {
          bookingRef: booking.bookingRef,
          department: booking.department,
          preferredSlot: booking.preferredSlot,
          source: booking.source,
        },
      });
    } catch {
      // ignore SSE error
    }

    return NextResponse.json({ ok: true, booking }, { status: 201, headers: CORS_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: (err as Error)?.message || 'Failed to sync Care portal request.' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
