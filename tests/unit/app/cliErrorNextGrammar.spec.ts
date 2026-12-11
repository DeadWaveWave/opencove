// @vitest-environment node
/**
 * Error guidance ratchet: a runnable command belongs in `next`, never in `hint` prose, and a
 * `next` entry is complete as written, never a template with <placeholders>. The scan reads every
 * error construction site in src/app/cli, and the `hint:` / `next:` properties of Worker errors in
 * src/contexts and src/app/main: `new CliError(…)` (hint = 4th, next = 7th argument),
 * `usage(message, hint, next)`, `withMessage(error, message, hint, next)` and `hint:` / `next:`
 * properties. Allowlists name today's exceptions with their reason and may only shrink.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript6'
import { expect, it } from 'vitest'

type Site = { at: string; kind: 'hint' | 'next'; text: string }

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

function errorSites(): Site[] {
  const sites: Site[] = []
  // Worker-side errors reach the caller through the same presenter (details.hint/next).
  for (const file of ['src/app/cli', 'src/contexts', 'src/app/main'].flatMap(files)) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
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
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return sites
}

/** Files allowed to keep a command in hint prose, each with its reason. Empty: keep it so. */
const hintCommandExceptions: Record<string, string> = {}

it('keeps runnable commands out of hint prose', () => {
  const offenders = errorSites()
    .filter(site => site.kind === 'hint' && /opencove [a-z]/.test(site.text))
    .map(site => site.at.replace(/:\d+$/, ''))
  const unexpected = [...new Set(offenders)].filter(file => !hintCommandExceptions[file])
  expect(unexpected).toEqual([])
  const stale = Object.keys(hintCommandExceptions).filter(file => !offenders.includes(file))
  expect(stale).toEqual([])
})

it('never puts a <placeholder> in next', () => {
  const offenders = errorSites().filter(
    site => site.kind === 'next' && /<[a-z][^<>]*>/i.test(site.text),
  )
  expect(offenders).toEqual([])
})
