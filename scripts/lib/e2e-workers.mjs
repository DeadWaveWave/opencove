/**
 * The Playwright worker count of the Electron E2E config: the integer from OPENCOVE_E2E_WORKERS
 * when it is 1 or more, otherwise 1. Every worker owns its own X display (see
 * e2e-xvfb-global-setup.mjs), its own app instances and its own userData.
 */
export function resolveE2EWorkers(rawValue) {
  const normalized = typeof rawValue === 'string' ? rawValue.trim() : ''
  if (normalized) {
    const parsed = Number(normalized)
    if (Number.isInteger(parsed) && parsed >= 1) {
      return parsed
    }
  }

  return 1
}

/**
 * How many Xvfb displays the run has to start itself: one per worker when there are several, so two
 * apps never share focus or clipboard, and one on a Linux host without a display, such as a cloud
 * container, where Electron cannot start at all.
 */
export function countVirtualDisplays({
  platform = process.platform,
  workers = resolveE2EWorkers(process.env['OPENCOVE_E2E_WORKERS']),
  env = process.env,
} = {}) {
  if (workers > 1) {
    return workers
  }
  const hasDisplay = [env['DISPLAY'], env['WAYLAND_DISPLAY']].some(value => value?.trim())
  return platform === 'linux' && !hasDisplay ? 1 : 0
}
