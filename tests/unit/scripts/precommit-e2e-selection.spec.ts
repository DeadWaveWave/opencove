// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isDocumentationOnly,
  parseStagedE2EChanges,
  QUICK_E2E_GROUPS,
  selectPrecommitE2E,
  shouldRunWorkerCliContracts,
} from '../../../scripts/precommit-e2e-selection.mjs'

const root = resolve(import.meta.dirname, '../../..')
const changed = (path: string, status = 'M') => ({ path, status })
const select = (...paths: string[]) =>
  selectPrecommitE2E({ changes: paths.map(path => changed(path)) })

describe('local quick E2E selection', () => {
  it('keeps the invariant core for every quick selection and selects every registered group with real existing files', () => {
    const examples = {
      workerCli: 'src/app/cli/commands/agent.ts',
      agents: 'src/contexts/agent/infrastructure/cli/AgentLauncher.ts',
      plugins: 'src/contexts/settings/presentation/renderer/settingsPanel/PluginSettingsDetail.tsx',
      pluginInteraction: 'tests/e2e/plugins.local.helpers.ts',
      liveViews: 'src/app/renderer/shell/hooks/useWorkerSyncStateUpdates.ts',
      windows:
        'src/contexts/workspace/presentation/renderer/components/shared/CanvasNodeWindow.tsx',
      spaces: 'src/contexts/space/application/spaceLayout.ts',
      managedClaude: 'src/app/main/controlSurface/managedClaudeDeliveryRuntime.ts',
      connections: 'src/app/main/controlSurface/http/requestAuth.ts',
      persistence: 'src/shared/sync/mergePersistedAppStates.ts',
      sidebar: 'src/app/renderer/styles/workspace-sidebar.css',
      settings: 'src/app/renderer/styles/settings-panel.css',
      filesystem: 'src/contexts/filesystem/presentation/renderer/DirectoryBrowser.tsx',
    }
    expect(Object.keys(examples).sort()).toEqual(
      Object.keys(QUICK_E2E_GROUPS)
        .filter(id => id !== 'core')
        .sort(),
    )
    for (const [id, path] of Object.entries(examples)) {
      const result = select(path)
      expect(result.groups.map(group => group.id)).toContain(id)
      for (const coreTest of QUICK_E2E_GROUPS.core.tests) {
        expect(result.tests).toContain(coreTest)
      }
    }
    for (const group of Object.values(QUICK_E2E_GROUPS)) {
      for (const test of group.tests) {
        expect(existsSync(resolve(root, test)), `Registered E2E does not exist: ${test}`).toBe(true)
      }
    }
  })

  it('selects the agent journeys for agent code in contexts, renderer, main and shared runtime, and for nothing else', () => {
    for (const path of [
      'src/contexts/agent/infrastructure/acp/AcpClient.ts',
      'src/contexts/agent/presentation/main-ipc/register.ts',
      'src/app/renderer/shell/hooks/useAgentSettings.ts',
      'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useAgentLaunch.ts',
      'src/app/main/controlSurface/agentHook/agentHookRoutes.ts',
      'src/shared/runtime/agentHook/relay.ts',
    ]) {
      const result = select(path)
      expect(
        result.groups.map(group => group.id),
        path,
      ).toContain('agents')
      expect(result.tests, path).toEqual(expect.arrayContaining(QUICK_E2E_GROUPS.agents.tests))
    }
    for (const path of [
      'src/contexts/space/application/spaceLayout.ts',
      'src/contexts/terminal/application/TerminalService.ts',
      'src/app/renderer/styles/settings-panel.css',
      'docs/new-guide.md',
    ]) {
      expect(
        select(path).groups.map(group => group.id),
        path,
      ).not.toContain('agents')
    }
    expect(QUICK_E2E_GROUPS.agents.tests).toEqual([
      'tests/e2e/agent.initial-prompt-argv.spec.ts',
      'tests/e2e/agent-terminal-state-restore.spec.ts',
      'tests/e2e/cli.node-create-agent-wait.spec.ts',
    ])
  })

  it('selects plugin, settings, shared-window and connection coverage once for the independent plugin changes', () => {
    const result = select(
      'src/contexts/plugins/application/PluginInstallationManager.ts',
      'src/contexts/settings/presentation/renderer/settingsPanel/PluginSettingsDetail.tsx',
      'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WindowCollapsePresentation.tsx',
      'src/app/main/controlSurface/pluginAssetRoutes.ts',
      'src/app/renderer/styles/settings-panel.plugins.css',
      'electron.vite.config.ts',
    )
    expect(result.groups.map(group => group.id)).toEqual(
      expect.arrayContaining(['core', 'plugins', 'settings', 'windows', 'connections', 'expanded']),
    )
    expect(result.tests).toEqual(expect.arrayContaining(QUICK_E2E_GROUPS.plugins.tests))
    expect(new Set(result.tests).size).toBe(result.tests.length)
    // Includes the host command, preference and theme contribution regression.
    expect(result.tests.length).toBeLessThanOrEqual(15)
    expect(result.tests).toContain('tests/e2e/plugins.themes.spec.ts')
  })

  it('includes CSS and expands unknown source, deleted files and configuration without dropping the core', () => {
    expect(
      select('src/app/renderer/styles/canvas-node-window.css').groups.map(group => group.id),
    ).toContain('windows')
    for (const change of [
      changed('src/contexts/future/application/newOwner.ts'),
      changed('src/contexts/plugins/application/oldOwner.ts', 'D'),
      changed('package.json'),
      changed('pnpm-lock.yaml'),
      changed('tsconfig.web.json'),
      changed('.github/workflows/ci.yml'),
      changed('scripts/new-build.mjs'),
    ]) {
      const result = selectPrecommitE2E({ changes: [change] })
      expect(result.groups.map(group => group.id)).toContain('expanded')
      expect(result.tests).toEqual(expect.arrayContaining(QUICK_E2E_GROUPS.core.tests))
      expect(result.tests).toContain(
        'tests/e2e/workspace-canvas.desktop-web-terminal-consistency.spec.ts',
      )
    }
  })

  it('runs changed E2Es, never invokes a deleted test directly, and labels non-runtime paths honestly', () => {
    const file = 'tests/e2e/future-case.spec.ts'
    expect(select(file).tests).toContain(file)
    expect(selectPrecommitE2E({ changes: [changed(file, 'D')] }).tests).not.toContain(file)
    const unmatched = select('assets/new-logo.svg')
    expect(unmatched.tests).toEqual(QUICK_E2E_GROUPS.core.tests)
    expect(unmatched.unmatchedPaths).toEqual(['assets/new-logo.svg'])
  })

  it('selects nothing for a change that contains only documentation, deletions included', () => {
    const changes = [
      changed('CHANGELOG.md'),
      changed('changelog.d/canvas-pan-speed.md', 'A'),
      changed('docs/architecture/new-guide.md', 'A'),
      changed('docs/development/old-guide.md', 'D'),
    ]
    expect(isDocumentationOnly(changes)).toBe(true)
    expect(selectPrecommitE2E({ changes })).toEqual({
      mode: 'documentation',
      groups: [],
      tests: [],
      unmatchedPaths: changes.map(change => change.path),
    })
    expect(isDocumentationOnly([])).toBe(false)
  })

  it.each([
    // Bundled into the CLI.
    'src/app/cli/skill/SKILL.md',
    // Not Markdown, not under docs/, or not known.
    'docs/architecture/diagram.svg',
    '.github/pull_request_template.md',
    'harness/README.md',
    'LICENSE',
    'src/contexts/future/application/newOwner.ts',
  ])('keeps the core for %s, alone or next to documentation', path => {
    for (const changes of [[changed(path)], [changed('docs/guide.md'), changed(path)]]) {
      expect(isDocumentationOnly(changes)).toBe(false)
      expect(selectPrecommitE2E({ changes }).tests).toEqual(
        expect.arrayContaining(QUICK_E2E_GROUPS.core.tests),
      )
    }
  })

  it('treats everything that package.json ships as runtime files', () => {
    const { build } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      build: { files: string[] }
    }
    const shipped = build.files.filter(pattern => !pattern.startsWith('!'))
    expect(shipped).toContain('docs/plugins{,/**/*}')
    for (const pattern of shipped) {
      const directory = pattern.replace(/\{.*$/, '')
      for (const path of [directory, `${directory}/README.md`, `${directory}/nested/GUIDE.md`]) {
        expect(isDocumentationOnly([changed(path)]), path).toBe(false)
      }
    }
  })

  it('rejects empty quick input while explicit full mode runs without any quick filters', () => {
    expect(() => selectPrecommitE2E({ changes: [] })).toThrow('checked NOTHING')
    for (const changes of [
      [],
      [changed('src/contexts/plugins/application/PluginInstallationManager.ts')],
    ]) {
      expect(selectPrecommitE2E({ changes, full: true })).toEqual({
        mode: 'full',
        groups: [],
        tests: [],
      })
    }
  })

  it('parses deletion, renames, copies and paths containing spaces from NUL-delimited git output', () => {
    expect(
      parseStagedE2EChanges(
        'M\0src/file with spaces.ts\0D\0src/old.ts\0R100\0src/from.ts\0src/to.ts\0C80\0src/base.ts\0src/copy.ts\0',
      ),
    ).toEqual([
      changed('src/file with spaces.ts'),
      changed('src/old.ts', 'D'),
      changed('src/from.ts', 'D'),
      changed('src/to.ts', 'A'),
      changed('src/base.ts'),
      changed('src/copy.ts', 'A'),
    ])
    expect(parseStagedE2EChanges('')).toEqual([])
    expect(() => parseStagedE2EChanges('R100\0src/old.ts\0')).toThrow('Incomplete')
    expect(() => parseStagedE2EChanges('not-status\0src/file.ts\0')).toThrow('Invalid')
  })
})

it.each([
  'src/app/renderer/shell/hooks/useWorkerSyncStateUpdates.ts',
  'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.context.ts',
  'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.tsx',
  'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasNodeTypes.ts',
])('includes all plugin and website-window lifetimes when %s changes', path => {
  const chosen = select(path).tests
  // The files of one platform run in the CI job of that platform, which picks them by name. One of
  // them photographs the screen: on a person's own computer that needs a permission of the system.
  const views = readdirSync(resolve(root, 'tests/e2e')).filter(
    name =>
      /^(plugins(?:\..*)?|workspace-canvas\.website-window(?:\..*)?)\.spec\.ts$/.test(name) &&
      !/\.(?:mac|windows)\.spec\.ts$/.test(name),
  )
  expect(views.length).toBeGreaterThan(0)
  for (const file of views) {
    expect(chosen).toContain('tests/e2e/' + file)
  }
  expect(chosen).toContain('tests/e2e/recovery.managed-claude-convergence.spec.ts')
  expect(chosen).toContain('tests/e2e/workspace-canvas.far-view.spec.ts')
})

it.each([
  'src/app/main/controlSurface/managedClaudeDeliveryRuntime.ts',
  'src/app/main/controlSurface/managedClaudeClearRuntime.ts',
  'src/app/main/controlSurface/handlers/systemHandlers.ts',
  'src/contexts/agent/application/ClaudeClearResumeBinding.ts',
  'src/contexts/agent/infrastructure/watchers/ClaudeResumeTranscriptReader.ts',
  'src/shared/contracts/dto/controlSurface.ts',
])('selects deterministic managed acceptance for %s', path => {
  expect(select(path).groups.map(group => group.id)).toContain('managedClaude')
  expect(QUICK_E2E_GROUPS.managedClaude.tests).toHaveLength(4)
  expect(QUICK_E2E_GROUPS.managedClaude.tests).not.toContain(
    'tests/e2e/recovery.claude-clear.spec.ts',
  )
})

it('keeps moved contracts selected for CLI, Worker, native process and control-surface changes', () => {
  for (const path of [
    'src/app/cli/commands/agent.ts',
    'src/app/worker/index.ts',
    'src/app/main/controlSurface/handlers/nodeControlRuntime.ts',
    'src/shared/contracts/controlSurface/operations/domains/session.ts',
    'src/platform/process/pty/runtime.ts',
    'tests/contract/worker-cli/fixture.ts',
    'tests/e2e/cli.terminal-read.spec.ts',
  ]) {
    expect(shouldRunWorkerCliContracts([changed(path, 'D')]), path).toBe(true)
  }
  expect(shouldRunWorkerCliContracts([], true)).toBe(true)
  expect(shouldRunWorkerCliContracts([changed('README.md')])).toBe(false)
})

it.each(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])(
  'runs the Worker CLI contracts when dependency policy %s changes',
  path => {
    // Install-script policy, overrides and patches live in pnpm-workspace.yaml since pnpm 11.
    expect(shouldRunWorkerCliContracts([changed(path)])).toBe(true)
  },
)

it.each(['cliSessionGrant', 'sessionGrantCases'])(
  'keeps the shared %s oracle covered by Worker and Desktop grant boundaries',
  name => {
    const path = `tests/support/${name}.ts`
    expect(shouldRunWorkerCliContracts([changed(path)])).toBe(true)
    expect(select(path).tests).toContain('tests/e2e/cli.session-grant.spec.ts')
  },
)

it.each(['boundedSpawning', 'cliLineageAgent'])(
  'keeps shared %s assertions selected in Worker contracts and Desktop boundaries',
  name => {
    const path = `tests/support/${name}.ts`
    expect(shouldRunWorkerCliContracts([changed(path)])).toBe(true)
    expect(select(path).tests).toContain('tests/e2e/cli.bounded-agent-spawning.spec.ts')
  },
)
