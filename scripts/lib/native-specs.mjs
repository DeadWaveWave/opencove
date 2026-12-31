import path from 'node:path'

// The part of its file name that makes a spec run under Electron's Node ABI, as a Vitest filename
// filter (a substring, not a glob), like `.windows.spec.` and `.mac.spec.` in CI.
export const NATIVE_SPEC_FILTER = '.native.spec.'

// The specs of the Worker owner lock, which the Windows and macOS jobs run on their own.
export const WORKER_OWNERSHIP_SPECS = [
  'tests/unit/app/worker.singleInstanceLock.native.spec.ts',
  'tests/integration/worker/workerOwnerLock.native.spec.ts',
]

/** What the native runner hands to Vitest: every native spec, or the ownership specs only. */
export function selectNativeSpecs(args) {
  return args.includes('--worker-ownership') ? WORKER_OWNERSHIP_SPECS : [NATIVE_SPEC_FILTER]
}

/**
 * Refuses a spec that asks for Electron's native modules under a name the native runner does not
 * select: plain Vitest skips such a spec, so it would run nowhere and still look green.
 */
export function assertNativeSpecName(testPath) {
  if (!testPath || !path.basename(testPath).includes(NATIVE_SPEC_FILTER)) {
    throw new Error(
      `${testPath}: a spec that uses describeWithElectronNativeModules must be named *${NATIVE_SPEC_FILTER}ts(x); pnpm test:terminal-recovery:native selects it by that name.`,
    )
  }
}
