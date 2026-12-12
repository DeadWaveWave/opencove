import type { ListProjectsResult, ListSpacesResult } from '../../../shared/contracts/dto'
import type { ListNodesResult } from '../../../shared/contracts/dto/nodeControl'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { nearMatches } from '../core/selectorMisses'
import { shellWord } from '../core/shellWord'
import { declaredOutput } from './declaredOutput'
import { nodeCommands, stringOption } from './nodes'
import { projectForRead } from './tree'

interface Target {
  kind: string
  id: string
  /** The node's title or the Space's name. */
  name: string
  space: boolean
}

/** As a selector matches: the full ID, else the exact name, else a unique ID prefix of 6+. */
function matching(word: string, targets: readonly Target[]): Target[] {
  const byId = targets.filter(target => target.id === word)
  if (byId.length) {
    return byId
  }
  const byName = targets.filter(target => target.name === word)
  if (byName.length || word.length < 6) {
    return byName
  }
  return targets.filter(target => target.id.startsWith(word))
}

const focusLine = (target: Target) =>
  target.space
    ? `opencove canvas focus space --space ${shellWord(target.id)}`
    : `opencove canvas focus node ${shellWord(target.id)}`

const candidate = (target: Target) =>
  target.space
    ? { id: target.id, kind: 'space', name: target.name }
    : { id: target.id, kind: target.kind, title: target.name }

/**
 * `canvas focus <name>`: the word is a node or a Space of the project, whichever carries it. One
 * match is focused as `canvas focus node|space` would; several or none are answered, never
 * guessed.
 */
async function focusByName(ctx: CommandContext) {
  const word = ctx.positionals[0]
  const projectId = await projectForRead(ctx, 'canvas focus')
  const [nodes, spaces] = (await Promise.all([
    ctx.invoke('node.list', { projectId }),
    ctx.invoke('space.list', { projectId }),
  ])) as [ListNodesResult, ListSpacesResult]
  const targets: Target[] = [
    ...(nodes.nodes ?? []).map(node => ({
      kind: node.kind,
      id: node.id,
      name: node.title,
      space: false,
    })),
    ...(spaces.spaces ?? []).map(space => ({
      kind: 'space',
      id: space.id,
      name: space.name,
      space: true,
    })),
  ]
  const found = matching(word, targets)
  if (found.length > 1) {
    throw new CliError(
      'cli.ambiguous',
      6,
      `${found.length} nodes and Spaces are named ${JSON.stringify(word)}. Nothing was focused.`,
      'Each next command focuses one of the candidates.',
      { candidates: found.map(candidate) },
      undefined,
      found.map(focusLine),
    )
  }
  if (!found.length) {
    const { projects } = (await ctx.invoke('project.list', null)) as ListProjectsResult
    const project = projects?.find(item => item.id === projectId)?.name ?? projectId
    const near = nearMatches(
      word,
      targets.map(target => ({ ...target, title: target.name })),
    ).map(({ title: _title, ...target }) => target)
    const inside = ctx.io.env.OPENCOVE_ENV === '1'
    throw new CliError(
      'node.not_found',
      1,
      `No node or Space named ${JSON.stringify(word)} in project ${JSON.stringify(project)}. Nothing was focused.`,
      near.length === 1
        ? 'The first next command focuses the match shown.'
        : 'The next command shows every node and Space.',
      near.length ? { candidates: near.map(candidate) } : undefined,
      undefined,
      [
        ...(near.length === 1 ? [focusLine(near[0])] : []),
        inside ? 'opencove tree' : `opencove tree --project ${shellWord(projectId)}`,
      ],
    )
  }
  const [target] = found
  // Focused exactly as `canvas focus node|space` focuses it: same result, same no-window notice.
  const kind = target.space ? 'space' : 'node'
  const command = nodeCommands.find(c => c.path.join(' ') === `canvas focus ${kind}`)!
  const result = (await command.execute!({
    ...ctx,
    input: target.space
      ? { target: { kind, locator: { kind: 'spaceId', spaceId: target.id } } }
      : { target: { kind, nodeId: target.id } },
  })) as { target?: object }
  return { ...result, target: { ...result.target, kind, id: target.id, name: target.name } }
}

export const canvasFocusByNameCommand = defineCommand({
  path: ['canvas', 'focus'],
  summary: 'Center the OpenCove window on a node or Space by name',
  description: 'Several matches exit 6; canvas focus node|space names the kind.',
  connect: true,
  // No single operation: it reads, then focuses (canvas.focus); a guessed spelling never runs it.
  positionals: [{ name: 'name', required: true }],
  wordRequired: true,
  options: { project: { ...stringOption('Project ID') } },
  buildInput: () => null,
  execute: focusByName,
  render: declaredOutput(
    ['kind', 'id', 'name', 'nodeId', 'spaceId'],
    { target: { kind: 'space', id: 'space-123', name: 'Review' }, delivered: true },
    { itemKey: 'target' },
  ),
  examples: ['opencove canvas focus Review'],
})
