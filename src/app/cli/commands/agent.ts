import { turnReplyFields, validateTurnWaitOptions } from '../core/agentTurnComposition'
import { promptAndWait } from './agentPromptWait'
import { defineCommand } from '../core/command'
import { CliError, usage } from '../core/errors'
import { stringOption } from './nodes'
import { declaredOutput } from './declaredOutput'
import { canonicalizePromptText } from '../../../contexts/agent/domain/promptText'
import { toAppErrorDescriptor } from '../../../shared/errors/appError'
import { promptValidationPresentation } from '../../../shared/errors/agentPromptError'

export const agentPromptCommand = defineCommand({
  path: ['agent', 'prompt'],
  connect: true,
  operation: 'agent.prompt',
  usage:
    '--node <target> [--wait [--read]] (<text> | --text <text> | --text-file <path|->) [options]',
  positionals: [{ name: 'text', freeText: true }],
  summary: 'Send a prompt to an agent window OpenCove launched',
  description: [
    'Waiting, unknown and unsupported sessions refuse; a working agent is steered unless --if-busy refuse. A draft typed in the window may be sent with it: check agent read --screen first. Prompt rules: opencove help access.',
    'Never resend after a timeout, an interruption or textComparison: different; continue with agent delivery <id> or agent wait --turn <turnId>.',
    'Exit codes: 0 sent or turn ended (check outcome); 1 refused or unconfirmed; 10 waiting; 11 exited; 124 timeout. Details: opencove skill coordinate.',
  ].join('\n\n'),
  execute: promptAndWait,
  options: {
    wait: { type: 'boolean', description: 'Confirm delivery and wait for that turn to end' },
    read: { type: 'boolean', description: "Include that turn's reply; needs --wait" },
    'expect-turn': {
      type: 'string',
      valueName: 'turnId',
      description: 'Steer only into this active turn; otherwise refused before typing',
    },
    'if-busy': {
      type: 'string',
      choices: ['steer', 'refuse'],
      description: 'A working agent: steer its turn (default) or refuse',
    },
    node: stringOption('Node ID', true),
    text: {
      type: 'string',
      valueName: 'text',
      description: 'Prompt text (or pass it as an argument)',
      fileVariant: true,
    },
    timeout: {
      type: 'number',
      valueName: 'duration',
      description: 'Send budget (default 15s, max 60s); with --wait the wait budget (20s)',
    },
  },
  examples: [
    'opencove agent prompt node-123 "Review the changes" --wait --read --timeout 2m',
    'opencove agent prompt --node node-123 --text-file ./prompt.txt --timeout 20s',
    'opencove agent prompt --node node-123 --expect-turn turn-123 --text "Include refunds"',
  ],
  render: {
    ...declaredOutput(
      [
        'deliveryId',
        'nodeId',
        'sessionId',
        'phase',
        'mode',
        'turnId',
        'textComparison',
        'comparisonProfile',
        'promptId',
        ...turnReplyFields.filter(field => field !== 'turnId'),
      ],
      {},
    ),
    examples: [
      'opencove agent prompt --node node-123 --text "Review the changes" --fields deliveryId',
      '{"deliveryId":"d"}',
    ],
  },
  buildInput: ({ options, positionals }) => {
    validateTurnWaitOptions(options)
    if (positionals[0] !== undefined && options.text !== undefined) {
      usage('Choose one prompt text source: positional text, --text or --text-file.')
    }
    const text = options.text ?? positionals[0]
    if (text === undefined) {
      usage(
        'Provide prompt text as an argument, with --text or with --text-file.',
        'Use exactly one. Use --text-file - to read from stdin.',
      )
    }
    const timeoutMs = options.wait ? 15000 : (options.timeout ?? 15000)
    if (!Number.isInteger(timeoutMs) || Number(timeoutMs) < 1 || Number(timeoutMs) > 60000) {
      usage(
        'The delivery timeout must be a whole number of milliseconds from 1ms to 60s.',
        'For example, use --timeout 15s or --timeout 15000ms.',
      )
    }
    try {
      canonicalizePromptText(String(text))
    } catch (error) {
      const descriptor = toAppErrorDescriptor(error),
        presentation = promptValidationPresentation(descriptor.details)
      throw new CliError(
        descriptor.code,
        2,
        presentation.message,
        presentation.hint,
        descriptor.details,
      )
    }
    return {
      nodeId: options.node,
      text,
      timeoutMs,
      ...(options['expect-turn'] !== undefined ? { expectTurnId: options['expect-turn'] } : {}),
    }
  },
})
