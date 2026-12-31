import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { normalizeAgentSettings } from '../../../src/contexts/settings/domain/agentSettings'
import { listDifferences } from '../../support/convergence/generatedDocuments'
import {
  COMPLETE_AGENT_SETTINGS,
  lengthen,
  rewriteTexts,
} from '../../support/convergence/generatedSettings'

/**
 * Stored settings are compared after one normalization on one side and two on the other, at different
 * times. A setting without one normal form makes a client refuse the snapshot of its own save (#986).
 */
type Path = readonly string[]
type Json = Record<string, unknown>

function pathsOf(value: unknown, path: Path = []): Path[] {
  return value && typeof value === 'object'
    ? [path, ...Object.keys(value).flatMap(key => pathsOf((value as Json)[key], [...path, key]))]
    : [path]
}

function withValueAt(path: Path, change: (parent: Json, key: string) => void): unknown {
  const settings = structuredClone(COMPLETE_AGENT_SETTINGS) as unknown as Json
  const parent = path.slice(0, -1).reduce<Json>((node, key) => node[key] as Json, settings)
  change(parent, path.at(-1)!)
  return settings
}

const PATHS = pathsOf(COMPLETE_AGENT_SETTINGS).filter(path => path.length > 0)
const REPLACEMENTS = [
  '',
  '  ',
  'unknown',
  null,
  true,
  0,
  -1.5,
  7.5,
  1e9,
  [],
  [null, ' a ', 'a'],
  {},
]

/** Where a second normalization, or the same one a minute later, gives another result. */
function instabilities(label: string, input: unknown): string[] {
  const once = normalizeAgentSettings(input)
  vi.advanceTimersByTime(60_000)
  return [normalizeAgentSettings(once), normalizeAgentSettings(input)].flatMap(again =>
    listDifferences(again, once).map(difference => `${label}  ->  ${difference.slice(0, 80)}`),
  )
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('starts from settings in their normal form that leave no list or record empty', () => {
  expect(
    listDifferences(normalizeAgentSettings(COMPLETE_AGENT_SETTINGS), COMPLETE_AGENT_SETTINGS),
  ).toEqual([])
  const empty = PATHS.filter(path => {
    const value = path.reduce<unknown>((node, key) => (node as Json)[key], COMPLETE_AGENT_SETTINGS)
    return !!value && typeof value === 'object' && Object.keys(value).length === 0
  })
  expect(empty.map(path => path.join('.'))).toEqual([])
})

it('has one normal form when any value is missing or replaced', { timeout: 30_000 }, () => {
  const found = PATHS.flatMap(path => [
    ...instabilities(
      `${path.join('.')} missing`,
      withValueAt(path, (parent, key) => {
        delete parent[key]
      }),
    ),
    ...REPLACEMENTS.flatMap(value =>
      instabilities(
        `${path.join('.')} = ${JSON.stringify(value)}`,
        withValueAt(path, (parent, key) => {
          parent[key] = value
        }),
      ),
    ),
  ])
  expect(found).toEqual([])
})

it.each([
  ['a blank', ''],
  ['a letter', 'x'],
])('has one normal form when a text is cut at its limit behind %s', (_label, shift) => {
  // Longer than the largest limit of any setting.
  const long = rewriteTexts(COMPLETE_AGENT_SETTINGS, text => lengthen(`${text}${shift}`, 50_000))
  expect(instabilities('long texts', long)).toEqual([])
})
