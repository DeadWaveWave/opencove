import type { ResidentContext } from '../../../src/shared/runtime/agentHook/residentContext'
import { TEST_RESIDENT_IDENTITY, fromEnabled } from '../../support/residentIdentity'
import {
  inMemoryClaudeHookChannel,
  inMemoryCodexHookChannel,
} from '../../support/inMemoryClaudeHookChannel'

export async function residentChannel(provider: 'claude' | 'codex', enabled = async () => true) {
  const { channel, postReply } = (
    provider === 'claude' ? inMemoryClaudeHookChannel : inMemoryCodexHookChannel
  )()
  channel.setResidentContextSettings!(fromEnabled(enabled))
  const reserve = async (residentContext: ResidentContext = TEST_RESIDENT_IDENTITY) =>
    await channel.reserveSpawn({ residentContext })
  const post = async (reservation: Awaited<ReturnType<typeof reserve>>, event = 'SessionStart') =>
    await postReply(reservation.env![`OPENCOVE_${provider.toUpperCase()}_HOOK_TOKEN`]!, event)
  return { channel, reserve, post }
}
