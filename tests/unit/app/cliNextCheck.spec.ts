import { expect, it } from 'vitest'
import { commandLine } from '../../../src/app/cli/core/shellWord'
import { identityFixture, looseSpelling, refusalOfOwnLine } from './cliIdentity.helpers'

// The two checks the shared fixture runs on every `next` a spec printed, shown here on lines that
// must fail them: a check that never fails says nothing about the specs that pass it.
const posix = { OPENCOVE_SHELL: 'posix' }

it('a line the CLI itself refuses is reported with the CLI answer', async () => {
  const { env } = identityFixture().io
  const refusal = await refusalOfOwnLine('opencove node delete --nod node-1', env)
  expect(refusal).toContain('cli.usage')
  expect(
    await refusalOfOwnLine('opencove node delete --node node-1 --dry-run', env),
  ).toBeUndefined()
})

it('a line that is not an opencove command is not judged', async () => {
  expect(await refusalOfOwnLine('git status --nod', posix)).toBeUndefined()
  expect(looseSpelling('git log --title --dry-run', posix)).toBeUndefined()
})

it('a value that reads as an option is reported with the joined spelling', () => {
  const loose = commandLine('opencove', 'node', 'delete', '--title', '--dry-run', '--all')
  expect(looseSpelling(loose, posix)).toEqual(['node', 'delete', '--title=--dry-run', '--all'])
  const negative = commandLine('opencove', 'node', 'update', '--node', 'n1', '--x', '-40')
  expect(looseSpelling(negative, posix)).toEqual(['node', 'update', '--node', 'n1', '--x=-40'])
})

it('the joined spelling, a lone dash and a boolean value pass', () => {
  for (const words of [
    ['node', 'delete', '--title=--dry-run', '--all'],
    ['node', 'delete', '--title=--dry-run', '--all', '--dry-run'],
    ['node', 'delete', '--node', 'n1', '--dry-run', 'false'],
    ['settings', 'set', 'uiFontSize', '--value-file', '-'],
  ]) {
    expect(looseSpelling(commandLine('opencove', ...words), posix), words.join(' ')).toBeUndefined()
  }
})

it('a line printed for PowerShell is not judged here', () => {
  const loose = commandLine('opencove', 'node', 'delete', '--title', '--dry-run', '--all')
  expect(looseSpelling(loose, { OPENCOVE_SHELL: 'powershell' })).toBeUndefined()
})
