import { NextResponse } from 'next/server';
import { ensureSchema, isPostgresConfigured, withTenantClient } from '../../../../lib/db/postgres';
import { CANONICAL_EMR_HOSPITALS, type CareHospitalEntry } from '../../../../lib/careHospitals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET() {
  const map = new Map<string, CareHospitalEntry>();
  for (const h of CANONICAL_EMR_HOSPITALS) {
    map.set(h.id.toUpperCase(), h);
  }

  if (isPostgresConfigured()) {
    try {
      await ensureSchema();
      await withTenantClient('SYSTEM', async (c) => {
        const res = await c.query<{
          id: string;
          name: string;
          lga: string;
          type: string;
        }>(`SELECT id, name, COALESCE(lga, 'Akwa Ibom') AS lga, COALESCE(type, 'General Hospital') AS type FROM facilities LIMIT 200`);
        for (const r of res.rows) {
          const id = String(r.id || '').trim().toUpperCase();
          if (!id || map.has(id)) continue;
          const cleanName = String(r.name || id).trim();
          map.set(id, {
            id,
            name: cleanName,
            short: cleanName.slice(0, 22),
            location: `${r.lga || 'Akwa Ibom'}, Akwa Ibom`,
            type: r.type || 'Hospital Facility',
            domain: `${id.toLowerCase()}.medcore.ng`,
          });
        }
      });
    } catch {
      /* fallback cleanly to canonical catalog */
    }
  }

  const hospitals = Array.from(map.values());
  return NextResponse.json(
    { ok: true, count: hospitals.length, hospitals },
    { headers: CORS_HEADERS }
  );
}
