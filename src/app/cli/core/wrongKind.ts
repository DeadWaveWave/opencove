import { CliError } from './errors'
import { kindWithArticle } from './kindWording'
import { shellWord } from './shellWord'

/**
 * "The target exists but is another kind": one answer, whether a name resolved among the
 * noun's kind found only nodes of another kind, or an ID named one. Same code, sentence,
 * details keys and `next` (the noun's list over the node's project, then reading the node).
 */
export function wrongKindError(input: {
  /** What the caller typed, or the node's title. */
  name: string
  /** The noun's kind: task, note, website, terminal, agent. */
  wanted: string
  /** The node(s) the name matched, at least one. */
  nodes: ReadonlyArray<{ id: string; kind?: string }>
  projectId?: string
  writes: boolean
  /** Near names of the wanted kind, when the lookup found some. */
  candidates?: unknown[]
}): CliError {
  const { name, wanted, nodes, projectId, writes, candidates } = input
  const kinds = [...new Set(nodes.map(node => node.kind ?? 'node'))]
  // The whole project, like the lookup that found the node.
  const scope = projectId ? ` --project ${shellWord(projectId)}` : ''
  return new CliError(
    'node.unsupported_operation',
    1,
    `${JSON.stringify(name)} is ${kinds.map(kindWithArticle).join(' or ')}, not ${kindWithArticle(wanted)}.${writes ? ' Nothing was changed.' : ''}`,
    `Pick one of the ${wanted}s, or read this node with node get.`,
    {
      nodeId: nodes[0].id,
      kind: nodes[0].kind,
      ...(candidates?.length ? { candidates } : {}),
    },
    undefined,
    [
      `opencove ${wanted} list${scope}`,
      ...nodes.slice(0, 3).map(node => `opencove node get --node ${shellWord(node.id)}`),
    ],
  )
}
