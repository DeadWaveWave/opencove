import path from 'node:path'
import { defineCommand, type CommandArgs } from '../core/command'
import { usage } from '../core/errors'
import { hasNodeFrameCoordinates, NODE_NEAR_FRAME_ERROR } from '../../../shared/utils/nodeNearFrame'
import { allowOverlapOption, geometryOptions, requestedFrame } from './nodeGeometry'
import { mutateNode } from './nodeMutation'
import { locator, nodeLocatorOptions, stringOption } from './nodes'
import { nodeKindOutput } from './outputContracts'

type FilesystemKind = 'document' | 'folder'

/** Per kind: what the path names, the summary, an example path and the extra result fields. */
const KIND_TEXT: Record<
  FilesystemKind,
  { entry: string; summary: string; example: string; fields: string[] }
> = {
  document: {
    entry: 'file',
    summary: 'Open a file as a document window on the canvas',
    example: 'README.md',
    fields: [],
  },
  folder: {
    entry: 'directory',
    summary: 'Open a directory as a folder window on the canvas',
    example: 'src',
    fields: ['data.rootPath'],
  },
}

/** What a document or folder result carries; runtime fields never apply to these windows. */
const resultFields = (kind: FilesystemKind) => [
  ...['id', 'kind', 'title', 'projectId', 'spaceId', 'spawnedBy', 'frame', 'data', 'data.kind'],
  ...['frame.x', 'frame.y', 'frame.width', 'frame.height', 'data.path', 'data.uri'],
  ...KIND_TEXT[kind].fields,
]

const exampleCommand = (kind: FilesystemKind) =>
  `opencove node create ${kind} ${KIND_TEXT[kind].example} --near @self`

/** The CLI resolves the path against its own working directory; the Worker checks the rest. */
function buildFilesystemCreateInput(
  kind: FilesystemKind,
  { options: o, positionals }: CommandArgs,
) {
  const given = positionals[0]?.trim()
  if (!given) {
    usage(`Missing the ${KIND_TEXT[kind].entry} path.`, undefined, [exampleCommand(kind)])
  }
  const frame = requestedFrame(o)
  if (o.near !== undefined && hasNodeFrameCoordinates(frame)) {
    usage(NODE_NEAR_FRAME_ERROR)
  }
  const targetSpace = locator(o)
  return {
    kind,
    ...(targetSpace ? { space: targetSpace } : { projectId: o.project }),
    ...(o.near !== undefined
      ? {
          near: {
            nodeId: o.near,
            target: o['root-canvas'] ? 'root-canvas' : 'reference-container',
          },
          ...(o.project !== undefined ? { projectId: o.project } : {}),
        }
      : {}),
    title: o.title,
    frame,
    ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
    data: { path: path.resolve(process.cwd(), given) },
  }
}

export const nodeCreateFilesystemCommands = (Object.keys(KIND_TEXT) as FilesystemKind[]).map(kind =>
  defineCommand({
    path: ['node', 'create', kind],
    summary: KIND_TEXT[kind].summary,
    usage: `<${KIND_TEXT[kind].entry}-path> [options]`,
    description: `Shows the ${KIND_TEXT[kind].entry} itself, as the Space Explorer does; nothing is copied. A relative path starts at your working directory, in a folder the project may read.`,
    targetSpace: 'required',
    currentContainer: true,
    connect: true,
    quietIdPath: 'node.id',
    operation: 'node.create',
    operationCommand: 'opencove node create',
    render: { ...nodeKindOutput(kind, true), fields: resultFields(kind) },
    positionals: [{ name: 'path', required: true }],
    options: {
      ...nodeLocatorOptions,
      title: stringOption('Title'),
      near: {
        type: 'string',
        selector: 'node',
        valueName: 'selector',
        description: 'Place near a node, such as @self',
      },
      ...geometryOptions,
      'allow-overlap': allowOverlapOption,
    },
    examples: [exampleCommand(kind)],
    buildInput: args => buildFilesystemCreateInput(kind, args),
    execute: ctx => mutateNode(ctx, kind, true),
  }),
)
