import { describe, expect, it, vi } from 'vitest'
import {
  createDesktopStartup,
  type DesktopStartupHost,
} from '../../../src/app/main/startup/desktopStartup'
import type { StartupFailureChoice } from '../../../src/app/main/startup/startupFailureText'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function createHarness(overrides: Partial<DesktopStartupHost> = {}) {
  const steps: string[] = []
  const errors: string[] = []
  const dialogs: Array<{ error: unknown; answer: (choice: StartupFailureChoice) => void }> = []
  let uncaught: ((error: unknown) => void) | null = null
  const host: DesktopStartupHost = {
    isTest: false,
    isQuitting: () => false,
    whenReady: async () => undefined,
    watchUncaughtErrors: listener => {
      uncaught = listener
      return () => {
        uncaught = null
      }
    },
    logFailure: () => void steps.push('log'),
    logEndedByQuit: () => void steps.push('log quit'),
    writeError: text => void errors.push(text),
    abandonStart: async () => void steps.push('abandon'),
    askUser: (error, signal) => {
      steps.push('ask')
      return new Promise(resolve => {
        dialogs.push({ error, answer: resolve })
        signal.addEventListener('abort', () => resolve('quit'))
      })
    },
    openLogFolder: () => void steps.push('openLogFolder'),
    relaunchAfterExit: () => void steps.push('relaunch'),
    exit: code => void steps.push(`exit ${code}`),
    ...overrides,
  }
  return {
    startup: createDesktopStartup(host),
    steps,
    errors,
    dialogs,
    throwUncaught: (error: unknown) => uncaught?.(error),
    isWatching: () => uncaught !== null,
  }
}

const dialogCount = async (harness: { dialogs: unknown[] }, count: number): Promise<void> =>
  await vi.waitFor(() => expect(harness.dialogs).toHaveLength(count))

describe('desktop startup', () => {
  it('runs without a trace when nothing fails', async () => {
    const harness = createHarness()
    expect(harness.startup.phase()).toBe('starting')
    await harness.startup.run(async () => undefined)
    expect(harness.startup.phase()).toBe('running')
    expect(harness.isWatching()).toBe(false)
    expect(harness.steps).toEqual([])
  })

  it('logs one line, asks, and quits with code 1', async () => {
    const harness = createHarness()
    const run = harness.startup.run(async () => {
      throw new Error('no Worker')
    })
    await dialogCount(harness, 1)
    expect(harness.startup.phase()).toBe('failed')
    expect(harness.dialogs[0].error).toEqual(new Error('no Worker'))
    harness.dialogs[0].answer('quit')
    await run
    expect(harness.steps).toEqual(['log', 'abandon', 'ask', 'exit 1'])
  })

  it('restarts only when what the failed start left has ended', async () => {
    const abandoned = deferred()
    const harness = createHarness({ abandonStart: () => abandoned.promise })
    const run = harness.startup.run(() => Promise.reject(new Error('no Worker')))
    await dialogCount(harness, 1)
    harness.dialogs[0].answer('retry')
    await new Promise(resolve => setImmediate(resolve))
    expect(harness.steps).toEqual(['log', 'ask'])
    abandoned.resolve()
    await run
    expect(harness.steps).toEqual(['log', 'ask', 'relaunch', 'exit 0'])
  })

  it('asks again after the log folder was opened', async () => {
    const harness = createHarness()
    const run = harness.startup.run(() => Promise.reject(new Error('no Worker')))
    await dialogCount(harness, 1)
    harness.dialogs[0].answer('openLogFolder')
    await dialogCount(harness, 2)
    harness.dialogs[1].answer('quit')
    await run
    expect(harness.steps).toEqual(['log', 'abandon', 'ask', 'openLogFolder', 'ask', 'exit 1'])
  })

  it('shows the dialog again for a second launch, and the closed one decides nothing', async () => {
    const harness = createHarness()
    harness.startup.showFailureAgain()
    const run = harness.startup.run(() => Promise.reject(new Error('no Worker')))
    await dialogCount(harness, 1)
    harness.startup.showFailureAgain()
    await dialogCount(harness, 2)
    expect(harness.steps).not.toContain('exit 1')
    harness.dialogs[1].answer('quit')
    await run
    expect(harness.steps.filter(step => step.startsWith('exit'))).toEqual(['exit 1'])
  })

  it('waits for the app to be ready before it asks about an earlier failure', async () => {
    const ready = deferred()
    const harness = createHarness({ whenReady: () => ready.promise })
    harness.throwUncaught(new Error('before ready'))
    expect(harness.startup.phase()).toBe('failed')
    const start = vi.fn(async () => undefined)
    await harness.startup.run(start)
    expect(start).not.toHaveBeenCalled()
    expect(harness.dialogs).toHaveLength(0)
    ready.resolve()
    await dialogCount(harness, 1)
  })

  it('logs a second failure but opens one dialog, about the first', async () => {
    const harness = createHarness()
    harness.throwUncaught(new Error('first'))
    harness.throwUncaught(new Error('second'))
    await dialogCount(harness, 1)
    await new Promise(resolve => setImmediate(resolve))
    expect(harness.dialogs.map(dialog => dialog.error)).toEqual([new Error('first')])
    expect(harness.steps.filter(step => step === 'log')).toHaveLength(2)
    expect(harness.steps.filter(step => step === 'abandon')).toHaveLength(1)
  })

  it('leaves a start that a quit ended to the quit, and does not call it a failure', async () => {
    const harness = createHarness({ isQuitting: () => true })
    await harness.startup.run(() => Promise.reject(new Error('stopped')))
    expect(harness.steps).toEqual(['log quit'])
    expect(harness.errors).toEqual([])
    // No window may open any more, as after a failure.
    expect(harness.startup.phase()).toBe('failed')
  })

  it('ends with code 1 and without a dialog in test mode', async () => {
    const harness = createHarness({ isTest: true })
    await harness.startup.run(() => Promise.reject(new Error('no Worker')))
    expect(harness.steps).toEqual(['log', 'abandon', 'exit 1'])
  })

  it('still ends when the dialog and the clean-up fail', async () => {
    const harness = createHarness({
      abandonStart: () => Promise.reject(new Error('Worker is stuck')),
      askUser: () => Promise.reject(new Error('no display')),
    })
    await harness.startup.run(() => Promise.reject(new Error('no Worker')))
    expect(harness.steps).toEqual(['log', 'exit 1'])
  })
})
