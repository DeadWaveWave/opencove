// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { shellWord } from '../../../src/shared/utils/shellWord'
import {
  decodeShellWords,
  powerShellWord,
  renderShellCommand,
} from '../../../src/shared/utils/shellCommand'

/** Values a title, Space name, path or search text can carry. */
const HOSTILE = [
  'Review',
  'two words',
  "it's",
  "Today's plan",
  'say "hi"',
  `it's "quoted"`,
  '$(id)',
  "it's $(id)",
  '`id`',
  "it's `id`",
  'a; rm -rf x',
  "x'; calc; '",
  'a & b',
  'a | b',
  '%PATH%',
  "it's %PATH%",
  'wow!',
  "it's !1",
  'line one\nline two',
  "it's\r\nmore",
  'naïve 日本 ✓',
  'it’s smart', // U+2019: a single quote to PowerShell
  "it's “quoted”", // U+201C/D: double quotes to PowerShell
  '-rf',
  '--',
  '@self',
  '@parent',
  'a,b',
  'C:\\Users\\Review',
  "C:\\Users\\it's",
  '',
  "'",
  "''",
  '"',
  'a+b',
  "\\'; touch x #",
  'ends in \\',
  'a\\\\b',
  "it's \\$x",
  'http://\\S+',
  'output:http://\\S+',
  '\\d+\\.\\d+',
  'a\\',
  '\\',
  '\\\\',
  "a\\'b",
  '\\n',
  'C:\\Users\\dev',
  "it's \\d+",
]

/** Random strings over the characters that break shell quoting. */
function hostileSamples(count: number): string[] {
  const alphabet = ["'", '\\', '"', '$', '`', ' ', ';', '#', '\n', 'a', 'b']
  let seed = 7
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  return Array.from({ length: count }, () =>
    Array.from(
      { length: Math.floor(random() * 9) },
      () => alphabet[Math.floor(random() * alphabet.length)],
    ).join(''),
  )
}

/** The single-quoted pieces of a canonical word (outside them, \' is an escaped apostrophe). */
function singleQuotedPieces(word: string): string[] {
  const pieces: string[] = []
  for (let index = 0; index < word.length; index += 1) {
    if (word[index] === '\\') {
      index += 1
    } else if (word[index] === '"') {
      index = word.indexOf('"', index + 1)
    } else if (word[index] === "'") {
      const close = word.indexOf("'", index + 1)
      pieces.push(word.slice(index + 1, close))
      index = close
    }
  }
  return pieces
}

/** PowerShell's quoting rules, as its tokenizer applies them to one argument. */
const PS_SINGLE = /['\u2018\u2019\u201a\u201b]/
const PS_DOUBLE = /["\u201c\u201d\u201e]/
function powerShellArgument(word: string): string {
  if (PS_SINGLE.test(word[0] ?? '')) {
    let value = ''
    for (let index = 1; index < word.length; index += 1) {
      const char = word[index]
      if (PS_SINGLE.test(char)) {
        if (PS_SINGLE.test(word[index + 1] ?? '')) {
          value += char
          index += 1
          continue
        }
        expect(index).toBe(word.length - 1)
        return value
      }
      value += char
    }
    throw new Error(`unterminated: ${word}`)
  }
  if (PS_DOUBLE.test(word[0] ?? '')) {
    const inner = word.slice(1, -1)
    expect(PS_DOUBLE.test(word.at(-1) ?? '')).toBe(true)
    // Only values with nothing special inside double quotes may use them.
    expect(inner).not.toMatch(/["\u201c\u201d\u201e$`]/)
    return inner
  }
  expect(word).toMatch(/^[A-Za-z0-9_./:=+-]+$/)
  // A bare `--` ends a PowerShell function's parameters; it is never a bare value.
  expect(word).not.toBe('--')
  return word
}

describe('the canonical word', () => {
  it.each(HOSTILE)('decodes back to the value: %j', value => {
    expect(decodeShellWords(`opencove node get --node ${shellWord(value)}`)).toEqual([
      'opencove',
      'node',
      'get',
      '--node',
      value,
    ])
  })

  it('keeps today’s forms where the value has no apostrophe', () => {
    expect(shellWord('Review')).toBe('Review')
    expect(shellWord('id,title')).toBe('id,title')
    expect(shellWord('@self')).toBe('"@self"')
    expect(shellWord('two words')).toBe("'two words'")
    expect(shellWord('$(id)')).toBe("'$(id)'")
    expect(shellWord('')).toBe("''")
  })

  it('double-quotes an apostrophe when nothing else is special, else falls back to POSIX', () => {
    expect(shellWord("Today's plan")).toBe('"Today\'s plan"')
    expect(shellWord("it's $(id)")).toBe(`'it'\\''s $(id)'`)
    expect(shellWord("it's %PATH%")).toBe(`'it'\\''s %PATH%'`)
    expect(shellWord("it's “quoted”")).toBe(`'it'\\''s “quoted”'`)
  })

  it.runIf(process.platform !== 'win32')('means the value in a real sh', () => {
    for (const value of HOSTILE) {
      expect(
        execFileSync('sh', ['-c', `printf %s ${shellWord(value)}`], { encoding: 'utf8' }),
      ).toBe(value)
    }
  })
})

describe('the canonical word over hostile strings', () => {
  const samples = [...HOSTILE, ...hostileSamples(300)]

  it("keeps only a lone backslash before an ordinary character inside single quotes (fish reads \\' and \\\\ there)", () => {
    for (const value of samples) {
      for (const piece of singleQuotedPieces(shellWord(value))) {
        // Each backslash is single, not the piece's last character, and not before a quote.
        expect(piece, `${JSON.stringify(value)} → ${shellWord(value)}`).not.toMatch(/\\\\|\\'|\\$/)
      }
    }
  })

  it('decodes back to the value', () => {
    for (const value of samples) {
      expect(decodeShellWords(`opencove x ${shellWord(value)}`)).toEqual(['opencove', 'x', value])
    }
  })

  it.runIf(process.platform !== 'win32')('means the value in a real sh', () => {
    for (const value of samples) {
      expect(
        execFileSync('sh', ['-c', `printf %s ${shellWord(value)}`], { encoding: 'utf8' }),
      ).toBe(value)
    }
  })

  const fish = spawnSync('fish', ['-c', 'exit 0']).status === 0
  it.runIf(fish)('means the value in a real fish', () => {
    // One fish process for every value, each ended by a NUL: starting fish 300 times is slow.
    const script = samples.map(value => `printf '%s\\0' ${shellWord(value)}`).join('\n')
    const out = execFileSync('fish', ['-c', script], { encoding: 'utf8' })
    expect(out.split('\0').slice(0, -1)).toEqual(samples)
  })

  it('keeps a regex readable and splits off every other backslash run', () => {
    expect(shellWord('output:http://\\S+')).toBe("'output:http://\\S+'")
    expect(shellWord('C:\\Users\\Review')).toBe("'C:\\Users\\Review'")
    expect(shellWord('\\d+\\.\\d+')).toBe("'\\d+\\.\\d+'")
    expect(shellWord('a\\\\b')).toBe('a"\\\\\\\\"b')
    expect(shellWord('a\\')).toBe('a"\\\\"')
    expect(shellWord("a\\'b")).toBe(`a"\\\\""'b"`)
    expect(shellWord("it's \\d+")).toBe(`'it'\\''s \\d+'`)
    expect(shellWord("\\'; touch x #")).toBe(`"\\\\""'; touch x #"`)
    expect(shellWord('ends in \\')).toBe(`'ends in '"\\\\"`)
  })
})

describe('the strict decoder', () => {
  it.each([
    'opencove node get --node x; id',
    'opencove node get --node x | id',
    'opencove node get --node x && id',
    'opencove node get --node $(id)',
    'opencove node get --node `id`',
    "opencove node get --node 'open",
    'opencove node get --node "open',
    'opencove node get --node "plain"',
    'opencove node get --node "it\'s $HOME"',
    'opencove node get --node "it\'s \\"x\\""',
    "opencove node get --node 'a''b'",
    "opencove node get --node 'a'b",
    'opencove node get --node <selector>',
    'opencove node get --node @self',
  ])('returns null for %j', command => {
    expect(decodeShellWords(command)).toBeNull()
  })
})

describe('the PowerShell rendering', () => {
  it.each(HOSTILE)('round-trips through PowerShell quoting: %j', value => {
    const word = powerShellWord(value)
    expect(powerShellArgument(word)).toBe(value)
  })

  it('renders five example values', () => {
    const render = (value: string) =>
      renderShellCommand(`opencove node get --node ${shellWord(value)}`, 'powershell')
    expect(render('Review')).toBe('opencove node get --node Review')
    expect(render('@self')).toBe("opencove node get --node '@self'")
    expect(render('id,title')).toBe("opencove node get --node 'id,title'")
    expect(render("Today's plan")).toBe('opencove node get --node "Today\'s plan"')
    expect(render("x'; calc; '")).toBe(`opencove node get --node "x'; calc; '"`)
    expect(render("it's $(id)")).toBe("opencove node get --node 'it''s $(id)'")
    expect(render('it’s $x')).toBe("opencove node get --node 'it’’s $x'")
  })

  it('leaves a command it cannot decode, and POSIX output, unchanged', () => {
    expect(renderShellCommand('opencove node get --node <selector>', 'powershell')).toBe(
      'opencove node get --node <selector>',
    )
    const posix = `opencove node get --node ${shellWord("it's $(id)")}`
    expect(renderShellCommand(posix, 'posix')).toBe(posix)
  })

  it('renders every canonical word as the word pwsh is checked with below', () => {
    for (const value of HOSTILE) {
      expect(renderShellCommand(`opencove x ${shellWord(value)}`, 'powershell')).toBe(
        `opencove x ${powerShellWord(value)}`,
      )
    }
  })

  it('is idempotent', () => {
    for (const value of HOSTILE) {
      const once = renderShellCommand(`opencove x ${shellWord(value)}`, 'powershell')
      expect(renderShellCommand(once, 'powershell')).toBe(once)
    }
  })

  const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0
  it.runIf(pwsh)(
    'means the value in a real pwsh',
    () => {
      const values = HOSTILE.filter(Boolean)
      // A native command, as `opencove` is: PowerShell passes the word as one argument. The word
      // before it keeps node from reading a value such as -rf as its own option. One pwsh process
      // for every value: starting pwsh takes most of a second.
      const echo = `& node -e 'process.stdout.write(JSON.stringify(process.argv[2])+String.fromCharCode(10))' x`
      const script = values.map(value => `${echo} ${powerShellWord(value)}`).join('\n')
      const out = execFileSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' })
      expect(
        out
          .trim()
          .split('\n')
          .map(line => JSON.parse(line)),
      ).toEqual(values)
    },
    60_000,
  )
})
