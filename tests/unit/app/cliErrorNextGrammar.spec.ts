// @vitest-environment node
/**
 * Error guidance ratchet: a runnable command belongs in `next`, never in `hint` prose, and a
 * `next` entry is complete as written, never a template with <placeholders>. The scan reads every
 * error construction site in src/app/cli, and the `hint:` / `next:` properties of Worker errors in
 * src/contexts and src/app/main: `new CliError(…)` (hint = 4th, next = 7th argument),
 * `usage(message, hint, next)`, `withMessage(error, message, hint, next)` and `hint:` / `next:`
 * properties. Allowlists name today's exceptions with their reason and may only shrink.
 *
 * Quoting ratchet: every command string (a template or concatenation starting with "opencove ")
 * quotes its values with `shellWord`, the one canonical form the CLI renders for the caller's
 * shell; `JSON.stringify` (bash still expands `$(…)` inside its double quotes) or a local quoting
 * helper would bypass it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript6'
import { beforeAll, expect, it } from 'vitest'

type Site = { at: string; kind: 'hint' | 'next' | 'quoting'; text: string }

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : []
  })
}

function literalText(node: ts.Node): string {
  const parts: string[] = []
  const visit = (child: ts.Node) => {
    if (
      ts.isStringLiteralLike(child) ||
      ts.isTemplateHead(child) ||
      ts.isTemplateMiddle(child) ||
      ts.isTemplateTail(child)
    ) {
      parts.push(child.text)
    }
    ts.forEachChild(child, visit)
  }
  visit(node)
  return parts.join('…')
}

/** A file with none of these words (in any case, also inside a name) has no error site. */
const SITE_WORDS = /hint|next|CliError|usage|withMessage|opencove /i

/** A call that quotes a value other than `shellWord`: JSON.stringify or a local helper. */
const OTHER_QUOTING = /JSON\.stringify\(|\b(?!shellWord\b)\w*(?:quote|escape|shell)\w*\(/i

function commandValues(node: ts.Node): ts.Node[] {
  if (ts.isTemplateExpression(node) && node.head.text.startsWith('opencove ')) {
    return node.templateSpans.map(span => span.expression)
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    ts.isStringLiteralLike(node.left) &&
    node.left.text.startsWith('opencove ')
  ) {
    return [node.right]
  }
  return []
}

function scanErrorSites(): Site[] {
  const sites: Site[] = []
  // Worker-side errors reach the caller through the same presenter (details.hint/next).
  for (const file of ['src/app/cli', 'src/contexts', 'src/app/main'].flatMap(files)) {
    const text = readFileSync(file, 'utf8')
    if (!SITE_WORDS.test(text)) {
      continue
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
    const add = (kind: Site['kind'], node: ts.Node | undefined) => {
      if (node) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        sites.push({ at: `${file}:${line}`, kind, text: literalText(node) })
      }
    }
    const visit = (node: ts.Node) => {
      const callee =
        ts.isNewExpression(node) || ts.isCallExpression(node)
          ? node.expression.getText(source)
          : undefined
      const args = (node as ts.CallExpression).arguments
      if (ts.isNewExpression(node) && callee === 'CliError' && args) {
        add('hint', args[3])
        add('next', args[6])
      } else if (ts.isCallExpression(node) && callee === 'usage') {
        add('hint', args[1])
        add('next', args[2])
      } else if (ts.isCallExpression(node) && callee === 'withMessage') {
        add('hint', args[2])
        add('next', args[3])
      } else if (ts.isPropertyAssignment(node)) {
        const name = node.name.getText(source)
        if (name === 'hint' || name === 'next') {
          add(name, node.initializer)
        }
      } else if (
        (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) &&
        node.name &&
        /hint$/i.test(node.name.getText(source))
      ) {
        // A helper named …Hint (or a `hint` variable) builds hint text wherever it is passed.
        add('hint', ts.isFunctionDeclaration(node) ? node.body : node.initializer)
      } else if (
        ts.isFunctionDeclaration(node) &&
        node.name &&
        /(?:Next|RecoveryCommand)$/.test(node.name.getText(source))
      ) {
        // A helper named …Next or …RecoveryCommand (whoami --tree prints one per occupant)
        // builds a suggested command: the same rules as next.
        add('next', node.body)
      }
      for (const value of commandValues(node)) {
        if (OTHER_QUOTING.test(value.getText(source))) {
          add('quoting', value)
          sites[sites.length - 1].text = value.getText(source)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return sites
}

let scanned: Site[] = []
// One scan for every test; it parses a few thousand files, so it gets its own time budget.
beforeAll(() => {
  scanned = scanErrorSites()
}, 120_000)
const errorSites = (): Site[] => scanned

/** Files allowed to keep a command in hint prose, each with its reason. Empty: keep it so. */
const hintCommandExceptions: Record<string, string> = {}

it('keeps runnable commands out of hint prose', () => {
  const offenders = errorSites()
    // "opencove …" is a template with the command path filled in: still a command.
    .filter(site => site.kind === 'hint' && /opencove(?: ?…| [a-z])/.test(site.text))
    .map(site => site.at.replace(/:\d+$/, ''))
  const unexpected = [...new Set(offenders)].filter(file => !hintCommandExceptions[file])
  expect(unexpected).toEqual([])
  const stale = Object.keys(hintCommandExceptions).filter(file => !offenders.includes(file))
  expect(stale).toEqual([])
})

it('never puts a next entry with an empty value or a doubled space', () => {
  // A template such as `--node ${id} --to ${space}` with an empty id prints "--node  --to".
  const offenders = errorSites().filter(
    site => site.kind === 'next' && /opencove.*(?: {2}|--[a-z-]+ (?:''|"")(?: |$))/.test(site.text),
  )
  expect(offenders).toEqual([])
})

it('never puts a <placeholder> in next', () => {
  const offenders = errorSites().filter(
    site => site.kind === 'next' && /<[a-z][^<>]*>/i.test(site.text),
  )
  expect(offenders).toEqual([])
})

it('quotes every value of a command string with shellWord', () => {
  const offenders = errorSites()
    .filter(site => site.kind === 'quoting')
    .map(site => `${site.at}: ${site.text}`)
  expect(offenders).toEqual([])
})
