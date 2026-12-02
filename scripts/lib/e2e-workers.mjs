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
