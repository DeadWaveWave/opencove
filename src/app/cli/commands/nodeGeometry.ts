import { LABEL_COLORS } from '../../../shared/types/labelColor'
import type { OptionSpec } from '../core/command'
import { usage } from '../core/errors'

const geometryKeys = ['x', 'y', 'width', 'height'] as const

/** Readable spelling of --frame; both spellings together are a usage error. */
export const geometryOptions: Record<string, OptionSpec> = {
  x: { type: 'number', valueName: 'n', description: 'Set the canvas x coordinate' },
  y: { type: 'number', valueName: 'n', description: 'Set the canvas y coordinate' },
  width: { type: 'number', valueName: 'n', description: 'Set the width in canvas units' },
  height: { type: 'number', valueName: 'n', description: 'Set the height in canvas units' },
}

export const allowOverlapOption: OptionSpec = {
  type: 'boolean',
  description: 'Accept explicit coordinates that make two sibling Spaces overlap',
}

export const colorOption: OptionSpec = {
  type: 'string',
  valueName: 'color',
  choices: [...LABEL_COLORS, 'none', 'auto'],
  description: `Set the node label color: ${LABEL_COLORS.join(', ')}; none shows no color; auto follows the Space`,
}

/** The requested frame from either spelling, validated once for every node command. */
export function requestedFrame(
  options: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const parts = geometryKeys.filter(key => options[key] !== undefined)
  if (options.frame !== undefined) {
    if (!options.frame || typeof options.frame !== 'object' || Array.isArray(options.frame)) {
      usage('--frame must be a JSON object')
    }
    if (parts.length) {
      usage(
        `Use either --frame or ${parts.map(key => `--${key}`).join(', ')}, not both.`,
        'Prefer --x, --y, --width and --height.',
      )
    }
    return options.frame as Record<string, unknown>
  }
  return parts.length ? Object.fromEntries(parts.map(key => [key, options[key]])) : undefined
}

/** Wire value of --color: auto clears the override so the node follows its Space. */
export function labelColorInput(options: Record<string, unknown>) {
  return options.color === undefined
    ? {}
    : { labelColorOverride: options.color === 'auto' ? null : options.color }
}
