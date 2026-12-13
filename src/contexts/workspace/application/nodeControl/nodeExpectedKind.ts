import type { ReadableCanvasNodeKind } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'

const article = (kind: string) => (/^[aeiou]/.test(kind) ? 'an' : 'a')

/**
 * The node is not of a kind the caller named, read from the snapshot the write commits on: the
 * caller read it earlier and another writer converted it since. Null when the kind is expected
 * or no kinds were named.
 */
export function unexpectedKind(
  node: { id: string; kind: string },
  expectedKinds: readonly ReadableCanvasNodeKind[] | undefined,
): { message: string; details: Record<string, unknown> } | null {
  if (!expectedKinds || (expectedKinds as readonly string[]).includes(node.kind)) {
    return null
  }
  const expected =
    expectedKinds.length === 1
      ? `${article(expectedKinds[0])} ${expectedKinds[0]}`
      : `one of: ${expectedKinds.join(', ')}`
  return {
    message: `Node ${JSON.stringify(node.id)} is ${article(node.kind)} ${node.kind}, not ${expected}.`,
    details: { reason: 'unexpected_kind', nodeId: node.id, kind: node.kind, expectedKinds },
  }
}

export function assertExpectedKind(
  node: { id: string; kind: string },
  expectedKinds: readonly ReadableCanvasNodeKind[] | undefined,
): void {
  const refusal = unexpectedKind(node, expectedKinds)
  if (refusal) {
    throw createAppError('node.unsupported_operation', {
      debugMessage: `${refusal.message} Nothing was changed.`,
      details: refusal.details,
    })
  }
}
