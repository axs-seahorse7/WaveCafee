/**
 * The FloAdmin cloud, telemetry collector, tax-pack catalog, ordering gateway,
 * and FloConnect relay belong to the upstream FloCafe distribution. Packaged WaveCafee builds must never contact
 * those services. Keep the legacy paths available only to unpackaged
 * contributor builds and Electron-as-Node test runners.
 */
function isPackagedElectronMainProcess(): boolean {
  const processType = (process as NodeJS.Process & { type?: string }).type;
  if (!process.versions.electron || processType !== 'browser') return false;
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
