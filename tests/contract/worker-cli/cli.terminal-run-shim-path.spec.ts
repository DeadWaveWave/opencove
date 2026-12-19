import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { prepareRequestWorker, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

// A login profile that assigns PATH outright, as Debian's /etc/profile does: the CLI shim
// directory the Worker put first is gone before a `terminal run` command starts (#946).
async function prepareProfileReplacingPath(root: string) {
  const home = join(root, 'home')
  await mkdir(home, { recursive: true })
  const assign = `PATH=${JSON.stringify(process.env.PATH ?? '/usr/bin:/bin')}\nexport PATH\n`
  for (const file of ['.profile', '.bash_profile', '.zprofile']) {
    await writeFile(join(home, file), assign)
  }
  return prepareRequestWorker(root)
}

test.skip(process.platform === 'win32', 'A POSIX login shell runs the command.')

test('a terminal run command finds opencove first on PATH after a login profile replaced it', async () => {
  await withAgentRequest(
    {},
    async ({ worker, cli }) => {
      const out = join(worker.root, 'shim-path.txt')
      const command = [
        `{ printf 'first=%s\\n' "\${PATH%%:*}"`,
        `printf 'shim=%s\\n' "$OPENCOVE_CLI_SHIM_DIRECTORY"`,
        'printf \'found=%s\\n\' "$(command -v opencove)"',
        `opencove whoami -o json; } > '${out}' 2>&1`,
      ].join('; ')
      const made = await cli.run(['terminal', 'run', command, '--title', 'Probe', '-q'])
      expect(made.status, made.stderr).toBe(0)
      const probe = made.stdout.trim()
      const read = async () => readFile(out, 'utf8').catch(() => '')
      await expect.poll(async () => (await read()).includes('}'), { timeout: 30_000 }).toBe(true)
      const text = await read()
      const field = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(text)?.[1]
      const shim = field('shim')
      expect(shim, text).toBeTruthy()
      expect(field('first'), text).toBe(shim)
      expect(field('found'), text).toBe(join(shim!, 'opencove'))
      // The command reached the Worker as the terminal it runs in.
      expect(text).toContain(probe)
    },
    { prepare: prepareProfileReplacingPath },
  )
})
