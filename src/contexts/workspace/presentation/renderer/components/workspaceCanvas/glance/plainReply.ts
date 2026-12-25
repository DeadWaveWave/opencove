const MAX_REPLY_LENGTH = 900

/** `code`, **bold**, *italic*, ~~gone~~ and [links](url) read as their text. */
function plainInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/gu, '$2')
    .replace(/(^|[^\p{L}\p{N}*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\p{L}\p{N}*])/gu, '$1$2')
    .replace(/`+([^`]+)`+/gu, '$1')
    .trim()
}

/**
 * An agent's reply as short plain paragraphs, one per line. Code blocks, tables and rules are left
 * out: on a card they are noise without their layout.
 */
export function toPlainReply(markdown: string): string | null {
  const paragraphs: string[] = []
  let isInsideCode = false
  let isOpen = false
  for (const line of markdown.split(/\r?\n/u)) {
    if (/^\s*(?:```|~~~)/u.test(line)) {
      isInsideCode = !isInsideCode
      isOpen = false
      continue
    }
    if (isInsideCode || /^\s*(?:\||(?:[-*_]\s*){3,}$|<!--)/u.test(line) || line.trim() === '') {
      isOpen = false
      continue
    }
    const heading = /^\s*#{1,6}\s+(.*?)\s*#*$/u.exec(line)
    const item = /^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|(\d+)[.)]\s+)(.*)$/u.exec(line)
    if (heading || item) {
      const text = plainInline(heading ? heading[1] : item![2])
      if (text) {
        paragraphs.push(heading ? text : `${item![1] ? `${item![1]}.` : '·'} ${text}`)
      }
      isOpen = !heading
      continue
    }
    const text = plainInline(line.replace(/^\s*(?:>\s?)+/u, ''))
    if (isOpen && paragraphs.length > 0) {
      const last = paragraphs.length - 1
      // A line break inside a paragraph is a space, except between Chinese characters.
      const glue = /[\u2e80-\u9fff\uff00-\uffef]$/u.test(paragraphs[last]) ? '' : ' '
      paragraphs[last] += `${glue}${text}`
    } else if (text) {
      paragraphs.push(text)
    }
    isOpen = true
  }
  const plain = paragraphs.join('\n')
  if (plain.length <= MAX_REPLY_LENGTH) {
    return plain || null
  }
  return `${plain.slice(0, MAX_REPLY_LENGTH).trimEnd()}…`
}
