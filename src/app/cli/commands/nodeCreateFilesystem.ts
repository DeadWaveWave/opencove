import path from 'node:path'
import { defineCommand, type CommandArgs } from '../core/command'
import { usage } from '../core/errors'
import { hasNodeFrameCoordinates, NODE_NEAR_FRAME_ERROR } from '../../../shared/utils/nodeNearFrame'
import { allowOverlapOption, geometryOptions, requestedFrame } from './nodeGeometry'
import { mutateNode } from './nodeMutation'
import { locator, nodeLocatorOptions, stringOption } from './nodes'
import { nodeKindOutput } from './outputContracts'

type FilesystemKind = 'document' | 'folder'

/**
 * Per kind: what the path names, the summary, an example path, the extra result fields, and
 * whether the window takes a title (a folder window is always named after its directory; the
 * Worker refuses a title for it).
 */
const KIND_TEXT: Record<
  FilesystemKind,
  {
    entry: string
    shown: string
    summary: string
    example: string
    fields: string[]
    titled: boolean
  }
> = {
  document: {
    entry: 'file',
    shown: 'file itself (text, images, audio, video)',
    summary: 'Open a file as a document window on the canvas',
    example: 'README.md',
    fields: [],
    titled: true,
  },
  folder: {
    entry: 'directory',
    shown: 'directory itself',
    summary: 'Open a directory as a folder window on the canvas',
    example: 'src',
    fields: ['data.rootPath'],
    titled: false,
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

/** POSIX "/…", drive-letter "C:\…" or "C:/…", and UNC "\\server\share": absolute on some Worker. */
const ABSOLUTE_PATH = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/

/**
 * The path the Worker receives: a relative path resolves against the CLI's working directory;
 * an absolute one is sent as given, in its own flavour (a Windows CLI may drive a POSIX Worker).
 */
function workerPath(given: string, cwd: string, paths: Pick<typeof path, 'resolve'> = path) {
  return ABSOLUTE_PATH.test(given) ? given : paths.resolve(cwd, given)
}

/** @internal */
export const workerPathForTests = workerPath

/** The CLI resolves a relative path against its own working directory; the Worker checks the rest. */
function buildFilesystemCreateInput(
  kind: FilesystemKind,
  { options: o, positionals }: CommandArgs,
) {
  // Taken as written, spaces at either end included: 'notes.md ' and 'notes.md' name two
  // files. Only an empty value is a usage error.
  const given = positionals[0]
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
    data: { path: workerPath(given, process.cwd()) },
  }
}

export const nodeCreateFilesystemCommands = (Object.keys(KIND_TEXT) as FilesystemKind[]).map(kind =>
  defineCommand({
    path: ['node', 'create', kind],
    summary: KIND_TEXT[kind].summary,
    usage: `<${KIND_TEXT[kind].entry}-path> [options]`,
    description: `Shows the ${KIND_TEXT[kind].shown}; nothing is copied. A relative path starts at your working directory, in a folder the project may read.`,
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
      ...(KIND_TEXT[kind].titled ? { title: stringOption('Title') } : {}),
      near: {
        type: 'string',
        selector: 'node',
        valueName: 'selector',
        description: 'Place next to this node (@self for helpers)',
      },
      ...geometryOptions,
      'allow-overlap': allowOverlapOption,
    },
    examples: [exampleCommand(kind)],
    buildInput: args => buildFilesystemCreateInput(kind, args),
    execute: ctx => mutateNode(ctx, kind, true),
  }),
)
