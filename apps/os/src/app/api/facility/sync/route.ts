import { NextRequest, NextResponse } from 'next/server';
import {
  isPostgresConfigured,
  ensureSchema,
  withTenantClient,
  projectKeyToRelationalTables,
} from '../../../../lib/db/postgres';
import { publishFacilitySseEvent } from '../../../../lib/sseBroker';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Server-side Cloud & On-Prem Facility State Sync API.
 * Replaces browser localStorage with server-persisted state (Aurora PostgreSQL + Server Vault fallback).
 */

type FacilityStateMap = Record<string, Record<string, { value: unknown; updatedAt: string }>>;

const SERVER_STORE_FILE = path.join(os.tmpdir(), 'medcore-facility-cloud-kv.json');
let memStore: FacilityStateMap | null = null;

const MERGE_ARRAY_KEYS = new Set<string>([
  'medcore_os_fd_accounts_requests_v1',
  'medcore_os_patient_bills_v1',
]);

const TERMINAL_BILL_STATUSES = new Set<string>([
  'paid',
  'waived',
  'hmo',
  'cancelled',
  'cancelled_to_credit',
]);

function recordTimestampMs(rec: Record<string, unknown>): number {
  const candidates = [rec.paidAt, rec.updatedAt, rec.sentAt, rec.createdAt];
  for (const c of candidates) {
    if (typeof c === 'string' && c) {
      const ms = Date.parse(c);
      if (Number.isFinite(ms)) return ms;
    }
  }
  return 0;
}

/**
 * Merge two arrays of billing/accounts records by `id` without losing records
 * created on other workstations. Prefers settled/terminal statuses and newer timestamps.
 */
function mergeRecordArraysById(existing: unknown, incoming: unknown): unknown[] {
  const map = new Map<string, Record<string, unknown>>();
  const upsert = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const raw of arr) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const id = String(rec.id || '').trim();
      if (!id) continue;
      const prev = map.get(id);
      if (!prev) {
        map.set(id, rec);
        continue;
      }
      const prevStatus = String(prev.status || '').toLowerCase();
      const nextStatus = String(rec.status || '').toLowerCase();
      const prevTerminal = TERMINAL_BILL_STATUSES.has(prevStatus);
      const nextTerminal = TERMINAL_BILL_STATUSES.has(nextStatus);
      if (nextTerminal && !prevTerminal) {
        map.set(id, { ...prev, ...rec });
      } else if (prevTerminal && !nextTerminal) {
        // Keep settled status so a stale workstation cannot revert a paid bill back to unpaid
        map.set(id, prev);
      } else if (recordTimestampMs(rec) >= recordTimestampMs(prev)) {
        map.set(id, { ...prev, ...rec });
      }
    }
  };
  upsert(existing);
  upsert(incoming);
  return Array.from(map.values())
    .sort((a, b) => recordTimestampMs(b) - recordTimestampMs(a))
    .slice(0, 2000);
}

function getServerStore(): FacilityStateMap {
  if (memStore) return memStore;
  try {
    if (fs.existsSync(SERVER_STORE_FILE)) {
      const raw = fs.readFileSync(SERVER_STORE_FILE, 'utf8');
      memStore = JSON.parse(raw) as FacilityStateMap;
      return memStore;
    }
  } catch {
    /* ignore */
  }
  memStore = {};
  return memStore;
}

function flushServerStore(store: FacilityStateMap): void {
  memStore = store;
  try {
    fs.writeFileSync(SERVER_STORE_FILE, JSON.stringify(store), 'utf8');
  } catch {
    /* ignore read-only fs */
  }
}

export async function GET(req: NextRequest) {
  const facilityId = (req.nextUrl.searchParams.get('facilityId') || 'DEFAULT').trim();
  const singleKey = (req.nextUrl.searchParams.get('key') || '').trim();

  const data: Record<string, unknown> = {};
  let latestUpdatedAt: string | null = null;

  // 1) Read from server vault fallback first
  const store = getServerStore();
  const facBag = store[facilityId] || {};
  if (singleKey) {
    if (facBag[singleKey]) {
      data[singleKey] = facBag[singleKey].value;
      latestUpdatedAt = facBag[singleKey].updatedAt;
    }
  } else {
    for (const [k, entry] of Object.entries(facBag)) {
      data[k] = entry.value;
      if (!latestUpdatedAt || entry.updatedAt > latestUpdatedAt) {
        latestUpdatedAt = entry.updatedAt;
      }
    }
  }

  // 2) Overlay from Aurora PostgreSQL if configured (with RLS tenant context)
  if (isPostgresConfigured()) {
    try {
      await ensureSchema();
      await withTenantClient(facilityId, async (c) => {
        if (singleKey) {
          const res = await c.query<{ key: string; value: unknown; updated_at: Date }>(
            `SELECT key, value, updated_at FROM facility_kv WHERE facility_id = $1 AND key = $2`,
            [facilityId, singleKey]
          );
          for (const row of res.rows) {
            data[row.key] = MERGE_ARRAY_KEYS.has(row.key)
              ? mergeRecordArraysById(data[row.key], row.value)
              : row.value;
            const iso = row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString();
            latestUpdatedAt = iso;
          }
        } else {
          const res = await c.query<{ key: string; value: unknown; updated_at: Date }>(
            `SELECT key, value, updated_at FROM facility_kv WHERE facility_id = $1`,
            [facilityId]
          );
          for (const row of res.rows) {
            data[row.key] = MERGE_ARRAY_KEYS.has(row.key)
              ? mergeRecordArraysById(data[row.key], row.value)
              : row.value;
            const iso = row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString();
            if (!latestUpdatedAt || iso > latestUpdatedAt) {
              latestUpdatedAt = iso;
            }
          }
        }

        // Recover / merge from relational tables so pending bills & Front Desk requests
        // survive even if a stale workstation ever overwrote facility_kv.
        if (!singleKey || singleKey === 'medcore_os_fd_accounts_requests_v1') {
          try {
            const arRes = await c.query<{
              id: string;
              facility_id: string;
              patient_id: string;
              hospital_number: string;
              patient_name: string;
              amount_ngn: string | number;
              purpose: string;
              status: string;
              invoice_number: string;
              paid_reference: string;
              paid_via: string;
              payload: Record<string, unknown> | null;
              sent_at: Date | null;
              updated_at: Date | null;
            }>(
              `SELECT id, facility_id, patient_id, hospital_number, patient_name, amount_ngn,
                      purpose, status, invoice_number, paid_reference, paid_via, payload, sent_at, updated_at
               FROM accounts_requests
               WHERE facility_id = $1
               ORDER BY sent_at DESC
               LIMIT 500`,
              [facilityId]
            );
            if (arRes.rows.length > 0) {
              const relReqs = arRes.rows.map((r) => ({
                ...(r.payload && typeof r.payload === 'object' ? r.payload : {}),
                id: r.id,
                facilityId: r.facility_id || facilityId,
                patientId: r.patient_id || (r.payload?.patientId as string) || '',
                hospitalNumber: r.hospital_number || (r.payload?.hospitalNumber as string) || '',
                patientName: r.patient_name || (r.payload?.patientName as string) || '',
                amountNgn: Number(r.amount_ngn ?? r.payload?.amountNgn ?? 0),
                purpose: r.purpose || (r.payload?.purpose as string) || '',
                status: r.status || (r.payload?.status as string) || 'awaiting_payment',
                invoiceNumber: r.invoice_number || (r.payload?.invoiceNumber as string) || '',
                paidReference: r.paid_reference || (r.payload?.paidReference as string) || undefined,
                paidVia: r.paid_via || (r.payload?.paidVia as string) || undefined,
                sentAt:
                  (r.payload?.sentAt as string) ||
                  (r.sent_at ? new Date(r.sent_at).toISOString() : new Date().toISOString()),
              }));
              data['medcore_os_fd_accounts_requests_v1'] = mergeRecordArraysById(
                data['medcore_os_fd_accounts_requests_v1'],
                relReqs
              );
            }
          } catch {
            /* relational recovery optional */
          }
        }

        if (!singleKey || singleKey === 'medcore_os_patient_bills_v1') {
          try {
            const billRes = await c.query<{
              id: string;
              facility_id: string;
              patient_id: string;
              hospital_number: string;
              patient_name: string;
              source: string;
              description: string;
              amount_ngn: string | number;
              status: string;
              order_id: string;
              paid_via: string;
              payment_ref: string;
              payload: Record<string, unknown> | null;
              created_at: Date | null;
              updated_at: Date | null;
            }>(
              `SELECT id, facility_id, patient_id, hospital_number, patient_name, source,
                      description, amount_ngn, status, order_id, paid_via, payment_ref, payload, created_at, updated_at
               FROM invoices_receipts
               WHERE facility_id = $1
               ORDER BY created_at DESC
               LIMIT 500`,
              [facilityId]
            );
            if (billRes.rows.length > 0) {
              const relBills = billRes.rows.map((b) => ({
                ...(b.payload && typeof b.payload === 'object' ? b.payload : {}),
                id: b.id,
                facilityId: b.facility_id || facilityId,
                patientId: b.patient_id || (b.payload?.patientId as string) || '',
                hospitalNumber: b.hospital_number || (b.payload?.hospitalNumber as string) || '',
                patientName: b.patient_name || (b.payload?.patientName as string) || '',
                source: b.source || (b.payload?.source as string) || 'billing',
                description: b.description || (b.payload?.description as string) || '',
                amountNgn: Number(b.amount_ngn ?? b.payload?.amountNgn ?? 0),
                status: b.status || (b.payload?.status as string) || 'unpaid',
                orderId: b.order_id || (b.payload?.orderId as string) || undefined,
                paidVia: b.paid_via || (b.payload?.paidVia as string) || undefined,
                paymentRef: b.payment_ref || (b.payload?.paymentRef as string) || undefined,
                createdAt:
                  (b.payload?.createdAt as string) ||
                  (b.created_at ? new Date(b.created_at).toISOString() : new Date().toISOString()),
                updatedAt:
                  (b.payload?.updatedAt as string) ||
                  (b.updated_at ? new Date(b.updated_at).toISOString() : new Date().toISOString()),
              }));
              data['medcore_os_patient_bills_v1'] = mergeRecordArraysById(
                data['medcore_os_patient_bills_v1'],
                relBills
              );
            }
          } catch {
            /* relational recovery optional */
          }
        }
      });
    } catch (e) {
      console.warn('[api/facility/sync GET] Postgres fallback to server vault:', (e as Error).message);
    }
  }

  return NextResponse.json({
    ok: true,
    facilityId,
    data,
    updatedAt: latestUpdatedAt || new Date().toISOString(),
  });
}

export async function PUT(req: NextRequest) {
  let body: {
    facilityId?: string;
    data?: Record<string, unknown>;
    key?: string;
    value?: unknown;
  } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const facilityId = String(body.facilityId || req.nextUrl.searchParams.get('facilityId') || 'DEFAULT').trim();
  const entries: Record<string, unknown> = { ...(body.data || {}) };
  if (body.key) {
    entries[String(body.key)] = body.value;
  }

  const keys = Object.keys(entries);
  if (keys.length === 0) {
    return NextResponse.json({ ok: true, facilityId, updated: 0 });
  }

  const nowIso = new Date().toISOString();

  // 1) Persist in server vault (merging billing/accounts arrays by id to prevent workstation clobbering)
  const store = getServerStore();
  if (!store[facilityId]) store[facilityId] = {};
  const mergedEntries: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entries)) {
    if (v === undefined) continue;
    const finalVal =
      MERGE_ARRAY_KEYS.has(k) && Array.isArray(v)
        ? mergeRecordArraysById(store[facilityId][k]?.value, v)
        : v;
    mergedEntries[k] = finalVal;
    store[facilityId][k] = { value: finalVal, updatedAt: nowIso };
  }
  flushServerStore(store);

  // 2) Persist in Aurora PostgreSQL (facility_kv + relational tables with RLS) if configured
  if (isPostgresConfigured()) {
    try {
      await ensureSchema();
      await withTenantClient(facilityId, async (c) => {
        for (const [k, v] of Object.entries(mergedEntries)) {
          if (v === undefined) continue;
          let valueToStore = v;
          if (MERGE_ARRAY_KEYS.has(k) && Array.isArray(v)) {
            try {
              const existingRow = await c.query<{ value: unknown }>(
                `SELECT value FROM facility_kv WHERE facility_id = $1 AND key = $2`,
                [facilityId, k]
              );
              if (existingRow.rows[0]?.value) {
                valueToStore = mergeRecordArraysById(existingRow.rows[0].value, v);
                mergedEntries[k] = valueToStore;
                store[facilityId][k] = { value: valueToStore, updatedAt: nowIso };
              }
            } catch {
              /* fall back to incoming merged value */
            }
          }
          await c.query(
            `INSERT INTO facility_kv (facility_id, key, value, updated_at)
             VALUES ($1, $2, $3::jsonb, NOW())
             ON CONFLICT (facility_id, key)
             DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
            [facilityId, k, JSON.stringify(valueToStore)]
          );
          await c.query('SAVEPOINT rel_proj');
          try {
            await projectKeyToRelationalTables(c, facilityId, k, valueToStore);
            await c.query('RELEASE SAVEPOINT rel_proj');
          } catch (projErr) {
            await c.query('ROLLBACK TO SAVEPOINT rel_proj').catch(() => {});
            console.warn('[api/facility/sync] relational projection warning:', (projErr as Error).message);
          }
        }
      });
      flushServerStore(store);
    } catch (e) {
      console.warn('[api/facility/sync PUT] Postgres write warning:', (e as Error).message);
    }
  }

  // 3) Broadcast real-time SSE push to all connected facility workstations
  for (const [k, v] of Object.entries(mergedEntries)) {
    if (v === undefined) continue;
    publishFacilitySseEvent({
      facilityId,
      key: k,
      value: v,
      updatedAt: nowIso,
    });
  }

  return NextResponse.json({
    ok: true,
    facilityId,
    updated: keys.length,
    updatedAt: nowIso,
  });
}

export async function POST(req: NextRequest) {
  return PUT(req);
}

export async function DELETE(req: NextRequest) {
  const facilityId = (req.nextUrl.searchParams.get('facilityId') || 'DEFAULT').trim();
  const key = (req.nextUrl.searchParams.get('key') || '').trim();
  if (!key) {
    return NextResponse.json({ ok: false, error: 'key required' }, { status: 400 });
  }

  const store = getServerStore();
  if (store[facilityId] && key in store[facilityId]) {
    delete store[facilityId][key];
    flushServerStore(store);
  }

  if (isPostgresConfigured()) {
    try {
      await ensureSchema();
      await withTenantClient(facilityId, async (c) => {
        await c.query(`DELETE FROM facility_kv WHERE facility_id = $1 AND key = $2`, [facilityId, key]);
      });
    } catch {
      /* ignore */
    }
  }

  return NextResponse.json({ ok: true, facilityId, deleted: key });
}
