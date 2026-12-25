export const enGlance = {
  glance: {
    /** How long a session has waited, or how long ago it ended. */
    minutes: '{{count}}m',
    hours: '{{count}}h',
    days: '{{count}}d',
    /** The small print of an agent's card. */
    contextLeft: '{{percent}}% context left',
    tokens: '{{count}} tokens',
    /** The small print of a source file. */
    lines_one: '{{count}} line',
    lines_other: '{{count}} lines',
  },
} as const
