/** The stylesheet of a source and its rules, for the guards that read declarations rule by rule. */

import { parse as parseCss } from 'postcss'

import { styleBlocks } from './sfc.mjs'

/** The stylesheet text of a source: a CSS file whole, a component's style blocks. */
export function stylesOf(file, source) {
  if (file.endsWith('.css')) return source
  if (!file.endsWith('.vue')) return ''
  return styleBlocks(source)
    .map((block) => block.content)
    .join('\n')
}

/** How a container is named in a chain: its selector, or `@name params` for an at-rule. */
const nameOf = (node) => (node.type === 'rule' ? node.selector : `@${node.name} ${node.params}`)

/** The declarations a container makes itself, as `property: value;` text. */
const ownOf = (node) =>
  node.nodes
    .filter((child) => child.type === 'decl')
    .map((decl) => `${decl.prop}: ${decl.value}${decl.important ? ' !important' : ''};`)
    .join(' ')

/**
 * Every rule and block at-rule at any depth, with the selectors that enclose it and the
 * declarations it makes itself, as PostCSS reads the sheet: comments are not declarations, and a
 * nested rule's declarations are its own, not its parent's. A sheet that does not parse is
 * stylelint's to report, and has no rules here.
 */
export function* rulesOf(css) {
  let root
  try {
    root = parseCss(css)
  } catch {
    return
  }
  const containers = []
  root.walk((node) => {
    if ((node.type === 'rule' || node.type === 'atrule') && node.nodes) containers.push(node)
  })
  for (const node of containers) {
    const chain = []
    for (let current = node; current.type !== 'root'; current = current.parent)
      chain.unshift(nameOf(current))
    yield { chain, own: ownOf(node), node }
  }
}
