import ts from 'typescript6'

/**
 * Replaces every comment, string, template text, regular expression and JSX text token with
 * spaces, keeping line breaks, so a word inside them never matches and the offsets and lines of
 * the code are unchanged. The tokens come from the TypeScript parser, so a backtick in a regex
 * literal or in JSX text cannot start a template. Template `${...}` expressions stay code.
 */
export function blankNonCode(source, filePath = 'source.ts') {
  const kind = /\.[cm]?tsx$/.test(filePath) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, false, kind)
  const ranges = []
  const seenComments = new Set()

  const collectComments = position => {
    const found = [
      ...(ts.getLeadingCommentRanges(source, position) ?? []),
      ...(ts.getTrailingCommentRanges(source, position) ?? []),
    ]
    for (const comment of found) {
      if (!seenComments.has(comment.pos)) {
        seenComments.add(comment.pos)
        ranges.push([comment.pos, comment.end])
      }
    }
  }

  const visit = node => {
    collectComments(node.pos)
    collectComments(node.end)
    switch (node.kind) {
      case ts.SyntaxKind.StringLiteral:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      case ts.SyntaxKind.TemplateHead:
      case ts.SyntaxKind.TemplateMiddle:
      case ts.SyntaxKind.TemplateTail:
      case ts.SyntaxKind.RegularExpressionLiteral:
      case ts.SyntaxKind.JsxText:
        ranges.push([node.getStart(sourceFile), node.end])
        return
      default:
    }
    for (const child of node.getChildren(sourceFile)) {
      if (child.kind >= ts.SyntaxKind.FirstJSDocNode && child.kind <= ts.SyntaxKind.LastJSDocNode) {
        continue
      }
      visit(child)
    }
  }
  visit(sourceFile)

  let out = ''
  let cursor = 0
  for (const [start, end] of ranges.sort((left, right) => left[0] - right[0])) {
    if (end <= cursor) {
      continue
    }
    const from = Math.max(start, cursor)
    out += source.slice(cursor, from) + source.slice(from, end).replace(/[^\r\n]/g, ' ')
    cursor = end
  }
  return out + source.slice(cursor)
}
