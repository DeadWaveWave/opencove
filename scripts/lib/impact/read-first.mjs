// Documents an author must read before changing the code they describe. `DEVELOPMENT.md` cannot
// hold every rule and stay readable, so a rule that concerns one part of the code lives in its own
// document and is announced here, at the moment someone names a path it applies to.
//
// `paths` entries ending in `/` match everything below that folder; other entries are prefixes of
// one file name (`canvas` matches `canvasLiveNodes.ts`) or a whole path.
const RENDERER = 'src/contexts/workspace/presentation/renderer/'
const SHELL = 'src/app/renderer/shell/'

export const READ_FIRST = [
  {
    doc: 'docs/architecture/CANVAS_STATE_RULES.md',
    topic: 'canvas and app shell state: owners, write entries, subscribers',
    paths: [
      `${RENDERER}store/`,
      `${RENDERER}components/workspaceCanvas/`,
      `${RENDERER}components/WorkspaceCanvas`,
      `${RENDERER}utils/canvas`,
      `${SHELL}AppShell.tsx`,
      `${SHELL}store/`,
      `${SHELL}components/WorkspaceMain.tsx`,
      `${SHELL}components/ConnectedAppHeader.tsx`,
      `${SHELL}hooks/useSidebarModel.ts`,
    ],
  },
  {
    doc: 'docs/architecture/PERSISTENCE.md',
    topic: 'durable state: schema, migrations, revisions and merge',
    paths: ['src/platform/persistence/', 'src/shared/sync/'],
  },
  {
    doc: 'docs/terminal/TERMINAL_RUNTIME_STABILITY.md',
    topic: 'terminal geometry, attach authority and startup invariants',
    paths: ['src/platform/process/ptyHost/', 'src/platform/terminal/'],
  },
  {
    doc: 'docs/development/CI_AND_E2E_NOTES.md',
    topic: 'CI jobs, E2E shards, reruns and budgets',
    paths: [
      '.github/workflows/',
      '.github/actions/',
      'scripts/lib/e2e-shards.mjs',
      'scripts/plan-',
    ],
  },
]

/** The documents that apply to `files`, each once, with the files that asked for it. */
export function resolveReadFirst(files, rules = READ_FIRST) {
  return rules
    .map(({ doc, topic, paths }) => ({
      doc,
      topic,
      files: files.filter(file => paths.some(path => file.startsWith(path))),
    }))
    .filter(entry => entry.files.length > 0)
}
