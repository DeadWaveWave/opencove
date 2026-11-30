import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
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
  'mapRecord.ts': {
    ruleId: REF_ID,
    found: 'useRecord parameter byName[string]: ',
    source: `import type { RefObject } from 'react'
export function useRecord(byName: Record<string, RefObject<number>>): void {
  void byName
}`,
  },
  'mapPartial.ts': {
    ruleId: REF_ID,
    found: 'usePartial parameter part.a: ',
    source: `import type { RefObject } from 'react'
export function usePartial(part: Partial<{ a: RefObject<number> }>): void {
  void part
}`,
  },
  'mapReadonly.ts': {
    ruleId: REF_ID,
    found: 'useReadonly parameter props.r: ',
    source: `import type { RefObject } from 'react'
type Props = { r: RefObject<number> }
export function useReadonly(props: Readonly<Props>): void {
  void props
}`,
  },
  'mapPick.ts': {
    ruleId: REF_ID,
    found: 'usePick parameter props.r: ',
    source: `import type { RefObject } from 'react'
type Props = { r: RefObject<number>; s: string }
export function usePick(props: Pick<Props, 'r'>): void {
  void props
}`,
  },
  'mapOmit.ts': {
    ruleId: REF_ID,
    found: 'useOmit parameter props.r: ',
    source: `import type { RefObject } from 'react'
type Props = { r: RefObject<number>; s: string }
export function useOmit(props: Omit<Props, 's'>): void {
  void props
}`,
  },
  'typeParameter.ts': {
    ruleId: REF_ID,
    found: 'useConstrained parameter held: ',
    source: `import type { RefObject } from 'react'
export function useConstrained<T extends RefObject<number>>(held: T): void {
  void held
}`,
  },
  'defaultNamed.ts': {
    ruleId: REF_ID,
    found: 'useDefaultNamed parameter r: ',
    source: `import type { RefObject } from 'react'
export default function useDefaultNamed(r: RefObject<number>): void {
  void r
}`,
  },
  'defaultAnonymous.ts': {
    ruleId: REF_ID,
    found: 'default parameter r: ',
    source: `import type { RefObject } from 'react'
export default function (r: RefObject<number>): void {
  void r
}`,
  },
  'unionDirect.ts': {
    ruleId: REF_ID,
    found: 'useUnionDirect parameter r: ',
    source: `import type { RefObject } from 'react'
export function useUnionDirect(r: RefObject<number> | null): void {
  void r
}`,
  },
  'unionObjects.ts': {
    ruleId: REF_ID,
    found: 'useUnionObjects parameter u.r: ',
    source: `import type { RefObject } from 'react'
export function useUnionObjects(u: { a: 1 } | { r: RefObject<number> }): void {
  void u
}`,
  },
  'intersectionObjects.ts': {
    ruleId: REF_ID,
    found: 'useIntersection parameter i.r: ',
    source: `import type { RefObject } from 'react'
export function useIntersection(i: { a: 1 } & { r: RefObject<number> }): void {
  void i
}`,
  },
  'domNarrowX.ts': {
    ruleId: REF_ID,
    found: 'useNarrowX parameter r: ',
    source: `import type { RefObject } from 'react'
export function useNarrowX(r: RefObject<{ x: number }>): void {
  void r
}`,
  },
  'domNarrowNodeType.ts': {
    ruleId: REF_ID,
    found: 'useNarrowNodeType parameter r: ',
    source: `import type { RefObject } from 'react'
export function useNarrowNodeType(r: RefObject<{ nodeType: number }>): void {
  void r
}`,
  },
  'setterAction.ts': {
    ruleId: SETTER_ID,
    found: 'useAction parameter apply: ',
    source: `import type { SetStateAction } from 'react'
export function useAction(apply: (action: SetStateAction<number>) => void): void {
  void apply
}`,
  },
  'containerArray.ts': {
    ruleId: REF_ID,
    found: 'useArray parameter list[]: ',
    source: `import type { RefObject } from 'react'
export function useArray(list: RefObject<number>[]): void {
  void list
}`,
  },
  'containerPromise.ts': {
    ruleId: REF_ID,
    found: 'usePromise parameter later<Promise[0]>: ',
    source: `import type { RefObject } from 'react'
export function usePromise(later: Promise<RefObject<number>>): void {
  void later
}`,
  },
  'containerSet.ts': {
    ruleId: REF_ID,
    found: 'useSet parameter pool<Set[0]>: ',
    source: `import type { RefObject } from 'react'
export function useSet(pool: Set<RefObject<number>>): void {
  void pool
}`,
  },
  'subjectHidden.ts': {
    ruleId: REF_ID,
    found: 'useHidden parameter r: ',
    source: `import type { RefObject } from 'react'
function useHidden(r: RefObject<number>): void {
  void r
}
export const unrelated = 1`,
  },
  'subjectArrow.ts': {
    ruleId: REF_ID,
    found: 'useArrow parameter r: ',
    source: `import type { RefObject } from 'react'
export const useArrow = (r: RefObject<number>): void => {
  void r
}`,
  },
  'subjectHiddenArrow.ts': {
    ruleId: REF_ID,
    found: 'useHiddenArrow parameter r: ',
    source: `import type { RefObject } from 'react'
const useHiddenArrow = (r: RefObject<number>): void => {
  void r
}
export const unrelated = 1`,
  },
  'depthFive.ts': {
    ruleId: REF_ID,
    found: 'useDeep parameter p.a.b.c.d.e: ',
    source: `import type { RefObject } from 'react'
type Deep = { a: { b: { c: { d: { e: RefObject<number> } } } } }
export function useDeep(p: Deep): void {
  void p
}`,
  },
  'mapReadonlyAnonymous.ts': {
    ruleId: REF_ID,
    found: 'useReadonlyAnonymous parameter p.r: ',
    source: `import type { RefObject } from 'react'
export function useReadonlyAnonymous(p: Readonly<{ r: RefObject<number> }>): void {
  void p
}`,
  },
  'mapPartialSrc.ts': {
    ruleId: REF_ID,
    found: 'usePartialSrc parameter p.held: ',
    source: `import type { SrcProps } from './srcProps'
export function usePartialSrc(p: Partial<SrcProps>): void {
  void p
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
  'notARef.ts': `export function useNotARef(box: { current: number; other: string }): void {
  void box
}`,
  'readonlyDom.ts': `import type { RefObject } from 'react'
export function useReadonlyDom(p: Readonly<{ el: RefObject<HTMLDivElement | null> }>): void {
  void p
}`,
  'libraryInstance.ts': `import type { ReactFlowInstance } from '@xyflow/react'
export function useLibrary(flow: ReactFlowInstance): void {
  void flow
}`,
  'unconstrained.ts': `export function useUnconstrained<T>(value: T): void {
  void value
}`,
  'localDispatch.ts': `type SetStateAction<S> = S | ((previous: S) => S)
type Dispatch<T> = (value: T) => void
export function useLocalDispatch(set: Dispatch<SetStateAction<number>>): void {
  void set
}`,
  'libReadonlyCss.ts': `import type { CSSProperties } from 'react'
export function useCss(style: Readonly<CSSProperties>): void {
  void style
}`,
  'libComponentProps.ts': `import type { ComponentProps } from 'react'
export function useDivProps(props: ComponentProps<'div'>): void {
  void props
}`,
  'libPartialAttributes.ts': `import type { HTMLAttributes } from 'react'
export function useAttributes(attributes: Partial<HTMLAttributes<HTMLDivElement>>): void {
  void attributes
}`,
  'libOnlyShape.ts': `import type { LibProps } from 'fixture-lib'
export function useLibShape(a: Readonly<LibProps>, b: Partial<Pick<LibProps, 'held'>>): void {
  void a
  void b
}`,
  'useThing.spec.ts': `import type { MutableRefObject } from 'react'
export function useSpecOnly(ref: MutableRefObject<boolean>): void {
  void ref
}`,
}

function fixtureFiles() {
  const files: Record<string, string> = {
    [`${HOOKS}/srcProps.ts`]: `import type { RefObject } from 'react'
export type SrcProps = { held: RefObject<number> }`,
    'node_modules/fixture-lib/package.json': JSON.stringify({
      name: 'fixture-lib',
      types: 'index.d.ts',
    }),
    'node_modules/fixture-lib/index.d.ts':
      'export interface LibProps { held: { current: number } }',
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
    expect(violations.map(item => item.file).sort()).toEqual(
      Object.keys(FLAGGED)
        .map(name => `${HOOKS}/${name}`)
        .sort(),
    )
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

  it('reports the line of a return-type finding at the function name', async () => {
    const [hit] = await audit({
      [`${HOOKS}/returns.ts`]: `import { useRef } from 'react'

export function useReturns() {
  return useRef(false)
}`,
    })
    expect(hit.found).toContain('useReturns return: ')
    expect(hit.line).toBe(3)
  }, 60_000)

  it('reports each distinct ref path of one hook and keeps one finding per path', async () => {
    const hits = await audit({
      [`${HOOKS}/two.ts`]: `import type { RefObject } from 'react'
export function useTwo(first: RefObject<number>, second: RefObject<string>) {
  return { x: first, y: second, again: first }
}`,
    })
    expect(hits.map(item => item.found.replace(/: .*/, '')).sort()).toEqual([
      'useTwo parameter first',
      'useTwo parameter second',
      'useTwo return.again',
      'useTwo return.x',
      'useTwo return.y',
    ])
  }, 60_000)

  it('reports every path to a channel through types of ours, even when a type repeats', async () => {
    const hits = await audit({
      [`${HOOKS}/twin.ts`]: `import type { RefObject } from 'react'
type Inner = { r: RefObject<number> }
export function useTwin(p: { a: Inner; b: Inner }): void {
  void p
}`,
    })
    expect(hits.map(item => item.found.replace(/: .*/, '')).sort()).toEqual([
      'useTwin parameter p.a.r',
      'useTwin parameter p.b.r',
    ])
  }, 60_000)

  it('reports both paths of one library-instantiated type used twice', async () => {
    const hits = await audit({
      [`${HOOKS}/mapTwoPaths.ts`]: `import type { RefObject } from 'react'
type Props = { r: RefObject<number> }
export function useTwoPaths(p: { a: Readonly<Props>; b: Readonly<Props> }): void {
  void p
}`,
    })
    expect(hits.map(item => item.found.replace(/: .*/, '')).sort()).toEqual([
      'useTwoPaths parameter p.a.r',
      'useTwoPaths parameter p.b.r',
    ])
  }, 60_000)

  it('does not let an exception with the wrong function or the wrong file suppress a finding', async () => {
    const files = { [`${HOOKS}/refMutable.ts`]: FLAGGED['refMutable.ts'].source }
    const exception = {
      file: `${HOOKS}/refMutable.ts`,
      function: 'useMutable',
      path: 'flagRef',
      reason: 'fixture',
    }
    for (const wrong of [
      { ...exception, function: 'useOther' },
      { ...exception, file: `${HOOKS}/elsewhere.ts` },
    ]) {
      const result = await audit(files, block({ exceptions: [wrong] }))
      expect(result.map(item => item.ruleId).sort()).toEqual([REF_ID, STALE_ID].sort())
    }
  }, 120_000)

  it('rejects an invalid canvasHookChannels block in rules.json', async () => {
    const config = await loadArchitectureConfig()
    const root = await mkdtemp(join(tmpdir(), 'opencove-canvas-hook-config-'))
    try {
      const load = async (name: string, overrides: Record<string, unknown>) => {
        const path = join(root, name)
        const checks = { ...config.checks, canvasHookChannels: block(overrides) }
        await writeFile(path, JSON.stringify({ ...config, checks }))
        return await loadArchitectureConfig(path)
      }
      const entry = { file: 'a.ts', function: 'useA', path: 'r', reason: 'because' }
      await expect(load('ok.json', { exceptions: [entry] })).resolves.toBeTruthy()
      await expect(load('key.json', { surprise: true })).rejects.toThrow(/unknown key "surprise"/)
      await expect(load('empty.json', { exceptions: [{ ...entry, reason: ' ' }] })).rejects.toThrow(
        /reason/,
      )
      await expect(
        load('missing.json', { exceptions: [{ file: 'a.ts', function: 'useA', path: 'r' }] }),
      ).rejects.toThrow(/reason/)
      await expect(
        load('severity.json', { stateRef: { id: REF_ID, severity: 'fatal' } }),
      ).rejects.toThrow(/severity/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)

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
