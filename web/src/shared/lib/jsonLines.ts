/** A string, an empty pair, a mark, and whatever else stands between marks: a number or a word. */
const TOKENS = /"(?:\\[\s\S]|[^"\\])*"?|\{\s*\}|\[\s*\]|[{}[\],:]|[^\s"{}[\],:]+/gu

function whole(text: string) {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null
  } catch {
    return false
  }
}
/** Text cut before its end is no JSON any more, so it is known by how it starts. */
const started = (text: string) => /^(?:\{\s*"|\[\s*[[{"\d])/u.test(text)

/** A break written inside a string is drawn as one, a step in from the line it started on. */
const broken = (text: string, indent: string) =>
  text.replaceAll(/\\(?:r\\n|[\s\S])/gu, (mark) =>
    mark === String.raw`\n` || mark === String.raw`\r\n` ? `\n${indent}` : mark,
  )

/**
 * JSON written in one line, laid out a member to a line, or null for a text that is not JSON.
 * It moves the marks and reads no value, so a number keeps every digit it was written with.
 * `cut` says that the text was cut short, and what there is of it is laid out as well.
 */
export function jsonLines(source: string, cut = false): string | null {
  const text = source.trim()
  if (!(cut ? started(text) : /^[[{]/u.test(text) && whole(text))) return null
  let out = ''
  let depth = 0
  const indent = (steps = depth) => '  '.repeat(steps)
  for (const [token] of text.matchAll(TOKENS)) {
    if (token.startsWith('"')) out += broken(token, indent(depth + 1))
    else
      switch (token) {
        case '{':
        case '[': {
          depth++
          out += `${token}\n${indent()}`

          break
        }
        case '}':
        case ']': {
          depth = Math.max(0, depth - 1)
          out += `\n${indent()}${token}`

          break
        }
        case ',': {
          out += `,\n${indent()}`
          break
        }
        default: {
          out += token === ':' ? ': ' : token.replaceAll(/\s/gu, '')
        }
      }
  }
  return out
}
