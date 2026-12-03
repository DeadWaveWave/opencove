// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('executes native argument assertions on Windows with an explicitly provisioned WSL guest', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')
  const job = workflow.slice(workflow.indexOf('  platform-e2e-windows:'))
  expect(job).toContain('tests/integration/terminal/windowsNativeArguments.windows.spec.ts')
  expect(job).toContain('ELECTRON_RUN_AS_NODE:')
  expect(job).toContain('scripts/prepare-wsl-native-arguments.ps1')
  expect(job).toContain('scripts/remove-wsl-native-arguments.ps1')
  expect(job).toContain('if: always()')
  expect(job).toContain('**/*.windows.spec.ts,**/agent.initial-prompt-argv.spec.ts')
  expect(job).toMatch(/OPENCOVE_E2E_TEST_MATCH: '[^']*\*\*\/app\.single-instance\.spec\.ts/)
})

// WSL 1 stores its Linux filesystem in NTFS metadata. Windows runners sometimes mount D: (and so
// RUNNER_TEMP) as a ReFS Dev Drive, where `wsl.exe --import ... --version 1` fails with
// "The parameter is incorrect" (exit -1). The guest directory must live on the system drive.
it('imports and removes the WSL 1 guest on the system drive, never under RUNNER_TEMP', () => {
  for (const script of ['prepare', 'remove']) {
    const text = readFileSync(`scripts/${script}-wsl-native-arguments.ps1`, 'utf8')
    expect(text, script).not.toContain('RUNNER_TEMP')
    expect(text, script).toContain('$env:SystemDrive')
  }
})

// The WSL steps run after an earlier failure (`!cancelled()`). When their guest step did not, an
// unrelated failure was reported a second time as "the CI WSL guest was not prepared" and the WSL
// boundaries went untested (run 47139283248).
it('prepares the WSL guest whenever a step that needs the guest runs', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')
  const start = workflow.indexOf('  platform-e2e-windows:')
  const rest = workflow.slice(start + 1)
  const next = rest.search(/\n {2}[a-z0-9-]+:\n/)
  const steps = rest.slice(0, next === -1 ? undefined : next).split(/\n {6}- name: /)
  const reach = (step: string): number => {
    const condition = /\n {8}if: (.+)/.exec(step)?.[1] ?? 'success()'
    const rank = ['success()', '${{ !cancelled() }}', 'always()'].indexOf(condition)
    if (rank === -1) {
      throw new Error(`unranked step condition: ${condition}`)
    }
    return rank
  }

  const prepare = steps.findIndex(step => step.includes('scripts/prepare-wsl-native-arguments.ps1'))
  expect(prepare).toBeGreaterThan(-1)
  const consumers = steps
    .slice(prepare + 1)
    .filter(step =>
      [
        'tests/unit/app/cliPathInstaller.wsl.windows.spec.ts',
        'tests/integration/terminal/windowsNativeArguments.windows.spec.ts',
      ].some(spec => step.includes(`run ${spec}`)),
    )
  expect(consumers).toHaveLength(2)
  for (const consumer of consumers) {
    expect(reach(steps[prepare]), consumer.split('\n')[0]).toBeGreaterThanOrEqual(reach(consumer))
  }
})
