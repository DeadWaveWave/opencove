import { spawn } from 'node:child_process'
import { delimiter, resolve } from 'node:path'

const RUNNER_COMMAND = 'node scripts/run-checks.mjs'

/**
 * The package scripts behind the given names, in order and once each. A script that itself calls
 * the runner stands for its own checks, so `verify:checks` can name `verify:repo` as a whole and no
 * check is listed twice.
 */
export function expandChecks(scripts, names) {
  const checks = new Map()
  const add = (name, ancestors) => {
    const command = scripts[name]
    if (typeof command !== 'string') {
      throw new Error(`package.json has no script named "${name}".`)
    }
    if (ancestors.includes(name)) {
      throw new Error(`Script "${name}" runs itself.`)
    }
    if (command.startsWith(`${RUNNER_COMMAND} `)) {
      for (const nested of command.slice(RUNNER_COMMAND.length).trim().split(/\s+/)) {
        add(nested, [...ancestors, name])
      }
      return
    }
    checks.set(name, { name, command })
  }
  names.forEach(name => add(name, []))
  return [...checks.values()]
}

/** Runs one check as `pnpm run` would, and resolves with its exit code and everything it printed. */
export function runPackageCommand({ command }, { cwd = process.cwd(), env = process.env } = {}) {
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH'
  return new Promise(resolveRun => {
    const child = spawn(command, {
      cwd,
      env: {
        ...env,
        [pathKey]: [resolve(cwd, 'node_modules/.bin'), env[pathKey]]
          .filter(Boolean)
          .join(delimiter),
      },
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', chunk => {
        output += chunk
      })
    }
    child.on('error', error => resolveRun({ exitCode: 1, output: `${output}${error.message}\n` }))
    // A check that was killed has no exit code; it did not pass.
    child.on('close', code => resolveRun({ exitCode: code ?? 1, output }))
  })
}

/**
 * Runs every check, at most `concurrency` at a time, and prints each one's output as one block when
 * it ends. A failure does not stop the others: one run reports all of them. Resolves with the names
 * that failed.
 */
export async function runChecks({ checks, concurrency, run = runPackageCommand, write }) {
  const startedAt = performance.now()
  const seconds = since => `${((performance.now() - since) / 1000).toFixed(1)}s`
  const waiting = [...checks]
  const failed = new Set()

  const work = async () => {
    for (let check = waiting.shift(); check; check = waiting.shift()) {
      const checkStartedAt = performance.now()
      const { exitCode, output } = await run(check)
      if (exitCode !== 0) {
        failed.add(check.name)
      }
      const result = exitCode === 0 ? 'passed' : `FAILED with exit code ${exitCode}`
      const text = output.trimEnd()
      write(
        `[checks] ${check.name} ${result} (${seconds(checkStartedAt)})\n${text ? `${text}\n` : ''}\n`,
      )
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, checks.length) }, work))

  const failures = checks.map(check => check.name).filter(name => failed.has(name))
  write(
    failures.length === 0
      ? `[checks] all ${checks.length} passed in ${seconds(startedAt)}\n`
      : `[checks] ${failures.length} of ${checks.length} FAILED in ${seconds(startedAt)}: ${failures.join(', ')}\n`,
  )
  return failures
}
