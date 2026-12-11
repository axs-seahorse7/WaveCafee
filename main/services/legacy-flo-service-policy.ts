/**
 * The FloAdmin cloud, telemetry collector, and tax-pack catalog belong to the
 * upstream FloCafe distribution. Packaged WaveCafee builds must never contact
 * those services. Keep the legacy paths available only to unpackaged
 * contributor builds and Electron-as-Node test runners.
 */
function isPackagedElectronMainProcess(): boolean {
  if (!process.versions.electron || process.type !== 'browser') return false;
  try {
    return require('electron').app?.isPackaged === true;
  } catch {
    // Fail closed if a packaged Electron main process cannot resolve its app.
    return true;
  }
}

export function isLegacyFloServiceAllowed(
  isPackaged = isPackagedElectronMainProcess(),
): boolean {
  if (process.env.NODE_ENV === 'test' || process.env.ELECTRON_RUN_AS_NODE === '1') {
    return true;
  }

  return !isPackaged;
}
