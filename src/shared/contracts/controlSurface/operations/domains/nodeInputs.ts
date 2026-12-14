import * as z from 'zod'
import { canvasCoordinate, canvasOffset } from '../canvasDomain'
import { normalizeCreatePayload } from '../nodeNormalize'
import { createAppError } from '../../../../errors/appError'
import { AGENT_PROVIDER_IDS } from '../../../dto/agent'
import { LABEL_COLORS } from '../../../../types/labelColor'
import { nodeTargetExpectationsInput } from './nodeTargetExpectations'

const optionalText = (description: string) => z.string().describe(description).nullish()
const priority = z
  .enum(['low', 'medium', 'high', 'urgent'])
  .describe('Task priority; defaults to medium')
  .nullish()
const status = z
  .enum(['todo', 'doing', 'ai_done', 'done'])
  .describe('Task workflow status; defaults to todo')
  .nullish()
const tags = z
  .array(z.string())
  .describe('Complete task tag list; an empty array clears tags')
  .nullish()
const url = z
  .string()
  .regex(/\S/)
  .describe('Website address: HTTP(S) URL or hostname; a missing scheme is normalized to HTTPS')
const website = {
  url,
  pinned: z.boolean().describe('Keep the website pinned').nullish(),
  sessionMode: z
    .enum(['shared', 'incognito', 'profile'])
    .describe('Browser session mode')
    .nullish(),
  profileId: optionalText('Browser profile ID when sessionMode is profile'),
}
const task = {
  requirement: z.string().regex(/\S/).describe('Non-empty task requirement'),
  priority,
  status,
  tags,
}
const frame = z
  .strictObject({
    x: canvasCoordinate().nullish().describe('Canvas x coordinate'),
    y: canvasCoordinate().nullish().describe('Canvas y coordinate'),
    width: canvasOffset().nullish().describe('Width in canvas units; clamped to node limits'),
    height: canvasOffset().nullish().describe('Height in canvas units; clamped to node limits'),
  })
  .nullish()
const allowOverlap = z
  .boolean()
  .optional()
  .describe('Accept explicit coordinates that make sibling Spaces overlap')
export const nodeSpaceLocator = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('spaceId'), spaceId: z.string() }),
    z.strictObject({
      kind: z.literal('spaceName'),
      name: z.string(),
      projectId: optionalText('Project ID to narrow the space name'),
    }),
    z.strictObject({
      kind: z.literal('workerBranch'),
      worker: z.string(),
      branch: z.string(),
      projectId: optionalText('Project ID to narrow the branch'),
    }),
    z.strictObject({
      kind: z.literal('workerPath'),
      worker: z.string(),
      path: z.string(),
      projectId: optionalText('Project ID to narrow the directory'),
    }),
  ])
  .describe('Target space; otherwise select the active space of projectId')
const create = {
  near: z
    .strictObject({
      nodeId: z.string().trim().min(1),
      target: z.enum(['reference-container', 'root-canvas']),
    })
    .optional(),
  space: nodeSpaceLocator.nullish(),
  spaceId: optionalText('Target space ID; use either spaceId or space'),
  projectId: optionalText('Owning project ID'),
  title: optionalText('Node title; omitted or blank uses a kind-specific title'),
  frame,
  allowOverlap,
}
const update = {
  nodeId: z.string().min(1).describe('Existing node ID'),
  title: optionalText('Replacement title'),
  frame,
  labelColorOverride: z
    .enum([...LABEL_COLORS, 'none'])
    .nullable()
    .optional()
    .describe("Node label color; 'none' shows no color, null follows the Space color"),
  allowOverlap,
  dryRun: z.boolean().optional().describe('Report the planned result without writing'),
  ...nodeTargetExpectationsInput,
}
export const nodeCreateInput = z.discriminatedUnion('kind', [
  z.strictObject({
    ...create,
    kind: z.literal('note'),
    data: z.strictObject({ text: optionalText('Note contents; defaults to empty text') }).nullish(),
  }),
  z.strictObject({ ...create, kind: z.literal('task'), data: z.strictObject(task) }),
  z.strictObject({ ...create, kind: z.literal('website'), data: z.strictObject(website) }),
  z.strictObject({
    ...create,
    kind: z.literal('agent'),
    data: z
      .strictObject({
        prompt: optionalText('Initial prompt; defaults to empty text'),
        provider: z
          .enum([...AGENT_PROVIDER_IDS, ''])
          .describe('Agent provider; omitted or empty uses the configured default')
          .nullish(),
        model: optionalText('Provider model ID'),
        taskNodeId: z
          .string()
          .trim()
          .min(1)
          .describe(
            'Existing task in the same Space; links the new agent and moves the task to doing',
          )
          .optional(),
        agentFullAccess: z
          .boolean()
          .describe('Full Access for this agent and its restarts; omitted follows Settings')
          .optional(),
      })
      .nullish(),
  }),
  z.strictObject({
    ...create,
    kind: z.literal('terminal'),
    replaces: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'The terminal this one takes the place of, as a restart does. Nothing is started when it is gone, or when another terminal already replaced it and still exists',
      ),
    attemptId: z
      .string()
      .min(1)
      .max(128)
      .optional()
      .describe(
        'With replaces only: an opaque ID the caller picks once per restart. Asking again with the same ID while both terminals exist starts nothing and answers with the terminal the first request started (repeated: true)',
      ),
    data: z
      .strictObject({
        shell: optionalText('Shell executable path'),
        command: optionalText('Initial shell command'),
        profileId: optionalText('Terminal profile ID'),
      })
      .nullish(),
  }),
  ...(
    [
      ['document', 'file'],
      ['folder', 'directory'],
    ] as const
  ).map(([kind, entry]) =>
    z.strictObject({
      ...create,
      kind: z.literal(kind),
      data: z.strictObject({
        path: z
          .string()
          .regex(/\S/)
          .describe(`Absolute path of an existing ${entry} inside an approved folder`),
      }),
    }),
  ),
])
export const nodeUpdateInput = z.discriminatedUnion('kind', [
  z.strictObject({
    ...update,
    kind: z.literal('agent'),
    title: z
      .string()
      .regex(/\S/)
      .describe('Replacement name; kept until you rename the node again')
      .optional(),
  }),
  z.strictObject({
    ...update,
    kind: z.literal('terminal'),
    title: z
      .string()
      .regex(/\S/)
      .describe('Replacement name; kept until you rename the node again')
      .optional(),
  }),
  z.strictObject({
    ...update,
    kind: z.literal('note'),
    data: z.strictObject({ text: optionalText('Replacement note contents') }).nullish(),
  }),
  z.strictObject({
    ...update,
    kind: z.literal('task'),
    data: z
      .strictObject({ ...task, requirement: optionalText('Replacement task requirement') })
      .partial()
      .nullish(),
  }),
  z.strictObject({
    ...update,
    kind: z.literal('website'),
    data: z.strictObject(website).partial().nullish(),
  }),
  z.strictObject({ ...update, kind: z.literal('document') }),
  z.strictObject({ ...update, kind: z.literal('folder') }),
])

export function normalizeNodeCreateInput(wire: z.output<typeof nodeCreateInput>) {
  if (
    wire.spaceId !== null &&
    wire.spaceId !== undefined &&
    wire.space !== null &&
    wire.space !== undefined
  ) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Use either spaceId or space, not both.',
    })
  }
  return normalizeCreatePayload({
    ...wire,
    space:
      wire.space ??
      (wire.spaceId !== null && wire.spaceId !== undefined
        ? { kind: 'spaceId', spaceId: wire.spaceId }
        : null),
  })
}
