#!/usr/bin/env node
/**
 * Injects PostHog chunk ids, uploads source maps and deletes them before packaging. Without the
 * POSTHOG_CLI_* credentials it does nothing; an upload failure only warns.
 */

const fs = require('node:fs');
const path = require('node:path');

const RELEASE_NAME = 'flocafe';
const DEFAULT_HOST = 'https://eu.posthog.com';
const ROOT = path.resolve(__dirname, '..');
const DIRECTORIES = ['frontend/out', 'dist'];
// What npx and the CLI need to run. Release jobs also hold signing certificates and store
// credentials, so nothing else is passed to a package fetched at build time.
const CLI_ENV_KEYS = new Set([
  'PATH',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'SYSTEMROOT',
  'COMSPEC',
  'PATHEXT',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'NPM_CONFIG_CACHE',
  'NPM_CONFIG_REGISTRY',
]);

function sourceMapsConfigured(env = process.env) {
  return Boolean(env.POSTHOG_CLI_API_KEY?.trim() && env.POSTHOG_CLI_PROJECT_ID?.trim());
}

function cliEnv(env = process.env) {
  const next = {};
  for (const [key, value] of Object.entries(env)) {
    const upper = key.toUpperCase();
    if (value !== undefined && (CLI_ENV_KEYS.has(upper) || upper.startsWith('POSTHOG_CLI_'))) {
      next[key] = value;
    }
  }
  next.POSTHOG_CLI_HOST = env.POSTHOG_CLI_HOST || DEFAULT_HOST;
  return next;
}

function warn(message) {
  console.log(
    process.env.GITHUB_ACTIONS ? `::warning::${message}` : `[posthog-sourcemaps] ${message}`,
  );
}

function removeMaps(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith('.js.map')) {
      fs.rmSync(path.join(entry.parentPath ?? entry.path, entry.name), { force: true });
    }
  }
}

/** npx is a .cmd on Windows and runs through cmd, which does not quote; paths may contain spaces. */
function shellArgs(args, platform = process.platform) {
  if (platform !== 'win32') return args;
  return args.map((arg) => (/[\s"&|<>^()]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg));
}


function main() {
  // WaveCafee does not publish source maps to the legacy Flo/PostHog project.
  // Keep the historical cleanup step so maps are not accidentally packaged.
  for (const relative of DIRECTORIES) removeMaps(path.join(ROOT, relative));
  console.log(
    '[posthog-sourcemaps] PostHog upload is disabled for WaveCafee; generated source maps were removed locally.',
  );
}

if (require.main === module) main();

module.exports = { cliEnv, shellArgs, sourceMapsConfigured };
