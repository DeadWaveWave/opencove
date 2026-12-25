import { useTranslation } from '@app/renderer/i18n'
import type { AgentNameWords } from './agentTitle'

// One object for every component until the language changes, so what is derived from it is shared.
let current: AgentNameWords = { newSession: '', defaultModel: '' }

export function useAgentNameWords(): AgentNameWords {
  const { t } = useTranslation()
  const newSession = t('terminalNode.newSessionTitle')
  const defaultModel = t('common.defaultModel')
  if (current.newSession !== newSession || current.defaultModel !== defaultModel) {
    current = { newSession, defaultModel }
  }
  return current
}
