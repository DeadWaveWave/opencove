import type { AgentSessionObservation } from '../../application/ports/AgentSessionObservation'
import { locateAgentResumeSessionId } from '../cli/AgentSessionLocator'
import { findOpenCodeSessionId } from './OpenCodeSessionApi'
import { OpenCodeSessionStateWatcher } from './OpenCodeSessionStateWatcher'
import { resolveSessionFilePath } from './SessionFileResolver'
import { createSessionFileStateWatcher } from './SessionFileStateWatcherFactory'

export function createAgentSessionObservation(): AgentSessionObservation {
  return {
    locateResumeSessionId: async input => await locateAgentResumeSessionId(input),
    findOpenCodeSessionId: async input => await findOpenCodeSessionId(input),
    resolveSessionFilePath: async input => await resolveSessionFilePath(input),
    createProviderApiWatcher: request => new OpenCodeSessionStateWatcher(request),
    createSessionFileWatcher: request => createSessionFileStateWatcher(request),
  }
}
