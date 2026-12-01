import { NextRequest, NextResponse } from 'next/server';
import {
  createFaceLivenessSession,
  getRekognitionConfig,
  getTemporaryLivenessCredentials,
  isRekognitionAuthError,
  toSafeBiometricError,
} from '../../../../../../lib/aws/rekognitionServer';
import {
  getBiometricLockoutStatus,
  getStoredBiometric,
  issueSignedLivenessToken,
  registerLivenessSession,
  verifySignedLivenessToken,
} from '../../../../../../lib/biometricVaultServer';
import { checkRateLimit, getClientIp } from '../../../../../../lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Create a live camera anti-spoofing session (`CreateFaceLivenessSession`) when
 * cloud liveness is enabled and STS role credentials can be minted.
 * Returns `{ available: false }` gracefully when running locally or unconfigured.
 */
export async function POST(req: NextRequest) {
  const ip = getClientIp(req.headers);
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const badgeId = String(body.badgeId || '').trim().toUpperCase();
    const facilityId = String(body.facilityId || 'IGH-EKT').trim().toUpperCase();
    const rawMode = String(body.mode || 'verify').trim();
    const mode: 'enroll' | 'verify' = rawMode === 'enroll' ? 'enroll' : 'verify';

    if (!badgeId) {
      return NextResponse.json({ ok: false, error: 'badgeId is required.' }, { status: 400 });
    }

    if (mode === 'verify') {
      const lockout = getBiometricLockoutStatus(facilityId, badgeId);
      if (lockout.locked) {
        const mins = Math.max(1, Math.ceil(lockout.retryAfterSeconds / 60));
        return NextResponse.json(
          {
            ok: false,
            available: false,
            locked: true,
            retryAfterSeconds: lockout.retryAfterSeconds,
            lockedUntil: lockout.lockedUntil,
            error: `Facial verification is temporarily locked after repeated failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'} or continue with Email OTP.`,
          },
          {
            status: 423,
            headers: { 'Retry-After': String(lockout.retryAfterSeconds) },
          }
        );
      }

      const existing = await getStoredBiometric(facilityId, badgeId);
      if (!existing?.face) {
        return NextResponse.json(
          { ok: false, notEnrolled: true, error: 'No facial biometric is enrolled for this staff member.' },
          { status: 404 }
        );
      }
    }

    // Strict two-layer rate limit to prevent session-creation cost amplification:
    // max 5 sessions / 15 min per staff badge + max 20 sessions / 15 min per IP.
    const userRl = checkRateLimit(`liveness-sess-user:${facilityId}:${badgeId}`, 5, 15 * 60 * 1000);
    if (!userRl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          available: false,
          rateLimited: true,
          retryAfterSeconds: userRl.retryAfterSeconds,
          error: `Too many live camera verification sessions for this staff account. Wait ${userRl.retryAfterSeconds}s or use Email OTP.`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(userRl.retryAfterSeconds) },
        }
      );
    }

    const ipRl = checkRateLimit(`liveness-sess-ip:${ip}`, 20, 15 * 60 * 1000);
    if (!ipRl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          available: false,
          rateLimited: true,
          retryAfterSeconds: ipRl.retryAfterSeconds,
          error: `Too many live camera verification sessions from this network. Wait ${ipRl.retryAfterSeconds}s.`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(ipRl.retryAfterSeconds) },
        }
      );
    }

    const cfg = getRekognitionConfig();
    if (!cfg.isConfigured || !cfg.livenessSessionEnabled || !cfg.canMintLivenessCredentials) {
      return NextResponse.json({ ok: true, available: false });
    }

    try {
      const sess = await createFaceLivenessSession();
      if (!sess.sessionId) {
        return NextResponse.json({ ok: true, available: false });
      }
      registerLivenessSession(sess.sessionId, { facilityId, badgeId, mode });
      const livenessToken = issueSignedLivenessToken({
        sessionId: sess.sessionId,
        badgeId,
        facilityId,
        mode,
      });
      return NextResponse.json({
        ok: true,
        available: true,
        sessionId: sess.sessionId,
        region: sess.region,
        livenessToken,
      });
    } catch (err) {
      if (isRekognitionAuthError(err)) {
        return NextResponse.json({ ok: true, available: false });
      }
      return NextResponse.json(
        { ok: false, error: toSafeBiometricError(err) },
        { status: 502 }
      );
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Could not initialize live camera verification session.' },
      { status: 500 }
    );
  }
}

/**
 * Exchange a signed `livenessToken` for short-lived STS credentials scoped solely
 * to starting the live camera anti-spoofing stream (no Cognito pool required).
 */
export async function GET(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const livenessToken = String(req.nextUrl.searchParams.get('livenessToken') || '').trim();
  const parsed = verifySignedLivenessToken(livenessToken);
  if (!parsed.ok || !parsed.badgeId) {
    return NextResponse.json(
      { ok: false, error: parsed.error || 'Invalid or expired live liveness token.' },
      { status: 401 }
    );
  }

  const rl = checkRateLimit(`liveness-creds:${ip}:${parsed.badgeId}`, 20, 15 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        ok: false,
        rateLimited: true,
        retryAfterSeconds: rl.retryAfterSeconds,
        error: `Too many temporary credential requests. Wait ${rl.retryAfterSeconds}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rl.retryAfterSeconds) },
      }
    );
  }

  try {
    const creds = await getTemporaryLivenessCredentials();
    return NextResponse.json(
      { ok: true, ...creds },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: toSafeBiometricError(err) },
      { status: 502 }
    );
  }
}
