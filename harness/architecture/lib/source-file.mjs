import ts from 'typescript6'

/**
 * The one way a rule gets a syntax tree. An audit parses each file once and hands the tree to every
 * rule, so the tree has what the most demanding rule needs (parent pointers) and is read-only.
 * The script kind follows from the file name.
 */
export function parseSourceFile(filePath, source) {
  return ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true)
}
