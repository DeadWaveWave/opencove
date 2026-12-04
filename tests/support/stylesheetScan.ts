import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import postcss, { type Container, type Rule } from 'postcss'
import selectorParser from 'postcss-selector-parser'

// Reads every stylesheet under src/ and answers "which rules target this class", independent of
// file, cascade order, nesting in @media/@supports/@layer/@container, and modifier classes. A
// stylesheet that cannot be parsed fails the scan: it must never be skipped silently.

export interface TargetingRule {
  file: string
  selector: string
  declarations: Map<string, string>
}

export interface StylesheetScan {
  sheetCount: number
  rulesTargeting: (classNames: readonly string[]) => TargetingRule[]
}

function listCssFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...listCssFiles(path))
    } else if (entry.name.endsWith('.css')) {
      files.push(path)
    }
  }
  return files
}

/** Classes of the subject compound: the part after the last combinator, pseudos not entered. */
function subjectClasses(selector: selectorParser.Selector): string[] {
  const classes: string[] = []
  for (const node of selector.nodes) {
    if (node.type === 'combinator') {
      classes.length = 0
    } else if (node.type === 'class') {
      classes.push(node.value)
    }
  }
  return classes
}

function collectRules(container: Container, into: Rule[]): void {
  container.each(node => {
    if (node.type === 'rule') {
      into.push(node)
    }
    if ('each' in node) {
      collectRules(node as Container, into)
    }
  })
}

export function scanStylesheets(srcDir = join(process.cwd(), 'src')): StylesheetScan {
  const files = listCssFiles(srcDir)
  const entries: Array<{
    file: string
    selector: string
    classes: string[]
    decls: Map<string, string>
  }> = []

  for (const file of files) {
    const rules: Rule[] = []
    // postcss.parse throws on a file it cannot parse; that failure is the test's failure.
    collectRules(postcss.parse(readFileSync(file, 'utf8'), { from: file }), rules)
    for (const rule of rules) {
      const decls = new Map<string, string>()
      rule.each(node => {
        if (node.type === 'decl') {
          decls.set(node.prop.toLowerCase(), node.value.replace(/\s+/g, ' ').trim())
        }
      })
      selectorParser(selectors => {
        selectors.each(selector => {
          entries.push({
            file,
            selector: selector.toString().trim(),
            classes: subjectClasses(selector),
            decls,
          })
        })
      }).processSync(rule.selector)
    }
  }

  return {
    sheetCount: files.length,
    rulesTargeting: classNames =>
      entries
        .filter(entry => entry.classes.some(name => classNames.includes(name)))
        .map(({ file, selector, decls }) => ({ file, selector, declarations: decls })),
  }
}
