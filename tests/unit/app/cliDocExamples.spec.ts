// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import type { CliIo } from '../../../src/app/cli/core/io'

/**
 * Every `opencove …` line in a fenced code block of the CLI docs and the bundled skill must parse
 * against the command registry: the command path resolves and its options and positionals are
 * accepted; so must every `opencove …` code span in a table row. Synopsis lines (with `<placeholder>`, `[optional]` or `…`) are not commands and are
 * skipped. Commands that act on this machine without a Worker (worker, runtime) are not run.
 */
const SOURCES = [
  ...readdirSync('docs/cli')
    .filter(name => name.endsWith('.md'))
    .map(name => join('docs/cli', name)),
  'src/app/cli/skill/SKILL.md',
  ...readdirSync('src/app/cli/skill/topics').map(name => join('src/app/cli/skill/topics', name)),
]
const LOCAL_ONLY = /^opencove (worker|runtime|pty attach)\b/
const SYNOPSIS = /<[^>]*>|\[|…|\.\.\.|\$/

function shellWords(line: string): string[] {
  const words: string[] = []
  let word: string | null = null
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (char === ' ') {
      if (word !== null) {
        words.push(word)
      }
      word = null
    } else if (char === "'") {
      const end = line.indexOf("'", i + 1)
      word = (word ?? '') + line.slice(i + 1, end)
      i = end
    } else if (char === '"') {
      let value = ''
      for (i += 1; line[i] !== '"'; i += 1) {
        if (line[i] === '\\' && /["\\$`]/.test(line[i + 1])) {
          i += 1
        }
        value += line[i]
      }
      word = (word ?? '') + value
    } else {
      word = (word ?? '') + char
    }
  }
  if (word !== null) {
    words.push(word)
  }
  return words
}

/** The `opencove …` part of each fenced code line, without a trailing pipe or comment. */
function exampleLines(path: string): string[] {
  const lines: string[] = []
  let fenced = false
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    if (raw.trimStart().startsWith('```')) {
      fenced = !fenced
      continue
    }
    if (!fenced && raw.startsWith('|')) {
      // Table cells: each `opencove …` code span is a command too.
      for (const [, span] of raw.matchAll(/`(opencove [^`]+)`/g)) {
        if (!SYNOPSIS.test(span) && !LOCAL_ONLY.test(span)) {
          lines.push(span)
        }
      }
      continue
    }
    const at = raw.indexOf('opencove ')
    if (!fenced || at < 0 || !/^(\s*|.*\|\s*)$/.test(raw.slice(0, at))) {
      continue
    }
    const command = raw
      .slice(at)
      .replace(/\s+#\s.*$/, '')
      .replace(/\s+\|\s.*$/, '')
      .trim()
    if (!SYNOPSIS.test(command) && !LOCAL_ONLY.test(command)) {
      lines.push(command)
    }
  }
  return lines
}

function offlineIo() {
  let stderr = ''
  const io: CliIo = {
    stdout: { write: () => undefined },
    stderr: { write: text => void (stderr += text) },
    // An agent's terminal: commands that default to @self resolve it from the Worker.
    env: {
      OPENCOVE_ENV: '1',
      OPENCOVE_CONTROL_URL: 'http://127.0.0.1:9',
      OPENCOVE_CONTROL_TOKEN: 'token',
      OPENCOVE_NODE_ID: 'node-123',
      OPENCOVE_SESSION_ID: 'session-123',
      OPENCOVE_PROJECT_ID: 'project-123',
      OPENCOVE_SPACE_ID: 'space-123',
    },
    now: Date.now,
    fetch: vi.fn(async () => {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'ECONNREFUSED' },
      })
    }),
    readTextFile: vi.fn(async (path: string) => {
      if (path.endsWith('.cursor')) {
        throw Object.assign(new Error('not found'), { code: 'ENOENT' })
      }
      if (!path.endsWith('.json')) {
        return 'Example text'
      }
      return /prompts|assignments|delegations/.test(path) ? '[{"prompt":"Review the tests"}]' : '{}'
    }),
    readStdinText: vi.fn(async () => 'Example text'),
  }
  return { io, stderr: () => stderr }
}

it.each(SOURCES)('every command example in %s parses', async path => {
  for (const line of exampleLines(path)) {
    const f = offlineIo()
    const code = await run(shellWords(line).slice(1), f.io)
    expect(code === 2 ? f.stderr() : '', `${path}: ${line}`).toBe('')
  }
})

it('finds the examples it checks', () => {
  expect(exampleLines('src/app/cli/skill/SKILL.md').length).toBeGreaterThan(10)
  expect(shellWords(`opencove terminal run "node -e \\"console.log('ok')\\"" --wait`)).toEqual([
    'opencove',
    'terminal',
    'run',
    `node -e "console.log('ok')"`,
    '--wait',
  ])
})
