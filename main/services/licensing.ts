import { app } from 'electron';
import { createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';
import { getDatabase, now } from '../db';
import { isDemoMode } from '../demo/runtime';

const CLOUD_VERIFY_URL = 'https://wavecafee-cloud.vercel.app/api/v1/licenses/verify';
const LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAbGOajEynRkZANa3rKVx2qrQ/WmgJDU+C+kEDHRAHSJs=
-----END PUBLIC KEY-----`;
const BUNDLED_PUBLIC_KEYS = [createPublicKey(LICENSE_PUBLIC_KEY_PEM)];
const CLOUD_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const CLOUD_CHECK_TIMEOUT_MS = 10_000;

export interface LicensePayload {
  schemaVersion: 1;
  licenseId: string;
  cafeId: string;
  cafeCode: string;
  planName: string;
  issuedAt: string;
  startsAt: string;
  expiresAt: string;
  features: string[];
  keyId: string;
}

export interface LicenseStatus {
  required: boolean;
  installed: boolean;
  active: boolean;
  status: string;
  cafeCode?: string;
  cafeId?: string;
  planName?: string;
  startsAt?: string;
  expiresAt?: string;
  features?: string[];
  lastVerifiedAt: string | null;
  onlineStatus: 'verified' | 'not_checked' | 'unavailable';
  error?: string;
}

type StoredLicense = {
  token: string;
  license_id: string;
  remote_status: string;
  last_verified_at: string | null;
};

type CloudVerifyResponse = {
  success?: boolean;
  valid?: boolean;
  status?: string;
  serverTime?: string;
  license?: { token?: string };
};

let cloudCheckTimer: ReturnType<typeof setInterval> | null = null;
let cloudCheckInFlight: Promise<LicenseStatus> | null = null;
let lastCloudCheckUnavailable = false;

export function isLicenseRequiredForCurrentBuild(): boolean {
  return (
    app.isPackaged &&
    process.env.NODE_ENV !== 'test' &&
    process.env.ELECTRON_RUN_AS_NODE !== '1' &&
    !process.env.FLO_DEV_USER_DATA &&
    !process.env.FLO_E2E_DB_PATH &&
    !isDemoMode()
  );
}

export function verifyLicenseToken(
  token: string,
  publicKeys: readonly KeyObject[] = BUNDLED_PUBLIC_KEYS,
): LicensePayload {
  if (typeof token !== 'string' || token.trim().length === 0 || token.length > 16_384) {
    throw new Error('Paste a valid WaveCafee license token');
  }

  const parts = token.trim().split('.');
  if (
    parts.length !== 2 ||
    !/^[A-Za-z0-9_-]+$/.test(parts[0]) ||
    !/^[A-Za-z0-9_-]+$/.test(parts[1])
  ) {
    throw new Error('The license token format is invalid');
  }

  const payloadBytes = Buffer.from(parts[0], 'base64url');
  const signature = Buffer.from(parts[1], 'base64url');
  if (
    payloadBytes.length === 0 ||
    signature.length !== 64 ||
    payloadBytes.toString('base64url') !== parts[0] ||
    signature.toString('base64url') !== parts[1]
  ) {
    throw new Error('The license token encoding is invalid');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    throw new Error('The license token payload is invalid');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('The license token payload is invalid');
  }

  const candidate = payload as Partial<LicensePayload>;
  if (
    candidate.schemaVersion !== 1 ||
    typeof candidate.licenseId !== 'string' ||
    !/^[A-Za-z0-9_-]{32,64}$/.test(candidate.licenseId) ||
    typeof candidate.cafeId !== 'string' ||
    candidate.cafeId.length === 0 ||
    typeof candidate.cafeCode !== 'string' ||
    candidate.cafeCode.length === 0 ||
    typeof candidate.planName !== 'string' ||
    candidate.planName.length === 0 ||
    typeof candidate.issuedAt !== 'string' ||
    typeof candidate.startsAt !== 'string' ||
    typeof candidate.expiresAt !== 'string' ||
    typeof candidate.keyId !== 'string' ||
    candidate.keyId.length === 0 ||
    candidate.keyId.length > 128 ||
    !Array.isArray(candidate.features) ||
    !candidate.features.every((feature) => typeof feature === 'string')
  ) {
    throw new Error('The license payload is missing required fields');
  }

  const startsAt = Date.parse(candidate.startsAt);
  const expiresAt = Date.parse(candidate.expiresAt);
  if (!Number.isFinite(startsAt) || !Number.isFinite(expiresAt) || expiresAt <= startsAt) {
    throw new Error('The license validity dates are invalid');
  }

  const signatureValid = publicKeys.some(
    (key) =>
      key.asymmetricKeyType === 'ed25519' &&
      verifySignature(null, payloadBytes, key, signature),
  );
  if (!signatureValid) {
    throw new Error('The license signature is invalid or was issued by an unknown key');
  }

  return candidate as LicensePayload;
}

function readStoredLicense(): StoredLicense | null {
  return (
    (getDatabase()
      .prepare(
        'SELECT token, license_id, remote_status, last_verified_at FROM license_state WHERE id = 1',
      )
      .get() as StoredLicense | undefined) ?? null
  );
}

function writeStoredLicense(input: {
  token: string;
  licenseId: string;
  remoteStatus: string;
  lastVerifiedAt: string | null;
}): void {
  getDatabase()
    .prepare(
      `INSERT INTO license_state (
         id, token, license_id, remote_status, last_verified_at, updated_at
       )
       VALUES (1, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         token = excluded.token,
         license_id = excluded.license_id,
         remote_status = excluded.remote_status,
         last_verified_at = excluded.last_verified_at,
         updated_at = excluded.updated_at`,
    )
    .run(
      input.token,
      input.licenseId,
      input.remoteStatus,
      input.lastVerifiedAt,
      now(),
    );
}

function localLicenseStatus(payload: LicensePayload): string {
  const currentTime = Date.now();
  if (Date.parse(payload.startsAt) > currentTime) return 'not_yet_valid';
  if (Date.parse(payload.expiresAt) <= currentTime) return 'expired';
  return 'active';
}

function buildLicenseStatus(
  stored: StoredLicense | null,
  onlineStatus: LicenseStatus['onlineStatus'] = lastCloudCheckUnavailable
    ? 'unavailable'
    : 'not_checked',
): LicenseStatus {
  const required = isLicenseRequiredForCurrentBuild();
  if (!required) {
    return {
      required: false,
      installed: Boolean(stored),
      active: true,
      status: 'not_required',
      lastVerifiedAt: stored?.last_verified_at ?? null,
      onlineStatus,
    };
  }

  if (!stored) {
    return {
      required: true,
      installed: false,
      active: false,
      status: 'not_activated',
      lastVerifiedAt: null,
      onlineStatus,
    };
  }

  let payload: LicensePayload;
  try {
    payload = verifyLicenseToken(stored.token);
  } catch {
    return {
      required: true,
      installed: true,
      active: false,
      status: 'invalid',
      lastVerifiedAt: stored.last_verified_at,
      onlineStatus,
      error: 'The stored license could not be verified. Activate a valid license token.',
    };
  }

  let status = localLicenseStatus(payload);
  if (status === 'active') {
    if (
      ['revoked', 'cafe_inactive', 'not_found', 'expired', 'not_yet_valid'].includes(
        stored.remote_status,
      )
    ) {
      status = stored.remote_status;
    }
  }

  return {
    required: true,
    installed: true,
    active: status === 'active',
    status,
    cafeCode: payload.cafeCode,
    cafeId: payload.cafeId,
    planName: payload.planName,
    startsAt: payload.startsAt,
    expiresAt: payload.expiresAt,
    features: payload.features,
    lastVerifiedAt: stored.last_verified_at,
    onlineStatus,
  };
}

export function getLicenseStatus(): LicenseStatus {
  return buildLicenseStatus(readStoredLicense());
}

export async function refreshLicenseFromCloud(): Promise<LicenseStatus> {
  const stored = readStoredLicense();
  if (!stored) return buildLicenseStatus(null);

  let currentPayload: LicensePayload;
  try {
    currentPayload = verifyLicenseToken(stored.token);
  } catch {
    lastCloudCheckUnavailable = false;
    return getLicenseStatus();
  }

  try {
    const response = await fetch(CLOUD_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ licenseId: currentPayload.licenseId }),
      cache: 'no-store',
      signal: AbortSignal.timeout(CLOUD_CHECK_TIMEOUT_MS),
    });
    const data = (await response.json()) as CloudVerifyResponse;
    if (
      data.success !== true ||
      typeof data.status !== 'string' ||
      (!response.ok && data.status !== 'not_found') ||
      (data.status === 'active' && (data.valid !== true || typeof data.license?.token !== 'string'))
    ) {
      throw new Error('Cloud license verification returned an unexpected response');
    }

    let nextToken = stored.token;
    if (data.valid === true && typeof data.license?.token === 'string') {
      const refreshedPayload = verifyLicenseToken(data.license.token);
      if (refreshedPayload.licenseId !== currentPayload.licenseId) {
        throw new Error('Cloud returned a different license identity');
      }
      nextToken = data.license.token;
    }

    const verifiedAt =
      typeof data.serverTime === 'string' && Number.isFinite(Date.parse(data.serverTime))
        ? new Date(data.serverTime).toISOString()
        : now();

    writeStoredLicense({
      token: nextToken,
      licenseId: currentPayload.licenseId,
      remoteStatus: data.status,
      lastVerifiedAt: verifiedAt,
    });
    lastCloudCheckUnavailable = false;
    return buildLicenseStatus(readStoredLicense(), 'verified');
  } catch {
    lastCloudCheckUnavailable = true;
    return buildLicenseStatus(readStoredLicense(), 'unavailable');
  }
}

export async function activateLicenseToken(token: string): Promise<LicenseStatus> {
  const payload = verifyLicenseToken(token);
  const localStatus = localLicenseStatus(payload);
  if (localStatus !== 'active') {
    throw new Error(
      localStatus === 'expired'
        ? 'This license has expired. Ask WaveCafee support for a renewed token.'
        : 'This license is not valid yet.',
    );
  }

  const previous = readStoredLicense();
  writeStoredLicense({
    token: token.trim(),
    licenseId: payload.licenseId,
    remoteStatus: 'unknown',
    lastVerifiedAt: null,
  });

  lastCloudCheckUnavailable = false;
  const verified = await refreshLicenseFromCloud();
  if (verified.onlineStatus !== 'verified' || !verified.active) {
    if (previous) {
      writeStoredLicense({
        token: previous.token,
        licenseId: previous.license_id,
        remoteStatus: previous.remote_status,
        lastVerifiedAt: previous.last_verified_at,
      });
    } else {
      getDatabase().prepare('DELETE FROM license_state WHERE id = 1').run();
    }
    lastCloudCheckUnavailable = verified.onlineStatus === 'unavailable';
    if (verified.onlineStatus === 'unavailable') {
      throw new Error(
        'Internet connection is required for first-time activation. ' +
          'Your previous license, if any, was preserved.',
      );
    }
    throw new Error(
      `Cloud did not confirm an active license (${verified.status}). ` +
        'Check the token or contact WaveCafee support.',
    );
  }
  return verified;
}

export function isLicenseProtectedOrderWrite(method: string, pathname: string): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  return (
    normalizedPath === '/api/orders' ||
    /^\/api\/orders\/[^/]+\/items$/.test(normalizedPath) ||
    normalizedPath === '/api/held-orders' ||
    normalizedPath === '/api/integrations/v1/orders' ||
    normalizedPath === '/api/integrations/v1/channel-orders' ||
    normalizedPath === '/api/channel-orders/simulate' ||
    /^\/api\/channel-orders\/[^/]+\/accept$/.test(normalizedPath)
  );
}

export function isLicenseActiveForNewOrders(): boolean {
  try {
    return getLicenseStatus().active;
  } catch {
    return false;
  }
}

function runCloudCheck(): Promise<LicenseStatus> {
  if (!cloudCheckInFlight) {
    cloudCheckInFlight = refreshLicenseFromCloud().finally(() => {
      cloudCheckInFlight = null;
    });
  }
  return cloudCheckInFlight;
}

export function startLicenseService(): void {
  if (!isLicenseRequiredForCurrentBuild() || cloudCheckTimer) return;
  void runCloudCheck();
  cloudCheckTimer = setInterval(() => {
    void runCloudCheck();
  }, CLOUD_CHECK_INTERVAL_MS);
  cloudCheckTimer.unref?.();
}

export async function stopLicenseService(): Promise<void> {
  if (cloudCheckTimer) clearInterval(cloudCheckTimer);
  cloudCheckTimer = null;
  await cloudCheckInFlight?.catch(() => undefined);
}
