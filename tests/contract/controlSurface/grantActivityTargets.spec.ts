// @vitest-environment node
import { expect, it } from 'vitest'
import {
  activityTargetFieldsForTests,
  grantActivityEntry,
  nestedTargetOperationsForTests,
} from '../../../src/app/main/controlSurface/http/grantActivityLog'
import { OPERATION_CLASSES } from '../../../src/app/main/controlSurface/http/operationClasses'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations/registry'

/** Recorded writes that name no target, each with the reason. Keep this list short. */
const NO_TARGET: Record<string, string> = {
  'plugin.discover': 'searches the catalog; its query is free text, not a target',
  'filesystem.writeFileText': 'legacy input with no schema; its normalized form carries uri',
}
const RECORDED = new Set(['canvas', 'runtime', 'coordinate', 'configure'])

type Schema = {
  shape?: Record<string, unknown>
  _def?: { innerType?: Schema; schema?: Schema; options?: Schema[] }
  def?: { in?: Schema; options?: Schema[] }
}

/** The top-level input fields of an operation, across the options of a union. */
function inputFields(schema: Schema | undefined): string[] {
  let s = schema
  while (s && !s.shape && (s._def?.innerType || s._def?.schema || s.def?.in)) {
    s = s._def?.innerType ?? s._def?.schema ?? s.def?.in
  }
  const options = s?._def?.options ?? s?.def?.options
  if (options) {
    return options.flatMap(inputFields)
  }
  return s?.shape ? Object.keys(s.shape) : []
}

it('every recorded write names its target by a field the activity record keeps', () => {
  const recorded = CONTROL_SURFACE_OPERATIONS.filter(op =>
    RECORDED.has(OPERATION_CLASSES[op.id as keyof typeof OPERATION_CLASSES]),
  )
  expect(recorded.length).toBeGreaterThan(40)
  const missing = recorded
    .filter(op => !NO_TARGET[op.id])
    .filter(op => {
      const fields = inputFields(op.input as Schema)
      // A nested { target } is read only for the operations that chose it (canvas.focus).
      const nested = nestedTargetOperationsForTests.has(op.id) && fields.includes('target')
      return !nested && !fields.some(field => activityTargetFieldsForTests.has(field))
    })
    .map(op => op.id)
  expect(missing).toEqual([])
})

it('names the targets the audit found missing: focus, claim, settings key, files and branches', () => {
  const target = (operationId: string, payload: unknown) =>
    grantActivityEntry({
      auth: { grant: { nodeId: 'n', sessionId: 's', projectId: 'p' } },
      operationId,
      payload,
      result: { ok: true },
      now: new Date(0),
    })?.target
  expect(target('canvas.focus', { target: { kind: 'node', nodeId: 'node-1' } })).toEqual({
    nodeId: 'node-1',
  })
  expect(
    target('canvas.focus', {
      target: { kind: 'space', locator: { kind: 'spaceName', name: 'Review' } },
    }),
  ).toEqual({ name: 'Review' })
  expect(target('task.claim', { taskNodeId: 'task-1', agentNodeId: 'agent-1' })).toEqual({
    taskNodeId: 'task-1',
    agentNodeId: 'agent-1',
  })
  expect(target('settings.set', { changes: [{ key: 'ui.theme', value: 'secret-ish' }] })).toEqual({
    keys: ['ui.theme'],
  })
  expect(
    target('gitWorktree.renameBranch', { repoPath: '/r', worktreePath: '/r/w', nextName: 'b2' }),
  ).toMatchObject({ worktreePath: '/r/w', nextName: 'b2' })
  // A branch name and a setting key are names: kept as typed, unless the value holds ":" (no
  // name can), which is read as a source.
  const renamed = (nextName: string) =>
    target('gitWorktree.renameBranch', { repoPath: '/r', worktreePath: '/r/w', nextName })
  expect(renamed('feature#12')).toMatchObject({ nextName: 'feature#12' })
  expect(renamed('me@fix')).toMatchObject({ nextName: 'me@fix' })
  expect(renamed('what?')).toMatchObject({ nextName: 'what?' })
  expect(renamed('https://u:p@h/x?t=1')).toMatchObject({ nextName: 'https://h/x' })
  expect(renamed('u:p@host')).toMatchObject({ nextName: 'host' })
  expect(target('settings.reset', { key: 'terminal?fontSize#1' })).toEqual({
    key: 'terminal?fontSize#1',
  })
  expect(target('filesystem.deleteEntry', { uri: 'file:///tmp/a.txt' })).toEqual({
    uri: 'file:///tmp/a.txt',
  })
})

const record = (operationId: string, payload: unknown) =>
  grantActivityEntry({
    auth: { grant: { nodeId: 'n', sessionId: 's', projectId: 'p' } },
    operationId,
    payload,
    result: { ok: true },
    now: new Date(0),
  })?.target

it('reads a nested target only for canvas.focus, the one operation that decided to', () => {
  expect([...nestedTargetOperationsForTests]).toEqual(['canvas.focus'])
  expect(record('node.update', { target: { nodeId: 'node-9', locator: { name: 'X' } } })).toEqual(
    {},
  )
})

it('records a URL source without credentials, query or fragment, and a data/blob URI by scheme', () => {
  const uri = (value: string) => record('filesystem.deleteEntry', { uri: value })?.uri
  expect(uri('https://user:password@example.test/repo.git?token=abc#frag')).toBe(
    'https://example.test/repo.git',
  )
  expect(uri('data:text/plain;base64,QUJD')).toBe('data:…')
  expect(uri('blob:https://example.com/0f3c')).toBe('blob:…')
  expect(uri('file:///repo/a.txt')).toBe('file:///repo/a.txt')
  expect(uri('/repo/a.txt')).toBe('/repo/a.txt')
  expect(
    record('plugin.install', { repository: 'https://token@github.com/o/r.git?x=1' })?.repository,
  ).toBe('https://github.com/o/r.git')
  expect(
    record('filesystem.copyEntry', { sourceUri: 'https://a:b@h/x?q', targetUri: 'data:,secret' }),
  ).toMatchObject({ sourceUri: 'https://h/x', targetUri: 'data:…' })
})

// Every form the Worker accepts as a URI, and what the record keeps. A token inside a path is
// kept by design: only userinfo, query and fragment are credential slots the record can know.
it.each([
  ['https://user:password@example.test/repo.git?token=abc#frag', 'https://example.test/repo.git'],
  [' https://u:p@h/x', 'https://h/x'],
  ['\thttps://u:p@h/x', 'https://h/x'],
  ['https:u:p@h/x', 'https://h/x'],
  ['https:/u:p@h/x', 'https://h/x'],
  ['HTTPS://U:P@H/x', 'https://h/x'],
  ['u:pw@host/x', 'host/x'],
  ['git@host:o/r.git', 'host:o/r.git'],
  ['ssh://git@host/o/r.git', 'ssh://host/o/r.git'],
  ['git+ssh://git:pw@host/o/r.git?x#y', 'git+ssh://host/o/r.git'],
  ['data:text/plain;base64,QUJD', 'data:…'],
  [' DATA:,secret', 'data:…'],
  ['blob:https://example.com/0f3c', 'blob:…'],
  ['file:///repo/a.txt', 'file:///repo/a.txt'],
  ['/repo/a.txt', '/repo/a.txt'],
  ['C:\\dir\\file', 'C:\\dir\\file'],
  ['C:/dir/file', 'C:/dir/file'],
  ['https://example.com/token-abc/x', 'https://example.com/token-abc/x'],
  // What a URL parser skips before it reads is skipped here too.
  ['\u0001https://u:p@h/x?t=1', 'https://h/x'],
  ['\u200bhttps://u:p@h/x', 'https://h/x'],
  ['\ufeff https://u:p@h/x', 'https://h/x'],
  ['ht\ntps://u:p@h/x', 'https://h/x'],
  ['\u0001data:,secret', 'data:…'],
  // A host with no scheme of its own.
  ['//u:p@host/x?token=1', '//host/x'],
  ['//server/share/file', '//server/share/file'],
  // One letter and "//" is a scheme; one letter and one slash is a drive.
  ['a://u:p@h/x', 'a://h/x'],
  // A password may hold "@": the host starts after the last one.
  ['u:p@ss@host:path', 'host:path'],
  ['https://u:p@ss@host/x', 'https://host/x'],
  ['https://u:p@ss@[bad/x?q=1', 'https://[bad/x'],
  ['https://u:pa/ss@host:99999/x', 'https://host:99999/x'],
  // A query on a value with no scheme; a path keeps its "?" and "#" as typed.
  ['host/x?token=1#frag', 'host/x'],
  ['/home/dev/C#/project', '/home/dev/C#/project'],
  ['./notes/what?.md', './notes/what?.md'],
  ['@scope/pkg', '@scope/pkg'],
  // An "@" after "?" or "#" may close a password that holds one: nothing of it is kept.
  ['https://u:p#w@h/', 'https://…'],
  ['https://u:p?w@h:99999/', 'https://…'],
  ['ssh://u:p#w@h/x', 'ssh://…'],
  ['u:p#w@h/x', '…'],
  ['u:p?w@h/x', '…'],
  ['host?email=a@b/c', '…'],
  ['//u:p#w@host/x', '//…'],
])('records the URI %j as %j', (input, recorded) => {
  expect(record('filesystem.deleteEntry', { uri: input })?.uri).toBe(recorded)
})
