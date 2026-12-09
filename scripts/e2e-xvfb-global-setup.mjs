import { spawn } from 'node:child_process'
import { resolveE2EWorkers } from './lib/e2e-workers.mjs'

export const E2E_DISPLAYS_ENV = 'OPENCOVE_E2E_DISPLAYS'
const XVFB_START_TIMEOUT_MS = 15_000

/** Start one Xvfb on a free display number; `-displayfd` reports the number it chose. */
function startXvfb() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'Xvfb',
      ['-displayfd', '3', '-screen', '0', '1600x1200x24', '-nolisten', 'tcp'],
      {
        stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
      },
    )
    let reported = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(
        new Error(`[e2e] Xvfb did not report a display in ${XVFB_START_TIMEOUT_MS}ms: ${stderr}`),
      )
    }, XVFB_START_TIMEOUT_MS)
    child.once('error', error => {
      clearTimeout(timer)
      reject(new Error(`[e2e] Cannot start Xvfb for OPENCOVE_E2E_WORKERS>1: ${error.message}`))
    })
    child.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`[e2e] Xvfb exited with ${code} before it was ready: ${stderr}`))
    })
    child.stderr.on('data', chunk => {
      stderr += chunk.toString()
    })
    child.stdio[3].on('data', chunk => {
      reported += chunk.toString()
      const match = /^(\d+)\n/.exec(reported)
      if (match) {
        clearTimeout(timer)
        child.removeAllListeners('exit')
        resolve({ child, display: `:${match[1]}` })
      }
    })
  })
}

/**
 * With more than one worker, give each worker slot its own X display so that two Electron apps never
 * share focus, clipboard or window stacking. A worker reads its display from
 * OPENCOVE_E2E_DISPLAYS by TEST_PARALLEL_INDEX (see tests/e2e/workspace-canvas.app.ts).
 */
export default async function globalSetup() {
  const workers = resolveE2EWorkers(process.env['OPENCOVE_E2E_WORKERS'])
  if (workers <= 1) {
    return undefined
  }
  if (process.platform !== 'linux') {
    throw new Error(
      '[e2e] OPENCOVE_E2E_WORKERS>1 is supported on Linux only (one Xvfb per worker).',
    )
  }

  const servers = []
  try {
    for (let index = 0; index < workers; index += 1) {
      servers.push(await startXvfb())
    }
  } catch (error) {
    for (const { child } of servers) {
      child.kill('SIGTERM')
    }
    throw error
  }

  process.env[E2E_DISPLAYS_ENV] = servers.map(({ display }) => display).join(',')
  return async () => {
    delete process.env[E2E_DISPLAYS_ENV]
    for (const { child } of servers) {
      child.kill('SIGTERM')
    }
  }
}
