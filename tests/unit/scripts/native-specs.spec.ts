// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  NATIVE_SPEC_FILTER,
  WORKER_OWNERSHIP_SPECS,
  assertNativeSpecName,
  selectNativeSpecs,
} from '../../../scripts/lib/native-specs.mjs'

const rootDir = resolve(import.meta.dirname, '../../..')

describe('the specs that run under Electron’s Node', () => {
  it('are selected by file name, so a new one needs no entry in a list', () => {
    expect(selectNativeSpecs([])).toEqual(['.native.spec.'])
  })

  // Plain Vitest skips these specs, so a runner that passes anything else loses them silently.
  it('are what the native runner hands to Vitest, and nothing else', () => {
    const runner = readFileSync(
      resolve(rootDir, 'scripts/run-terminal-recovery-native-tests.mjs'),
      'utf8',
    )
    expect(runner).toMatch(
      /^ {4}'--run',\n {4}\.\.\.selectNativeSpecs\(process\.argv\.slice\(2\)\),\n {2}\],$/m,
    )
  })

  it('are the two ownership specs for the Windows and macOS jobs, both native specs on disk', () => {
    expect(selectNativeSpecs(['--worker-ownership'])).toBe(WORKER_OWNERSHIP_SPECS)
    expect(WORKER_OWNERSHIP_SPECS).toHaveLength(2)
    for (const file of WORKER_OWNERSHIP_SPECS) {
      expect(basename(file)).toContain(NATIVE_SPEC_FILTER)
      expect(existsSync(resolve(rootDir, file)), file).toBe(true)
    }
  })

  // Plain Vitest skips a native suite, so under another name it would run nowhere and look green.
  it('cannot have another name: the native suite refuses to load in this very file', async () => {
    await expect(import('../../contract/electronNativeSuite')).rejects.toThrow(
      /native-specs\.spec\.ts: .*must be named \*\.native\.spec\.ts/,
    )
  })

  it.each([
    ['/repo/tests/contract/platform/a.native.spec.ts', true],
    ['/repo/tests/contract/platform/a.native.spec.tsx', true],
    ['/repo/tests/contract/platform/a.spec.ts', false],
    ['/repo/tests/contract/platform/a.native.helpers.ts', false],
    ['/repo/x.native.spec.d/a.spec.ts', false],
    [undefined, false],
  ])('judges %s by its own name', (testPath, accepted) => {
    const judge = () => assertNativeSpecName(testPath)
    if (accepted) {
      expect(judge).not.toThrow()
    } else {
      expect(judge).toThrow('must be named')
    }
  })
})
