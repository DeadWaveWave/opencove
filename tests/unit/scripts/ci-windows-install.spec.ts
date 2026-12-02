import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Windows runners sometimes mount D: as a ReFS Dev Drive. There, the real path of a hard-linked
// file resolves to the pnpm store name, so node-gyp cannot find node-addon-api's relative
// include and `pnpm install` fails in node-pty's postinstall. pnpm must copy, not hard-link.
// pnpm 11 and later read the setting from `pnpm_config_*` and ignore `npm_config_*`; pnpm 9 reads
// only `npm_config_*`. A release of an older ref installs with its own pnpm, so both names are set.
const FIXES = ['pnpm_config_package_import_method', 'npm_config_package_import_method']

function read(name: string): string {
  return readFileSync(resolve(import.meta.dirname, `../../../.github/workflows/${name}`), 'utf8')
}

// Each `pnpm install` step with the text of its step (from `- name:` to the next step).
function installSteps(workflow: string): string[] {
  const found: string[] = []
  const parts = workflow.split(/\n(?= {6}- name: )/)
  for (const part of parts) {
    if (/\n\s+run: pnpm install\b/.test(part)) {
      found.push(part)
    }
  }
  return found
}

describe('Windows pnpm install copies instead of hard-linking', () => {
  it('ci.yml: the Windows job sets the fix on its install step', () => {
    const ci = read('ci.yml')
    const start = ci.indexOf('\n  platform-e2e-windows:\n')
    expect(start).toBeGreaterThanOrEqual(0)
    const job = ci.slice(start + 1).split(/\n {2}[a-z0-9-]+:\n/)[0]!
    const installs = installSteps(job)
    expect(installs).toHaveLength(1)
    for (const fix of FIXES) {
      expect(installs[0]).toMatch(new RegExp(`(?:^|\\s)${fix}: copy`))
    }
  })

  it('release.yml: the install step is copy-only on Windows runners', () => {
    const installs = installSteps(read('release.yml'))
    expect(installs.length).toBeGreaterThan(0)
    for (const step of installs) {
      for (const fix of FIXES) {
        expect(step).toMatch(
          new RegExp(
            `(?:^|\\s)${fix}: \\$\\{\\{ runner\\.os == 'Windows' && 'copy' \\|\\| 'auto' \\}\\}`,
          ),
        )
      }
    }
  })

  it('no other workflow installs with pnpm on a Windows runner without the fix', () => {
    for (const name of ['nightly.yml', 'pr-template-check.yml']) {
      expect(installSteps(read(name)), name).toHaveLength(0)
    }
  })
})
