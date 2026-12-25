export const zhCNGlance = {
  glance: {
    /** How long a session has waited, or how long ago it ended. */
    minutes: '{{count}} 分钟',
    hours: '{{count}} 小时',
    days: '{{count}} 天',
    /** The small print of an agent's card. */
    contextLeft: '上下文剩 {{percent}}%',
    tokens: '{{count}} tokens',
    /** The small print of a source file. */
    lines_one: '{{count}} 行',
    lines_other: '{{count}} 行',
  },
} as const
