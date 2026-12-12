import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'

export const canvasArrangeCommand = defineCommand({
  path: ['canvas', 'arrange'],
  summary: "Tidy a project's canvas or one space, like Arrange in OpenCove",
  usage: '[--space <selector>] [--project <selector>] [--dry-run]',
  description:
    'Runs the layout of Arrange in OpenCove. Without --space, spaces move as blocks and loose windows are packed below them; with --space, only that space’s windows move and the space fits around them. Windows snap to standard sizes unless "Preserve window sizes" is on. Space membership never changes.',
  connect: true,
  operation: 'canvas.arrange',
  requireOperationDiscovery: true,
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      defaultSelf: false,
      description: 'Arrange the windows inside this space instead of the root canvas',
    },
    project: {
      type: 'string',
      valueName: 'selector',
      description: "Arrange this project's root canvas",
    },
    'dry-run': {
      type: 'boolean',
      description: 'Report the planned moves without writing them',
    },
  },
  render: declaredOutput(
    [
      'changed',
      'revision',
      'projectId',
      'spaceId',
      'dryRun',
      'moved',
      'nodes',
      'spaces',
      'warnings',
    ],
    {
      changed: true,
      revision: 42,
      projectId: 'project-123',
      spaceId: null,
      moved: { nodes: 0, spaces: 0 },
      nodes: [],
    },
  ),
  examples: [
    'opencove canvas arrange',
    'opencove canvas arrange --space "Review"',
    'opencove canvas arrange --project project-123 --dry-run',
  ],
  buildInput({ options: o }) {
    if (o.space === undefined && o.project === undefined) {
      usage(
        'Supply --project or --space to choose what to arrange. Nothing was changed.',
        undefined,
        ['opencove project list', 'opencove space list'],
      )
    }
    // A Space names its own project; sending both could only disagree.
    return {
      ...(o.space !== undefined ? { spaceId: o.space } : { projectId: o.project }),
      ...(o['dry-run'] === true ? { dryRun: true } : {}),
    }
  },
})
