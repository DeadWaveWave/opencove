// @vitest-environment node
/**
 * A `next` that repeats the caller's own command and would write keeps where the caller said to
 * look and which kinds they named (--project, --space, --space-name, --root-canvas, --kind): the
 * caller's value, the ID it resolved to, or a candidate the answer lists. Any other such line is
 * offered as a preview, or not at all when the command cannot preview.
 */
import { describe, expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { globals, parse } from '../../../src/app/cli/core/args'
import type { Command } from '../../../src/app/cli/core/command'
import { commandWrites } from '../../../src/app/cli/core/commandWrites'
import { CliError } from '../../../src/app/cli/core/errors'
import {
  intentKept,
  resultIntentNext,
  withIntentNext,
  type CallerIntent,
} from '../../../src/app/cli/core/intentNext'
import { commandLine } from '../../../src/app/cli/core/shellWord'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'

const env = {}
const MAIN = 'space-123456'
const PROJECT = 'project-123456'
const byPath = (path: string) => commands.find(c => c.path.join(' ') === path)!
const nodeDelete = byPath('node delete')

/** The intent of `opencove <path> <argv>`; `resolved` holds the IDs selectors resolved to. */
function intentOf(
  command: Command,
  argv: string[],
  resolved: Record<string, unknown> = {},
): CallerIntent {
  const typed = parse(
    argv,
    { ...globals, ...command.options },
    [...command.path],
    command,
    env,
  ).values
  return { command, typed, current: { ...typed, ...resolved } }
}

const line = (...words: string[]) => commandLine('opencove', ...words)
const del = (...words: string[]) => line('node', 'delete', ...words)
const kept = (lines: string[], intent: CallerIntent | undefined, candidates?: Set<string>) =>
  intentKept(lines, intent, commands, env, candidates)

/** The line's words end with exactly one --dry-run and are otherwise the words given. */
function expectPreviewOf(printed: string, original: string) {
  const words = decodeShellWords(printed)!
  expect(words.at(-1)).toBe('--dry-run')
  expect(words.filter(word => word === '--dry-run')).toHaveLength(1)
  expect(words.slice(0, -1)).toEqual(decodeShellWords(original))
}

describe('a line that keeps the caller’s intent passes unchanged', () => {
  it.each([
    {
      name: 'the same values',
      argv: ['--node', 'n', '--space', 'Main', '--kind', 'note'],
      next: del('--node', 'node-aaaa', '--space', 'Main', '--kind', 'note'),
    },
    {
      name: 'the ID a Space name resolved to',
      argv: ['--node', 'n', '--space', 'Main'],
      next: del('--node', 'node-aaaa', '--space', MAIN),
    },
    {
      name: 'the ID a project name resolved to',
      argv: ['--node', 'n', '--project', 'Project'],
      next: del('--node', 'node-aaaa', '--project', PROJECT),
    },
    {
      name: '--root-canvas kept',
      argv: ['--kind', 'note', '--all', '--root-canvas'],
      next: del('--kind', 'note', '--all', '--root-canvas'),
    },
    {
      name: 'kinds in another order and spelling',
      argv: ['--kind', 'note', '--kind', 'task', '--all'],
      next: del('--kind', 'task,note', '--all'),
    },
    {
      name: 'nothing scoped, nothing added',
      argv: ['--node', 'n'],
      next: del('--node', 'node-aaaa'),
    },
  ])('$name', ({ argv, next }) => {
    const intent = intentOf(nodeDelete, argv, { space: MAIN, project: PROJECT })
    expect(kept([next], intent)).toEqual([next])
  })

  it('a candidate ID the answer lists', () => {
    const intent = intentOf(nodeDelete, ['--node', 'n', '--space', 'Main'], { space: MAIN })
    const next = del('--node', 'node-aaaa', '--space', 'space-review1')
    expect(kept([next], intent, new Set(['space-review1']))).toEqual([next])
    expectPreviewOf(kept([next], intent)[0], next)
  })
})

describe('a line that drops or changes the caller’s intent becomes a preview', () => {
  it.each([
    {
      name: 'dropped --project',
      argv: ['--node', 'n', '--project', 'Project'],
      next: del('--node', 'node-aaaa'),
    },
    {
      name: 'changed --space',
      argv: ['--node', 'n', '--space', 'Main'],
      next: del('--node', 'node-aaaa', '--space', 'Review'),
    },
    {
      name: 'dropped --kind',
      argv: ['--node', 'n', '--kind', 'note'],
      next: del('--node', 'node-aaaa'),
    },
    {
      name: 'narrowed --kind',
      argv: ['--kind', 'note', '--kind', 'task', '--all'],
      next: del('--kind', 'note', '--all'),
    },
    {
      name: 'dropped --root-canvas',
      argv: ['--kind', 'note', '--all', '--root-canvas'],
      next: del('--kind', 'note', '--all'),
    },
    {
      name: 'an added --space the caller did not name',
      argv: ['--node', 'n'],
      next: del('--node', 'node-aaaa', '--space', 'Review'),
    },
  ])('$name', ({ argv, next }) => {
    const intent = intentOf(nodeDelete, argv, { space: MAIN, project: PROJECT })
    const offered = kept([next], intent)
    expect(offered).toHaveLength(1)
    expectPreviewOf(offered[0], next)
  })

  it('drops the line when the command writes and cannot preview', () => {
    const writer = commands.find(
      c =>
        commandWrites(c) &&
        !c.options?.['dry-run'] &&
        c.options?.space &&
        c.options?.node &&
        !c.positionals?.some(p => p.required),
    )
    expect(writer).toBeDefined()
    const path = writer!.path
    const intent = intentOf(writer!, ['--node', 'n', '--space', 'Main'], { space: MAIN })
    const keptLine = line(...path, '--node', 'node-aaaa', '--space', MAIN)
    const droppedLine = line(...path, '--node', 'node-aaaa')
    expect(kept([droppedLine, keptLine], intent)).toEqual([keptLine])
  })
})

describe('lines that are not a write of the caller’s command pass unchanged', () => {
  const intent = intentOf(nodeDelete, ['--node', 'n', '--space', 'Main'], { space: MAIN })

  it.each([
    ['a preview', del('--node', 'node-aaaa', '--dry-run')],
    ['help', del('--help')],
    ['a read', line('node', 'get', '--node', 'node-aaaa')],
    ['another command that writes', line('node', 'move', '--node', 'node-aaaa', '--to', 'X')],
    ['text that is not a command', 'Open the app and look'],
    ['a line the strict decoder cannot read', 'opencove node delete --node $(pick)'],
  ])('%s', (_name, next) => {
    expect(kept([next], intent)).toEqual([next])
  })

  it('collapses duplicates', () => {
    const dropped = del('--node', 'node-aaaa')
    const read = line('node', 'get', '--node', 'node-aaaa')
    const offered = kept([read, dropped, read, dropped], intent)
    expect(offered).toHaveLength(2)
    expect(offered[0]).toBe(read)
    expectPreviewOf(offered[1], dropped)
  })

  it('returns every line as it is without an intent', () => {
    const lines = [del('--node', 'node-aaaa'), del('--node', 'node-aaaa')]
    expect(kept(lines, undefined)).toEqual(lines)
  })
})

describe('withIntentNext', () => {
  const intent = intentOf(nodeDelete, ['--node', 'n', '--project', 'Project'], {
    project: PROJECT,
  })
  const dropped = del('--node', 'node-aaaa')
  const read = line('node', 'get', '--node', 'node-aaaa')

  it('rewrites error.next and details.next on the same error', () => {
    const error = new CliError(
      'node.not_found',
      1,
      'Nope',
      undefined,
      {
        next: [dropped, read],
      },
      undefined,
      [read, dropped],
    )
    expect(withIntentNext(error, intent, commands, env)).toBe(error)
    expect(error.next).toHaveLength(2)
    expect(error.next![0]).toBe(read)
    expectPreviewOf(error.next![1], dropped)
    const details = error.details as { next: string[] }
    expect(details.next[1]).toBe(read)
    expectPreviewOf(details.next[0], dropped)
  })

  it('keeps a line naming a candidate the details list', () => {
    const elsewhere = del('--node', 'node-aaaa', '--project', 'project-app001')
    const error = new CliError(
      'node.not_found',
      1,
      'Nope',
      undefined,
      { candidates: [{ id: 'project-app001' }, { id: 7 }, null] },
      undefined,
      [elsewhere],
    )
    withIntentNext(error, intent, commands, env)
    expect(error.next).toEqual([elsewhere])
  })

  it('leaves error.next undefined when every line is dropped', () => {
    const noteAppend = byPath('note append')
    const appendIntent = intentOf(noteAppend, ['--node', 'n', '--space', 'Main'], { space: MAIN })
    const error = new CliError('x', 1, 'Nope', undefined, undefined, undefined, [
      line('note', 'append', '--node', 'node-aaaa', '--text', 'hi'),
    ])
    withIntentNext(error, appendIntent, commands, env)
    expect(error.next).toBeUndefined()
  })

  it('returns the error as it is without an intent', () => {
    const error = new CliError('x', 1, 'Nope', undefined, undefined, undefined, [dropped])
    expect(withIntentNext(error, undefined, commands, env)).toBe(error)
    expect(error.next).toEqual([dropped])
  })
})

describe('resultIntentNext', () => {
  const intent = intentOf(nodeDelete, ['--node', 'n', '--project', 'Project'], {
    project: PROJECT,
  })
  const dropped = del('--node', 'node-aaaa')

  it('rewrites a result’s top-level next', () => {
    const result = resultIntentNext({ changed: 0, next: [dropped] }, intent, commands, env)
    expect(result.changed).toBe(0)
    expect(result.next).toHaveLength(1)
    expectPreviewOf(result.next[0], dropped)
  })

  it('removes the key when nothing is left', () => {
    const noteAppend = byPath('note append')
    const appendIntent = intentOf(noteAppend, ['--node', 'n', '--space', 'Main'], { space: MAIN })
    const result = resultIntentNext(
      { ok: true, next: [line('note', 'append', '--node', 'node-aaaa', '--text', 'hi')] },
      appendIntent,
      commands,
      env,
    )
    expect(result).toEqual({ ok: true })
    expect(Object.hasOwn(result, 'next')).toBe(false)
  })

  it.each([
    ['a string', 'text'],
    ['null', null],
    ['an array', [{ next: [dropped] }]],
    ['an object without next', { changed: 1 }],
    ['an object whose next is not a list of lines', { next: [1, 2] }],
  ])('returns %s as it is', (_name, value) => {
    expect(resultIntentNext(value, intent, commands, env)).toBe(value)
  })

  it('returns a result as it is without an intent', () => {
    const value = { next: [dropped] }
    expect(resultIntentNext(value, undefined, commands, env)).toBe(value)
  })
})
