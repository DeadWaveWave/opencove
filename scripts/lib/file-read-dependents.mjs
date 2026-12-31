// Tests that read files from disk instead of importing them, so `vitest related` cannot see the
// dependency. Shared by the staged test runner and `pnpm impact`.
//
// A spec that scans the source tree is named `*.guard.spec.ts`: the name selects it for any change
// under `src/`, so there is no list to maintain. A spec that reads one area, documents included, is
// registered below.
// `tests/unit/scripts/file-read-dependents.spec.ts` fails when a spec needs either and has neither.
import { listRepositoryFiles } from './repo-files.mjs'

export const FILE_READ_DEPENDENTS = [
  {
    prefixes: ['src/'],
    suffix: '.css',
    tests: [
      'tests/unit/app/glassMaterialStylesheet.spec.ts',
      'tests/unit/app/uiSurfaceStylesheet.spec.ts',
      'tests/unit/contexts/nodeKindIcon.spec.tsx',
      'tests/unit/contexts/pixelEffectTheme.spec.ts',
      'tests/unit/contexts/terminalNode.providerIcon.spec.tsx',
      'tests/unit/contexts/windowFrameStyles.spec.ts',
      'tests/unit/contexts/workspaceCanvasEdgeStyles.spec.ts',
      'tests/unit/shared/design/themeTokens.spec.ts',
      'tests/unit/terminalNode/terminalAnsiTheme.spec.ts',
      'tests/unit/terminalNode/terminalAppearance.ansi.spec.tsx',
      'tests/unit/terminalNode/terminalAppearance.tokens.spec.ts',
      'tests/unit/terminalNode/terminalNodeFrame.noticeStack.spec.tsx',
      'tests/unit/terminalNode/terminalNodeStyles.spec.ts',
    ],
  },
  {
    // The guide `opencove skill` prints.
    prefixes: ['src/app/cli/skill/'],
    tests: [
      'tests/unit/app/cliAgentHelpConcise.spec.ts',
      'tests/unit/app/cliDocCommandNames.spec.ts',
      'tests/unit/app/cliDocExamples.spec.ts',
      'tests/unit/app/cliGuides.spec.ts',
      'tests/unit/app/cliInitialPromptRules.spec.ts',
      'tests/unit/app/cliSkill.spec.ts',
      'tests/unit/scripts/pnpm-toolchain.spec.ts',
    ],
  },
  {
    prefixes: ['docs/cli/', 'docs/agent/'],
    tests: [
      'tests/unit/app/cliAgentHelpConcise.spec.ts',
      'tests/unit/app/cliAgentPrompt.spec.ts',
      'tests/unit/app/cliDocCommandNames.spec.ts',
      'tests/unit/app/cliDocExamples.spec.ts',
      'tests/unit/app/cliDocumentation.spec.ts',
      'tests/unit/app/cliInitialPromptRules.spec.ts',
      'tests/unit/app/cliRootCanvas.spec.ts',
      'tests/unit/app/cliShippedGuidance.spec.ts',
    ],
  },
  {
    prefixes: ['docs/plugins/'],
    tests: [
      'tests/unit/app/cliPluginCommands.spec.ts',
      'tests/unit/app/pluginGuide.packaged.spec.ts',
    ],
  },
  {
    prefixes: ['changelog.d/'],
    tests: [
      'tests/unit/app/cliDocCommandNames.spec.ts',
      'tests/unit/scripts/changelog-fragments.spec.ts',
    ],
  },
  {
    prefixes: ['src/app/cli/'],
    suffix: '.ts',
    tests: ['tests/unit/app/cliDryRunOutput.spec.ts', 'tests/unit/app/cliWireInputRatchet.spec.ts'],
  },
  {
    prefixes: ['src/contexts/workspace/presentation/renderer/components/'],
    tests: [
      'tests/unit/contexts/canvasInner.composition.spec.ts',
      'tests/unit/contexts/collapsedCardContent.spec.ts',
    ],
  },
]

// The specs Vitest runs, as `include` and `exclude` in vitest.config.ts have them. Playwright suites
// do not follow `vitest related`; the E2E groups cover them.
export function isRelatedTestPath(file) {
  return (
    /^(?:src|tests\/(?:unit|contract|integration))\/.*\.(?:spec|test)\.tsx?$/.test(file) &&
    !file.startsWith('tests/contract/worker-cli/')
  )
}

const isGuardSpec = file => isRelatedTestPath(file) && file.includes('.guard.spec.')

export function resolveFileReadDependentTests(files, root = process.cwd()) {
  const registered = FILE_READ_DEPENDENTS.filter(({ prefixes, suffix = '' }) =>
    files.some(file => file.endsWith(suffix) && prefixes.some(prefix => file.startsWith(prefix))),
  ).flatMap(({ tests }) => tests)
  const guards = files.some(file => file.startsWith('src/'))
    ? listRepositoryFiles(root).filter(isGuardSpec)
    : []
  return [...new Set([...guards, ...registered])]
}
