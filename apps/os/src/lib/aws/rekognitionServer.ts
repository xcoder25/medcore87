import {
  CompareFacesCommand,
  CreateFaceLivenessSessionCommand,
  DeleteFacesCommand,
  DetectFacesCommand,
  GetFaceLivenessSessionResultsCommand,
  IndexFacesCommand,
  RekognitionClient,
  SearchFacesByImageCommand,
  type FaceDetail,
} from '@aws-sdk/client-rekognition';
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts';
import { awsCredentialsProvider } from '@vercel/functions/oidc';

/**
 * Server-side Amazon Rekognition client & facial biometric verification helpers.
 * Supports Vercel OIDC federation and standard IAM access keys.
 * All public error messages remain strictly vendor-neutral.
 */

function clean(v: string | undefined | null): string {
  let val = String(v || '').trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export interface RekognitionConfig {
  region: string;
  roleArn?: string;
  livenessRoleArn?: string;
  accessKeyId: string;
  secretAccessKey: string;
  livenessSessionEnabled: boolean;
  livenessMinConfidence: number;
  auditImagesLimit: number;
  collectionId?: string;
  canMintLivenessCredentials: boolean;
  isConfigured: boolean;
  authMethod: 'oidc_role' | 'iam_keys' | 'none';
}

export function getRekognitionConfig(): RekognitionConfig {
  const rawRegion =
    clean(process.env.MEDCORE_REKOGNITION_AWS_REGION) ||
    clean(process.env.MEDCORE_REKOGNITION_REGION) ||
    clean(process.env.REKOGNITION_REGION) ||
    clean(process.env.MEDCORE_S3_AWS_REGION) ||
    clean(process.env.MEDCORE_S3_REGION) ||
    clean(process.env.AWS_REGION) ||
    clean(process.env.AWS_DEFAULT_REGION) ||
    'eu-west-1';

  // Amazon Rekognition is not available in some regions such as eu-north-1
  const region = rawRegion === 'eu-north-1' ? 'eu-west-1' : rawRegion;

  const roleArn =
    clean(process.env.MEDCORE_REKOGNITION_AWS_ROLE_ARN) ||
    clean(process.env.MEDCORE_REKOGNITION_ROLE_ARN) ||
    clean(process.env.REKOGNITION_AWS_ROLE_ARN) ||
    clean(process.env.AWS_ROLE_ARN) ||
    clean(process.env.MEDCORE_S3_AWS_ROLE_ARN) ||
    clean(process.env.MEDCORE_S3_ROLE_ARN) ||
    clean(process.env.MEDCORE_AWS_ROLE_ARN);

  const livenessRoleArn =
    clean(process.env.MEDCORE_REKOGNITION_LIVENESS_ROLE_ARN) ||
    clean(process.env.AWS_LIVENESS_IAM_ROLE_ARN) ||
    roleArn;

  const accessKeyId =
    clean(process.env.MEDCORE_REKOGNITION_AWS_ACCESS_KEY_ID) ||
    clean(process.env.MEDCORE_REKOGNITION_ACCESS_KEY_ID) ||
    clean(process.env.MEDCORE_S3_AWS_ACCESS_KEY_ID) ||
    clean(process.env.MEDCORE_S3_ACCESS_KEY_ID) ||
    clean(process.env.AWS_ACCESS_KEY_ID) ||
    clean(process.env.MEDCORE_AWS_ACCESS_KEY_ID);

  const secretAccessKey =
    clean(process.env.MEDCORE_REKOGNITION_AWS_SECRET_ACCESS_KEY) ||
    clean(process.env.MEDCORE_REKOGNITION_SECRET_ACCESS_KEY) ||
    clean(process.env.MEDCORE_S3_AWS_SECRET_ACCESS_KEY) ||
    clean(process.env.MEDCORE_S3_SECRET_ACCESS_KEY) ||
    clean(process.env.AWS_SECRET_ACCESS_KEY) ||
    clean(process.env.MEDCORE_AWS_SECRET_ACCESS_KEY);

  const livenessSessionEnabled =
    clean(process.env.MEDCORE_REKOGNITION_LIVENESS_ENABLED).toLowerCase() === 'true';

  const rawMinConf = Number(clean(process.env.MEDCORE_REKOGNITION_LIVENESS_MIN_CONFIDENCE));
  const livenessMinConfidence =
    Number.isFinite(rawMinConf) && rawMinConf > 0
      ? Math.max(50, Math.min(99, rawMinConf))
      : 85;

  const rawAuditLimit = clean(process.env.MEDCORE_REKOGNITION_AUDIT_IMAGES_LIMIT);
  const parsedAuditLimit = rawAuditLimit === '' ? 0 : Number(rawAuditLimit);
  const auditImagesLimit = Number.isFinite(parsedAuditLimit)
    ? Math.max(0, Math.min(4, Math.floor(parsedAuditLimit)))
    : 0;

  const collectionId =
    clean(process.env.MEDCORE_REKOGNITION_COLLECTION_ID) ||
    clean(process.env.REKOGNITION_COLLECTION_ID) ||
    undefined;

  const hasOidc = Boolean(roleArn);
  const hasKeys = Boolean(accessKeyId && secretAccessKey);
  const authMethod = hasOidc ? 'oidc_role' : hasKeys ? 'iam_keys' : 'none';
  const isConfigured = hasOidc || hasKeys;
  const canMintLivenessCredentials = Boolean(
    isConfigured && (authMethod === 'oidc_role' || livenessRoleArn)
  );

  return {
    region,
    roleArn: roleArn || undefined,
    livenessRoleArn: livenessRoleArn || undefined,
    accessKeyId,
    secretAccessKey,
    livenessSessionEnabled,
    livenessMinConfidence,
    auditImagesLimit,
    collectionId,
    canMintLivenessCredentials,
    isConfigured,
    authMethod,
  };
}

export function isRekognitionConfigured(): boolean {
  return getRekognitionConfig().isConfigured;
}

/**
 * Tier-3 pixel-vector fallback is permitted only in non-production environments
 * unless explicitly opted in via MEDCORE_ALLOW_STANDARD_BIOMETRIC_FALLBACK=true.
 */
export function isStandardBiometricFallbackAllowed(): boolean {
  if (clean(process.env.MEDCORE_ALLOW_STANDARD_BIOMETRIC_FALLBACK).toLowerCase() === 'true') {
    return true;
  }
  return process.env.NODE_ENV !== 'production';
}

let cachedClient: { key: string; client: RekognitionClient } | null = null;

export function resetRekognitionClient(): void {
  cachedClient = null;
}

export function getRekognitionClient(): RekognitionClient {
  const cfg = getRekognitionConfig();
  const cacheKey = `${cfg.authMethod}:${cfg.region}:${cfg.roleArn || cfg.accessKeyId || 'none'}`;
  if (cachedClient && cachedClient.key === cacheKey) {
    return cachedClient.client;
  }

  let client: RekognitionClient;
  if (cfg.authMethod === 'oidc_role' && cfg.roleArn) {
    client = new RekognitionClient({
      region: cfg.region,
      credentials: awsCredentialsProvider({
        roleArn: cfg.roleArn,
        clientConfig: { region: cfg.region },
      }),
    });
  } else if (cfg.authMethod === 'iam_keys') {
    client = new RekognitionClient({
      region: cfg.region,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  } else {
    client = new RekognitionClient({ region: cfg.region });
  }

  cachedClient = { key: cacheKey, client };
  return client;
}

export type FaceLivenessPrompt = 'smile' | 'turn_left' | 'turn_right';

export const FACE_LIVENESS_PROMPTS: Record<FaceLivenessPrompt, string> = {
  smile: 'Smile clearly toward the camera',
  turn_left: 'Turn your head slightly to the left',
  turn_right: 'Turn your head slightly to the right',
};

export interface FaceQualityEvaluation {
  ok: boolean;
  reason?: string;
  qualityScore?: number;
  face?: FaceDetail;
}

/**
 * Evaluate a single DetectFaces result list for biometric enrollment or neutral frame matching.
 */
export function evaluateFaceQuality(faceDetails: FaceDetail[] | undefined): FaceQualityEvaluation {
  const faces = Array.isArray(faceDetails) ? faceDetails : [];
  if (faces.length === 0) {
    return {
      ok: false,
      reason: 'No face detected. Center your face inside the oval guide in good lighting and try again.',
    };
  }
  if (faces.length > 1) {
    return {
      ok: false,
      reason: 'Multiple faces detected. Ensure only one person is visible in the camera frame.',
    };
  }

  const face = faces[0];
  const confidence = Number(face.Confidence ?? 0);
  if (confidence < 95) {
    return {
      ok: false,
      reason: 'Face could not be detected clearly enough. Move closer to the camera in brighter lighting.',
    };
  }

  if (face.EyesOpen?.Value === false && Number(face.EyesOpen?.Confidence ?? 0) >= 80) {
    return {
      ok: false,
      reason: 'Please keep both eyes open while capturing your facial biometric.',
    };
  }

  if (face.Sunglasses?.Value === true && Number(face.Sunglasses?.Confidence ?? 0) >= 80) {
    return {
      ok: false,
      reason: 'Please remove sunglasses or tinted eyewear before capturing your facial biometric.',
    };
  }

  const yaw = Math.abs(Number(face.Pose?.Yaw ?? 0));
  const pitch = Math.abs(Number(face.Pose?.Pitch ?? 0));
  const roll = Math.abs(Number(face.Pose?.Roll ?? 0));
  if (yaw > 25 || pitch > 22 || roll > 25) {
    return {
      ok: false,
      reason: 'Please look directly toward the camera with your head level.',
    };
  }

  const brightness = Number(face.Quality?.Brightness ?? 50);
  const sharpness = Number(face.Quality?.Sharpness ?? 50);
  if (brightness < 20) {
    return {
      ok: false,
      reason: 'Lighting is too dim for biometric capture. Move to a brighter area and try again.',
    };
  }
  if (sharpness < 15) {
    return {
      ok: false,
      reason: 'Camera frame is slightly blurry. Hold steady for a moment and retry.',
    };
  }

  const qualityScore = Math.round(
    Math.min(100, (confidence * 0.4 + Math.min(100, brightness) * 0.3 + Math.min(100, sharpness) * 0.3))
  );
  return { ok: true, qualityScore, face };
}

export interface ActiveLivenessEvaluation {
  ok: boolean;
  reason?: string;
  yawDelta?: number;
}

/**
 * Verify that the challenge frame reflects a genuine live facial/pose change relative to the neutral frame.
 */
export function evaluateActiveLiveness(
  neutralFace: FaceDetail,
  challengeFace: FaceDetail,
  prompt: FaceLivenessPrompt
): ActiveLivenessEvaluation {
  const neutralYaw = Number(neutralFace.Pose?.Yaw ?? 0);
  const challengeYaw = Number(challengeFace.Pose?.Yaw ?? 0);
  const yawDelta = Math.abs(challengeYaw - neutralYaw);

  if (prompt === 'smile') {
    const challengeSmiling = Boolean(challengeFace.Smile?.Value);
    const challengeSmileConf = Number(challengeFace.Smile?.Confidence ?? 0);
    const neutralSmileConf = neutralFace.Smile?.Value ? Number(neutralFace.Smile?.Confidence ?? 0) : 0;
    if (challengeSmiling && (challengeSmileConf >= 65 || challengeSmileConf - neutralSmileConf >= 20)) {
      return { ok: true, yawDelta };
    }
    return {
      ok: false,
      reason: 'Liveness check did not detect a clear smile on the second capture. Please smile clearly and retry.',
      yawDelta,
    };
  }

  // Absolute yaw delta accommodates both mirrored selfie previews and raw camera streams cleanly
  // while reliably blocking static photos held up to the camera.
  if (yawDelta >= 10) {
    return { ok: true, yawDelta };
  }
  return {
    ok: false,
    reason:
      prompt === 'turn_left'
        ? 'Please turn your head noticeably to the left during the second capture so liveness can be confirmed.'
        : 'Please turn your head noticeably to the right during the second capture so liveness can be confirmed.',
    yawDelta,
  };
}

export interface FaceProbeResult {
  ok: boolean;
  faceDetected: boolean;
  readyForNeutral: boolean;
  livenessMatched: boolean;
  guidance: string;
  qualityScore?: number;
  pose?: { yaw: number; pitch: number; roll: number };
  smiling?: boolean;
  smileConfidence?: number;
  engine: 'cloud_vision' | 'standard';
}

export interface FaceProbeOptions {
  stage?: 'enroll' | 'neutral' | 'liveness';
  prompt?: FaceLivenessPrompt;
  neutralPoseYaw?: number;
  neutralSmileConfidence?: number;
}

/**
 * Evaluate a single DetectFaces frame during hands-free auto-scanning to provide
 * live positioning guidance and trigger automatic step transitions cleanly.
 */
export function evaluateFaceProbe(
  faceDetails: FaceDetail[] | undefined,
  opts: FaceProbeOptions = {}
): FaceProbeResult {
  const stage = opts.stage || 'neutral';
  const faces = Array.isArray(faceDetails) ? faceDetails : [];

  if (faces.length === 0) {
    return {
      ok: true,
      faceDetected: false,
      readyForNeutral: false,
      livenessMatched: false,
      guidance: 'Position your face inside the oval guide.',
      engine: 'cloud_vision',
    };
  }

  if (faces.length > 1) {
    return {
      ok: true,
      faceDetected: true,
      readyForNeutral: false,
      livenessMatched: false,
      guidance: 'Multiple faces detected. Only one person should be in view.',
      engine: 'cloud_vision',
    };
  }

  const face = faces[0];
  const yaw = Number(face.Pose?.Yaw ?? 0);
  const pitch = Number(face.Pose?.Pitch ?? 0);
  const roll = Number(face.Pose?.Roll ?? 0);
  const smiling = Boolean(face.Smile?.Value);
  const smileConfidence = Number(face.Smile?.Confidence ?? 0);
  const boxWidth = Number(face.BoundingBox?.Width ?? 0);

  if (boxWidth > 0 && boxWidth < 0.14) {
    return {
      ok: true,
      faceDetected: true,
      readyForNeutral: false,
      livenessMatched: false,
      guidance: 'Move slightly closer to the camera.',
      pose: { yaw, pitch, roll },
      smiling,
      smileConfidence,
      engine: 'cloud_vision',
    };
  }

  if (boxWidth > 0 && boxWidth > 0.85) {
    return {
      ok: true,
      faceDetected: true,
      readyForNeutral: false,
      livenessMatched: false,
      guidance: 'Move slightly back so your full face fits inside the oval.',
      pose: { yaw, pitch, roll },
      smiling,
      smileConfidence,
      engine: 'cloud_vision',
    };
  }

  if (stage === 'enroll' || stage === 'neutral') {
    const quality = evaluateFaceQuality(faces);
    if (!quality.ok) {
      return {
        ok: true,
        faceDetected: true,
        readyForNeutral: false,
        livenessMatched: false,
        guidance: quality.reason || 'Center your face and look straight ahead.',
        pose: { yaw, pitch, roll },
        smiling,
        smileConfidence,
        engine: 'cloud_vision',
      };
    }

    return {
      ok: true,
      faceDetected: true,
      readyForNeutral: true,
      livenessMatched: false,
      guidance:
        stage === 'enroll'
          ? 'Face aligned — enrolling automatically…'
          : 'Front view aligned — capturing automatically…',
      qualityScore: quality.qualityScore,
      pose: { yaw, pitch, roll },
      smiling,
      smileConfidence,
      engine: 'cloud_vision',
    };
  }

  // stage === 'liveness'
  if (Number(face.Confidence ?? 0) < 90) {
    return {
      ok: true,
      faceDetected: true,
      readyForNeutral: true,
      livenessMatched: false,
      guidance: 'Keep your face well lit inside the oval.',
      pose: { yaw, pitch, roll },
      smiling,
      smileConfidence,
      engine: 'cloud_vision',
    };
  }

  const prompt = opts.prompt || 'smile';
  const neutralSmileConf = Number(opts.neutralSmileConfidence ?? 0);
  const neutralFace: FaceDetail = {
    Pose: { Yaw: Number(opts.neutralPoseYaw ?? 0) },
    Smile: {
      Value: neutralSmileConf >= 65,
      Confidence: neutralSmileConf,
    },
  };
  const liveness = evaluateActiveLiveness(neutralFace, face, prompt);
  if (liveness.ok) {
    return {
      ok: true,
      faceDetected: true,
      readyForNeutral: true,
      livenessMatched: true,
      guidance: 'Liveness confirmed — verifying identity…',
      pose: { yaw, pitch, roll },
      smiling,
      smileConfidence,
      engine: 'cloud_vision',
    };
  }

  return {
    ok: true,
    faceDetected: true,
    readyForNeutral: true,
    livenessMatched: false,
    guidance: FACE_LIVENESS_PROMPTS[prompt],
    pose: { yaw, pitch, roll },
    smiling,
    smileConfidence,
    engine: 'cloud_vision',
  };
}

export async function probeFaceFrame(
  imageBuffer: Buffer,
  opts: FaceProbeOptions = {}
): Promise<FaceProbeResult> {
  const client = getRekognitionClient();
  const res = await client.send(
    new DetectFacesCommand({
      Image: { Bytes: imageBuffer },
      Attributes: ['ALL'],
    })
  );
  return evaluateFaceProbe(res.FaceDetails, opts);
}

export async function assessFaceQuality(imageBuffer: Buffer): Promise<FaceQualityEvaluation> {
  const client = getRekognitionClient();
  const res = await client.send(
    new DetectFacesCommand({
      Image: { Bytes: imageBuffer },
      Attributes: ['ALL'],
    })
  );
  return evaluateFaceQuality(res.FaceDetails);
}

export async function verifyActiveLiveness(
  neutralBuffer: Buffer,
  challengeBuffer: Buffer,
  prompt: FaceLivenessPrompt
): Promise<{ ok: boolean; similarity?: number; reason?: string }> {
  if (Buffer.compare(neutralBuffer, challengeBuffer) === 0) {
    return {
      ok: false,
      reason: 'Liveness requires two distinct frames. Complete the requested camera movement and try again.',
    };
  }

  const client = getRekognitionClient();
  const [neutralRes, challengeRes, pairCompareRes] = await Promise.all([
    client.send(new DetectFacesCommand({ Image: { Bytes: neutralBuffer }, Attributes: ['ALL'] })),
    client.send(new DetectFacesCommand({ Image: { Bytes: challengeBuffer }, Attributes: ['ALL'] })),
    client.send(
      new CompareFacesCommand({
        SourceImage: { Bytes: neutralBuffer },
        TargetImage: { Bytes: challengeBuffer },
        SimilarityThreshold: 88,
        QualityFilter: 'AUTO',
      })
    ),
  ]);

  const neutralQuality = evaluateFaceQuality(neutralRes.FaceDetails);
  if (!neutralQuality.ok || !neutralQuality.face) {
    return { ok: false, reason: neutralQuality.reason || 'Neutral camera frame did not pass quality checks.' };
  }

  const challengeFaces = Array.isArray(challengeRes.FaceDetails) ? challengeRes.FaceDetails : [];
  if (challengeFaces.length === 0) {
    return { ok: false, reason: 'No face was visible during the liveness step. Keep your face centered.' };
  }
  if (challengeFaces.length > 1) {
    return { ok: false, reason: 'Multiple faces appeared during the liveness check. Ensure only you are in view.' };
  }

  const challengeFace = challengeFaces[0];
  if (Number(challengeFace.Confidence ?? 0) < 90) {
    return { ok: false, reason: 'Liveness frame was unclear. Keep your face well lit and retry.' };
  }

  const pairMatches = Array.isArray(pairCompareRes.FaceMatches) ? pairCompareRes.FaceMatches : [];
  const pairSimilarity = pairMatches.reduce((max, m) => Math.max(max, Number(m.Similarity ?? 0)), 0);
  if (pairSimilarity < 88) {
    return {
      ok: false,
      reason: 'The same person must remain in front of the camera for both captures.',
    };
  }

  const livenessCheck = evaluateActiveLiveness(neutralQuality.face, challengeFace, prompt);
  if (!livenessCheck.ok) {
    return { ok: false, reason: livenessCheck.reason };
  }

  return { ok: true, similarity: pairSimilarity };
}

export async function compareFaceWithReference(
  liveBuffer: Buffer,
  referenceBuffer: Buffer,
  similarityThreshold = 92
): Promise<{ matched: boolean; similarity: number; faceMatchCount: number }> {
  const client = getRekognitionClient();
  const res = await client.send(
    new CompareFacesCommand({
      SourceImage: { Bytes: referenceBuffer },
      TargetImage: { Bytes: liveBuffer },
      SimilarityThreshold: similarityThreshold,
      QualityFilter: 'AUTO',
    })
  );

  const matches = Array.isArray(res.FaceMatches) ? res.FaceMatches : [];
  const best = matches.reduce((max, m) => Math.max(max, Number(m.Similarity ?? 0)), 0);
  return {
    matched: matches.length > 0 && best >= similarityThreshold,
    similarity: best,
    faceMatchCount: matches.length,
  };
}

export interface TemporaryLivenessCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration: string;
  region: string;
}

const LIVENESS_ONLY_SESSION_POLICY = JSON.stringify({
  Version: '2012-10-17',
  Statement: [
    {
      Effect: 'Allow',
      Action: 'rekognition:StartFaceLivenessSession',
      Resource: '*',
    },
  ],
});

/**
 * Mint short-lived AWS STS credentials strictly scoped to `rekognition:StartFaceLivenessSession`
 * for browser streaming without Cognito. Never exposes long-lived IAM keys to the client.
 */
export async function getTemporaryLivenessCredentials(): Promise<TemporaryLivenessCredentials> {
  const cfg = getRekognitionConfig();
  const targetRoleArn = cfg.livenessRoleArn || cfg.roleArn;

  if (cfg.authMethod === 'oidc_role' && targetRoleArn) {
    const baseRoleArn = cfg.roleArn || targetRoleArn;
    const baseProvider = awsCredentialsProvider({
      roleArn: baseRoleArn,
      clientConfig: { region: cfg.region },
    });

    if (cfg.livenessRoleArn && cfg.roleArn && cfg.livenessRoleArn !== cfg.roleArn) {
      const sts = new STSClient({ region: cfg.region, credentials: baseProvider });
      const assumed = await sts.send(
        new AssumeRoleCommand({
          RoleArn: cfg.livenessRoleArn,
          RoleSessionName: 'medcore-liveness-web',
          DurationSeconds: 900,
          Policy: LIVENESS_ONLY_SESSION_POLICY,
        })
      );
      const creds = assumed.Credentials;
      if (!creds?.AccessKeyId || !creds?.SecretAccessKey || !creds?.SessionToken) {
        throw new Error('Failed to mint scoped temporary liveness credentials.');
      }
      return {
        accessKeyId: creds.AccessKeyId,
        secretAccessKey: creds.SecretAccessKey,
        sessionToken: creds.SessionToken,
        expiration: (creds.Expiration || new Date(Date.now() + 900_000)).toISOString(),
        region: cfg.region,
      };
    }

    const oidcCreds = await baseProvider();
    if (!oidcCreds?.accessKeyId || !oidcCreds?.secretAccessKey || !oidcCreds?.sessionToken) {
      throw new Error('OIDC provider did not return temporary STS session credentials.');
    }
    return {
      accessKeyId: oidcCreds.accessKeyId,
      secretAccessKey: oidcCreds.secretAccessKey,
      sessionToken: oidcCreds.sessionToken,
      expiration: (oidcCreds.expiration || new Date(Date.now() + 900_000)).toISOString(),
      region: cfg.region,
    };
  }

  if (cfg.authMethod === 'iam_keys' && cfg.livenessRoleArn) {
    const sts = new STSClient({
      region: cfg.region,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
    const assumed = await sts.send(
      new AssumeRoleCommand({
        RoleArn: cfg.livenessRoleArn,
        RoleSessionName: 'medcore-liveness-web',
        DurationSeconds: 900,
        Policy: LIVENESS_ONLY_SESSION_POLICY,
      })
    );
    const creds = assumed.Credentials;
    if (!creds?.AccessKeyId || !creds?.SecretAccessKey || !creds?.SessionToken) {
      throw new Error('Failed to assume scoped temporary liveness role.');
    }
    return {
      accessKeyId: creds.AccessKeyId,
      secretAccessKey: creds.SecretAccessKey,
      sessionToken: creds.SessionToken,
      expiration: (creds.Expiration || new Date(Date.now() + 900_000)).toISOString(),
      region: cfg.region,
    };
  }

  throw new Error('Temporary liveness credentials require an IAM role ARN.');
}

export async function createFaceLivenessSession(): Promise<{
  sessionId: string | null;
  region: string;
}> {
  const cfg = getRekognitionConfig();
  const client = getRekognitionClient();
  const res = await client.send(
    new CreateFaceLivenessSessionCommand({
      Settings: {
        AuditImagesLimit: cfg.auditImagesLimit,
      },
    })
  );
  return { sessionId: res.SessionId || null, region: cfg.region };
}

/**
 * Map Rekognition Face Liveness feedback/status codes to safe, vendor-neutral clinical guidance.
 */
export function mapLivenessFeedbackToHint(
  status: string,
  feedbackCodes: string[]
): string {
  const upperCodes = feedbackCodes.map((c) => String(c || '').toUpperCase());
  if (upperCodes.some((c) => c.includes('TOO_DARK') || c.includes('LOW_BRIGHTNESS') || c.includes('LIGHT'))) {
    return 'Lighting is too dim or uneven. Move to a brighter area facing the light source and retry.';
  }
  if (upperCodes.some((c) => c.includes('GLARE') || c.includes('OVEREXPOSED') || c.includes('BRIGHT'))) {
    return 'Strong glare detected on your face or glasses. Adjust the camera angle or remove reflective eyewear and retry.';
  }
  if (upperCodes.some((c) => c.includes('OCCLUD') || c.includes('MASK') || c.includes('SUNGLASS'))) {
    return 'Keep your face fully visible inside the oval (remove masks, hats, or dark glasses) and retry.';
  }
  if (upperCodes.some((c) => c.includes('TOO_CLOSE') || c.includes('DISTANCE'))) {
    return 'Adjust your distance so your entire face fits comfortably inside the oval and retry.';
  }
  if (upperCodes.some((c) => c.includes('MULTI') || c.includes('EXTRA_FACE'))) {
    return 'Multiple faces were detected. Ensure only you are in front of the camera and retry.';
  }
  if (upperCodes.some((c) => c.includes('MOVEMENT') || c.includes('BLUR'))) {
    return 'Hold steady while looking directly at the camera oval and try again.';
  }
  if (status.toUpperCase() === 'EXPIRED') {
    return 'The live camera check timed out. Start a fresh scan and keep your face centered in the oval.';
  }
  return 'Live camera anti-spoofing check did not pass. Ensure bright even lighting, look directly at the oval, and try again.';
}

export async function getFaceLivenessSessionResult(sessionId: string): Promise<{
  status: string;
  confidence: number;
  referenceBytes?: Uint8Array;
  feedback: string[];
  feedbackHint: string;
}> {
  const client = getRekognitionClient();
  const res = await client.send(new GetFaceLivenessSessionResultsCommand({ SessionId: sessionId }));
  const status = String(res.Status || 'UNKNOWN');
  const rawRes = res as unknown as {
    Feedback?: unknown;
    AuditImages?: unknown[];
  };
  const feedback: string[] = [];
  if (Array.isArray(rawRes.Feedback)) {
    for (const item of rawRes.Feedback) {
      if (typeof item === 'string' && item.trim()) feedback.push(item.trim());
    }
  } else if (rawRes.Feedback && typeof rawRes.Feedback === 'object') {
    for (const val of Object.values(rawRes.Feedback as Record<string, unknown>)) {
      if (typeof val === 'string' && val.trim()) feedback.push(val.trim());
    }
  }
  return {
    status,
    confidence: Number(res.Confidence ?? 0),
    referenceBytes: res.ReferenceImage?.Bytes,
    feedback,
    feedbackHint: mapLivenessFeedbackToHint(status, feedback),
  };
}

/**
 * Deterministic Rekognition ExternalImageId (`[a-zA-Z0-9_.\-:]+`, max 255 chars)
 * tying an indexed face vector strictly to a single facility + staff badge.
 */
export function buildCollectionExternalId(facilityId: string, badgeId: string): string {
  const raw = `${facilityId.trim().toUpperCase()}:${badgeId.trim().toUpperCase()}`;
  return raw.replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 255);
}

/**
 * Index a verified staff portrait into a Rekognition Collection so only the mathematical
 * FaceId + vector lives in Rekognition — avoiding raw portrait photo storage.
 */
export async function indexFaceInCollection(
  imageBytes: Uint8Array | Buffer,
  params: { facilityId: string; badgeId: string; collectionId?: string }
): Promise<{
  ok: boolean;
  faceId?: string;
  externalImageId?: string;
  collectionId?: string;
  qualityScore?: number;
  reason?: string;
}> {
  const cfg = getRekognitionConfig();
  const collectionId = params.collectionId || cfg.collectionId;
  if (!collectionId) {
    return { ok: false, reason: 'Biometric collection indexing is not enabled.' };
  }
  const externalImageId = buildCollectionExternalId(params.facilityId, params.badgeId);
  const client = getRekognitionClient();
  const res = await client.send(
    new IndexFacesCommand({
      CollectionId: collectionId,
      Image: { Bytes: imageBytes },
      ExternalImageId: externalImageId,
      MaxFaces: 1,
      QualityFilter: 'AUTO',
      DetectionAttributes: ['DEFAULT'],
    })
  );

  const record = res.FaceRecords?.[0];
  const faceId = record?.Face?.FaceId;
  if (!faceId) {
    return {
      ok: false,
      reason:
        'Could not index a clear single face. Ensure good lighting, remove obstructions, and look straight ahead.',
    };
  }

  const brightness = record?.FaceDetail?.Quality?.Brightness ?? 85;
  const sharpness = record?.FaceDetail?.Quality?.Sharpness ?? 85;
  const qualityScore = Math.round((brightness + sharpness) / 2);

  return {
    ok: true,
    faceId,
    externalImageId,
    collectionId,
    qualityScore,
  };
}

/**
 * Search a Rekognition Collection with a live camera frame and enforce strict 1:1 ownership:
 * the top match MUST belong to the exact expected `ExternalImageId` AND `FaceId`.
 */
export async function searchFaceInCollection(
  imageBytes: Uint8Array | Buffer,
  params: {
    expectedFaceId: string;
    expectedExternalId: string;
    collectionId?: string;
    threshold?: number;
  }
): Promise<{
  matched: boolean;
  similarity: number;
  matchedFaceId?: string;
  matchedExternalId?: string;
  ownershipMismatch?: boolean;
}> {
  const cfg = getRekognitionConfig();
  const collectionId = params.collectionId || cfg.collectionId;
  const threshold = params.threshold ?? 92;
  if (!collectionId) {
    return { matched: false, similarity: 0 };
  }

  const client = getRekognitionClient();
  const res = await client.send(
    new SearchFacesByImageCommand({
      CollectionId: collectionId,
      Image: { Bytes: imageBytes },
      MaxFaces: 1,
      FaceMatchThreshold: threshold,
      QualityFilter: 'AUTO',
    })
  );

  const top = res.FaceMatches?.[0];
  const similarity = Number(top?.Similarity ?? 0);
  const matchedFaceId = top?.Face?.FaceId;
  const matchedExternalId = top?.Face?.ExternalImageId;

  if (!top || !matchedFaceId || !matchedExternalId) {
    return { matched: false, similarity };
  }

  const ownershipMatches =
    matchedFaceId === params.expectedFaceId &&
    matchedExternalId === params.expectedExternalId;

  if (!ownershipMatches) {
    return {
      matched: false,
      similarity,
      matchedFaceId,
      matchedExternalId,
      ownershipMismatch: true,
    };
  }

  return {
    matched: similarity >= threshold,
    similarity,
    matchedFaceId,
    matchedExternalId,
  };
}

/**
 * Remove a previously indexed FaceId from a Rekognition Collection (used on re-enrollment & revocation).
 */
export async function deleteFaceFromCollection(
  faceId: string,
  collectionId?: string
): Promise<boolean> {
  const cfg = getRekognitionConfig();
  const targetCollection = collectionId || cfg.collectionId;
  const cleanFaceId = String(faceId || '').trim();
  if (!targetCollection || !cleanFaceId) return false;
  try {
    const client = getRekognitionClient();
    await client.send(
      new DeleteFacesCommand({
        CollectionId: targetCollection,
        FaceIds: [cleanFaceId],
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function isRekognitionAuthError(err: unknown): boolean {
  const e = err as { name?: string; Code?: string; message?: string } | undefined;
  const code = String(e?.name || e?.Code || '').toLowerCase();
  const msg = String(e?.message || '').toLowerCase();
  return (
    code.includes('accessdenied') ||
    code.includes('unrecognizedclient') ||
    code.includes('invalidsignature') ||
    code.includes('expiredtoken') ||
    code.includes('credentialsprovider') ||
    code.includes('notauthorized') ||
    code.includes('optinrequired') ||
    code.includes('subscriptionrequired') ||
    code.includes('endpointconnection') ||
    msg.includes('security token') ||
    msg.includes('credentials') ||
    msg.includes('not authorized') ||
    msg.includes('could not load credentials')
  );
}

/**
 * Translate provider SDK exceptions into safe, vendor-neutral clinical workstation messages.
 */
export function toSafeBiometricError(err: unknown): string {
  const e = err as { name?: string; Code?: string; message?: string } | undefined;
  const code = String(e?.name || e?.Code || '').toLowerCase();
  const msg = String(e?.message || '').toLowerCase();

  if (code.includes('invalidimageformat') || msg.includes('invalid image')) {
    return 'Unsupported camera image format. Please use JPEG or PNG and try again.';
  }
  if (code.includes('imagetoolarge')) {
    return 'Captured facial image is too large. Please retry from the camera dialog.';
  }
  if (code.includes('invalidparameter')) {
    return 'Camera frame could not be analyzed clearly. Center your face in good lighting and retry.';
  }
  if (code.includes('throttling') || code.includes('provisionedthroughput')) {
    return 'Biometric verification service is momentarily busy. Please wait a few seconds and retry.';
  }
  if (
    code.includes('accessdenied') ||
    code.includes('unrecognizedclient') ||
    code.includes('invalidsignature') ||
    code.includes('credential') ||
    msg.includes('security token') ||
    msg.includes('credentials')
  ) {
    return 'Facial biometric verification service is unavailable or not yet authorized on this server. Use Email OTP.';
  }
  return 'Facial biometric verification encountered a temporary service error. Please try again or use Email OTP.';
}
