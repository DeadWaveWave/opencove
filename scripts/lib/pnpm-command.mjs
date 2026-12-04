import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

// The command that starts pnpm from a Node child process.
//
// On Windows pnpm/setup installs pnpm's native `pnpm.exe` and may not create a `pnpm.cmd` shim, which
// the npm-based installs (action-setup, Corepack, `npm i -g`) always did. So `pnpm.exe` wins when it
// is on PATH, and `pnpm.cmd` stays the fallback. Both run through a shell on Windows (`shell: true`
// at every call site); a bare `.cmd` spawn without a shell fails with EINVAL on current Node.
export function resolvePnpmCommand({
  platform = process.platform,
  env = process.env,
  exists = existsSync,
} = {}) {
  if (platform !== 'win32') {
    return 'pnpm'
  }

  const pathValue = env.Path ?? env.PATH ?? env.path ?? ''
  const hasExe = pathValue
    .split(';')
    .filter(directory => directory !== '')
    .some(directory => exists(win32.join(directory.replace(/^"(.*)"$/, '$1'), 'pnpm.exe')))

  return hasExe ? 'pnpm.exe' : 'pnpm.cmd'
}
