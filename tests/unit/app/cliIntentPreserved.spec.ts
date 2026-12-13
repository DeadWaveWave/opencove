// @vitest-environment node
/**
 * Through the real CLI: every `next` that repeats the caller's command and would write keeps
 * where the caller said to look and which kinds they named. Judged by a checker of its own that
 * reads the printed lines word by word.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const review = { ...space, id: 'space-review1', name: 'Review' }
const app = { ...project, id: 'project-app001', name: 'App' }
const make = (id: string, title: string, spaceId: string | null, projectId = project.id) => ({
  ...node,
  id,
  title,
  kind: 'note',
  spaceId,
  projectId,
  data: { kind: 'note', text: '' },
  frame: { x: 0, y: 0, width: 200, height: 160 },
})
/** Blocker is in the caller's Space, Faraway in Review, Distant in another project. */
const nodes = [
  make('node-blocker1', 'Blocker', space.id),
  make('node-faraway1', 'Faraway', review.id),
  make('node-distant1', 'Distant', null, app.id),
  { ...node, data: { kind: 'terminal' }, frame: { x: 0, y: 0, width: 200, height: 160 } },
]

function fixture() {
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  f.values['project.list'] = { projects: [project, app] }
  const fetch = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? 'null'))
    if (request?.id !== 'node.list' && request?.id !== 'node.get') {
      return fetch(url, init)
    }
    f.requests.push(request)
    const payload = request.payload
    if (request.id === 'node.get') {
      const found = nodes.find(n => n.id === payload.nodeId)
      return new Response(
        JSON.stringify(
          found
            ? { ok: true, value: { node: found } }
            : { ok: false, error: { code: 'node.not_found' } },
        ),
      )
    }
    const projectId = payload.projectId ?? project.id
    const spaceId: string | undefined = payload.space?.spaceId
    const kinds = payload.kind === undefined ? undefined : [payload.kind].flat()
    const listed = nodes.filter(
      n =>
        n.projectId === projectId &&
        (!spaceId || n.spaceId === spaceId) &&
        (!kinds || kinds.includes(n.kind)),
    )
    return new Response(
      JSON.stringify({
        ok: true,
        value: { projectId, ...(spaceId ? { spaceId } : {}), revision: 1, nodes: listed },
      }),
    )
  }
  return f
}

// ---- The checker ----------------------------------------------------------------------------

const SCOPE_OPTIONS = ['project', 'space', 'space-name', 'root-canvas', 'kind'] as const
/** The fixture's ID for each value a caller may type. */
const ids: Record<string, string> = { Main: space.id, Review: review.id, Project: project.id }

function nextLines(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach(item => nextLines(item, found))
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'next' && Array.isArray(item)) {
        found.push(...item.filter((line): line is string => typeof line === 'string'))
      } else {
        nextLines(item, found)
      }
    }
  }
  return found
}

/** The answer's printed JSON: the result on stdout, else the error's last stderr line. */
function answer(f: ReturnType<typeof fixture>): unknown {
  const out = f.out().trim()
  return out ? JSON.parse(out) : JSON.parse(f.err().trim().split('\n').at(-1)!)
}

/** Words before the `--` separator. */
const optionsOf = (words: string[]) => {
  const end = words.indexOf('--')
  return end === -1 ? words : words.slice(0, end)
}

/** Every value of `--name value` and `--name=value` in the words. */
function valuesOf(words: string[], name: string): string[] {
  return words.flatMap((word, index) =>
    word === `--${name}` && words[index + 1] !== undefined
      ? [words[index + 1]]
      : word.startsWith(`--${name}=`)
        ? [word.slice(name.length + 3)]
        : [],
  )
}

/** Whether the decoded line runs the caller's command (same path, not a longer one). */
function repeats(words: string[] | null, path: readonly string[]): words is string[] {
  if (!words || words[0] !== 'opencove') {
    return false
  }
  const after = words[1 + path.length]
  return (
    path.every((word, index) => words[1 + index] === word) &&
    (after === undefined || after.startsWith('-'))
  )
}

const writes = (words: string[]) =>
  !optionsOf(words).some(word => word === '--dry-run' || word === '--help')

/** The lines that would write the caller's command without what the caller typed to scope it. */
function scopeLosses(lines: string[], argv: string[], path: readonly string[]): string[] {
  const typed = optionsOf(argv.slice(path.length))
  return lines.flatMap(line => {
    const words = decodeShellWords(line)
    if (!repeats(words, path) || !writes(words)) {
      return []
    }
    const options = optionsOf(words.slice(1 + path.length))
    const lost = SCOPE_OPTIONS.filter(name => {
      if (name === 'root-canvas') {
        return typed.includes('--root-canvas') && !options.includes('--root-canvas')
      }
      return valuesOf(typed, name).some(value => {
        const offered = valuesOf(options, name)
        return !offered.includes(value) && !offered.includes(ids[value])
      })
    })
    return lost.length ? [`${line}  (lost ${lost.join(', ')})`] : []
  })
}

// ---- The matrix -----------------------------------------------------------------------------

type Way = 'guess' | 'outside' | 'destination' | 'elsewhere' | 'several'
interface Case {
  label: string
  way: Way
  path: string[]
  argv: string[]
  typedProject: boolean
}

const verbs = [
  { path: ['node', 'delete'], extra: [] as string[], filter: ['--title', 'Faraway'] },
  { path: ['node', 'move'], extra: ['--to', 'Review'], filter: ['--title', 'Faraway'] },
  // A filtered update shares only --color, --width, --height and --pinned.
  { path: ['node', 'update'], extra: ['--title', 'New'], filter: [] as string[] },
]
const scopes: Record<string, string[]> = {
  none: [],
  space: ['--space', 'Main'],
  project: ['--project', 'Project'],
  'root-canvas': ['--root-canvas'],
  kind: ['--kind', 'note'],
}

function cases(): Case[] {
  const all: Case[] = []
  const add = (way: Way, path: string[], scope: string, argv: string[]) =>
    all.push({
      label: `${way} · ${scope} · ${argv.join(' ')}`,
      way,
      path,
      argv: [...path, ...argv],
      typedProject: argv.includes('--project'),
    })
  for (const { path, extra, filter } of verbs) {
    const verb = path[1]
    for (const [scope, words] of Object.entries(scopes)) {
      // --node takes no --root-canvas (for a move it is the destination, beside --to).
      if (scope !== 'root-canvas') {
        add('guess', path, scope, ['--node', 'Blockr', ...extra, ...words])
        add('guess', path, scope, ['--node', 'Blockr', ...extra, ...words, '--dry-run', 'false'])
      }
      // An exact ID in another project is refused without a next ("Drop --project …").
      const outside: Record<string, string[][]> = {
        space: [
          ['Faraway', ...words],
          ['node-faraway1', ...words],
        ],
        project: [['Distant', ...words]],
        kind: [
          ['Faraway', ...words, '--space', 'Main'],
          ['node-faraway1', ...words, '--space', 'Main'],
        ],
      }
      for (const [selector, ...around] of outside[scope] ?? []) {
        add('outside', path, scope, ['--node', selector, ...extra, ...around])
      }
      if (verb === 'move' && ['none', 'project', 'kind'].includes(scope)) {
        add('destination', path, scope, ['--node', 'Blocker', '--space', 'Review', ...words])
      }
      const filtered = verb === 'update' ? ['--color', 'red'] : extra
      const destinationClash = verb === 'move' && scope === 'root-canvas'
      if (['none', 'space', 'root-canvas'].includes(scope) && !destinationClash) {
        add('elsewhere', path, scope, ['--kind', 'note', ...filter, ...filtered, ...words, '--all'])
      }
      if (scope !== 'kind' && !destinationClash) {
        add('several', path, scope, ['--kind', 'note', ...filtered, ...words])
      }
    }
  }
  return all
}

const matrix = cases()

describe('a next that repeats the caller’s command keeps the caller’s scope', () => {
  it('covers enough cases', () => {
    expect(matrix.length).toBeGreaterThanOrEqual(30)
  })

  it.each(matrix)('$label', async ({ way, path, argv, typedProject }) => {
    const f = fixture()
    await run(argv, f.io)
    const lines = nextLines(answer(f))
    expect(lines.length, 'the answer offers a next').toBeGreaterThan(0)
    expect(scopeLosses(lines, argv, path)).toEqual([])
    const decoded = lines.map(line => decodeShellWords(line))
    if (way === 'guess' || way === 'outside') {
      expect(decoded[0]?.slice(0, 3)).toEqual(['opencove', 'node', 'get'])
      const realWrites = decoded.filter(words => repeats(words, path) && writes(words))
      expect(realWrites).toEqual([])
      expect(decoded.some(words => repeats(words, path))).toBe(true)
    }
    if (argv.includes('false')) {
      expect(decoded.flatMap(words => words ?? [])).not.toContain('false')
    }
    if (way === 'destination') {
      const move = decoded.find(words => repeats(words, path))!
      expect(valuesOf(move, 'to')).toEqual(['Review'])
      expect(move).toContain('--dry-run')
      if (typedProject) {
        expect(valuesOf(move, 'project')).toEqual(['Project'])
      }
    }
    if (way !== 'elsewhere') {
      // Only a filter confirmed with --all writes (what matched where the caller looked).
      const written = f.requests.filter(r =>
        ['node.delete', 'node.move', 'node.update'].includes(r.id),
      )
      expect(written).toEqual([])
    }
  })
})
