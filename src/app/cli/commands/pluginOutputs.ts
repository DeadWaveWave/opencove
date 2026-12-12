import type { RenderSpec } from '../core/command'
import { declaredOutput } from './declaredOutput'

// PluginManifest / PluginDetails / PluginDistributionResult and plugin window receipts.
const manifestFields = [
  'id',
  'version',
  'displayName',
  'description',
  'icon',
  'nodeKinds',
  'actionBar',
  'contextMenu',
  'source',
  'author',
  'revision',
  'runtimeGeneration',
  'enabled',
  'status',
  'error',
  'view',
  'hasPreview',
  'commands',
  'skills',
  'preferences',
  'sidebar',
  'themes',
  'icon.type',
  'icon.name',
  'icon.path',
  'icon.light',
  'icon.dark',
  'view.entry',
  'view.instances',
  'view.kind',
  'view.width',
  'view.height',
  'view.minWidth',
  'view.minHeight',
]
const listFields = ['id', 'name', 'version', 'enabled', 'status', 'commands']
const changeFields = [
  'changed',
  'id',
  'version',
  'enabled',
  'status',
  'running',
  'waitingFor',
  'message',
  'warnings',
]
const change = declaredOutput(changeFields, {
  changed: true,
  id: 'sample',
  version: '1.0.0',
  enabled: false,
  status: 'disabled',
  running: false,
  waitingFor: 'person',
  warnings: [],
})
const windowFields = ['nodeId', 'projectId', 'spaceId', 'title', 'titlePinnedByUser']
export const pluginOutputs: Record<string, RenderSpec> = {
  list: {
    ...declaredOutput(
      listFields,
      { plugins: [{ id: 'sample', name: 'Sample', commands: 1 }] },
      { listKey: 'plugins' },
    ),
    columns: listFields,
  },
  get: declaredOutput(
    manifestFields,
    { plugin: { id: 'sample' }, readme: '', assets: {}, sourceDirectory: null, logs: [] },
    { itemKey: 'plugin' },
  ),
  details: declaredOutput(
    manifestFields,
    {
      plugin: { id: 'sample' },
      readme: 'Documentation',
      assets: {},
      sourceDirectory: null,
      logs: [],
    },
    { itemKey: 'plugin' },
  ),
  install: change,
  reload: change,
  uninstall: declaredOutput(['changed', 'id', 'warnings'], {
    changed: true,
    id: 'sample',
    warnings: [],
  }),
  enable: change,
  disable: change,
  'install-git': change,
  update: change,
  apply: change,
  rollback: change,
  source: declaredOutput(
    [
      'pluginId',
      'sourceDirectory',
      'distribution',
      'distribution.kind',
      'distribution.repository',
      'distribution.ref',
      'distribution.upstreamCommit',
      'distribution.checkoutCommit',
      'distribution.directory',
      'distribution.packageDirectory',
      'distribution.build',
      'dirty',
      'headCommit',
      'history',
      'candidates',
    ],
    { pluginId: 'sample' },
  ),
  check: declaredOutput(['currentCommit', 'availableCommit', 'ref', 'updateAvailable'], {
    currentCommit: 'abc',
  }),
  discover: declaredOutput(
    ['name', 'url', 'description', 'stars', 'updatedAt'],
    { repositories: [{ name: 'sample' }], source: 'github', installAutomatically: false },
    { listKey: 'repositories' },
  ),
  run: {
    unavailable:
      'Plugin commands define their own results, so fields cannot be validated before execution. Omit --fields to receive the complete result.',
  },
  skill: {
    ...declaredOutput(
      ['id', 'description', 'path'],
      {
        pluginId: 'sample',
        skill: { id: 'usage' },
        content: 'Instructions',
        path: '/plugins/sample/usage.md',
        installPrompt: 'Use this skill',
      },
      { itemKey: 'skill' },
    ),
    text: value => (value as { content: string }).content,
  },
  open: declaredOutput([...windowFields, 'created', 'revision', 'deliveredClientCount'], {
    nodeId: 'n',
  }),
  windows: declaredOutput(
    [...windowFields, 'savedTitle', 'views'],
    { windows: [{ nodeId: 'n' }] },
    { listKey: 'windows' },
  ),
  guide: declaredOutput(['directory', 'readme'], { directory: '/plugins/guide' }),
}
