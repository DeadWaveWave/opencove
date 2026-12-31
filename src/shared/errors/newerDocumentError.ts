export type NewerDocumentPart = 'windowType' | 'agent'

const PART_NAMES: Record<NewerDocumentPart, string> = {
  windowType: 'unknown window type',
  agent: 'unknown agent',
}
export const NEWER_DOCUMENT_PARTS = Object.keys(PART_NAMES) as NewerDocumentPart[]

/**
 * A document that this version must not open, because it names a window type or an agent only a newer
 * version knows. `language` is the language setting of that document: the user's own, though the rest
 * of the settings stays unread.
 */
export function newerDocumentErrorPresentation(error: {
  code?: string
  params?: Record<string, unknown>
}): { part: NewerDocumentPart; name: string; language?: string; message: string } | null {
  if (error.code !== 'persistence.saved_by_newer_version') {
    return null
  }
  const { part, name, language } = error.params ?? {}
  if (
    typeof name !== 'string' ||
    typeof part !== 'string' ||
    !NEWER_DOCUMENT_PARTS.includes(part as NewerDocumentPart)
  ) {
    return null
  }
  return {
    part: part as NewerDocumentPart,
    name,
    ...(typeof language === 'string' ? { language } : {}),
    message: `This workspace was saved by a newer OpenCove (${PART_NAMES[part as NewerDocumentPart]}: ${name}). Update OpenCove to open it. Nothing was changed.`,
  }
}
