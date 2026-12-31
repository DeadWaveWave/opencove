import { it } from 'vitest'
import { checkPreparationInterleaving } from '../../support/managedClaudePreparationInterleaving'

it.each(['mount', 'fallback'] as const)('rejects a superseded %s preparation', phase =>
  checkPreparationInterleaving({ client: 'Desktop', phase }),
)
