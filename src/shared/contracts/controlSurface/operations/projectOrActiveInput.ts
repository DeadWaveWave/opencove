import * as z from 'zod'

/**
 * The input of a read of one project, or of the active project for a caller that names none.
 * A misspelled field or an empty ID names a project badly, so it is refused: an answer for the
 * active project would be one for another project than the caller meant.
 */
export const projectOrActiveInput = z
  .strictObject({
    projectId: z
      .string()
      .trim()
      .min(1, 'must not be blank; omit it for the active project')
      .nullish()
      .describe('Omit for the active project'),
  })
  .nullish()

export function normalizeProjectOrActive(input: z.output<typeof projectOrActiveInput>): {
  projectId: string | null
} {
  return { projectId: input?.projectId ?? null }
}
