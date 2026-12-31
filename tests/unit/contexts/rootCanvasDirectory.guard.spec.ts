// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// #981: `RootCanvasDirectory` keeps a project's path out of the functions that compare or record a
// window's directory. A new caller of the launch resolver, which takes that path, would go round it.
const LAUNCH_AND_RECOVERY = [
  'src/app/main/controlSurface/handlers/resolveSpaceWorkingDirectoryFromStore.ts',
  'src/contexts/space/application/resolveSpaceWorkingDirectory.ts',
  'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/spaceMountLaunchContext.ts',
  'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useAgentLauncher.ts',
  'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useInteractions.paneNodeCreation.terminalLaunch.ts',
  'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useRoleActions.run.ts',
]

const callersOf = (name: RegExp) =>
  execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
    .split('\n')
    .filter(file => /\.tsx?$/.test(file) && !/\.spec\./.test(file))
    .filter(file => name.test(readFileSync(file, 'utf8')))
    .sort()

it('only launches and recovery resolve a directory from the path of a project', () => {
  expect(callersOf(/\bresolveSpaceWorkingDirectory\(/)).toEqual(LAUNCH_AND_RECOVERY)
})

it('only the task window renders for the locations of a project', () => {
  expect(callersOf(/\buse(RootCanvasDirectory|ProjectMountsStore)\(/)).toEqual([
    'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.task.tsx',
    'src/contexts/workspace/presentation/renderer/store/useProjectMountsStore.ts',
  ])
})

// A cast takes any path past the type, and a second writer would publish what the Worker, the owner
// of the locations, never answered.
it('one function makes a root canvas directory and one hook publishes the locations', () => {
  expect(callersOf(/\bas RootCanvasDirectory\b/)).toEqual([
    'src/contexts/space/application/rootCanvasDirectory.ts',
  ])
  expect(callersOf(/(?<!function )\bpublishProjectMounts\(/)).toEqual([
    'src/app/renderer/shell/hooks/useWorkspaceMountRepair.ts',
  ])
})
