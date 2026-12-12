import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import { getDatabase, getSettingValue, isDatabaseOpen, now } from '../db';
import { isDemoMode } from '../demo/runtime';
import { isOfflineMode } from './offline-mode';

const WAVECAFEE_CLOUD_URL = 'https://wavecafee-cloud.vercel.app';
const REGISTRATION_TIMEOUT_MS = 10_000;

type RegistrationResponse = {
  success?: boolean;
  data?: {
    id?: string;
    cafeCode?: string;
    name?: string;
    status?: string;
    membershipStatus?: string;
  };
};

let registrationInFlight: Promise<void> | null = null;

function saveSettings(entries: Record<string, string>): void {
  const db = getDatabase();
  const statement = db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  const transaction = db.transaction(() => {
    for (const [key, value] of Object.entries(entries)) {
      statement.run(key, value, now());
    }
  });
  transaction();
}

/**
 * Registers this desktop installation with WaveCafee Cloud.
 * Only café identity/contact metadata is sent; POS transactions never leave SQLite.
 */
export function registerWaveCafeeInstallation(): Promise<void> {
  if (registrationInFlight) return registrationInFlight;

  registrationInFlight = (async () => {
    if (
      isDemoMode() ||
      isOfflineMode() ||
      process.env.NODE_ENV === 'test' ||
      !isDatabaseOpen()
    ) {
      return;
    }

    const db = getDatabase();
    const cafeName = (getSettingValue('business_name') || '').trim();

    // First-run setup has not supplied the café identity yet.
    if (!cafeName) return;

    if (getSettingValue('wavecafee_registration_status') === 'registered') return;

    let installId = (getSettingValue('wavecafee_install_id') || '').trim();
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        installId,
      )
    ) {
      installId = randomUUID();
      saveSettings({ wavecafee_install_id: installId });
    }

    const owner = db
      .prepare('SELECT name FROM users WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1')
      .get() as { name?: string } | undefined;

    try {
      const response = await fetch(`${WAVECAFEE_CLOUD_URL}/api/v1/registration/desktop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          installId,
          name: cafeName,
          ownerName: owner?.name || '',
          email: getSettingValue('email') || '',
          phone: getSettingValue('business_phone') || getSettingValue('phone') || '',
        }),
        signal: AbortSignal.timeout(REGISTRATION_TIMEOUT_MS),
      });
      const result = (await response.json().catch(() => ({}))) as RegistrationResponse;
      const cafe = result.data;

      if (!isDatabaseOpen()) return;

      if (!response.ok || result.success !== true || !cafe?.id || !cafe.cafeCode) {
        throw new Error(`Registration rejected (HTTP ${response.status})`);
      }

      saveSettings({
        wavecafee_cafe_id: cafe.id,
        wavecafee_cafe_code: cafe.cafeCode,
        wavecafee_cafe_name: cafe.name || cafeName,
        wavecafee_membership_status: cafe.membershipStatus || 'pending',
        wavecafee_registration_status: 'registered',
        wavecafee_registered_at: new Date().toISOString(),
        wavecafee_registration_error: '',
      });
      log.info('[WaveCafee Cloud] Desktop installation registered', {
        cafeCode: cafe.cafeCode,
        membershipStatus: cafe.membershipStatus || 'pending',
      });
    } catch (error) {
      // The app may be shutting down or a test may have closed its database
      // while the network request was pending. Do not turn that into a crash.
      if (!isDatabaseOpen()) return;

      const message = error instanceof Error ? error.message : 'Unknown registration error';
      saveSettings({
        wavecafee_registration_status: 'registration_failed',
        wavecafee_registration_error: message.slice(0, 300),
      });
      log.warn(
        '[WaveCafee Cloud] Desktop registration failed; it will retry on next launch',
        message,
      );
    }
  })().finally(() => {
    registrationInFlight = null;
  });

  return registrationInFlight;
}
