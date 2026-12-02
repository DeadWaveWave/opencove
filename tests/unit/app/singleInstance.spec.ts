import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { describe, expect, it, vi } from 'vitest'

import { enforceSingleInstance } from '../../../src/app/main/singleInstance'

function createFakeApp(granted: boolean) {
  const listeners = new Map<string, () => void>()
  return {
    listeners,
    requestSingleInstanceLock: vi.fn(() => granted),
    exit: vi.fn(),
    on: vi.fn((event: string, listener: () => void) => {
      listeners.set(event, listener)
    }),
  }
}

describe('enforceSingleInstance', () => {
  it('exits the second process with code 0 and registers nothing', () => {
    const app = createFakeApp(false)
    const onSecondInstance = vi.fn()

    expect(enforceSingleInstance(app as never, onSecondInstance)).toBe(false)
    expect(app.exit).toHaveBeenCalledExactlyOnceWith(0)
    expect(app.on).not.toHaveBeenCalled()
    expect(onSecondInstance).not.toHaveBeenCalled()
  })

  it('keeps the primary process and forwards second-instance to the callback', () => {
    const app = createFakeApp(true)
    const onSecondInstance = vi.fn()

    expect(enforceSingleInstance(app as never, onSecondInstance)).toBe(true)
    expect(app.exit).not.toHaveBeenCalled()
    expect(app.on).toHaveBeenCalledExactlyOnceWith('second-instance', expect.any(Function))

    app.listeners.get('second-instance')?.()
    expect(onSecondInstance).toHaveBeenCalledOnce()
  })
})

describe('main entry order', () => {
  const sourceText = readFileSync(path.resolve(__dirname, '../../../src/app/main/index.ts'), 'utf8')
  const source = ts.createSourceFile('index.ts', sourceText, ts.ScriptTarget.Latest, true)

  function topLevelCallIndex(name: string): number {
    return source.statements.findIndex(statement => {
      let found = false
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === name
        ) {
          found = true
        }
        // Calls inside functions or callbacks do not run in top-level order.
        if (!ts.isFunctionLike(node) || node === statement) {
          ts.forEachChild(node, visit)
        }
      }
      visit(statement)
      return found
    })
  }

  it('takes the lock after the profile is chosen and before the crash reporter starts', () => {
    const profile = topLevelCallIndex('configureAppUserDataPath')
    const lock = topLevelCallIndex('enforceSingleInstance')
    const reporter = topLevelCallIndex('startTestCrashReporter')

    expect(profile).toBeGreaterThanOrEqual(0)
    expect(lock).toBeGreaterThan(profile)
    expect(reporter).toBeGreaterThan(lock)
  })

  it('lets a non-primary process skip the whenReady work as its first statement', () => {
    let firstStatement: ts.Statement | undefined
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'then' &&
        ts.isCallExpression(node.expression.expression) &&
        node.expression.expression.expression.getText(source) === 'app.whenReady'
      ) {
        const callback = node.arguments[0]
        if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
          firstStatement = ts.isBlock(callback.body) ? callback.body.statements[0] : undefined
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)

    expect(firstStatement?.getText(source)).toMatch(/^if \(!isPrimaryInstance\) \{?\s*return/)
  })
})
