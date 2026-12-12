// @vitest-environment node
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { parse } from '../../../src/app/cli/core/args'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, space } from './cliIdentity.helpers'

it.each([
  ['text', '-v'],
  ['title', '--draft'],
  ['text', '-'],
  ['requirement', '--review'],
  ['prompt', '-check'],
])('takes --%s value %s literally', (key, value) => {
  expect(
    parse([`--${key}`, value], { [key]: { type: 'string', description: key } }).values[key],
  ).toBe(value)
})
it('keeps boolean flags, unknown options and positional delimiters strict', () => {
  const specs = {
    text: { type: 'string' as const, description: 'Text' },
    pretty: { type: 'boolean' as const, description: 'Pretty' },
  }
  expect(() => parse(['--pretty', '--unknown'], specs)).toThrow('Unknown option --unknown')
  expect(() => parse(['--text', 'hello', '--unknown'], specs)).toThrow('Unknown option --unknown')
  expect(parse(['--', '--text', '-v'], specs).positionals).toEqual(['--text', '-v'])
  expect(parse(['--pretty', 'word'], specs)).toMatchObject({
    values: { pretty: true },
    positionals: ['word'],
  })
})
it('preserves command discovery, duplicate detection and file variants', async () => {
  const f = identityFixture(false)
  expect(
    await run(
      [
        'node',
        'create',
        'note',
        '--space',
        space.id,
        '--text',
        '-v is verbose',
        '--title',
        '--draft',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'node.create')?.payload).toMatchObject({
    title: '--draft',
    data: { text: '-v is verbose' },
  })
  expect(() =>
    parse(['--text', '-v', '--text', 'again'], { text: { type: 'string', description: 'Text' } }),
  ).toThrow('only be specified once')
  expect(
    parse(['--text-file', '-file'], {
      text: { type: 'string', description: 'Text', fileVariant: true },
    }).values['text-file'],
  ).toBe('-file')
})

it.each([
  ['ENOENT', 'no such file'],
  ['EISDIR', 'it is a directory'],
  ['EACCES', 'permission denied'],
])(
  'a value file that cannot be read (%s) names the path it was read as and why',
  async (code, why) => {
    const f = identityFixture(false)
    f.io.readTextFile = async () => {
      throw Object.assign(new Error(`${code}: cannot read`), { code })
    }
    const file = 'notes/summary.txt'
    expect(
      await run(['node', 'create', 'note', '--space', space.id, '--text-file', file], f.io),
    ).toBe(2)
    const { error } = JSON.parse(f.err().trim().split('\n').at(-1)!)
    expect(error.message).toBe(
      `Unable to read --text-file: ${file} (${why}: ${resolve(file)}). Nothing was changed.`,
    )
    expect(error.hint).toBe('A relative path is read from the directory the command runs in.')
    expect(f.requests.some(request => request.id === 'node.create')).toBe(false)
  },
)

it('a value file given by its full path, or one that fails for another reason, says only what is known', async () => {
  const read = async (file: string, failure: Error) => {
    const f = identityFixture(false)
    f.io.readTextFile = async () => {
      throw failure
    }
    expect(
      await run(['node', 'create', 'note', '--space', space.id, '--text-file', file], f.io),
    ).toBe(2)
    return JSON.parse(f.err().trim().split('\n').at(-1)!).error
  }
  const full = resolve('notes/summary.txt')
  const missing = await read(full, Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
  expect(missing.message).toBe(
    `Unable to read --text-file: ${full} (no such file). Nothing was changed.`,
  )
  expect(missing.hint).toBeUndefined()
  const other = await read('notes/summary.txt', new Error('read failed'))
  expect(other.message).toBe(
    `Unable to read --text-file: notes/summary.txt (read as ${full}). Nothing was changed.`,
  )
  expect(other.hint).toBe('A relative path is read from the directory the command runs in.')
})
