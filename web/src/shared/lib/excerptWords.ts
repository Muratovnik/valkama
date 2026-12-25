/**
 * An excerpt of a markdown text as words. It is cut at both ends, so it cannot be parsed: a pair of
 * backticks or a link may have only one half in it, and printed raw it read as a slip of the
 * keyboard. The signs that mark code, weight and a heading go, and a link whole in it is its words.
 */
export const excerptWords = (text: string): string =>
  text
    .replaceAll(/\[([^\][]+)\]\([^()\s]+\)/gu, '$1')
    .replaceAll(/`+|\*\*/gu, '')
    .replaceAll(/(^|\s)#{1,6}\s/gu, '$1')
