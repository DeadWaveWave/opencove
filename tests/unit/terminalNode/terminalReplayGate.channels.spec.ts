import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

// xterm's input channel carries keystrokes and the replies xterm generates itself. Replies to
// replayed history must never reach the PTY, and only `onTerminalLiveInput` drops them, so it is
// the one place that subscribes to that channel. A new `terminal.onData(...)` elsewhere would
// forward replies to replayed queries into the shell again (#455, and DECRQM after it).
const GATE_FILE =
  'src/contexts/workspace/presentation/renderer/components/terminalNode/terminalReplayGate.ts'
const XTERM_INPUT_EVENTS = new Set(['onData', 'onBinary'])
const TERMINAL_RECEIVER = /terminal|xterm|\bterm\b/i

function trackedSourceFiles(): string[] {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
  })
  return tracked
    .split('\n')
    .filter(file => file.startsWith('src/') && /\.tsx?$/.test(file))
    .filter(file => !/\.(spec|test)\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
    .filter(file => existsSync(file))
}

function importsXterm(file: ts.SourceFile): boolean {
  return file.statements.some(
    statement =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === '@xterm/xterm',
  )
}

/** `receiver.onData(` calls whose receiver is an xterm terminal, as far as syntax can tell. */
function xtermInputSubscriptions(source: string, fileName: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const anyReceiver = importsXterm(file)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      XTERM_INPUT_EVENTS.has(node.expression.name.text)
    ) {
      const receiver = node.expression.expression.getText(file)
      if (anyReceiver || TERMINAL_RECEIVER.test(receiver)) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
        found.push(`${fileName}:${line + 1} ${receiver}.${node.expression.name.text}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('xterm input channel', () => {
  it('detects direct subscriptions the way they are written', () => {
    expect(
      xtermInputSubscriptions(
        'session.terminal.onData(forward); terminalRef.current?.onBinary(forward); hub.onData(x)',
        'example.ts',
      ),
    ).toEqual(['example.ts:1 session.terminal.onData', 'example.ts:1 terminalRef.current.onBinary'])
    expect(
      xtermInputSubscriptions("import type { Terminal } from '@xterm/xterm'\nx.onData(f)", 'b.ts'),
    ).toEqual(['b.ts:2 x.onData'])
  })

  it('is read only through onTerminalLiveInput', () => {
    const offenders = trackedSourceFiles()
      .filter(file => file !== GATE_FILE)
      .map(file => ({ file, source: readFileSync(file, 'utf8') }))
      .filter(({ source }) => /\.on(?:Data|Binary)\b/.test(source))
      .flatMap(({ file, source }) => xtermInputSubscriptions(source, file))

    expect(offenders).toEqual([])
    expect(xtermInputSubscriptions(readFileSync(GATE_FILE, 'utf8'), GATE_FILE)).not.toEqual([])
  })
})
