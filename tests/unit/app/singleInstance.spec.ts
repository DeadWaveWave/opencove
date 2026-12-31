import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ts from 'typescript6'
import { afterAll, describe, expect, it, vi } from 'vitest'

import { enforceSingleInstance } from '../../../src/app/main/singleInstance'

const root = mkdtempSync(path.join(tmpdir(), 'opencove-single-instance-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function createFakeApp(granted: boolean, userDataPath = root) {
  const listeners = new Map<string, () => void>()
  return {
    listeners,
    requestSingleInstanceLock: vi.fn(() => granted),
    getPath: vi.fn(() => userDataPath),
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
    expect(readdirSync(root)).toEqual([])
  })

  it('stays a second instance when its check folder cannot be removed', async () => {
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
    vi.resetModules()
    vi.doMock('node:fs', () => ({
      ...fs,
      rmdirSync: () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      },
    }))
    try {
      const { enforceSingleInstance: enforce } =
        await import('../../../src/app/main/singleInstance')
      const app = createFakeApp(false)
      expect(enforce(app as never, vi.fn())).toBe(false)
      expect(app.exit).toHaveBeenCalledExactlyOnceWith(0)
    } finally {
      vi.doUnmock('node:fs')
      for (const name of readdirSync(root)) {
        rmSync(path.join(root, name), { recursive: true })
      }
    }
  })

  it('fails instead of a silent exit when the profile folder cannot hold a lock', () => {
    const profile = path.join(root, 'not-a-folder')
    writeFileSync(profile, '')
    try {
      const app = createFakeApp(false, profile)
      expect(() => enforceSingleInstance(app as never, vi.fn())).toThrow(/ENOTDIR|ENOENT|EEXIST/)
      expect(app.exit).not.toHaveBeenCalled()
    } finally {
      rmSync(profile)
    }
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

  it('catches failures first, then chooses the profile, takes the lock and starts the crash reporter', () => {
    const profile = topLevelCallIndex('configureAppUserDataPath')
    const lock = topLevelCallIndex('enforceSingleInstance')
    const reporter = topLevelCallIndex('startTestCrashReporter')

    const failureHandling = topLevelCallIndex('createDesktopStartup')
    expect(failureHandling).toBeGreaterThanOrEqual(0)
    expect(profile).toBeGreaterThan(failureHandling)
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
