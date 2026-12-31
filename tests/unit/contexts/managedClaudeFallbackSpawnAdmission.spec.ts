import { it } from 'vitest'
import { checkPreparationInterleaving } from '../../support/managedClaudePreparationInterleaving'

it.each(['plain', 'mount'] as const)(
  'rejects the %s fallback after activity preparation yields to adoption B',
  route => checkPreparationInterleaving({ route, client: 'Desktop', phase: 'fallback' }),
)
