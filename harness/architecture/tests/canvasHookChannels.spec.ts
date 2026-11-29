import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadArchitectureConfig, runArchitectureAudit } from '../lib/architecture-rules.mjs'
import { VARIANT_SOURCE_FILES } from './variantFixtureSupport'

const CANVAS = 'src/contexts/workspace/presentation/renderer/components/workspaceCanvas'
const HOOKS = `${CANVAS}/hooks`
const REF_ID = 'architecture.canvasHookStateRef'
const SETTER_ID = 'architecture.canvasHookStateSetter'
const STALE_ID = 'architecture.canvasHookStaleException'

const TSCONFIG = JSON.stringify({
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    strict: true,
    skipLibCheck: true,
    lib: ['ES2022', 'DOM'],
    types: [],
    noEmit: true,
  },
  include: ['src/**/*'],
})

function block(overrides: Record<string, unknown> = {}) {
  return {
    doc: 'docs/architecture/ARCHITECTURE.md#canvas-hook-state-channels',
    tsconfig: 'tsconfig.web.json',
    scope: [`${CANVAS}/**`],
    stateRef: { id: REF_ID, severity: 'error' },
    stateSetter: { id: SETTER_ID, severity: 'error' },
    allowedRefTargets: ['Element'],
    exceptions: [],
    ...overrides,
  }
}

async function audit(files: Record<string, string>, canvasHookChannels = block()) {
  const root = await mkdtemp(join(process.cwd(), 'node_modules/canvas-hook-channels-'))
  try {
    const all = { ...VARIANT_SOURCE_FILES, 'tsconfig.web.json': TSCONFIG, ...files }
    for (const [name, contents] of Object.entries(all)) {
      await mkdir(dirname(join(root, name)), { recursive: true })
      await writeFile(join(root, name), contents)
    }
    const loaded = await loadArchitectureConfig()
    const config = { ...loaded, checks: { canvasHookChannels } }
    const report = await runArchitectureAudit({ root, config })
    return report.violations.filter(item => [REF_ID, SETTER_ID, STALE_ID].includes(item.ruleId))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const FLAGGED: Record<string, { ruleId: string; found: string; source: string }> = {
  'refMutable.ts': {
    ruleId: REF_ID,
    found: 'useMutable parameter flagRef: ',
    source: `import type { MutableRefObject } from 'react'
export function useMutable(flagRef: MutableRefObject<boolean>): void {
  void flagRef
}`,
  },
  'refRenamed.ts': {
    ruleId: REF_ID,
    found: 'useRenamed parameter shiftHeld: ',
    source: `import type { RefObject } from 'react'
export function useRenamed(shiftHeld: RefObject<boolean>): void {
  void shiftHeld
}`,
  },
  'refStructural.ts': {
    ruleId: REF_ID,
    found: 'useStructural parameter box: ',
    source: `export function useStructural(box: { current: number }): void {
  void box
}`,
  },
  'refNested.ts': {
    ruleId: REF_ID,
    found: 'useNested parameter state.inner.timerRef: ',
    source: `import type { RefObject } from 'react'
type State = { inner: { timerRef: RefObject<number> } }
export function useNested(state: State): void {
  void state
}`,
  },
  'refInferred.ts': {
    ruleId: REF_ID,
    found: 'useInferred return: ',
    source: `import { useRef } from 'react'
export function useInferred() {
  return useRef(false)
}`,
  },
  'refAny.ts': {
    ruleId: REF_ID,
    found: 'useAny parameter anyRef: ',
    source: `import type { RefObject } from 'react'
export function useAny(anyRef: RefObject<any>): void {
  void anyRef
}`,
  },
  'refReturnedField.ts': {
    ruleId: REF_ID,
    found: 'useReturnedField return.timer: ',
    source: `import { useRef } from 'react'
export function useReturnedField() {
  return { timer: useRef(0) }
}`,
  },
  'setterTuple.ts': {
    ruleId: SETTER_ID,
    found: 'useTuple return[1]: ',
    source: `import { useState } from 'react'
export function useTuple() {
  return useState(0)
}`,
  },
  'setterProp.tsx': {
    ruleId: SETTER_ID,
    found: 'Panel parameter props.setBranch: ',
    source: `import type { Dispatch, SetStateAction } from 'react'
export function Panel(props: { setBranch: Dispatch<SetStateAction<string>> }) {
  void props
  return null
}`,
  },
  'refMap.ts': {
    ruleId: REF_ID,
    found: 'useMap parameter byId<Map[1]>: ',
    source: `import type { RefObject } from 'react'
export function useMap(byId: Map<string, RefObject<number>>): void {
  void byId
}`,
  },
}

const ALLOWED: Record<string, string> = {
  'domHandle.ts': `import { useRef } from 'react'
import type { RefObject } from 'react'
export function useDom(rootRef: RefObject<HTMLDivElement | null>): void {
  void rootRef
}
export function useOwnInput() {
  return useRef<HTMLInputElement>(null)
}`,
  'callback.ts': `export function useCallbackParam(onChange: (value: number) => void): void {
  void onChange
}`,
  'refInFunctionType.ts': `import type { MutableRefObject } from 'react'
export function useCallbackWithRef(visit: (ref: MutableRefObject<boolean>) => void): void {
  void visit
}`,
  'privateRef.ts': `import { useRef } from 'react'
export function usePrivate(): void {
  const ticks = useRef(0)
  ticks.current += 1
}`,
  'useThing.spec.ts': `import type { MutableRefObject } from 'react'
export function useSpecOnly(ref: MutableRefObject<boolean>): void {
  void ref
}`,
}

function fixtureFiles() {
  const files: Record<string, string> = {
    'src/contexts/workspace/presentation/renderer/components/other/useOutside.ts': `import type { MutableRefObject } from 'react'
export function useOutside(ref: MutableRefObject<boolean>): void {
  void ref
}`,
  }
  for (const [name, entry] of Object.entries(FLAGGED)) {
    files[`${HOOKS}/${name}`] = entry.source
  }
  for (const [name, source] of Object.entries(ALLOWED)) {
    files[`${HOOKS}/${name}`] = source
  }
  return files
}

describe('canvasHookChannels', () => {
  it('flags every dodge and no allowed form, reading types and not names', async () => {
    const violations = await audit(fixtureFiles())
    const byFile = new Map(violations.map(item => [item.file, item]))
    expect(violations).toHaveLength(Object.keys(FLAGGED).length)
    for (const [name, entry] of Object.entries(FLAGGED)) {
      const hit = byFile.get(`${HOOKS}/${name}`)
      expect(hit, name).toBeDefined()
      expect(hit?.ruleId, name).toBe(entry.ruleId)
      expect(hit?.severity, name).toBe('error')
      expect(hit?.found, name).toContain(entry.found)
      expect(hit?.expected, name).toMatch(/\S/)
      expect(hit?.doc, name).toBe('docs/architecture/ARCHITECTURE.md#canvas-hook-state-channels')
    }
  }, 120_000)

  it('reads the line of the offending parameter or function', async () => {
    const [hit] = await audit({ [`${HOOKS}/refRenamed.ts`]: FLAGGED['refRenamed.ts'].source })
    expect(hit.line).toBe(2)
  }, 60_000)

  it('suppresses exactly the excepted finding and fails on a stale exception', async () => {
    const files = {
      [`${HOOKS}/refMutable.ts`]: FLAGGED['refMutable.ts'].source,
      [`${HOOKS}/refRenamed.ts`]: FLAGGED['refRenamed.ts'].source,
    }
    const excepted = await audit(
      files,
      block({
        exceptions: [
          {
            file: `${HOOKS}/refMutable.ts`,
            function: 'useMutable',
            path: 'flagRef',
            reason: 'fixture',
          },
        ],
      }),
    )
    expect(excepted.map(item => item.file)).toEqual([`${HOOKS}/refRenamed.ts`])

    const stale = await audit(
      files,
      block({
        exceptions: [
          {
            file: `${HOOKS}/refMutable.ts`,
            function: 'useMutable',
            path: 'otherRef',
            reason: 'fixture',
          },
        ],
      }),
    )
    expect(stale.map(item => item.ruleId).sort()).toEqual([REF_ID, REF_ID, STALE_ID].sort())
  }, 120_000)

  it('has a configured block and finds nothing in the real tree', async () => {
    const config = await loadArchitectureConfig()
    expect(config.checks.canvasHookChannels).toMatchObject({
      stateRef: { id: REF_ID, severity: 'error' },
      stateSetter: { id: SETTER_ID, severity: 'error' },
      exceptions: [],
    })
    const report = await runArchitectureAudit({ root: process.cwd(), config })
    expect(
      report.violations.filter(item => [REF_ID, SETTER_ID, STALE_ID].includes(item.ruleId)),
    ).toEqual([])
  }, 180_000)
})
