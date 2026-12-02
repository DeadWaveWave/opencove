export interface ClaudeUserOrigin {
  type?: unknown
  isMeta?: unknown
  promptSource?: unknown
  origin?: unknown
  turnOrigin?: unknown
  isCompactSummary?: unknown
}
/** Provider-generated history, never a new editor submission. */
export function isClaudeCompactionSummary(record: ClaudeUserOrigin): boolean {
  return record.type === 'user' && record.isCompactSummary === true
}
export function hasClaudeHumanOrigin(record: ClaudeUserOrigin): boolean {
  return (
    record.promptSource === 'typed' ||
    record.turnOrigin === 'human' ||
    (!!record.origin &&
      typeof record.origin === 'object' &&
      'kind' in record.origin &&
      record.origin.kind === 'human')
  )
}
/** A provider-started task notification is queued work, even when it starts a new turn. */
export function isClaudeTaskNotification(record: ClaudeUserOrigin): boolean {
  return (
    !hasClaudeHumanOrigin(record) &&
    (record.turnOrigin === 'task_notification' ||
      (!!record.origin &&
        typeof record.origin === 'object' &&
        'kind' in record.origin &&
        record.origin.kind === 'task-notification'))
  )
}
/** Text never establishes provenance. Linked local-command evidence is folded per file. */
export function isClaudeAuxiliaryUser(record: ClaudeUserOrigin): boolean {
  return record.type === 'user' && record.isMeta === true && !hasClaudeHumanOrigin(record)
}
