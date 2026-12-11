/**
 * The front matter a file opens with, and the Markdown after it. The rule VS Code
 * and micromark share: line 0, no indent, exactly `---` before any trailing
 * spaces, and a closing `---`, which `...` is not. Without one it is Markdown.
 * The lines are counted after the same normalising the lexer does.
 */
export function frontMatter(source: string): { body: string; facts: string[]; lines: number } {
  const body = source.replaceAll(/\r\n|\r/gu, '\n')
  const lines = body.split('\n')
  const opens = lines[0]?.trimEnd() === '---'
  const close = opens ? lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---') : -1
  if (close === -1) return { body, facts: [], lines: 0 }
  return {
    body: lines.slice(close + 1).join('\n'),
    facts: lines.slice(1, close).filter((line) => line.trim()),
    lines: close + 1,
  }
}

export function lineBreaks(text: string): number {
  return text.split('\n').length - 1
}

/**
 * Where a top token stands, reading on from `cursor`. Together the tokens' `raw`
 * is the normalised text but for one thing: the lexer keeps no token for a link
 * definition that repeats an earlier one, so its lines are skipped to the next
 * line start that holds what comes after.
 */
export function placeOf(body: string, raw: string, cursor: number): number {
  if (body.startsWith(raw, cursor)) return cursor
  const after = body.indexOf(`\n${raw}`, cursor)
  return after === -1 ? cursor : after + 1
}
