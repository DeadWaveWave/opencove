import type { Node } from '@xyflow/react'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import { AGENT_PROVIDER_LABEL } from '@contexts/settings/domain/agentSettings.providerMeta'
import { buildAgentNodeTitle, providerTitlePrefix } from '../../../domain/agentNodeTitle'
import { buildControlSurfaceAgentLaunchTitle } from '../../../domain/controlSurfaceAgentLaunchTitle'
import type { TerminalNodeData } from '../types'

export { buildAgentNodeTitle, providerTitlePrefix }

export function stripAgentProviderPrefix(
  provider: AgentProvider,
  title: string | null | undefined,
): string {
  let label = title?.trim() ?? ''
  const prefixes = [providerTitlePrefix(provider), provider, AGENT_PROVIDER_LABEL[provider]].map(
    name => `${name.toLowerCase()} · `,
  )
  // Older rename paths could add a second copy. Only strip leading decorations
  // for this provider; another provider or ordinary user text ends the scan.
  for (;;) {
    const prefix = prefixes.find(candidate => label.toLowerCase().startsWith(candidate))
    if (!prefix) {
      return label
    }
    label = label.slice(prefix.length).trim()
  }
}

export function resolveAgentDisplayTitle({
  provider,
  linkedTaskTitle,
  fallbackTitle,
  preferFallbackTitle = false,
}: {
  provider: AgentProvider
  linkedTaskTitle: string | null
  fallbackTitle: string | null
  preferFallbackTitle?: boolean
}): string {
  const normalizedFallbackTitle = fallbackTitle?.trim() ?? ''
  if (preferFallbackTitle) {
    return normalizedFallbackTitle.length > 0
      ? normalizedFallbackTitle
      : providerTitlePrefix(provider)
  }

  const normalizedLinkedTaskTitle = linkedTaskTitle?.trim() ?? ''
  if (normalizedLinkedTaskTitle.length > 0) {
    return buildAgentNodeTitle(provider, normalizedLinkedTaskTitle)
  }

  if (normalizedFallbackTitle.length > 0) {
    return normalizedFallbackTitle
  }

  return providerTitlePrefix(provider)
}

export function resolveAgentDisplayLabel({
  provider,
  linkedTaskTitle,
  fallbackTitle,
  preferFallbackTitle = false,
  titleIsLiteral = false,
}: {
  provider: AgentProvider
  linkedTaskTitle: string | null
  fallbackTitle: string | null
  preferFallbackTitle?: boolean
  titleIsLiteral?: boolean
}): string {
  if (preferFallbackTitle && titleIsLiteral) {
    return fallbackTitle ?? providerTitlePrefix(provider)
  }
  const normalizedFallbackLabel = stripAgentProviderPrefix(provider, fallbackTitle)
  if (preferFallbackTitle) {
    return normalizedFallbackLabel.length > 0
      ? normalizedFallbackLabel
      : providerTitlePrefix(provider)
  }

  const normalizedLinkedTaskTitle = linkedTaskTitle?.trim() ?? ''
  if (normalizedLinkedTaskTitle.length > 0) {
    return normalizedLinkedTaskTitle
  }

  if (normalizedFallbackLabel.length > 0) {
    return normalizedFallbackLabel
  }

  return providerTitlePrefix(provider)
}

export function findLinkedTaskTitleForAgent(
  nodes: readonly Node<TerminalNodeData>[],
  agentNodeId: string,
  taskId: string | null,
): string | null {
  const linkedTaskNode =
    (taskId
      ? nodes.find(
          candidate =>
            candidate.id === taskId && candidate.data.kind === 'task' && candidate.data.task,
        )
      : undefined) ??
    nodes.find(
      candidate =>
        candidate.data.kind === 'task' && candidate.data.task?.linkedAgentNodeId === agentNodeId,
    ) ??
    null

  return linkedTaskNode && linkedTaskNode.data.kind === 'task' ? linkedTaskNode.data.title : null
}

/**
 * What the header of an agent's window says, for other places that name the window: the logo already
 * names the provider. A session without a title has a `placeholder` (`resolveAgentTitlePresentation`).
 */
export function resolveAgentWindowTitle(
  nodes: readonly Node<TerminalNodeData>[],
  node: Node<TerminalNodeData>,
  provider: AgentProvider,
): string {
  return resolveAgentDisplayLabel({
    provider,
    linkedTaskTitle: node.data.agent
      ? findLinkedTaskTitleForAgent(nodes, node.id, node.data.agent.taskId ?? null)
      : null,
    fallbackTitle: node.data.title,
    preferFallbackTitle: node.data.titlePinnedByUser === true,
    titleIsLiteral: node.data.titleIsLiteral === true,
  })
}

/**
 * How an agent window's title reads, derived from the node and never stored:
 * - `placeholder`: no real title yet (the generated "<provider> · <model>" launch title). The
 *   window says "New session" and names the model beside it, instead of passing the model off
 *   as the conversation's name.
 * - `auto`: the provider session's own title, which may still change.
 * - `pinned`: the user named the window; nothing renames it until the name is cleared.
 * `null` for windows whose title follows something else (a linked task) or is not an agent's.
 */
export type AgentTitlePresentation =
  | { kind: 'placeholder'; model: string | null }
  | { kind: 'auto' }
  | { kind: 'pinned' }

export function resolveAgentTitlePresentation(
  data: Pick<TerminalNodeData, 'kind' | 'agent' | 'title' | 'titlePinnedByUser'>,
  /** The label a launch without a model writes in its title ("default model"). */
  defaultModelLabel: string | null = null,
): AgentTitlePresentation | null {
  if (data.kind !== 'agent' || !data.agent || data.agent.taskId !== null) {
    return null
  }

  if (data.titlePinnedByUser === true) {
    return { kind: 'pinned' }
  }

  const { provider } = data.agent
  const model = data.agent.effectiveModel ?? data.agent.model ?? null
  const title = data.title.trim()
  const placeholders = [
    '',
    providerTitlePrefix(provider),
    buildAgentNodeTitle(provider, model),
    buildControlSurfaceAgentLaunchTitle(provider, model),
    ...(model === null && defaultModelLabel
      ? [buildAgentNodeTitle(provider, defaultModelLabel)]
      : []),
  ]

  return placeholders.includes(title) ? { kind: 'placeholder', model } : { kind: 'auto' }
}

/**
 * The title a cleared rename leaves: the generated launch title, unpinned, so the provider
 * session's title takes over again on its next update. Clearing never freezes the window at the
 * bare provider name.
 */
export function resolveClearedAgentTitle(data: Pick<TerminalNodeData, 'agent'>): string | null {
  if (!data.agent) {
    return null
  }

  return buildAgentNodeTitle(data.agent.provider, data.agent.effectiveModel ?? data.agent.model)
}
