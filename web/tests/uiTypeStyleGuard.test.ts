import assert from 'node:assert/strict'

import { test } from 'vitest'

import { scanTypeStyles } from '../scripts/ui-system/styles.mjs'

test('a type style written in a script string is no rule body, so it assembles nothing', () => {
  const source = [
    '<script setup>',
    'const label = "<style>"',
    'const css = "a { font: 600 var(--font-size-interface)/var(--line-height-flat) var(--font-family-interface); }"',
    '</script>',
    '<template><p /></template>',
    '<style scoped>.b { font: 600 var(--font-size-interface)/var(--line-height-flat) var(--font-family-interface); }</style>',
  ].join('\n')
  assert.deepEqual(scanTypeStyles([{ file: 'future/A.vue', source }]), [])
})

test('a rule that holds a nested rule still assembles the style it writes itself', () => {
  // One regex over flat rule bodies read a parent's declarations as the selector of its first
  // nested rule, so a parent that assembled a style beside a nested rule was never counted.
  const font =
    'font: 600 var(--font-size-interface)/var(--line-height-flat) var(--font-family-interface);'
  const sources = [
    { file: 'future/A.vue', source: `<style scoped>.a { ${font} }</style>` },
    {
      file: 'future/B.vue',
      source: `<style scoped>.b { ${font} .c { color: inherit; } }</style>`,
    },
  ]
  const found = scanTypeStyles(sources)
  assert.equal(found.length, 1)
  assert.match(found[0], /future\/B\.vue → \.b: assembles `600 interface\/flat sans`/u)
})
