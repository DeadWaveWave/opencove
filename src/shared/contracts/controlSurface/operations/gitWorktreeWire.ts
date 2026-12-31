import * as z from 'zod'
/**
 * Any value, checked by the normalizer only where it is used: contents that are ignored must not
 * refuse a request, nor a number too large for JSON (1e400 parses to Infinity).
 */
export const uncheckedValue = z.unknown().optional()
export const branchModeWire = z.object({
  kind: z.string().describe('Use new or existing; surrounding whitespace is trimmed'),
  name: z.string().describe('Branch name; surrounding whitespace is trimmed'),
  startPoint: uncheckedValue.describe(
    'Starting revision required for a new branch; ignored for an existing branch',
  ),
})
