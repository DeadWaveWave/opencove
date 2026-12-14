// @vitest-environment node
/**
 * A node kind named in a command that does not exist is the same kind however it is written:
 * singular or plural, before or after the verb. Every form is answered with the same commands,
 * and each of those that changes nodes carries --kind, so "notes delete Report" can never reach
 * a task named Report. The cases are every "<kind> <verb>" the redirect table answers with a
 * node command whose --kind is the kind of its target.
 */
import { describe, expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { commandWords, globals } from '../../../src/app/cli/core/args'
import { allRedirects, pluralOf } from '../../../src/app/cli/core/commandRedirects'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { run } from '../../../src/app/cli/core/run'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const specs = { ...globals, ...Object.assign({}, ...commands.map(c => c.options)) }
const kinds = commands
  .filter(c => c.path.length === 3 && c.path[0] === 'node' && c.path[1] === 'create')
  .map(c => c.path[2])
const command = (path: readonly string[]) => commands.find(c => c.path.join(' ') === path.join(' '))
const takesTargetKind = (path: readonly string[]) =>
  command(path)?.options?.kind?.targetKind === true

const cases = allRedirects(commands).flatMap(redirect => {
  const reaches = redirect.targets.map(target => target.path).filter(takesTargetKind)
  return redirect.paths
    .filter(path => path.length === 2 && kinds.includes(path[0]) && reaches.length > 0)
    .map(([kind, verb]) => ({ kind, verb, reaches: reaches.map(path => path.join(' ')) }))
})

/** What a caller may write after the two words; a case uses the ones its verb answers. */
const TAILS = [
  ['Report'],
  ['--all'],
  ['Report', 'Revised'],
  ['Report', '--to', 'Review'],
  ['--all', '--to', 'Review'],
  ['Report', '--color', 'green'],
  ['--all', '--color', 'green'],
  ['--all', '--spawned-by', '@self'],
]

async function answer(argv: readonly string[]): Promise<{ code: number; next: string[] }> {
  const f = identityFixture()
  const code = await run([...argv], f.io)
  expect(f.requests, `${argv.join(' ')} asks the Worker nothing`).toEqual([])
  return { code, next: (f.error().next ?? []) as string[] }
}

/** The lines that run a node command taking the kind of its target, as their words. */
function kindCommands(next: readonly string[]): string[][] {
  return next.flatMap(line => {
    const words = decodeShellWords(line)?.slice(1)
    const resolved = words && resolveCommandPath(commands, commandWords(words, specs))
    const runs = words && resolved && !words.includes('--help')
    return runs && takesTargetKind(resolved.path) ? [words] : []
  })
}

describe('every node command with --node and --kind says what its --kind means', () => {
  // The new kind of "node convert": never filled in from the noun the caller typed.
  const otherMeaning = ['node convert']

  it('the kind of its target, or a listed other meaning', () => {
    const undeclared = commands
      .filter(c => c.path[0] === 'node' && c.options?.node && c.options.kind)
      .filter(c => !c.options!.kind.targetKind)
      .map(c => c.path.join(' '))
    expect(undeclared).toEqual(otherMeaning)
  })

  it('every node command that changes or copies a named node takes it', () => {
    const without = commands
      .filter(c => c.path[0] === 'node' && c.path.length === 2 && c.mutation && c.options?.node)
      .filter(c => !c.options!.kind)
      .map(c => c.path.join(' '))
    expect(without).toEqual([])
  })
})

describe('a kind noun names the same kind in every form', () => {
  it('the cases reach delete, move, update and copy, from every kind noun', () => {
    const nouns = kinds.filter(kind => commands.some(c => c.path[0] === kind)).sort()
    expect([...new Set(cases.map(c => c.kind))].sort()).toEqual(nouns)
    const reached = [...new Set(cases.flatMap(c => c.reaches))].sort()
    expect(reached).toEqual(['node copy', 'node delete', 'node move', 'node update'])
    for (const target of reached) {
      const from = new Set(cases.filter(c => c.reaches.includes(target)).map(c => c.kind))
      expect(from.size, target).toBeGreaterThan(1)
    }
  })

  it.each(cases)('$kind $verb', async ({ kind, verb }) => {
    const plural = pluralOf(kind)!
    let answered = 0
    for (const tail of TAILS) {
      // eslint-disable-next-line no-await-in-loop -- one CLI run at a time
      const named = await answer([kind, verb, ...tail])
      const writes = kindCommands(named.next)
      if (!writes.length) {
        continue
      }
      answered += 1
      expect(named.code).toBe(2)
      for (const words of writes) {
        const said = words.indexOf('--kind')
        expect(
          said < 0 ? undefined : words[said + 1],
          `${[kind, verb, ...tail].join(' ')} => ${words.join(' ')}`,
        ).toBe(kind)
      }
      for (const form of [
        [plural, verb],
        [verb, kind],
        [verb, plural],
      ]) {
        // eslint-disable-next-line no-await-in-loop -- one CLI run at a time
        const other = await answer([...form, ...tail])
        expect(other, [...form, ...tail].join(' ')).toEqual(named)
      }
    }
    expect(answered, `no tail of "${kind} ${verb}" was answered with a node command`).not.toBe(0)
  })
})

describe('node copy --kind copies only a node of that kind', () => {
  const report = (kind: string) => ({
    ...node,
    id: 'node-report1',
    title: 'Report',
    kind,
    spaceId: space.id,
    projectId: project.id,
    data: kind === 'note' ? { text: 'Body' } : { requirement: 'Ship it' },
    frame: { x: 0, y: 0, width: 200, height: 160 },
  })

  it('a task that has the name is the answer, and nothing is created', async () => {
    const f = identityFixture()
    f.values['node.get'] = { node: report('task') }
    f.values['node.list'] = { nodes: [report('task')] }
    expect(await run(['node', 'copy', '--node', 'node-report1', '--kind', 'note'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({
      code: 'node.unsupported_operation',
      message: '"Report" is a task, not a note. Nothing was changed.',
      details: { nodeId: 'node-report1', kind: 'task' },
      next: [`opencove note list --project ${project.id}`, 'opencove node get --node node-report1'],
    })
    expect(f.requests.map(r => r.id)).not.toContain('node.create')
  })

  it('a note of that name is copied', async () => {
    const f = identityFixture()
    f.values['node.get'] = { node: report('note') }
    f.values['node.list'] = { nodes: [report('note')] }
    f.values['node.create'] = { node: { ...report('note'), id: 'node-copy0001' } }
    expect(await run(['node', 'copy', '--node', 'node-report1', '--kind', 'note'], f.io)).toBe(0)
    expect(f.requests.filter(r => r.id === 'node.create')).toHaveLength(1)
  })

  it.each([
    [['note', 'copy', 'Report'], 'opencove node copy --node Report --kind note'],
    [['notes', 'copy', 'Report'], 'opencove node copy --node Report --kind note'],
    [['copy', 'tasks', 'Report'], 'opencove node copy --node Report --kind task'],
    [['tasks', 'duplicate', 'Report'], 'opencove node copy --node Report --kind task'],
  ])('%j is answered with the kind', async (argv, line) => {
    expect((await answer(argv)).next).toEqual([line])
  })
})
