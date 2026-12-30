// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { redirectFor } from '../../../src/app/cli/core/commandRedirects'

/**
 * A code span in the CLI docs, the bundled skill, the changelog or its fragments that reads as "<noun> <verb>"
 * names a command, or a guess the CLI answers with the command that does it ("note rm"). Any
 * other such span is a command that does not exist, and a reader would type it.
 */
const SOURCES = [
  ...readdirSync('docs/cli')
    .filter(name => name.endsWith('.md'))
    .map(name => join('docs/cli', name)),
  'src/app/cli/skill/SKILL.md',
  ...readdirSync('src/app/cli/skill/topics').map(name => join('src/app/cli/skill/topics', name)),
  'CHANGELOG.md',
  ...readdirSync('changelog.d').map(name => join('changelog.d', name)),
]
/** Spans that read like a command and are a term of the text instead. */
const TERMS = ['session locator']

const nouns = new Set(commands.filter(c => c.path.length > 1).map(c => c.path[0]))
const names = (noun: string, verb: string) =>
  commands.some(c => c.path[0] === noun && c.path[1] === verb) ||
  redirectFor(commands, [noun, verb]) !== undefined

/** The "<noun> <verb>" spans of a text that name neither a command nor an answered guess. */
function unknownCommands(text: string): string[] {
  return [...text.matchAll(/`([^`\n]+)`/g)].flatMap(([, span]) => {
    const words = /^(?:opencove )?([a-z]+) ([a-z][a-z-]*)(?: |$)/.exec(span)
    return words && nouns.has(words[1]) && !names(words[1], words[2]) && !TERMS.includes(span)
      ? [span]
      : []
  })
}

it('recognises a command that does not exist', () => {
  expect(unknownCommands('Run `task todo`, `task done` or `note rm Report`.')).toEqual([
    'task todo',
  ])
  expect(unknownCommands('`opencove task doing X` and `opencove task get X`')).toEqual([
    'opencove task doing X',
  ])
})

it.each(SOURCES)('%s names only commands that exist', path => {
  expect(unknownCommands(readFileSync(path, 'utf8'))).toEqual([])
})
