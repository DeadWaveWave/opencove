// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { presentDryRun, takesDryRun } from '../../../src/app/cli/core/dryRun'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

const SENTENCE = /^Dry run: [^\n]+\. Nothing was changed\.$/
const dryRunCommands = commands.filter(takesDryRun)

it('finds the commands that take --dry-run', () => {
  expect(dryRunCommands.length).toBeGreaterThanOrEqual(15)
})

it.each(dryRunCommands.map(command => [command.path.join(' '), command] as const))(
  '%s: a dry run prints dryRun first and one "Dry run: … Nothing was changed." sentence',
  (_path, command) => {
    for (const value of [
      { changed: true, revision: 3, node: { id: 'node-123' } },
      { changed: false, revision: 3 },
      { changed: 2, failed: 1, results: [], revision: 3, dryRun: true },
      { revision: 3, requiresIncludingSelf: true, changed: 1 },
    ]) {
      const presented = presentDryRun(command, value)
      expect(Object.keys(presented.value as object)[0]).toBe('dryRun')
      expect((presented.value as { dryRun: unknown }).dryRun).toBe(true)
      expect(presented.sentence).toMatch(SENTENCE)
      // No command may answer with the old fallback that names nothing.
      expect(presented.sentence).not.toContain('the change shown')
    }
  },
)

/** Base-form verbs a dry-run sentence may start with after "would". */
const VERBS = [
  'archive',
  'arrange',
  'change',
  'close',
  'convert',
  'copy',
  'create',
  'delete',
  'move',
  'remove',
  'rename',
  'restart',
  'run',
  'set',
  'stop',
  'update',
]
const READS_AS_A_SENTENCE = new RegExp(
  `^Dry run: (the real run would be refused: |would (${VERBS.join('|')}) )`,
)

it.each(dryRunCommands.map(command => [command.path.join(' '), command] as const))(
  '%s: the sentence starts with a verb, never with the last word of the command',
  (_path, command) => {
    // `task done` once answered "would done task …": the last word of a path is not always a verb.
    for (const value of [
      { changed: true, revision: 3 },
      { changed: true, revision: 3, node: { id: 'node-123', kind: 'task', title: 'Review' } },
      { changed: 1, failed: 0, revision: 3, nodes: [{ id: 'a', kind: 'note', title: 'A' }] },
      { changed: 2, failed: 1, results: [], revision: 3 },
      { changed: false, revision: 3 },
    ]) {
      // The generic clause: what a command falls back to when its own clause says nothing.
      const generic = { path: command.path, dryRunVerb: command.dryRunVerb }
      expect(presentDryRun(generic, value).sentence).toMatch(READS_AS_A_SENTENCE)
    }
  },
)

it('settings set and worktree rename-branch say what would change', () => {
  const byPath = (path: string) => dryRunCommands.find(c => c.path.join(' ') === path)!
  expect(
    presentDryRun(byPath('settings set'), {
      changed: true,
      key: 'uiFontSize',
      value: 20,
      previous: 18,
    }).sentence,
  ).toBe('Dry run: would set uiFontSize to 20 (now 18). Nothing was changed.')
  expect(
    presentDryRun(byPath('settings set'), { changed: false, key: 'uiFontSize', value: 18 })
      .sentence,
  ).toBe('Dry run: would change nothing. Nothing was changed.')
  expect(
    presentDryRun(byPath('worktree rename-branch'), {
      changed: true,
      space: { id: 'space-123', name: 'Review' },
      from: 'review',
      to: 'feature/review',
    }).sentence,
  ).toBe(
    'Dry run: would rename branch "review" to "feature/review" in Space "Review". Nothing was changed.',
  )
  expect(
    presentDryRun(byPath('task done'), {
      changed: true,
      node: { id: 'node-123', kind: 'task', title: 'Review' },
    }).sentence,
  ).toBe('Dry run: would update task "Review". Nothing was changed.')
})

it('no command writes its own dry-run sentence: the output path prints the one sentence', () => {
  const dir = join(__dirname, '../../../src/app/cli/commands')
  const offenders = readdirSync(dir)
    .filter(file => file.endsWith('.ts'))
    .filter(file =>
      readFileSync(join(dir, file), 'utf8')
        .split('\n')
        .filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line))
        .some(line => /['"`](Notice: )?[Dd]ry run[;:]/.test(line)),
    )
  expect(offenders).toEqual([])
})

it('the real output path: dryRun first on stdout, the sentence once on stderr', async () => {
  const f = identityFixture()
  let stderr = ''
  f.io.stderr.write = text => {
    stderr += text
  }
  f.values['node.delete'] = {
    changed: 1,
    failed: 0,
    dryRun: true,
    requiresIncludingSelf: false,
    revision: 4,
    results: [{ target: node.id, ok: true, changed: true, node: { ...node, title: 'Daily' } }],
    warnings: [],
  }
  expect(await run(['node', 'delete', node.id, '--dry-run'], f.io)).toBe(0)
  expect(f.out().startsWith('{"dryRun":true,')).toBe(true)
  expect(stderr).toBe(`Dry run: would delete ${node.kind} "Daily". Nothing was changed.\n`)
  // Without --dry-run nothing is added.
  const g = identityFixture()
  g.values['node.delete'] = { ...f.values['node.delete'], dryRun: false }
  expect(await run(['node', 'delete', node.id], g.io)).toBe(0)
  expect(g.out().startsWith('{"dryRun":true')).toBe(false)
})

const row = (kind: string, title: string) => ({
  target: `${title}-id`,
  ok: true,
  changed: true,
  node: { id: `${title}-id`, kind, title },
})

it.each(dryRunCommands.filter(c => !c.dryRunClause).map(c => [c.path.join(' '), c] as const))(
  '%s: the generic sentence names up to 3 targets with a kind and title, else counts them',
  (path, command) => {
    const verb = command.dryRunVerb ?? path.split(' ').at(-1)
    const one = { changed: 1, failed: 0, results: [row('note', 'Daily')] }
    expect(presentDryRun(command, one).sentence).toBe(
      `Dry run: would ${verb} note "Daily". Nothing was changed.`,
    )
    const three = { changed: 3, results: [row('note', 'A'), row('task', 'B'), row('note', 'C')] }
    expect(presentDryRun(command, three).sentence).toBe(
      `Dry run: would ${verb} note "A", task "B", note "C". Nothing was changed.`,
    )
    const four = { ...three, changed: 4, results: [...three.results, row('note', 'D')] }
    expect(presentDryRun(command, four).sentence).toBe(
      'Dry run: would change 4 targets. Nothing was changed.',
    )
    // A row without a title is not named: the count stands for all.
    const untitled = { changed: 1, results: [{ target: 'x', ok: true, changed: true }] }
    expect(presentDryRun(command, untitled).sentence).toBe(
      'Dry run: would change 1 target. Nothing was changed.',
    )
  },
)

it.each(dryRunCommands.filter(c => !c.dryRunClause).map(c => [c.path.join(' '), c] as const))(
  '%s: a single-target dry run names the node or Space it would act on, and what it would push',
  (path, command) => {
    const verb = command.dryRunVerb ?? path.split(' ').at(-1)
    const noun = path.split(' ')[0] === 'space' ? 'Space' : path.split(' ')[0]
    expect(presentDryRun(command, { changed: true }).sentence).toBe(
      `Dry run: would ${verb} the ${noun}. Nothing was changed.`,
    )
    expect(
      presentDryRun(command, { changed: true, node: { kind: 'website', title: 'Docs' } }).sentence,
    ).toBe(`Dry run: would ${verb} website "Docs". Nothing was changed.`)
    expect(presentDryRun(command, { changed: true, name: 'Drafts' }).sentence).toBe(
      `Dry run: would ${verb} ${noun} "Drafts". Nothing was changed.`,
    )
    const pushed = ['A', 'B', 'C', 'D'].map(title => ({ id: title, kind: 'node', title }))
    expect(
      presentDryRun(command, {
        changed: true,
        childSpace: { name: 'Drafts' },
        pushed: [{ id: 's', kind: 'space', title: 'Side' }, ...pushed],
      }).sentence,
    ).toBe(
      `Dry run: would ${verb} Space "Drafts" and would move Space "Side", "A", "B" and 2 more aside. Nothing was changed.`,
    )
  },
)
