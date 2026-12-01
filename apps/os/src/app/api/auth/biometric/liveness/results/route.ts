import { NextRequest, NextResponse } from 'next/server';
import {
  assessFaceQuality,
  buildCollectionExternalId,
  compareFaceWithReference,
  deleteFaceFromCollection,
  getFaceLivenessSessionResult,
  getRekognitionConfig,
  indexFaceInCollection,
  searchFaceInCollection,
  toSafeBiometricError,
} from '../../../../../../lib/aws/rekognitionServer';
import {
  clearBiometricFailures,
  consumeLivenessSession,
  getBiometricLockoutStatus,
  getStoredBiometric,
  loadFacePortraitBuffer,
  recordBiometricFailure,
  saveStoredBiometric,
  storeFacePortrait,
  verifySignedLivenessToken,
} from '../../../../../../lib/biometricVaultServer';
import { checkRateLimit, getClientIp } from '../../../../../../lib/rateLimit';
import { signMfaToken } from '../../../../../../lib/serverSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Evaluate `GetFaceLivenessSessionResults` after live camera streaming finishes,
 * enforcing single-use session consumption, lockout protection, confidence threshold,
 * and enrolling or 1:1 matching the returned reference portrait.
 */
export async function POST(req: NextRequest) {
  const ip = getClientIp(req.headers);
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const sessionId = String(body.sessionId || '').trim();
    const livenessToken = String(body.livenessToken || '').trim();
    const badgeId = String(body.badgeId || '').trim().toUpperCase();
    const facilityId = String(body.facilityId || 'IGH-EKT').trim().toUpperCase();
    const staffName = String(body.staffName || badgeId).trim();
    const rawMode = String(body.mode || 'verify').trim();
    const mode: 'enroll' | 'verify' = rawMode === 'enroll' ? 'enroll' : 'verify';

    if (!badgeId || !sessionId || !livenessToken) {
      return NextResponse.json(
        { ok: false, error: 'badgeId, sessionId, and livenessToken are required.' },
        { status: 400 }
      );
    }

    if (mode === 'verify') {
      const lockout = getBiometricLockoutStatus(facilityId, badgeId);
      if (lockout.locked) {
        const mins = Math.max(1, Math.ceil(lockout.retryAfterSeconds / 60));
        return NextResponse.json(
          {
            ok: false,
            verified: false,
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
    }

    const userRl = checkRateLimit(`liveness-res-user:${facilityId}:${badgeId}`, 10, 15 * 60 * 1000);
    if (!userRl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          verified: false,
          rateLimited: true,
          retryAfterSeconds: userRl.retryAfterSeconds,
          error: `Too many liveness verification attempts. Wait ${userRl.retryAfterSeconds}s or use Email OTP.`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(userRl.retryAfterSeconds) },
        }
      );
    }

    const ipRl = checkRateLimit(`liveness-res-ip:${ip}`, 25, 15 * 60 * 1000);
    if (!ipRl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          verified: false,
          rateLimited: true,
          retryAfterSeconds: ipRl.retryAfterSeconds,
          error: `Too many liveness verification attempts from this network. Wait ${ipRl.retryAfterSeconds}s.`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(ipRl.retryAfterSeconds) },
        }
      );
    }

    const tokenCheck = verifySignedLivenessToken(livenessToken, {
      sessionId,
      badgeId,
      facilityId,
    });
    if (!tokenCheck.ok || (tokenCheck.mode && tokenCheck.mode !== mode)) {
      return NextResponse.json(
        { ok: false, verified: false, error: tokenCheck.error || 'Invalid live liveness session token.' },
        { status: 401 }
      );
    }

    // Enforce single-use SessionId consumption BEFORE calling cloud results API (blocks replay attacks)
    const consumed = consumeLivenessSession(sessionId, { facilityId, badgeId, mode });
    if (!consumed.ok) {
      return NextResponse.json(
        {
          ok: false,
          verified: false,
          replayed: consumed.code === 'already_used',
          error: consumed.error || 'This live verification session is no longer valid. Start a new scan.',
        },
        { status: consumed.code === 'already_used' ? 409 : 401 }
      );
    }

    const cfg = getRekognitionConfig();
    const minConfidence = cfg.livenessMinConfidence;
    let result: Awaited<ReturnType<typeof getFaceLivenessSessionResult>>;
    try {
      result = await getFaceLivenessSessionResult(sessionId);
    } catch (err) {
      return NextResponse.json(
        { ok: false, verified: false, error: toSafeBiometricError(err) },
        { status: 502 }
      );
    }

    if (
      result.status !== 'SUCCEEDED' ||
      result.confidence < minConfidence ||
      !result.referenceBytes ||
      result.referenceBytes.length === 0
    ) {
      if (mode === 'verify') {
        const failure = recordBiometricFailure(facilityId, badgeId);
        if (failure.locked) {
          const mins = Math.max(1, Math.ceil(failure.retryAfterSeconds / 60));
          return NextResponse.json(
            {
              ok: false,
              verified: false,
              locked: true,
              retryAfterSeconds: failure.retryAfterSeconds,
              lockedUntil: failure.lockedUntil,
              livenessConfidence: Math.round(result.confidence * 10) / 10,
              error: `Facial verification locked for ${mins} minutes after repeated failed attempts. Please continue with Email OTP.`,
            },
            {
              status: 423,
              headers: { 'Retry-After': String(failure.retryAfterSeconds) },
            }
          );
        }
        return NextResponse.json(
          {
            ok: false,
            verified: false,
            livenessConfidence: Math.round(result.confidence * 10) / 10,
            remainingAttempts: failure.remainingAttempts,
            feedbackHint: result.feedbackHint,
            error: result.feedbackHint,
          },
          { status: 401 }
        );
      }

      return NextResponse.json(
        {
          ok: false,
          verified: false,
          livenessConfidence: Math.round(result.confidence * 10) / 10,
          feedbackHint: result.feedbackHint,
          error: result.feedbackHint,
        },
        { status: 401 }
      );
    }

    const referenceBuffer = Buffer.from(result.referenceBytes);
    const livenessConfidence = Math.round(result.confidence * 10) / 10;

    if (mode === 'enroll') {
      let qualityScore = 95;
      try {
        const quality = await assessFaceQuality(referenceBuffer);
        if (!quality.ok) {
          return NextResponse.json({ ok: false, error: quality.reason }, { status: 400 });
        }
        qualityScore = quality.qualityScore ?? 95;
      } catch (err) {
        return NextResponse.json(
          { ok: false, error: toSafeBiometricError(err) },
          { status: 502 }
        );
      }

      const enrolledAt = new Date().toISOString();
      const priorVault = await getStoredBiometric(facilityId, badgeId);

      // Prefer vector-only Collection indexing when configured (zero raw photo storage)
      if (cfg.collectionId) {
        if (priorVault?.face?.rekognitionFaceId) {
          await deleteFaceFromCollection(
            priorVault.face.rekognitionFaceId,
            priorVault.face.rekognitionCollectionId || cfg.collectionId
          );
        }
        let indexed: Awaited<ReturnType<typeof indexFaceInCollection>>;
        try {
          indexed = await indexFaceInCollection(referenceBuffer, {
            facilityId,
            badgeId,
            collectionId: cfg.collectionId,
          });
        } catch (err) {
          return NextResponse.json(
            { ok: false, error: toSafeBiometricError(err) },
            { status: 502 }
          );
        }
        if (!indexed.ok || !indexed.faceId) {
          return NextResponse.json(
            { ok: false, error: indexed.reason || 'Could not enroll facial biometric template.' },
            { status: 400 }
          );
        }

        await saveStoredBiometric(facilityId, badgeId, staffName, {
          version: 2,
          face: {
            storageMode: 'rekognition_collection',
            rekognitionFaceId: indexed.faceId,
            rekognitionCollectionId: indexed.collectionId || cfg.collectionId,
            rekognitionExternalId: indexed.externalImageId,
            enrolledAt,
            qualityScore: indexed.qualityScore ?? qualityScore,
            verificationEngine: 'cloud_vision',
          },
        });
        clearBiometricFailures(facilityId, badgeId);

        return NextResponse.json({
          ok: true,
          enrolled: true,
          faceEnrolled: true,
          enrolledAt,
          qualityScore: indexed.qualityScore ?? qualityScore,
          livenessConfidence,
        });
      }

      const descriptor = await storeFacePortrait(facilityId, badgeId, referenceBuffer, {
        enrolledAt,
        qualityScore,
        verificationEngine: 'cloud_vision',
      });

      await saveStoredBiometric(facilityId, badgeId, staffName, {
        version: 2,
        face: descriptor,
      });
      clearBiometricFailures(facilityId, badgeId);

      return NextResponse.json({
        ok: true,
        enrolled: true,
        faceEnrolled: true,
        enrolledAt,
        qualityScore,
        livenessConfidence,
      });
    }

    // mode === 'verify'
    const existing = await getStoredBiometric(facilityId, badgeId);
    if (!existing?.face) {
      return NextResponse.json(
        { ok: false, verified: false, notEnrolled: true, error: 'No facial biometric profile found for this staff member.' },
        { status: 404 }
      );
    }

    let cmp: { matched: boolean; similarity: number };

    if (
      existing.face.storageMode === 'rekognition_collection' &&
      existing.face.rekognitionFaceId
    ) {
      const expectedExternalId =
        existing.face.rekognitionExternalId || buildCollectionExternalId(facilityId, badgeId);
      try {
        cmp = await searchFaceInCollection(referenceBuffer, {
          expectedFaceId: existing.face.rekognitionFaceId,
          expectedExternalId,
          collectionId: existing.face.rekognitionCollectionId || cfg.collectionId,
          threshold: 92,
        });
      } catch (err) {
        return NextResponse.json(
          { ok: false, verified: false, error: toSafeBiometricError(err) },
          { status: 502 }
        );
      }
    } else {
      const enrolledReference = await loadFacePortraitBuffer(existing.face);
      if (!enrolledReference) {
        return NextResponse.json(
          {
            ok: false,
            verified: false,
            error: 'Enrolled reference portrait could not be retrieved. Please re-enroll Face ID in Settings.',
          },
          { status: 409 }
        );
      }

      try {
        cmp = await compareFaceWithReference(referenceBuffer, enrolledReference, 92);
      } catch (err) {
        return NextResponse.json(
          { ok: false, verified: false, error: toSafeBiometricError(err) },
          { status: 502 }
        );
      }
    }

    if (!cmp.matched) {
      const failure = recordBiometricFailure(facilityId, badgeId);
      if (failure.locked) {
        const mins = Math.max(1, Math.ceil(failure.retryAfterSeconds / 60));
        return NextResponse.json(
          {
            ok: false,
            verified: false,
            locked: true,
            retryAfterSeconds: failure.retryAfterSeconds,
            lockedUntil: failure.lockedUntil,
            livenessConfidence,
            error: `Facial verification locked for ${mins} minutes after repeated failed attempts. Please continue with Email OTP.`,
          },
          {
            status: 423,
            headers: { 'Retry-After': String(failure.retryAfterSeconds) },
          }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          verified: false,
          livenessConfidence,
          remainingAttempts: failure.remainingAttempts,
          error:
            'Facial identity did not match the enrolled staff profile. Try again in clear lighting or use Email OTP.',
        },
        { status: 401 }
      );
    }

    clearBiometricFailures(facilityId, badgeId);
    await saveStoredBiometric(facilityId, badgeId, staffName, {
      version: 2,
      face: {
        ...existing.face,
        lastUsedAt: new Date().toISOString(),
      },
    });

    const mfaToken = await signMfaToken(badgeId, facilityId, 'biometric');
    return NextResponse.json({
      ok: true,
      verified: true,
      method: 'face_liveness',
      similarity: Math.round(cmp.similarity * 10) / 10,
      livenessConfidence,
      mfaToken,
    });
  } catch {
    return NextResponse.json(
      { ok: false, verified: false, error: 'Live camera verification encountered an unexpected error.' },
      { status: 500 }
    );
  }
}
