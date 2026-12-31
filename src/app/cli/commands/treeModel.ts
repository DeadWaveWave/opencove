import type { AgentRunSnapshot } from '../../../shared/contracts/dto/agentRunState'
import type { ListSpacesResult } from '../../../shared/contracts/dto'
import type {
  CanvasNodeSummaryDto,
  UnlistedNodeDto,
} from '../../../shared/contracts/dto/nodeControl'
import { shellWord } from '../core/shellWord'
import { visibleText } from '../core/visibleText'
import { displayWidth, padEndDisplay, truncateDisplay } from '../core/displayWidth'
import { unlistedNodesResult } from './unlistedNodes'

type Frame = { x: number; y: number; width: number; height: number }
export interface TreeNode {
  id: string
  shortId: string
  kind: string
  title: string
  state: string | null
  provider: string | null
  /** Terminal nodes only: the recorded exit code and the command the terminal was created with. */
  exitCode?: number | null
  command?: string | null
  /** Terminal nodes only: ended by terminal stop (the run record); absent otherwise. */
  stopped?: true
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
  /** Only when other projects exist. */
  otherProjects?: { id: string; name: string }[]
  /** Windows of a kind this version does not know, in the Spaces shown; only when there are any. */
  unlistedNodes?: UnlistedNodeDto[]
}
export interface TreeInput {
  project: { id: string; name: string; path: string }
  projectIds: string[]
  otherProjects?: { id: string; name: string }[]
  spaces: ListSpacesResult['spaces']
  nodes: CanvasNodeSummaryDto[]
  unlistedNodes?: UnlistedNodeDto[]
  agents: AgentRunSnapshot[]
  selfNodeId: string | null
  spaceId?: string
  depth?: number
}

type Rule = (node: CanvasNodeSummaryDto, snapshot?: AgentRunSnapshot) => string | null
/** What the state column shows per node kind; other kinds have none. */
const STATE_RULES: Record<string, Rule> = {
  agent: (node, snapshot) => snapshot?.state ?? node.status ?? 'unknown',
  terminal: node => node.terminal?.state ?? null,
  task: node => node.data?.status ?? null,
}

const MIN_SHORT_ID = 6
const MAX_TEXT = 48
const MAX_COMMAND = 40
const DEFAULT_TERMINAL_TITLE = 'Terminal'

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

/** Untrusted text: one line, control characters as visibleText escapes, at most `limit` terminal columns. */
function oneLine(value: string, limit = MAX_TEXT): string {
  const text = visibleText(value)
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  return truncateDisplay(text, limit)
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
      ...(node.terminal
        ? {
            exitCode: node.terminal.exitCode,
            command: node.terminal.command,
            ...(node.terminal.stopped ? { stopped: true as const } : {}),
          }
        : {}),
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
  const within = (spaces: ListSpacesResult['spaces']): string[] =>
    spaces.flatMap(space => [space.id, ...within(children.get(space.id) ?? [])])
  const shown = new Set(selected ? within(selected) : [])
  return {
    project: { ...input.project, shortId: projectShort },
    spaces: top.map(space => toSpace(space, 1)),
    rootNodeCount: rootNodes.length,
    ...(depth > 1 ? { rootNodes } : {}),
    ...(input.otherProjects?.length ? { otherProjects: input.otherProjects } : {}),
    ...unlistedNodesResult(
      (input.unlistedNodes ?? []).filter(
        node => !selected || (node.spaceId !== null && shown.has(node.spaceId)),
      ),
    ),
  }
}

/** Projects named in the text footer; the rest are counted. */
const OTHER_PROJECTS_SHOWN = 3

/** One line naming the other projects and the command that shows each. */
function otherProjectsLine(tree: TreeResult): string[] {
  const others = tree.otherProjects ?? []
  if (!others.length) {
    return []
  }
  const named = others.slice(0, OTHER_PROJECTS_SHOWN).map(other => {
    const unique = others.filter(candidate => candidate.name === other.name).length === 1
    // The command must run as written: a name that cannot be shown as it is gives way to the ID.
    const plain = visibleText(other.name) === other.name
    const selector = unique && plain && other.name !== tree.project.name ? other.name : other.id
    return `${oneLine(other.name)} (opencove tree --project ${visibleText(shellWord(selector))})`
  })
  const rest = others.length - named.length
  return [
    `Other projects: ${named.join(', ')}${rest ? `; +${rest} more: opencove project list` : ''}`,
  ]
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const counts = (container: { nodeCount: number; spaceCount: number }) =>
  `(${[plural(container.nodeCount, 'node'), ...(container.spaceCount ? [plural(container.spaceCount, 'space')] : [])].join(', ')})`

/**
 * State column text: terminals read "running", "exited 3", or "stopped" when terminal stop ended
 * them; an unknown terminal shows nothing.
 */
function stateText(node: TreeNode): string {
  if (node.command !== undefined) {
    if (node.state === 'exited' && node.stopped) {
      return 'stopped'
    }
    if (node.state === 'exited') {
      return typeof node.exitCode === 'number' ? `exited ${node.exitCode}` : 'exited'
    }
    return node.state === 'running' ? 'running' : ''
  }
  return node.state ?? ''
}

/** The command is only worth a column when the title does not already say what runs. */
function commandText(node: TreeNode): string {
  return node.command && node.title.trim() === DEFAULT_TERMINAL_TITLE
    ? oneLine(node.command, MAX_COMMAND)
    : ''
}

function nodeRows(nodes: TreeNode[]): string[] {
  const rows = nodes.map(node => ({
    cells: [oneLine(node.kind), oneLine(node.title), node.shortId, stateText(node)],
    tail: [commandText(node), oneLine(node.provider ?? ''), node.isSelf ? '← you' : '']
      .filter(Boolean)
      .join('  '),
  }))
  const widths = [0, 1, 2, 3].map(i => Math.max(...rows.map(row => displayWidth(row.cells[i]))))
  return rows.map(row =>
    [...row.cells.map((cell, i) => padEndDisplay(cell, widths[i])), row.tail].join('  ').trimEnd(),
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

/** Above this many rows the text view shows one count line per Space unless --full. */
export const TREE_ROW_LIMIT = 60

function rowCount(tree: TreeResult): number {
  const spaceRows = (spaces: TreeSpace[]): number =>
    spaces.reduce(
      (total, space) => total + 1 + (space.nodes?.length ?? 0) + spaceRows(space.spaces ?? []),
      0,
    )
  return spaceRows(tree.spaces) + (tree.rootNodes?.length ?? 0)
}

/** Spaces with their own node counts and nested Spaces; no node rows. */
function collapsedText(tree: TreeResult, rows: number): string {
  const lines = [`${oneLine(tree.project.name)}  project ${tree.project.shortId}`]
  const walk = (spaces: TreeSpace[], parentPath: string, indent: string) => {
    spaces.forEach((space, index) => {
      const last = index === spaces.length - 1
      const line = spaceLine({ ...space, nodes: undefined, spaceCount: 0 }, parentPath)
      lines.push(`${indent}${last ? '└─ ' : '├─ '}${line}`)
      walk(space.spaces ?? [], space.directoryPath, indent + (last ? '   ' : '│  '))
    })
  }
  walk(tree.spaces, tree.project.path, '')
  if (tree.rootNodeCount) {
    lines.push(`(not in a Space)  ${counts({ nodeCount: tree.rootNodeCount, spaceCount: 0 })}`)
  }
  lines.push(
    `${rows} rows: showing counts only. Add --full for every node, or --space <selector> for one Space.`,
    ...otherProjectsLine(tree),
  )
  return lines.join('\n') + '\n'
}

/** Compact orientation text; the JSON result carries the same facts with full IDs. */
export function treeText(tree: TreeResult, options: { full?: boolean } = {}): string {
  if (!options.full) {
    const rows = rowCount(tree)
    if (rows > TREE_ROW_LIMIT) {
      return collapsedText(tree, rows)
    }
  }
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
          const unlisted = tree.unlistedNodes?.filter(node => node.spaceId === own.id).length ?? 0
          lines.push(
            `${next}└─ (${unlisted ? `${plural(unlisted, 'window')} not listed` : 'empty'})`,
          )
        } else {
          children(own.spaces!, own.nodes, own.directoryPath, next)
        }
      }
    })
  }
  children(tree.spaces, undefined, tree.project.path, '')
  if (tree.rootNodeCount) {
    lines.push(
      '(not in a Space)' +
        (tree.rootNodes ? '' : `  ${counts({ nodeCount: tree.rootNodeCount, spaceCount: 0 })}`),
    )
    if (tree.rootNodes) {
      children([], tree.rootNodes, '', '')
    }
  }
  lines.push(...otherProjectsLine(tree))
  return lines.join('\n') + '\n'
}
