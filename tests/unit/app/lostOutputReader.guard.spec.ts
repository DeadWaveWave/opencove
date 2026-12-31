import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'
import { MAIN_ENTRIES } from '../../../scripts/lib/build-entries.mjs'

// A process that outlives the reader of its output must install the listener itself: Node ends a
// process on an 'error' event of stdout or stderr that nobody listens to. A new entry has to
// install it, or name here why the end of its reader may end it.
const ENDS_WITH_ITS_READER: Record<string, string> = {
  managedRuntime: 'a one-shot command: a lost reader is its failed exit code',
  pluginHost: 'the reader is the parent, and the host stops when the parent disconnects',
  windowsConsoleObserver: 'started with its output ignored, and ends when the parent disconnects',
}

function topLevelCalls(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(resolve(file), 'utf8'),
    ts.ScriptTarget.Latest,
  )
  return source.statements.flatMap(statement =>
    ts.isExpressionStatement(statement) &&
    ts.isCallExpression(statement.expression) &&
    ts.isIdentifier(statement.expression.expression)
      ? [statement.expression.expression.text]
      : [],
  )
}

describe('process entries and a lost reader of their output', () => {
  it.each(Object.entries(MAIN_ENTRIES))('%s survives it or says why not', (name, file) => {
    const survives = topLevelCalls(file).includes('surviveLostOutputReader')
    expect(survives, file).toBe(!(name in ENDS_WITH_ITS_READER))
  })

  it('names only entries that exist', () => {
    expect(Object.keys(MAIN_ENTRIES)).toEqual(
      expect.arrayContaining(Object.keys(ENDS_WITH_ITS_READER)),
    )
  })
})
