// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture } from './cliIdentity.helpers'
import { expectNextParses } from './cliCorrections.helpers'
import { commands } from '../../../src/app/cli/commands'
import { render, validateRenderOptions } from '../../../src/app/cli/core/render'
import { fieldCorrection } from '../../../src/app/cli/core/fieldAliases'

const refused = async (argv: string[]) => {
  const f = identityFixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
  const error = f.error()
  // Every corrected next this spec sees runs as written.
  if (error.next?.[0] && !error.next[0].endsWith('--help')) {
    await expectNextParses(error.next)
  }
  return error
}

it('names the read field of a write flag and offers the corrected command', async () => {
  const error = await refused(['node', 'get', 'Fix login', '--fields', 'color,data.status'])
  expect(error.message).toMatch(/^Unknown fields: color\. Available fields: .*labelColor/)
  expect(error.hint).toBe('"color" is "labelColor" here.')
  expect(error.next).toEqual(["opencove node get 'Fix login' --fields labelColor,data.status"])
})

it('corrects a misspelled field by edit distance, also with --fields=', async () => {
  const error = await refused(['task', 'list', '--fields=id,titl,data.stauts'])
  expect(error.message).toMatch(/^Unknown fields: titl, data\.stauts\./)
  expect(error.next).toEqual(['opencove task list --fields=id,title,data.status'])
})

it('names synonyms only where the row has the field, and runs nothing', async () => {
  const error = await refused(['task', 'list', '--fields', 'id,name,colour'])
  expect(error.next).toEqual(['opencove task list --fields id,title,labelColor'])
})

it('offers no next when a field has no single correction', async () => {
  const error = await refused(['task', 'list', '--fields', 'id,name,zzzzzz'])
  expect(error.message).toMatch(/^Unknown fields: name, zzzzzz\./)
  expect(error.next).toBeUndefined()
})

it('a known name with no field of that meaning here is never corrected to a look-alike', async () => {
  const error = await refused(['agent', 'list', '--fields', 'id,space'])
  expect(error.message).toMatch(/^Unknown fields: id, space\./)
  expect(error.hint).not.toContain('"space" is "state"')
  expect(error.next).toBeUndefined()
})

it('a word of five letters or fewer needs a one-letter match', async () => {
  const error = await refused(['task', 'list', '--fields', 'id,titl'])
  expect(error.next).toEqual(['opencove task list --fields id,title'])
  const far = await refused(['task', 'list', '--fields', 'id,tilte'])
  expect(far.next).toBeUndefined()
})

it.each(['changed', 'revision', 'warnings', 'previous', 'notice', 'total', 'narrow'])(
  'every command with an item or list envelope accepts its top-level key %s in --fields',
  key => {
    let checked = 0
    for (const command of commands) {
      const spec = command.render
      if (!spec?.fields || spec.rawPaths || !(spec.itemKey ?? spec.listKey)) {
        continue
      }
      expect(
        () => validateRenderOptions({ fields: `${key},${spec.fields![0]}` }, spec),
        command.path.join(' '),
      ).not.toThrow()
      checked += 1
    }
    expect(checked).toBeGreaterThan(20)
  },
)

it('an envelope key in --fields selects nothing more and the key stays', () => {
  const spec = commands.find(c => c.path.join(' ') === 'task done')!.render!
  const result = {
    changed: true,
    revision: 4,
    node: { id: 'n1', title: 'Fix login', data: { status: 'done' } },
  }
  const out = JSON.parse(render(result, { fields: 'changed,data.status' }, spec))
  expect(out.changed).toBe(true)
  expect(out.node).toEqual({ data: { status: 'done' } })
})

it('nodeId and node.id name the same field: the other spelling is offered in next', async () => {
  const run1 = await refused([
    'terminal',
    'run',
    'ls',
    '--space',
    'Main',
    '--fields',
    'nodeId,matched',
  ])
  expect(run1.next).toEqual(['opencove terminal run ls --space Main --fields node.id,matched'])
  const focus = await refused(['canvas', 'focus', 'node', '--node', 'Docs', '--fields', 'node.id'])
  expect(focus.next).toEqual(['opencove canvas focus node --node Docs --fields nodeId'])
  expect(fieldCorrection('Node_Id', ['id', 'node.id'])).toBe('node.id')
})

it.each([
  [['node', 'create', 'note', '--space', 'Main', '--fields', 'nodeId']],
  [['terminal', 'restart', '--node', 'Shell', '--fields', 'nodeId']],
  [['node', 'update', '--node', 'Shell', '--title', 'x', '--fields', 'nodeId,changed']],
])('the nodeId correction of %j names a field that command has', async argv => {
  // refused() parses the corrected next: a field the command then refuses fails here.
  const error = await refused(argv)
  expect(error.next?.[0]).toMatch(/--fields (node\.)?id/)
})
