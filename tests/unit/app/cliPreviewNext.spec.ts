// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { elsewhereNext } from '../../../src/app/cli/commands/bulkSelection'
import { withoutWait } from '../../../src/app/cli/commands/nodeCreateAgentWait'
import { CliError } from '../../../src/app/cli/core/errors'
import { withPreviewNext } from '../../../src/app/cli/core/previewNext'
import { flagValue, previewWords } from '../../../src/app/cli/core/wordEdits'
import { commandLine } from '../../../src/app/cli/core/shellWord'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'

const refusal = (next: string[], details?: unknown) =>
  new CliError('cli.usage', 2, 'Refused. Nothing was changed.', undefined, details, undefined, next)

/** Every way the parser reads --dry-run as true, and as false. */
const ON = [['--dry-run'], ['--dry-run=true'], ['--dry-run', 'true']]
const OFF = [['--dry-run=false'], ['--dry-run', 'false'], ['--no-dry-run']]
const preview = ['node', 'move', '--kind', 'note', '--all', '--space', 'Review']

/** The words of a printed line: it decodes, and previews exactly once in the plain spelling. */
function previewedWords(line: string): string[] {
  const words = decodeShellWords(line)
  expect(words, line).not.toBeNull()
  expect(flagValue(words!, 'dry-run'), line).toBe(true)
  const spelled = words!.filter(word => /^--(no-)?dry-run(=|$)/.test(word))
  expect(spelled, line).toEqual(['--dry-run'])
  return words!.filter(word => word !== '--dry-run')
}

describe('a boolean in the caller’s words', () => {
  it.each(ON)('%s %s is on', (...spelling) => {
    expect(flagValue(['node', 'delete', ...spelling.filter(Boolean)], 'dry-run')).toBe(true)
  })

  it.each(OFF)('%s %s is off', (...spelling) => {
    expect(flagValue(['node', 'delete', ...spelling.filter(Boolean)], 'dry-run')).toBe(false)
  })

  it('is undefined when absent, off when any spelling turns it off, and never read after --', () => {
    expect(flagValue(['node', 'delete', '--all'], 'dry-run')).toBeUndefined()
    expect(flagValue(['x', '--dry-run', '--no-dry-run'], 'dry-run')).toBe(false)
    expect(flagValue(['x', '--', '--dry-run'], 'dry-run')).toBeUndefined()
  })

  it('becomes one plain --dry-run, before a --', () => {
    const spelled = [...ON, ...OFF, []].filter(spelling => spelling.join(' ') !== '--dry-run')
    for (const spelling of spelled) {
      expect(previewWords(['node', 'delete', ...spelling, '--all', '--', 'x'])).toEqual([
        'node',
        'delete',
        '--all',
        '--dry-run',
        '--',
        'x',
      ])
    }
  })

  it('keeps words that already carry the one plain --dry-run in their order', () => {
    const words = ['node', 'delete', '--dry-run', '--all', '--', 'x', '--dry-run']
    expect(previewWords(words)).toEqual(words)
    expect(previewWords(['x', '--dry-run', '--dry-run'])).toEqual(['x', '--dry-run'])
    expect(previewWords(['x', '--dry-run', '--no-dry-run'])).toEqual(['x', '--dry-run'])
  })
})

describe('a refused command that was not a preview', () => {
  it.each([[], ...OFF])('keeps its corrections as written (%s %s)', (...spelling) => {
    const next = ['opencove node move --kind note --all --to Review']
    const argv = [...preview, ...spelling.filter(Boolean)]
    expect(withPreviewNext(refusal(next), argv, commands).next).toEqual(next)
  })
})

describe('a refused preview', () => {
  it('offers previews and reads, and never a write that cannot preview', () => {
    const error = withPreviewNext(
      refusal([
        'opencove node move --kind note --all --to Review',
        'opencove space list',
        'opencove node delete --node abc --dry-run',
        "opencove terminal stop --node 'Dev server' --dry-run false",
        'opencove node create terminal --near abc',
        'opencove task run --help',
        'git status',
      ]),
      [...preview, '--dry-run=true'],
      commands,
    )
    expect(error.next).toEqual([
      'opencove node move --kind note --all --to Review --dry-run',
      'opencove space list',
      'opencove node delete --node abc --dry-run',
      "opencove terminal stop --node 'Dev server' --dry-run",
      'opencove task run --help',
      'git status',
    ])
  })

  it('has no next left when all it could offer was a write that cannot preview', () => {
    const error = refusal(['opencove node create terminal --near abc'])
    expect(withPreviewNext(error, [...preview, '--dry-run'], commands).next).toBeUndefined()
  })

  it('covers the commands a Worker suggests in details, keeping the same error', () => {
    const error = refusal([], { reason: 'occupied', next: ['opencove node delete --node abc'] })
    const details = error.details
    expect(withPreviewNext(error, [...preview, '--dry-run'], commands)).toBe(error)
    expect(error.details).toBe(details)
    expect(error.details).toEqual({
      reason: 'occupied',
      next: ['opencove node delete --node abc --dry-run'],
    })
  })

  it('still adds the preview to a line that was not built from quoted words', () => {
    const line = 'opencove terminal stop --node "Dev server"'
    expect(withPreviewNext(refusal([line]), [...preview, '--dry-run'], commands).next).toEqual([
      `${line} --dry-run`,
    ])
  })
})

const previewable = commands.filter(command => command.options?.['dry-run'])

it('knows the commands that can preview', () => {
  expect(previewable.length).toBeGreaterThan(10)
})

describe.each(previewable.map(command => [command.path.join(' '), command] as const))(
  'a correction that names "%s"',
  (_, command) => {
    const words = [
      ...command.path,
      ...(command.wordRequired ? ['Some Name'] : []),
      '--title',
      'A b',
    ]

    it.each(ON)('is a preview however the caller spelled theirs (%s %s)', (...spelling) => {
      const argv = [...preview, ...spelling.filter(Boolean)]
      // Whatever the correction itself carried: nothing, on, or off in any spelling.
      for (const carried of [[], ...ON, ...OFF]) {
        const line = commandLine('opencove', ...words, ...carried)
        const [offered] = withPreviewNext(refusal([line]), argv, commands).next ?? []
        expect(previewedWords(offered)).toEqual(['opencove', ...words])
      }
    })
  },
)

describe('the same command over the whole project', () => {
  const io = {
    env: { OPENCOVE_ENV: '1', OPENCOVE_PROJECT_ID: 'p1' },
    stderr: { write: () => true },
  }
  const selection = {
    scope: { project: { id: 'p1', name: 'Lab' }, space: { id: 's1', name: 'Main' } },
    elsewhere: 1,
    ids: ['n1'],
  }
  const whole = (argv: string[], options?: { rootCanvasScope?: boolean }) =>
    elsewhereNext({ io, argv } as never, selection as never, options).next![0]

  it.each([[], ...ON, ...OFF])('is always a preview (%s %s)', (...spelling) => {
    const argv = ['node', 'delete', '--kind', 'note', '--spawned-by', '@self', '--all']
    expect(previewedWords(whole([...argv, ...spelling.filter(Boolean)]))).toEqual([
      'opencove',
      ...argv,
      '--project',
      '@self',
    ])
  })

  it('swaps the words that say where to look', () => {
    const argv = ['node', 'delete', '--kind', 'note', '--all', '--space', 'Review']
    expect(previewedWords(whole(argv))).toEqual([
      'opencove',
      'node',
      'delete',
      '--kind',
      'note',
      '--all',
      '--project',
      '@self',
    ])
    expect(
      previewedWords(whole(['node', 'delete', '--kind', 'note', '--all', '--root-canvas'])),
    ).not.toContain('--root-canvas')
  })

  it('keeps --root-canvas where it is the destination', () => {
    const argv = ['node', 'move', '--kind', 'note', '--all', '--space', 'Review', '--root-canvas']
    expect(previewedWords(whole(argv, { rootCanvasScope: false }))).toEqual([
      'opencove',
      'node',
      'move',
      '--kind',
      'note',
      '--all',
      '--root-canvas',
      '--project',
      '@self',
    ])
  })
})

describe('the command without the wait', () => {
  const argv = ['node', 'create', 'agent', '--provider', 'pi']

  it('drops the wait and what needs it, in every spelling', () => {
    expect(
      withoutWait([...argv, '--prompt', 'Say hi', '--wait=true', '--no-read', '--timeout', '2m']),
    ).toBe("opencove node create agent --provider pi --prompt 'Say hi'")
  })

  it('has no command for a prompts file as a whole: the file needs the wait', () => {
    expect(withoutWait([...argv, '--prompts-file', 'p.json', '--wait'])).toBeUndefined()
  })

  it('starts one entry of a prompts file with its own prompt and title', () => {
    const line = withoutWait([...argv, '--prompts-file=p.json', '--wait', '--read'], {
      prompt: 'Say hi',
      title: 'Greeter',
    })
    expect(line).toBe("opencove node create agent --provider pi --prompt 'Say hi' --title Greeter")
  })
})
