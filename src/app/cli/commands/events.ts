import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { eventTypes, decodeEventCursor } from '../../../shared/contracts/dto/eventStream'
import { runEvents } from '../core/events'
import { streamLifetime } from '../core/streamLifetime'
const selector = (description: string) => ({
  type: 'string' as const,
  defaultSelf: false,
  valueName: 'selector',
  description,
})
export const eventsCommand = defineCommand({
  path: ['events'],
  summary: 'Stream agent observations with resumable cursors',
  connect: true,
  stream: true,
  streamProjection: true,
  resolveInExecute: true,
  executionScope: streamLifetime,
  description:
    'Writes NDJSON, starting with stream.ready; a scoped stream has only later events. Resume with --cursor-file or --after. A gap ends it with exit 1, a lost connection with 3. A completed turn is an observation: check its outcome. Ending the stream (timeout, Ctrl-C) never stops an agent.',
  options: {
    type: {
      type: 'string',
      multiple: true,
      choices: eventTypes,
      description: 'Only this event type (repeatable)',
    },
    project: selector('Only events in this project'),
    space: selector('Only events in this Space'),
    node: {
      ...selector('Only events of this node (repeatable)'),
      multiple: true,
    },
    'cursor-file': {
      type: 'string',
      valueName: 'path',
      description: 'Save each cursor here; resume from it unless --after',
    },
    'until-each-turn': {
      type: 'boolean',
      conflicts: ['count', 'until'],
      description: 'Stop after one ended turn per --node; summaries go to stderr',
    },
    'spawned-by': {
      ...selector('Only nodes this node created directly, also later ones'),
      selector: 'node',
      conflicts: ['lineage'],
    },
    lineage: {
      ...selector('This node and everything it created, transitively'),
      selector: 'node',
      conflicts: ['spawned-by'],
    },
    after: {
      type: 'string',
      valueName: 'cursor',
      description: 'Resume after this cursor, with its filters',
    },
    count: {
      type: 'number',
      valueName: 'n',
      description: 'Stop after n records',
    },
    until: {
      type: 'string',
      choices: eventTypes,
      description: 'Stop after the first event of this type',
    },
    timeout: {
      type: 'number',
      valueName: 'duration',
      description: 'Stop after this long, e.g. 2m (default: never)',
    },
  },
  render: {
    examples: [
      'opencove events --count 1 --fields snapshot.state',
      '{"version":1,"type":"agent.state_changed","cursor":"...","snapshot":{"state":"idle"}}',
    ],
    fields: [
      'version',
      'type',
      'cursor',
      'epoch',
      'seq',
      'projectId',
      'spaceId',
      'snapshot',
      'snapshot.nodeId',
      'snapshot.sessionId',
      'snapshot.provider',
      'snapshot.lastTransitionAt',
      'snapshot.state',
      'snapshot.quality',
      'snapshot.turn',
      'snapshot.turn.id',
      'snapshot.turn.startedAt',
      'snapshot.turn.start',
      'snapshot.turnOutcome',
      'snapshot.lastEndedTurn',
      'snapshot.lastEndedTurn.id',
      'snapshot.lastEndedTurn.outcome',
      'snapshot.lastEndedTurn.endedAt',
      'snapshot.blockedReason',
      'snapshot.blockedSummary',
      'snapshot.blockedSummary.kind',
      'snapshot.blockedSummary.questions',
      'snapshot.source',
      'endedTurn',
      'endedTurn.id',
      'endedTurn.startedAt',
      'endedTurn.start',
      'spawnedBy',
      'lineageDepth',
      'lineageStatus',
    ],
  },
  validateBeforeConnect({ options: o }) {
    if (o['cursor-file'] !== undefined && !String(o['cursor-file']).trim()) {
      usage('--cursor-file requires a nonempty path.')
    }
    const nodes = [o.node ?? []].flat()
    if (o['until-each-turn'] && !nodes.length) {
      usage('--until-each-turn requires at least one explicit --node.')
    }
    if (nodes.length > 1 && !o['until-each-turn']) {
      // The nodes may be bare words ("opencove events Helper Reviewer"): never "repeated".
      usage(
        `"opencove events" got ${nodes.length} targets: ${nodes.join(', ')}; several need --until-each-turn.`,
      )
    }
    if (o['until-each-turn'] && o.type && !(o.type as string[]).includes('agent.turn_completed')) {
      usage('--until-each-turn requires agent.turn_completed in --type.')
    }
    if (o.after !== undefined) {
      try {
        decodeEventCursor(String(o.after))
      } catch {
        usage('Invalid event cursor. Use a complete cursor printed by opencove events.')
      }
    }
    if (o.pretty || o.output === 'table' || o.limit !== undefined) {
      usage(
        'Events require compact NDJSON. Omit --pretty, table output and --limit; use --count to stop.',
      )
    }
    if (o.count !== undefined && (!Number.isSafeInteger(o.count) || Number(o.count) < 1)) {
      usage('--count must be a positive safe integer.')
    }
    if (
      o.timeout !== undefined &&
      (!Number.isSafeInteger(o.timeout) ||
        Number(o.timeout) < 250 ||
        Number(o.timeout) > 2147483647)
    ) {
      usage('--timeout must be whole milliseconds from 250 to 2147483647.')
    }
    if (o.until && !((o.type ?? eventTypes) as readonly string[]).includes(String(o.until))) {
      usage('--until must belong to the selected --type set.')
    }
  },
  examples: [
    'opencove events --space "Main" --until agent.turn_completed --timeout 2m',
    'opencove events --spawned-by @self --count 10',
    'opencove events --cursor-file ./events.cursor | tee events.ndjson',
    'opencove events --until-each-turn --node A --node B --timeout 2m',
    'opencove events --after saved-cursor',
  ],
  execute: runEvents,
})
