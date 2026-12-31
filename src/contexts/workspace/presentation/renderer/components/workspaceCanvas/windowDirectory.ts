import type { Node } from '@xyflow/react'
import { isSameScopePath } from '@shared/utils/mountPathScope'
import { isAllocateProjectPlaceholderPath } from '@shared/utils/projectPlaceholderPath'
import {
  mapNodeIdToOwningSpaceId,
  resolveRootCanvasDirectory,
  resolveSpaceDirectory,
  type UnrecordedWindowDirectory,
} from '@contexts/space/application'
import type { WorkspaceDocument } from '../../store/workspaceDocument'
import type { TerminalNodeData } from '../../types'

interface RecordedDirectories {
  executionDirectory?: string | null
  expectedDirectory?: string | null
}

interface DirectoryRecord {
  read: (data: TerminalNodeData) => RecordedDirectories | null
  /** The same data when it already records this. */
  expect: (
    data: TerminalNodeData,
    expectedDirectory: string,
    fallbackExecutionDirectory: string | null,
  ) => TerminalNodeData
}

/** How the windows that run in a directory record it. Every other kind has none. */
const DIRECTORY_RECORD: Partial<Record<TerminalNodeData['kind'], DirectoryRecord>> = {
  agent: {
    read: data => data.agent,
    expect: (data, expectedDirectory) =>
      !data.agent || data.agent.expectedDirectory === expectedDirectory
        ? data
        : { ...data, agent: { ...data.agent, expectedDirectory } },
  },
  terminal: {
    read: data => data,
    expect: (data, expectedDirectory, fallbackExecutionDirectory) => {
      const executionDirectory = data.executionDirectory?.trim()
        ? data.executionDirectory
        : (fallbackExecutionDirectory ?? data.executionDirectory)
      return data.executionDirectory === executionDirectory &&
        data.expectedDirectory === expectedDirectory
        ? data
        : { ...data, executionDirectory, expectedDirectory }
    },
  },
}

/**
 * Where an agent or terminal window runs, and where the Space it is in expects it to run. One that
 * records neither runs in `unrecordedDirectory`. `null` for every other kind of window.
 */
export function resolveWindowDirectories(
  data: TerminalNodeData,
  unrecordedDirectory: UnrecordedWindowDirectory | null,
): { execution: string | null; expected: string | null } | null {
  const recorded = DIRECTORY_RECORD[data.kind]?.read(data)
  if (!recorded) {
    return null
  }
  const execution = recorded.executionDirectory?.trim() || unrecordedDirectory
  return { execution, expected: recorded.expectedDirectory?.trim() || execution }
}

/** Two known directories that are not the same one. What is not known is not a mismatch. */
export function isOtherDirectory(left: string | null, right: string | null): boolean {
  return left !== null && right !== null && !isSameScopePath(left, right)
}

/**
 * What a relaunched window expects. One that ran where it was expected expects its new session's
 * folder, as its computer spells it. One that runs elsewhere goes on elsewhere, and says so.
 */
export function expectedDirectoryAfterRelaunch(
  expected: string | null,
  { previous, launched }: { previous: string; launched: string },
): string {
  return expected?.trim() && !isSameScopePath(expected, previous) ? expected : launched
}

/** What the badge of a window names when it runs in another directory than its Space expects. */
export function resolveDirectoryMismatch(
  data: TerminalNodeData,
): { executionDirectory: string; expectedDirectory: string } | null {
  const directories = resolveWindowDirectories(data, null)
  return directories?.execution &&
    directories.expected &&
    !isSameScopePath(directories.execution, directories.expected)
    ? { executionDirectory: directories.execution, expectedDirectory: directories.expected }
    : null
}

function withExpectedDirectory(
  node: Node<TerminalNodeData>,
  expectedDirectory: string,
  fallbackExecutionDirectory: string | null,
): Node<TerminalNodeData> {
  const data = DIRECTORY_RECORD[node.data.kind]?.expect(
    node.data,
    expectedDirectory,
    fallbackExecutionDirectory,
  )
  return !data || data === node.data ? node : { ...node, data }
}

/**
 * The windows now belong to a Space, or to the root canvas, with this directory. Their processes
 * stay where they run; a terminal without a recorded directory records the one it started in. The
 * same array when nothing changes.
 */
export function expectDirectoryForNodes(
  nodes: Node<TerminalNodeData>[],
  {
    nodeIds,
    expectedDirectory,
    fallbackExecutionDirectory,
  }: {
    nodeIds: ReadonlySet<string>
    expectedDirectory: string
    fallbackExecutionDirectory: string | null
  },
): Node<TerminalNodeData>[] {
  let hasChanged = false
  const nextNodes = nodes.map(node => {
    const next = nodeIds.has(node.id)
      ? withExpectedDirectory(node, expectedDirectory, fallbackExecutionDirectory)
      : node
    hasChanged ||= next !== node
    return next
  })
  return hasChanged ? nextNodes : nodes
}

/**
 * Windows recorded as expected in the allocated metadata directory of a project without a local
 * folder, which a move to the root canvas did before #981. They take the directory their Space, or
 * the root canvas, has. One that runs there keeps it, and so does every other project's window. The
 * same document when there is none.
 */
export function repairPlaceholderExpectations(
  document: WorkspaceDocument,
  project: Parameters<typeof resolveRootCanvasDirectory>[0],
): WorkspaceDocument {
  const rootDirectory = resolveRootCanvasDirectory(project)
  if (
    !rootDirectory ||
    !isAllocateProjectPlaceholderPath(project.workspacePath, project.projectId)
  ) {
    return document
  }
  const spaceIdByNodeId = mapNodeIdToOwningSpaceId(document.spaces)
  let hasChanged = false
  const nodes = document.nodes.map(node => {
    const directories = resolveWindowDirectories(node.data, null)
    if (
      !directories?.expected ||
      !isSameScopePath(directories.expected, project.workspacePath) ||
      (directories.execution && isSameScopePath(directories.execution, project.workspacePath))
    ) {
      return node
    }
    const space = document.spaces.find(({ id }) => id === spaceIdByNodeId.get(node.id)) ?? null
    const next = withExpectedDirectory(node, resolveSpaceDirectory(space, rootDirectory), null)
    hasChanged ||= next !== node
    return next
  })
  return hasChanged ? { ...document, nodes } : document
}
