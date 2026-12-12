/**
 * The status a linked task has once its agent is removed: a task in progress goes back to `todo`,
 * any other status stays. Removing an agent (`planNodeRemoval`) and every report of it, a dry run
 * of `agent stop` included, use this one rule.
 */
export function taskStatusAfterAgentRemoval<S>(status: S): S | 'todo' {
  return status === 'doing' ? 'todo' : status
}
