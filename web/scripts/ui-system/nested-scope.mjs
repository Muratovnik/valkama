/**
 * A nested rule keeps the meaning it is written with once Vue has scoped it.
 *
 * Vue stamps its attribute on the last class, tag or attribute of a selector. Two nested forms
 * give it nothing to stamp, and the browser then reads another rule than the one in the file,
 * with no error anywhere:
 *
 * - `> :not(.room)`, a child told by pseudo-classes alone, is written out as `[data-v] > :not(…)`,
 *   the grandchildren. A lane's counts lost their margin so and stood 2px over its title.
 *   `> *` or a class before the pseudo-class is stamped as it reads.
 * - a rule for slotted content that holds a nested rule is stamped as the component's own element,
 *   and matches nothing slotted: an option's radio button fell back to the browser's own size.
 *   The nested state is written as a rule beside it.
 */
import { parse as parseCss } from 'postcss'
import selectorParser from 'postcss-selector-parser'

import { styleBlocks } from './sfc.mjs'

const SLOTTED = /::?(?:v-)?slotted\(/u

/** Whether a branch starts from its parent by a combinator and names nothing Vue can stamp. */
const unstamped = (branch) =>
  branch.nodes[0]?.type === 'combinator' &&
  branch.nodes.every(
    (node) =>
      node.type === 'combinator' ||
      (node.type === 'pseudo' && !/^:(?:is|where|deep|global|slotted)$/u.test(node.value)),
  )

export function scanNestedScope(sources) {
  const violations = []
  for (const { file, source } of sources) {
    if (!file.endsWith('.vue')) continue
    for (const block of styleBlocks(source)) {
      if (!block.attrs.scoped) continue
      parseCss(block.content).walkRules((rule) => {
        const at = `${file}:${block.line + rule.source.start.line - 1}: ${rule.selector}`
        if (SLOTTED.test(rule.selector) && rule.nodes.some((node) => node.type === 'rule'))
          violations.push(
            `${at} holds a nested rule, and so matches nothing slotted; write that rule beside it`,
          )
        if (rule.parent.type !== 'rule') return
        if (
          selectorParser()
            .astSync(rule.selector)
            .nodes.some((branch) => unstamped(branch))
        )
          violations.push(`${at} is scoped to the grandchildren; name the child, or write "> *"`)
      })
    }
  }
  return violations
}
