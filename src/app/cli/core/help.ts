import { SCOPE_RULE_HELP } from '../commands/listScope'
import { shellWord } from './shellWord'
import type { Command, OptionSpec, RenderSpec } from './command'
import { commandExamples, groupExamples, groupLabels } from './helpCatalog'
import { rootHelp } from './rootHelp'
import { GUIDES, helpTopics, leafTopics, optionName as option, rows } from './helpTopics'

const topicOrder = Object.keys(helpTopics)

const discovery = [
  'Start with "opencove api ops --domains" for a compact domain map.',
  'Then run "opencove api ops --prefix node --fields id,cliCommand" to explore one domain.',
  'Run "opencove api ops" only when you need the full catalog.',
]

/**
 * Field paths as one compact tree: "id, title, …, data{kind, text}". Only data{} is expanded,
 * because its fields differ by kind; other nested paths stay valid but are not listed.
 */
function fieldTree(
  fields: readonly string[],
  described: ReadonlySet<string>,
  budget = 150,
): string {
  const children = new Map<string, string[]>()
  for (const field of fields) {
    const [head, ...rest] = field.split('.')
    const list = children.get(head) ?? []
    if (rest.length && !rest.join('.').includes('.')) {
      list.push(rest[0])
    }
    children.set(head, list)
  }
  const data = children.get('data')?.length ? cut(children.get('data')!, 90) : undefined
  // A section that holds glossary fields names them: nodes{spawnedBy, lineageDepth, …}.
  const plain = [...children]
    .filter(([head]) => head !== 'data' || !data)
    .map(([head, nested]) => {
      const kept = nested.filter(field => described.has(field) || described.has(`${head}.${field}`))
      return kept.length ? `${head}{${[...kept, '…'].join(', ')}}` : head
    })
  const tail = data ? [`data{${data}}`] : []
  return cut([...plain, ...tail], budget, tail.length)
}

/** Joins names, replacing the last ones before a fixed tail with "…" when over budget. */
function cut(names: string[], budget: number, fixedTail = 0) {
  const head = names.slice(0, names.length - fixedTail)
  const tail = names.slice(names.length - fixedTail)
  if ([...head, ...tail].join(', ').length <= budget) {
    return [...head, ...tail].join(', ')
  }
  while (head.length > 1 && [...head, '…', ...tail].join(', ').length > budget) {
    head.pop()
  }
  return [...head, '…', ...tail].join(', ')
}

/** "Result:" line: the top-level fields of the declared output, never a glossary. */
function resultLine(render: RenderSpec | undefined, raw: boolean): string | undefined {
  if (!render?.fields) {
    return raw ? 'Result: the operation output as JSON; --fields takes raw dot paths.' : undefined
  }
  const example = render.examples?.find(line => line.startsWith('{'))
  let envelope: string[] = []
  if (example) {
    try {
      envelope = Object.keys(JSON.parse(example) as Record<string, unknown>)
    } catch {
      envelope = []
    }
  }
  const key = render.listKey ?? render.itemKey
  // Fields with a glossary entry in "help output" survive the cut: they come right after the first three.
  const glossary = new Set(Object.keys(render.fieldDescriptions ?? {}))
  // A field of the envelope (pushed, a waited turn) is named once, at the top level.
  const projected = new Set(key ? (render.projectedEnvelopeFields ?? []) : [])
  const itemFields = render.fields.filter(field => !projected.has(field))
  const described = itemFields.filter(field => glossary.has(field))
  const item = fieldTree(
    [
      ...itemFields.slice(0, 3),
      ...described,
      ...itemFields.slice(3).filter(field => !described.includes(field)),
    ],
    glossary,
  )
  const wrapped = key
    ? `${key}${render.listKey ? '[' : '{'}${item}${render.listKey ? ']' : '}'}`
    : item
  const top = [
    ...envelope.filter(field => field !== key && (key || !render.fields!.includes(field))),
    wrapped,
  ]
  const extras = [
    ...(render.columns?.length ? ['-o table'] : []),
    ...(render.defaultLimit ? [`first ${render.defaultLimit} (--full for all)`] : []),
  ]
  return `Result: {${top.join(', ')}}${extras.length ? `; ${extras.join(', ')}` : ''}`
}

/**
 * The options a help page lists: no retired one. -q on a write that makes no ID prints nothing;
 * "help output" says so once, so no leaf repeats it.
 */
function listedOptions(command: Command) {
  return Object.entries(command.options ?? {}).filter(
    ([name, spec]) => !spec.retired && (name !== 'quiet' || command.quietIdPath !== undefined),
  )
}

function leafHelp(exact: Command, path: string[], forms: readonly Command[] = []) {
  const prefix = `opencove ${path.join(' ')}`
  const options = listedOptions(exact)
  const required = options
    .filter(([, s]) => s.required)
    .map(([name, s]) => (s.defaultSelf ? `[${option(name, s)}]` : option(name, s)))
  const positionals = (exact.positionals ?? []).map(p =>
    p.required ? `<${p.name}>` : `[${p.name}]`,
  )
  const target =
    exact.targetSpace === 'required'
      ? [
          exact.options?.space?.defaultSelf
            ? exact.currentContainer
              ? '[--near|--root-canvas|--space <selector>]'
              : '[--space <selector>]'
            : '(--space <selector> | --space-name <name> | --worker ...)',
        ]
      : []
  const lines = [
    `Usage: ${exact.usage ? `${prefix} ${exact.usage}` : [prefix, ...positionals, ...target, ...required, '[options]'].join(' ')}`,
    exact.summary,
  ]
  const examples = (
    exact.examples ??
    commandExamples[path.join(' ')] ?? [fallbackExample(exact, prefix)]
  ).slice(0, 4)
  lines.push('', 'Examples:', ...examples.map(e => `  ${e}`))

  const entries: [string, string][] = []
  const ordered = [
    ...options.filter(([, s]) => s.required),
    ...options.filter(([, s]) => !s.required),
  ]
  for (const [name, spec] of ordered) {
    if (exact.targetSpace && targetOnly.includes(name)) {
      continue
    }
    const label = `${spec.short ? '-' + spec.short + ', ' : ''}${option(name, spec)}${spec.fileVariant ? `, --${name}-file <path|->` : ''}`
    entries.push([label, describe(exact, name, spec)])
  }
  if (entries.length) {
    lines.push('', 'Options:', ...rows(entries))
  }
  if (forms.length) {
    // A bare-word command's group commands are its other forms ("canvas focus node|space").
    lines.push('', 'Commands:', ...rows(forms.map(c => [c.path.at(-1)!, c.summary])))
  }
  if (exact.description) {
    lines.push('', exact.description)
  }
  // Lists default to the caller's Space: say so once, in the one shared wording.
  if (
    exact.render?.listKey &&
    exact.options?.space?.defaultSelf &&
    !exact.description?.includes(SCOPE_RULE_HELP)
  ) {
    lines.push('', SCOPE_RULE_HELP)
  }
  const result =
    resultLine(exact.render, Boolean(exact.rawQueryFields)) ??
    (exact.render?.empty
      ? 'Result: none; exit code 0 means done. --fields is not supported.'
      : exact.render?.unavailable
        ? `Result: JSON; --fields is not supported. ${exact.render.unavailable}`
        : undefined)
  if (result) {
    lines.push('', result)
  }
  lines.push('', `More: opencove help ${leafTopics(exact).join(' | ')}`)
  return lines.join('\n') + '\n'
}

const targetOnly = ['worker', 'branch', 'path']

function fallbackExample(exact: Command, prefix: string) {
  const positionals = (exact.positionals ?? [])
    .filter(p => p.required)
    .map(p => (p.name === 'operation-id' ? 'node.create' : shellWord(`<${p.name}>`)))
  const required = Object.entries(exact.options ?? {})
    .filter(([, s]) => s.required)
    .map(
      ([name, s]) =>
        `--${name}${s.type === 'boolean' ? '' : ' ' + (s.type === 'number' ? '39291' : shellWord(`<${s.valueName ?? name}>`))}`,
    )
  return [prefix, ...required, ...positionals].join(' ')
}

/** One option line: its own description plus required/default, never the selector rule. */
function describe(exact: Command, name: string, spec: OptionSpec) {
  if (exact.targetSpace && name === 'space-name') {
    return 'Find the Space by name (or --worker with --branch or --path)'
  }
  if (exact.targetSpace && name === 'project') {
    return exact.currentContainer && exact.operation !== 'node.list'
      ? 'Pick the root-canvas project, or narrow a Space lookup'
      : 'Pick the project, or narrow a Space lookup (default: @self)'
  }
  if (name === 'full' && exact.render?.defaultLimit) {
    return `Show all results (default: first ${exact.render.defaultLimit})`
  }
  const suffix = spec.required
    ? spec.defaultSelf
      ? ' (required outside OpenCove)'
      : ' (required)'
    : spec.selector && spec.defaultSelf
      ? exact.currentContainer && name === 'space'
        ? ' (default: your current Space)'
        : ' (default: @self)'
      : ''
  // A command's own --timeout is its wait budget, never the transport timeout: said once, and
  // not again where the option's own text already names its budget.
  const budget =
    name === 'timeout' && !/budget/i.test(spec.description)
      ? ' (wait budget; --request-timeout limits each request)'
      : ''
  return `${spec.description}${suffix}${budget}`
}

function groupHelp(commands: Command[], path: string[]) {
  const prefix = `opencove ${path.join(' ')}`
  const children = new Map<string, Command[]>()
  for (const c of commands) {
    if (path.every((p, i) => c.path[i] === p) && c.path.length > path.length) {
      const key = c.path[path.length]
      children.set(key, [...(children.get(key) ?? []), c])
    }
  }
  const ordered = [...children]
  if (['node', 'agent'].includes(path.join(' '))) {
    const order =
      path[0] === 'agent'
        ? ['list', 'get', 'prompt', 'wait', 'read']
        : ['list', 'get', 'create', 'update', 'move', 'delete']
    const rank = (word: string) => (order.includes(word) ? order.indexOf(word) : order.length)
    ordered.sort(([a], [b]) => rank(a) - rank(b))
  }
  const entries: [string, string][] = ordered.flatMap(([name, items]): [string, string][] => {
    const nested = items.filter(c => c.path.length > path.length + 1)
    // A group can also be a command itself (node update and node update <kind>).
    const own = items.find(c => c.path.length === path.length + 1)
    const sub = [...new Set(nested.map(c => c.path[path.length + 1]))]
    return nested.length
      ? [
          ...(own ? [[name, own.summary] as [string, string]] : []),
          [
            `${name} <${sub.join('|')}>`,
            groupLabels[[...path, name].join(' ')] ?? `See "${prefix} ${name} --help"`,
          ],
        ]
      : [[name, items[0].summary]]
  })
  const lines = [`Usage: ${prefix} <command> [options]`]
  if (path.join(' ') === 'api') {
    lines.push('', ...discovery)
  }
  lines.push('', 'Commands:', ...rows(entries))
  const leaves = ordered
    .flatMap(([, items]) => items)
    .filter(c => c.path.length === path.length + 1)
  // A group of kinds (node create): shared options once, then one example per kind.
  const kinds =
    leaves.length > 1 &&
    leaves.length ===
      commands.filter(c => path.every((p, i) => c.path[i] === p) && c.path.length > path.length)
        .length
  if (kinds && ordered.length > 2) {
    const shared = listedOptions(leaves[0]).filter(
      ([name]) => !targetOnly.includes(name) && leaves.every(c => c.options?.[name]),
    )
    if (shared.length) {
      lines.push(
        '',
        'Shared options:',
        ...rows(
          shared.map(([name, spec]) => [
            `${spec.short ? `-${spec.short}, ` : ''}${option(name, spec)}`,
            describe(leaves[0], name, spec),
          ]),
        ),
      )
    }
  }
  const examples =
    groupExamples[path.join(' ')] ??
    (kinds
      ? leaves
          .map(c => (c.examples ?? commandExamples[c.path.join(' ')])?.[0])
          .filter((e): e is string => Boolean(e))
      : [])
  if (examples.length) {
    lines.push('', 'Examples:', ...examples.slice(0, 6).map(e => `  ${e}`))
  }
  const topics = topicOrder.filter(topic => leaves.some(c => leafTopics(c).includes(topic)))
  lines.push(
    '',
    `Leaf help: ${prefix} <command> --help. More: opencove help ${(topics.length ? topics : ['errors', 'options']).join(' | ')}`,
  )
  // A kind's own noun has no move/copy/delete verbs: the node verbs take every kind.
  if (['note', 'task'].includes(path.join(' '))) {
    lines.push('Move, copy, delete: opencove node move|copy|delete')
  }
  // A noun with its own guide points to it ("opencove help terminal" is this group help).
  if (path.length === 1 && (GUIDES as readonly string[]).includes(path[0])) {
    lines.push(`Guide: opencove skill ${path[0]}`)
  }
  return lines.join('\n') + '\n'
}

export function help(commands: Command[], path: string[]) {
  if (!path.length) {
    return rootHelp
  }
  const exact = commands.find(c => c.path.join(' ') === path.join(' '))
  const forms = exact?.wordRequired
    ? commands.filter(
        c => c.path.length === path.length + 1 && path.every((word, i) => c.path[i] === word),
      )
    : []
  return exact ? leafHelp(exact, path, forms) : groupHelp(commands, path)
}
