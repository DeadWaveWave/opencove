import content from './SKILL.md?raw'
import canvas from './topics/canvas.md?raw'
import coordinate from './topics/coordinate.md?raw'
import wait from './topics/wait.md?raw'
import read from './topics/read.md?raw'
import access from './topics/access.md?raw'
import events from './topics/events.md?raw'
import terminal from './topics/terminal.md?raw'
import web from './topics/web.md?raw'
import configure from './topics/configure.md?raw'
import { version } from '../../../../package.json'
import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from '../commands/declaredOutput'

const topics: Readonly<Record<string, string>> = {
  canvas,
  terminal,
  coordinate,
  wait,
  read,
  events,
  web,
  configure,
  access,
}

const skillText = (result: unknown) => (result as { content: string }).content

export const skillCommand = defineCommand({
  path: ['skill'],
  readOnly: true,
  connect: false,
  summary: 'Print the agent usage guide bundled with this CLI version',
  description:
    'Print the core guide, or one topic: canvas, terminal, coordinate, wait, read, events, web, configure, access. Bundled with this CLI version; works offline. -o json returns {version, content, topic}.',
  positionals: [{ name: 'topic' }],
  examples: ['opencove skill', 'opencove skill coordinate', 'opencove skill read -o json'],
  render: { ...declaredOutput(['version', 'content', 'topic'], { version }), text: skillText },
  textOutput: skillText,
  validateBeforeConnect({ positionals }) {
    if (positionals[0] !== undefined && !Object.hasOwn(topics, positionals[0])) {
      usage(
        `Unknown skill topic ${JSON.stringify(positionals[0])}. Topics: ${Object.keys(topics).join(', ')}.`,
      )
    }
  },
  async execute({ positionals }) {
    const topic = positionals[0]
    return topic === undefined ? { version, content } : { version, content: topics[topic], topic }
  },
})
