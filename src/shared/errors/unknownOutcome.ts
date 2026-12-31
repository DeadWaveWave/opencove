/**
 * Where the answer to a change was lost, seen from the caller: `cli_to_home` between the CLI and the
 * Worker it asked, `home_to_worker` between that Worker (Home) and the other one that does the work.
 *
 * Home recognises a creation it is asked for twice, so a change lost on the first link can be asked
 * again with the same identity. Home does not send that identity on, so a change lost on the second
 * link would be done twice.
 */
export type LostAnswerLink = 'cli_to_home' | 'home_to_worker'

/** The `details` of a change that was sent and got no answer: it may have been made. */
export type UnknownOutcomeDetails = { outcome: 'unknown'; lostAnswer: LostAnswerLink }

export function unknownOutcomeDetails(lostAnswer: LostAnswerLink): UnknownOutcomeDetails {
  return { outcome: 'unknown', lostAnswer }
}

/**
 * The mark of a change whose outcome is not known, or null. A mark without a link counts as the second
 * link, so that nothing asks for the change again.
 */
export function readUnknownOutcome(error: unknown): UnknownOutcomeDetails | null {
  const details = (error as { details?: unknown } | null | undefined)?.details as
    | { outcome?: unknown; lostAnswer?: unknown }
    | null
    | undefined
  return details?.outcome === 'unknown'
    ? unknownOutcomeDetails(details.lostAnswer === 'cli_to_home' ? 'cli_to_home' : 'home_to_worker')
    : null
}
