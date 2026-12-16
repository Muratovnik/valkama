/**
 * A source as its reader runs it: every comment taken out, and nothing else.
 *
 * Which marks open a comment depends on the language a stretch of the file is in, and each
 * language here has a parser that knows: the CSS tokenizer for a stylesheet, TypeScript for a script, and
 * the SFC compiler for a component's blocks and its template's `<!-- … -->`. This file only asks
 * them where their comments are. It once read the marks itself, and five fixes in a row were the
 * cases a parser never gets wrong: a `//` in `url(//x.png)`, a `/*` inside a quoted glob, a `/`
 * that starts a regular expression rather than divides.
 *
 * What stays here is the one thing no parser offers: the file's text with its comments blanked
 * in place, which the guard's text rules read. A comment becomes spaces, and its line breaks
 * stay, so what stood apart stays apart and every line keeps its number.
 */

import { tokenize, TokenType } from '@csstools/css-tokenizer'
import ts from 'typescript'
import { parse as parseSfc } from 'vue/compiler-sfc'

/**
 * `[start, end)` of every comment in a stylesheet, as the CSS tokenizer reads it. PostCSS keeps a
 * comment inside a value or a selector in that node's raw text rather than as a node of its own,
 * so its tree cannot say where every comment is; a tokenizer that reads the sheet as the CSS
 * Syntax specification does can.
 */
function cssComments(code) {
  return tokenize({ css: code })
    .filter((token) => token[0] === TokenType.Comment)
    .map((token) => [token[2], token[3] + 1])
}

/** `[start, end)` of every comment in a script: the trivia on either side of each of its tokens. */
function scriptComments(code) {
  const file = ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const seen = new Map()
  const visit = (node) => {
    const ranges = [
      ...(ts.getLeadingCommentRanges(code, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(code, node.end) ?? []),
    ]
    for (const range of ranges) seen.set(range.pos, range.end)
    for (const child of node.getChildren(file)) visit(child)
  }
  visit(file)
  return [...seen]
}

/** The comments of a template, wherever they are nested. */
function* templateComments(node) {
  if (node.type === 3) yield [node.loc.start.offset, node.loc.end.offset]
  for (const child of node.children ?? []) yield* templateComments(child)
  for (const branch of node.branches ?? []) yield* templateComments(branch)
}

/** Comments between a component's blocks, where markup is the only language. */
function* betweenBlocks(source, blocks) {
  let from = 0
  for (const block of [...blocks].sort((left, right) => left.start - right.start)) {
    yield* markupComments(source, from, block.start)
    from = block.end
  }
  yield* markupComments(source, from, source.length)
}

function* markupComments(source, from, to) {
  for (const match of source.slice(from, to).matchAll(/<!--[\s\S]*?(?:-->|$)/g))
    yield [from + match.index, from + match.index + match[0].length]
}

/** Every comment of a component: each block in its own language, and the markup around them. */
function componentComments(source) {
  const { descriptor } = parseSfc(source, { templateParseOptions: { comments: true } })
  const { script, scriptSetup, styles, template, customBlocks } = descriptor
  const ranges = []
  const blocks = []
  const offset = (block, inner) => {
    for (const [start, end] of inner)
      ranges.push([block.loc.start.offset + start, block.loc.start.offset + end])
  }
  for (const block of [script, scriptSetup].filter(Boolean))
    offset(block, scriptComments(block.content))
  for (const block of styles) offset(block, cssComments(block.content))
  if (template?.ast) ranges.push(...templateComments(template.ast))
  for (const block of [script, scriptSetup, template, ...styles, ...customBlocks].filter(Boolean))
    blocks.push({ start: tagStart(source, block.loc.start.offset), end: tagEnd(source, block) })
  // A source with no block at all is a fragment of markup, as a test may hand one.
  ranges.push(...betweenBlocks(source, blocks))
  return ranges
}

/** Where the opening tag of a block whose content starts at `contentStart` begins. */
const tagStart = (source, contentStart) => source.lastIndexOf('<', contentStart - 1)

/** Where the closing tag of a block ends. */
function tagEnd(source, block) {
  const close = source.indexOf('>', block.loc.end.offset)
  return close === -1 ? source.length : close + 1
}

/** `source` with each range blanked, its line breaks kept. */
function blanked(source, ranges) {
  let kept = ''
  let from = 0
  for (const [start, end] of ranges.sort(([left], [right]) => left - right)) {
    if (start < from) continue
    kept += `${source.slice(from, start)} ${source.slice(start, end).replaceAll(/[^\n]/g, '')}`
    from = end
  }
  return kept + source.slice(from)
}

/** The source of `file` with every comment taken out, as the language of each of its parts says. */
export function uncommented(file, source) {
  if (file.endsWith('.vue')) return blanked(source, componentComments(source))
  if (file.endsWith('.css')) return blanked(source, cssComments(source))
  return blanked(source, scriptComments(source))
}
