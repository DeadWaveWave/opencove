// @vitest-environment node
import { readdirSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { GUIDES } from '../../../src/app/cli/core/helpTopics'
import { rootHelp } from '../../../src/app/cli/core/rootHelp'
import type { CliIo } from '../../../src/app/cli/core/io'

async function printed(argv: string[]) {
  let out = ''
  const io: CliIo = {
    stdout: { write: s => void (out += s) },
    stderr: { write: () => undefined },
    env: {},
    now: Date.now,
    fetch: vi.fn(),
    readTextFile: vi.fn(),
    readStdinText: vi.fn(),
  }
  return { code: await run(argv, io), out }
}

const nouns = new Set(commands.map(command => command.path[0]))

it('lists every bundled guide', () => {
  const files = readdirSync('src/app/cli/skill/topics').map(file => file.replace(/\.md$/, ''))
  expect([...GUIDES].sort()).toEqual(files.sort())
})

it.each([...GUIDES])('reaches the %s guide', async guide => {
  const skill = await printed(['skill', guide])
  expect(skill.code).toBe(0)
  expect(skill.out).toMatch(/^# /)
  // The root help names it with the command that works for every guide.
  expect(/\nGuides {4}opencove skill (.*)\n/.exec(rootHelp)![1].split(' | ')).toContain(guide)
  const help = await printed(['help', guide])
  expect(help.code).toBe(0)
  if (!nouns.has(guide)) {
    expect(help.out).toBe(skill.out)
    return
  }
  // A noun's help is its command help; a noun group points to the guide on its last line.
  if (commands.some(command => command.path[0] === guide && command.path.length > 1)) {
    expect(help.out.trimEnd().split('\n').at(-1)).toBe(`Guide: opencove skill ${guide}`)
  }
})
