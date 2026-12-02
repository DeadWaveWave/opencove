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
