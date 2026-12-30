import { describe, expect } from 'vitest'
import { assertNativeSpecName } from '../../scripts/lib/native-specs.mjs'

// Every import of this file is one spec asking for the native modules: its name must select it.
assertNativeSpecName(expect.getState().testPath)

/** Native persistence contracts run under Electron's Node ABI; the default Node suite skips them. */
export const describeWithElectronNativeModules = process.versions.electron
  ? describe
  : describe.skip
