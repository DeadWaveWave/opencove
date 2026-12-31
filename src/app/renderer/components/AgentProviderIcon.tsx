import type { JSX } from 'react'
import {
  recordedAgentProviderLabel,
  type RecordedAgentProviderId,
} from '@shared/contracts/recordedAgentProvider'
import type { LabelColor } from '@shared/types/labelColor'
import { AgentProviderMark, hasAgentProviderMark } from './AgentProviderMark'

interface AgentProviderIconProps {
  /** Records of past runs may name an agent that has no mark any more. */
  provider: RecordedAgentProviderId
  labelColor?: LabelColor | null
  className?: string
}

export function AgentProviderIcon({
  provider,
  labelColor = null,
  className,
}: AgentProviderIconProps): JSX.Element {
  const accessibleLabel = recordedAgentProviderLabel(provider)

  return (
    <span
      className={className ? `agent-provider-icon ${className}` : 'agent-provider-icon'}
      data-cove-part="icon"
      data-cove-kind="agent"
      data-agent-provider={provider}
      data-cove-label-color={labelColor ?? undefined}
      aria-label={accessibleLabel}
      title={accessibleLabel}
    >
      <ProviderGlyph provider={provider} />
    </span>
  )
}

function ProviderGlyph({ provider }: { provider: RecordedAgentProviderId }): JSX.Element {
  if (hasAgentProviderMark(provider)) {
    return <AgentProviderMark provider={provider} className="agent-provider-icon__svg" />
  }
  return (
    <span className="agent-provider-icon__monogram" aria-hidden="true">
      ?
    </span>
  )
}
