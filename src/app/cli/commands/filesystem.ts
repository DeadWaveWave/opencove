import { declaredOutput } from './declaredOutput'
import { defineCommand, type CommandArgs } from '../core/command'
import { usage } from '../core/errors'
import { locationUri } from '../core/uriInputs'
import { option } from './remote'

/**
 * The location as a URI: given once, as <path> or --uri. A path resolves on this machine, so it
 * is never resolved inside a mount (a remote): there the URI goes on as given and is validated.
 */
function location(name: string, { options: o, positionals }: CommandArgs): string {
  const given = [positionals[0], o.uri as string | undefined].filter(
    (value): value is string => value !== undefined,
  )
  const what = name === 'ls' ? 'list' : name
  if (given.length !== 1) {
    usage(
      given.length
        ? 'Give the location once: as <path> or as --uri.'
        : `Missing the path or file:// URI of what to ${what}.`,
      undefined,
      [`opencove fs ${name} --help`],
    )
  }
  // An empty value (an unset shell variable) names nothing: never the working directory.
  if (given[0] === '') {
    usage(`The location is empty: give the path or file:// URI of what to ${what}.`, undefined, [
      `opencove fs ${name} --help`,
    ])
  }
  return o.mount === undefined ? locationUri(given[0], process.cwd()) : given[0].trim()
}

export const filesystemCommands = (
  [
    ['read', 'filesystem.readFileText', 'filesystem.readFileTextInMount', 'Read a text file'],
    ['write', 'filesystem.writeFileText', 'filesystem.writeFileTextInMount', 'Write a text file'],
    ['stat', 'filesystem.stat', 'filesystem.statInMount', 'Inspect file metadata'],
    ['ls', 'filesystem.readDirectory', 'filesystem.readDirectoryInMount', 'List a directory'],
  ] as const
).map(([name, operation, mountedOperation, summary]) =>
  defineCommand({
    path: ['fs', name],
    summary,
    description: 'A path is relative to your working directory. Only inside approved roots.',
    connect: true,
    render:
      name === 'ls'
        ? {
            listKey: 'entries',
            fields: ['name', 'uri', 'kind'],
            examples: ['opencove fs ls src --fields name', '{"entries":[{"name":"README.md"}]}'],
          }
        : name === 'read'
          ? {
              fields: ['content'],
              examples: ['opencove fs read README.md --fields content', '{"content":"Hello"}'],
              text: value => (value as { content: string }).content,
            }
          : name === 'stat'
            ? {
                fields: ['uri', 'kind', 'sizeBytes', 'mtimeMs'],
                examples: ['opencove fs stat src --fields kind', '{"kind":"directory"}'],
              }
            : declaredOutput(['uri', 'bytes'], { uri: 'file:///repo/notes.txt' }),
    operation,
    operationAliases: [mountedOperation],
    selectOperation: ({ options }) => (options.mount === undefined ? operation : mountedOperation),
    positionals: [{ name: 'path' }],
    options: {
      uri: option('A file:// URI or path, as [path]', 'uri'),
      mount: option('Inside this mount; give its URI (mount list)', 'id'),
      ...(name === 'write'
        ? {
            content: {
              ...option('Write these exact UTF-8 contents', 'text', true),
              fileVariant: true as const,
            },
          }
        : {}),
    },
    buildInput: args => ({
      uri: location(name, args),
      ...(args.options.mount !== undefined ? { mountId: args.options.mount } : {}),
      ...(name === 'write' ? { content: args.options.content } : {}),
    }),
    ...(name === 'write'
      ? {
          async execute(ctx) {
            await ctx.invoke(
              ctx.options.mount === undefined ? operation : mountedOperation,
              ctx.input,
            )
            return {
              uri: (ctx.input as { uri: string }).uri,
              bytes: Buffer.byteLength(String(ctx.options.content), 'utf8'),
            }
          },
        }
      : {}),
    examples: [
      `opencove fs ${name} ${name === 'ls' ? 'src' : 'notes.txt'}${name === 'write' ? ' --content-file ./draft.txt' : ''}`,
    ],
  }),
)
