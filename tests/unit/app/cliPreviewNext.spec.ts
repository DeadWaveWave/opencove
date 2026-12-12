// @vitest-environment node
import { expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { CliError } from '../../../src/app/cli/core/errors'
import { withPreviewNext } from '../../../src/app/cli/core/previewNext'

const refusal = (next: string[], details?: unknown) =>
  new CliError('cli.usage', 2, 'Refused. Nothing was changed.', undefined, details, undefined, next)
const preview = ['node', 'move', '--kind', 'note', '--all', '--space', 'Review', '--dry-run']

it('leaves a refusal as it is when the refused command was not a preview', () => {
  const next = ['opencove node move --kind note --all --to Review']
  expect(withPreviewNext(refusal(next), preview.slice(0, -1), commands).next).toEqual(next)
})

it('makes every offered command that can preview a preview, and no other', () => {
  const error = withPreviewNext(
    refusal([
      'opencove node move --kind note --all --to Review',
      'opencove space list',
      'opencove node delete --node abc --dry-run',
      'opencove terminal stop --node "Dev server"',
      'git status',
    ]),
    preview,
    commands,
  )
  expect(error.next).toEqual([
    'opencove node move --kind note --all --to Review --dry-run',
    'opencove space list',
    'opencove node delete --node abc --dry-run',
    'opencove terminal stop --node "Dev server" --dry-run',
    'git status',
  ])
})

it('covers the commands a Worker suggests in details, keeping the same error', () => {
  const error = refusal([], { reason: 'occupied', next: ['opencove node delete --node abc'] })
  const details = error.details
  expect(withPreviewNext(error, preview, commands)).toBe(error)
  expect(error.details).toBe(details)
  expect(error.details).toEqual({
    reason: 'occupied',
    next: ['opencove node delete --node abc --dry-run'],
  })
})

const previewable = commands.filter(command => command.options?.['dry-run'])

it('knows the commands that can preview', () => {
  expect(previewable.length).toBeGreaterThan(10)
})

it.each(previewable.map(command => [command.path.join(' '), command] as const))(
  'a correction that names "%s" stays a preview',
  (path, command) => {
    // The printed form a refusal uses: the path, a quoted word where the command takes one.
    const line = `opencove ${path}${command.wordRequired ? ' "Some Name"' : ''} --title "A b"`
    expect(withPreviewNext(refusal([line]), preview, commands).next).toEqual([`${line} --dry-run`])
  },
)
