import { create } from 'zustand'

/** `unasked` until an agent runs, `asked` until a person answers, then `answered` for good. */
export type AgentAccessNoticeState = 'unasked' | 'asked' | 'answered'

export const AGENT_ACCESS_NOTICE_STORAGE_KEY = 'opencove:agent-access-notice:v1'

/** What a start of the app begins with. */
export function readAgentAccessNotice(): AgentAccessNoticeState {
  try {
    const stored = window.localStorage.getItem(AGENT_ACCESS_NOTICE_STORAGE_KEY)
    return stored === 'asked' || stored === 'answered' ? stored : 'unasked'
  } catch {
    return 'unasked'
  }
}

/** A refused write costs a second question at the next start, never an answer nobody gave. */
function store(state: AgentAccessNoticeState): void {
  try {
    window.localStorage.setItem(AGENT_ACCESS_NOTICE_STORAGE_KEY, state)
  } catch {
    // The state of this start still holds.
  }
}

/**
 * Whether the person was asked what agents may change (docs/cli/AGENT_ACCESS.md), and answered.
 *
 * This lives in the storage of the app's own window because only the app writes there: the Worker
 * does not know it, so no operation and no `opencove` command can answer for the person. Never make
 * it a setting; an Operator-level agent writes settings.
 */
export const useAgentAccessNoticeStore = create<{
  state: AgentAccessNoticeState
  ask: () => void
  answer: () => void
}>((set, get) => ({
  state: readAgentAccessNotice(),
  ask: () => {
    if (get().state === 'unasked') {
      store('asked')
      set({ state: 'asked' })
    }
  },
  answer: () => {
    if (get().state !== 'answered') {
      store('answered')
      set({ state: 'answered' })
    }
  },
}))

/** Only for what a person does in the app's window. */
export function answerAgentAccessNotice(): void {
  useAgentAccessNoticeStore.getState().answer()
}
