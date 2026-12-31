import * as z from 'zod'

/** The input of an operation that takes none: any payload is accepted, and handlers ignore it. */
export const noInput = z.unknown().describe('Takes no input: whatever is sent is ignored')
export const normalizeNoInput = (payload: unknown): unknown => payload ?? null
