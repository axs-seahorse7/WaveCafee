const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wavecafee-license-'));
const originalLoad = Module._load;
process.env.NODE_ENV = 'test';

Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: true,
        getPath: () => testDir,
        getVersion: () => 'test',
      },
    };
  }
  return originalLoad.apply(this, arguments);
};

const {
  initDatabase,
  getDatabase,
  closeDatabase,
  getLatestSupportedSchemaVersion,
} = require('../main/db');
const { verifyLicenseToken, isLicenseProtectedOrderWrite } = require('../main/services/licensing');

function createToken(privateKey, overrides = {}) {
  const payload = {
    schemaVersion: 1,
    licenseId: 'Q0FBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE',
    cafeId: '507f1f77bcf86cd799439011',
    cafeCode: 'WCF-0001',
    planName: 'Quarterly',
    issuedAt: new Date().toISOString(),
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    features: ['multi_terminal'],
    keyId: 'test-key',
    ...overrides,
  };
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const payloadBase64 = payloadBytes.toString('base64url');
  const signature = crypto.sign(null, payloadBytes, privateKey).toString('base64url');
  return { payload, token: `${payloadBase64}.${signature}` };
}

function main() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const { payload, token } = createToken(privateKey);
  const verified = verifyLicenseToken(token, [publicKey]);
  assert.equal(verified.licenseId, payload.licenseId);
  assert.equal(verified.cafeCode, 'WCF-0001');
  assert.equal(verified.keyId, 'test-key');

  const [payloadBase64, signature] = token.split('.');
  const modifiedPayload = JSON.parse(Buffer.from(payloadBase64, 'base64url').toString('utf8'));
  modifiedPayload.planName = 'Lifetime';
  const modifiedBytes = Buffer.from(JSON.stringify(modifiedPayload), 'utf8');
  const modifiedToken = `${modifiedBytes.toString('base64url')}.${signature}`;
  assert.throws(
    () => verifyLicenseToken(modifiedToken, [publicKey]),
    /signature is invalid/,
    'editing signed payload bytes invalidates the license',
  );

  const changedSignature = `${signature.slice(0, 10)}${signature[10] === 'A' ? 'B' : 'A'}${signature.slice(11)}`;
  const alteredSignature = `${payloadBase64}.${changedSignature}`;
  assert.throws(
    () => verifyLicenseToken(alteredSignature, [publicKey]),
    /signature is invalid/,
    'a modified signature is rejected',
  );
  assert.throws(
    () => verifyLicenseToken('not-a-license'),
    /format is invalid/,
    'malformed token strings are rejected',
  );
  assert.throws(
    () => verifyLicenseToken(token, []),
    /unknown key/,
    'a signature that is not covered by a bundled trust anchor is rejected',
  );

  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/orders'), true);
  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/orders/123/items'), true);
  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/held-orders/'), true);
  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/channel-orders/simulate'), true);
  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/channel-orders/123/accept'), true);
  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/integrations/v1/orders'), true);
  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/integrations/v1/channel-orders'), true);
  assert.equal(
    isLicenseProtectedOrderWrite('POST', '/api/channel-orders/123/payment/confirm'),
    false,
  );
  assert.equal(isLicenseProtectedOrderWrite('GET', '/api/orders'), false);
  assert.equal(isLicenseProtectedOrderWrite('POST', '/api/bills/123/payment'), false);
  assert.equal(isLicenseProtectedOrderWrite('PATCH', '/api/orders/123'), false);

  initDatabase();
  assert.equal(getLatestSupportedSchemaVersion(), 142);
  const licenseTable = getDatabase()
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'license_state'")
    .get();
  assert.ok(licenseTable, 'migration v141 creates the SQLite license_state table');
  const columns = getDatabase()
    .prepare('PRAGMA table_info(license_state)')
    .all()
    .map((row) => row.name);
  assert.deepEqual(columns, [
    'id',
    'token',
    'license_id',
    'remote_status',
    'last_verified_at',
    'updated_at',
  ]);

  console.log('WaveCafee licensing tests passed');
}

try {
  main();
} finally {
  try {
    closeDatabase();
  } catch {}
  Module._load = originalLoad;
  fs.rmSync(testDir, { recursive: true, force: true });
}
