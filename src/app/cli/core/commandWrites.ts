import { getControlSurfaceOperation } from '../../../shared/contracts/controlSurface/operations'
import type { Command } from './command'

/** Whether a command changes state: it is declared a mutation or sends a command operation. */
export function commandWrites(command: Command): boolean {
  return (
    command.mutation === true ||
    (command.operation !== undefined &&
      getControlSurfaceOperation(command.operation)?.kind === 'command')
  )
}
