import React, { useEffect } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import {
  answerAgentAccessNotice,
  useAgentAccessNoticeStore,
  windowAsksAboutAgentAccess,
  type SettingsPageId,
} from '@contexts/settings/presentation/renderer'
import { hostsRunningAgent } from '@contexts/workspace/domain'
import { Button } from '../../components/ui/Button'
import { useAppStore, type AppStoreState } from '../store/useAppStore'
import { useAppStoreWhileActive } from '../store/appStoreSelectors'

interface AgentAccessNoticeProps {
  onOpenSettings: (pageId: SettingsPageId) => void
}

const selectAnyAgentRuns = (state: AppStoreState): boolean =>
  state.workspaces.some(workspace => workspace.nodes.some(node => hostsRunningAgent(node.data)))

/**
 * Says once, when the first agent runs, that agents may change anything in OpenCove, and asks
 * whether that shall stay so (docs/cli/AGENT_ACCESS.md). It stays until a person answers and has a
 * row of its own under the canvas: it covers no window, native website views included.
 */
export function AgentAccessNotice(props: AgentAccessNoticeProps): React.JSX.Element | null {
  return windowAsksAboutAgentAccess() ? <Notice {...props} /> : null
}

function Notice({ onOpenSettings }: AgentAccessNoticeProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const state = useAgentAccessNoticeStore(notice => notice.state)
  const ask = useAgentAccessNoticeStore(notice => notice.ask)
  const isOperator = useAppStore(app => app.agentSettings.agentControlLevel === 'operator')
  const setAgentSettings = useAppStore(app => app.setAgentSettings)
  const agentRuns = useAppStoreWhileActive(
    isOperator && state === 'unasked',
    selectAnyAgentRuns,
    false,
  )
  useEffect(() => {
    if (agentRuns) {
      ask()
    }
  }, [agentRuns, ask])

  // At another level the text is untrue. That is no answer: an agent may have written the level.
  if (state !== 'asked' || !isOperator) {
    return null
  }

  return (
    <section
      className="agent-access-notice"
      aria-label={t('agentAccessNotice.label')}
      aria-live="polite"
      data-testid="agent-access-notice"
    >
      <p className="agent-access-notice__text">{t('agentAccessNotice.text')}</p>
      <div className="agent-access-notice__actions">
        <Button size="sm" onClick={answerAgentAccessNotice}>
          {t('agentAccessNotice.keepOperator')}
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setAgentSettings(settings => ({ ...settings, agentControlLevel: 'collaborator' }))
            answerAgentAccessNotice()
          }}
        >
          {t('agentAccessNotice.useCollaborator')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onOpenSettings('agent-permissions')}>
          {t('agentAccessNotice.openSettings')}
        </Button>
      </div>
    </section>
  )
}
