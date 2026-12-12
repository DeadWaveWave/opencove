// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture } from './cliIdentity.helpers'

const refused = async (argv: string[]) => {
  const f = identityFixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
  return f.error()
}

it('names the read field of a write flag and offers the corrected command', async () => {
  const error = await refused(['node', 'get', 'Fix login', '--fields', 'color,data.status'])
  expect(error.message).toMatch(/^Unknown fields: color\. Available fields: .*labelColor/)
  expect(error.hint).toBe('"color" is "labelColor" here.')
  expect(error.next).toEqual(["opencove node get 'Fix login' --fields labelColor,data.status"])
})

it('corrects a misspelled field by edit distance, also with --fields=', async () => {
  const error = await refused(['task', 'list', '--fields=id,titel,data.stauts'])
  expect(error.message).toMatch(/^Unknown fields: titel, data\.stauts\./)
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
