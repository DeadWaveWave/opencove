import type { AgentRunSnapshot } from '../../../shared/contracts/dto/agentRunState'
import type { ListSpacesResult } from '../../../shared/contracts/dto'
import type { CanvasNodeSummaryDto } from '../../../shared/contracts/dto/nodeControl'

type Frame = { x: number; y: number; width: number; height: number }
export interface TreeNode {
  id: string
  shortId: string
  kind: string
  title: string
  state: string | null
  provider: string | null
  frame: Frame
  isSelf: boolean
}
export interface TreeSpace {
  id: string
  shortId: string
  name: string
  parentSpaceId: string | null
  directoryPath: string
  rect: Frame | null
  nodeCount: number
  spaceCount: number
  /** Omitted when --depth stops before this Space's contents. */
  nodes?: TreeNode[]
  spaces?: TreeSpace[]
}
export interface TreeResult {
  project: { id: string; shortId: string; name: string; path: string }
  spaces: TreeSpace[]
  rootNodeCount: number
  rootNodes?: TreeNode[]
}
export interface TreeInput {
  project: { id: string; name: string; path: string }
  projectIds: string[]
  spaces: ListSpacesResult['spaces']
  nodes: CanvasNodeSummaryDto[]
  agents: AgentRunSnapshot[]
  selfNodeId: string | null
  spaceId?: string
  depth?: number
}

type Rule = (node: CanvasNodeSummaryDto, snapshot?: AgentRunSnapshot) => string | null
/** What the state column shows per node kind; other kinds have none. */
const STATE_RULES: Record<string, Rule> = {
  agent: (node, snapshot) => snapshot?.state ?? node.status ?? 'unknown',
  terminal: (node, snapshot) => snapshot?.state ?? node.status ?? null,
  task: node => node.data?.status ?? null,
}

const MIN_SHORT_ID = 6
const MAX_TEXT = 48

function commonPrefix(a: string, b: string) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) {
    i++
  }
  return i
}

/** Shortest prefix of at least 6 characters that no other ID in the set shares. */
function shortIds(ids: string[]): Map<string, string> {
  const sorted = [...new Set(ids)].sort()
  const result = new Map<string, string>()
  sorted.forEach((id, index) => {
    const shared = Math.max(
      index > 0 ? commonPrefix(id, sorted[index - 1]) : 0,
      index < sorted.length - 1 ? commonPrefix(id, sorted[index + 1]) : 0,
    )
    result.set(id, id.slice(0, Math.min(id.length, Math.max(MIN_SHORT_ID, shared + 1))))
  })
  return result
}

/** Untrusted text: one line, no control characters, bounded length. */
function oneLine(value: string, limit = MAX_TEXT): string {
  const text = value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  const chars = Array.from(text)
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text
}

const readingOrder = (a: { frame: Frame }, b: { frame: Frame }) =>
  a.frame.y - b.frame.y || a.frame.x - b.frame.x

export function buildTree(input: TreeInput): TreeResult {
  const spaceIds = input.spaces.map(space => space.id)
  const short = shortIds([...spaceIds, ...input.nodes.map(node => node.id)])
  const projectShort = shortIds(input.projectIds).get(input.project.id) ?? input.project.id
  const snapshots = new Map(input.agents.flatMap(a => (a.nodeId ? [[a.nodeId, a] as const] : [])))
  const depth = input.depth ?? Number.POSITIVE_INFINITY

  const toNode = (node: CanvasNodeSummaryDto): TreeNode => {
    const found = snapshots.get(node.id)
    // A stale session's observation must not describe a replacement session.
    const snapshot =
      found && (!node.sessionId || !found.sessionId || found.sessionId === node.sessionId)
        ? found
        : undefined
    const state = STATE_RULES[node.kind]?.(node, snapshot) ?? null
    return {
      id: node.id,
      shortId: short.get(node.id) ?? node.id,
      kind: node.kind,
      title: node.title,
      state,
      provider: snapshot && node.kind in STATE_RULES ? snapshot.provider : null,
      frame: node.frame,
      isSelf: input.selfNodeId !== null && node.id === input.selfNodeId,
    }
  }
  const nodesIn = (spaceId: string | null) =>
    input.nodes
      .filter(node => (node.spaceId ?? null) === spaceId)
      .map(toNode)
      .sort(readingOrder)

  const known = new Set(spaceIds)
  const children = new Map<string | null, ListSpacesResult['spaces']>()
  for (const space of [...input.spaces].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const parent =
      space.parentSpaceId && known.has(space.parentSpaceId) ? space.parentSpaceId : null
    children.set(parent, [...(children.get(parent) ?? []), space])
  }
  const toSpace = (space: ListSpacesResult['spaces'][number], level: number): TreeSpace => {
    const kids = children.get(space.id) ?? []
    const nodes = nodesIn(space.id)
    return {
      id: space.id,
      shortId: short.get(space.id) ?? space.id,
      name: space.name,
      parentSpaceId: space.parentSpaceId,
      directoryPath: space.directoryPath,
      rect: space.rect ?? null,
      nodeCount: nodes.length,
      spaceCount: kids.length,
      ...(level < depth ? { nodes, spaces: kids.map(kid => toSpace(kid, level + 1)) } : {}),
    }
  }
  const selected = input.spaceId ? input.spaces.filter(space => space.id === input.spaceId) : null
  const top = selected ?? children.get(null) ?? []
  const rootNodes = selected ? [] : nodesIn(null)
  return {
    project: { ...input.project, shortId: projectShort },
    spaces: top.map(space => toSpace(space, 1)),
    rootNodeCount: rootNodes.length,
    ...(depth > 1 ? { rootNodes } : {}),
  }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const counts = (container: { nodeCount: number; spaceCount: number }) =>
  `(${[plural(container.nodeCount, 'node'), ...(container.spaceCount ? [plural(container.spaceCount, 'space')] : [])].join(', ')})`

function nodeRows(nodes: TreeNode[]): string[] {
  const rows = nodes.map(node => ({
    cells: [oneLine(node.kind), oneLine(node.title), node.shortId, node.state ?? ''],
    tail: [node.provider ?? '', node.isSelf ? '← you' : ''].filter(Boolean).join('  '),
  }))
  const widths = [0, 1, 2, 3].map(i =>
    Math.max(...rows.map(row => Array.from(row.cells[i]).length)),
  )
  return rows.map(row =>
    [
      ...row.cells.map((cell, i) => cell + ' '.repeat(widths[i] - Array.from(cell).length)),
      row.tail,
    ]
      .join('  ')
      .trimEnd(),
  )
}

function spaceLine(space: TreeSpace, parentPath: string) {
  const parts = [oneLine(space.name), space.shortId]
  if (space.directoryPath && space.directoryPath !== parentPath) {
    parts.push(oneLine(space.directoryPath, Number.MAX_SAFE_INTEGER))
  }
  if (space.nodes === undefined) {
    parts.push(counts(space))
  }
  return parts.join('  ')
}

/** Compact orientation text; the JSON result carries the same facts with full IDs. */
export function treeText(tree: TreeResult): string {
  const lines = [`${oneLine(tree.project.name)}  project ${tree.project.shortId}`]
  const children = (
    spaces: TreeSpace[],
    nodes: TreeNode[] | undefined,
    parentPath: string,
    indent: string,
  ) => {
    const entries: { text: string; space?: TreeSpace }[] = [
      ...(nodes ? nodeRows(nodes).map(text => ({ text })) : []),
      ...spaces.map(space => ({ text: spaceLine(space, parentPath), space })),
    ]
    entries.forEach((entry, index) => {
      const last = index === entries.length - 1
      lines.push(`${indent}${last ? '└─ ' : '├─ '}${entry.text}`)
      if (entry.space?.nodes && entry.space.spaces) {
        const own = entry.space
        const next = indent + (last ? '   ' : '│  ')
        if (!own.nodes!.length && !own.spaces!.length) {
          lines.push(`${next}└─ (empty)`)
        } else {
          children(own.spaces!, own.nodes, own.directoryPath, next)
        }
      }
    })
  }
  children(tree.spaces, undefined, tree.project.path, '')
  if (tree.rootNodeCount) {
    lines.push(
      'root canvas' +
        (tree.rootNodes ? '' : `  ${counts({ nodeCount: tree.rootNodeCount, spaceCount: 0 })}`),
    )
    if (tree.rootNodes) {
      children([], tree.rootNodes, '', '')
    }
  }
  return lines.join('\n') + '\n'
}
