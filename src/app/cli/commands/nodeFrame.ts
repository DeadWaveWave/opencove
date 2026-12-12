import type {
  CanvasNodeFrameDto,
  CreateNodeResult,
} from '../../../shared/contracts/dto/nodeControl'
import type { CommandContext } from '../core/command'
import { requestedFrame } from './nodeGeometry'

/**
 * The notice for a frame the Worker adjusted. A dry run says what the real run would apply (its
 * "Dry run: … Nothing was changed." line comes from the output path, core/dryRun.ts); `word` keeps each command's own field name (frame, rect) in the real notice.
 */
export function frameNotice(kind: string, applied: unknown, dryRun: boolean, word = 'frame') {
  return dryRun
    ? `Notice: the ${kind} frame would be adjusted to ${JSON.stringify(applied)}.\n`
    : `Notice: ${kind} frame adjusted; applied ${word}: ${JSON.stringify(applied)}.\n`
}

/** Compare only requested components; automatic placement is not an adjustment. */
export function reportNodeFrame(
  value: unknown,
  ctx: Pick<CommandContext, 'options' | 'io'>,
  kind: string,
  always = false,
) {
  const requested = requestedFrame(ctx.options) as Partial<CanvasNodeFrameDto> | undefined
  if (!requested && !always) {
    return value
  }
  const appliedFrame = (value as CreateNodeResult).node.frame
  const frameAdjusted =
    !!requested &&
    (['x', 'y', 'width', 'height'] as const).some(
      key => requested[key] !== undefined && requested[key] !== appliedFrame[key],
    )
  if (frameAdjusted) {
    ctx.io.stderr.write(frameNotice(kind, appliedFrame, ctx.options['dry-run'] === true))
  }
  return { ...(value as object), appliedFrame, frameAdjusted }
}
