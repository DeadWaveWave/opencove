import { sleep } from './sleep.mjs'

const EXIT_CODE_ON_INPUT_LIFETIME_MS = 180_000

/** Stays alive until a digit arrives on stdin, then exits with that digit as its exit code. */
export async function runExitCodeOnInputScenario() {
  process.stdout.write('[opencove-test-agent] exit-code-on-input ready\n')

  process.stdin.on('data', chunk => {
    const digit = /\d/.exec(Buffer.from(chunk).toString('utf8'))
    if (digit) {
      process.exit(Number(digit[0]))
    }
  })

  await sleep(EXIT_CODE_ON_INPUT_LIFETIME_MS)
}
