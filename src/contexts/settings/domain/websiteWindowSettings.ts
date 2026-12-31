import type { WebsiteWindowPolicy } from '../../../shared/contracts/dto'
import {
  isRecord,
  normalizeBoolean,
  normalizeIntegerInRange,
  normalizeUniqueStringArray,
} from './settingsNormalization'

export const MIN_ACTIVE_WEBSITE_WINDOWS = 1
export const MAX_ACTIVE_WEBSITE_WINDOWS = 6
export const MIN_WEBSITE_DISCARD_MINUTES = 1
export const MAX_WEBSITE_DISCARD_MINUTES = 240

export const DEFAULT_WEBSITE_WINDOW_POLICY: WebsiteWindowPolicy = {
  enabled: false,
  maxActiveCount: 1,
  discardAfterMinutes: 20,
  keepAliveHosts: [],
}

export function normalizeWebsiteWindowPolicy(
  value: unknown,
  fallback: WebsiteWindowPolicy = DEFAULT_WEBSITE_WINDOW_POLICY,
): WebsiteWindowPolicy {
  const input = isRecord(value) ? value : {}

  return {
    enabled: normalizeBoolean(input.enabled) ?? fallback.enabled,
    maxActiveCount: normalizeIntegerInRange(
      input.maxActiveCount,
      fallback.maxActiveCount,
      MIN_ACTIVE_WEBSITE_WINDOWS,
      MAX_ACTIVE_WEBSITE_WINDOWS,
    ),
    discardAfterMinutes: normalizeIntegerInRange(
      input.discardAfterMinutes,
      fallback.discardAfterMinutes,
      MIN_WEBSITE_DISCARD_MINUTES,
      MAX_WEBSITE_DISCARD_MINUTES,
    ),
    keepAliveHosts: normalizeUniqueStringArray(input.keepAliveHosts).slice(0, 64),
  }
}
