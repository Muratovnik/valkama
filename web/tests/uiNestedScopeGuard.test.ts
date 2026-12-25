import assert from 'node:assert/strict'

import { test } from 'vitest'
import { compileStyle } from 'vue/compiler-sfc'

import { scanNestedScope } from '../scripts/ui-system/nested-scope.mjs'
import { collectVueSources } from '../scripts/ui-system/sources.mjs'

const styled = (css: string, attributes = 'scoped') => [
  {
    file: 'future/Row.vue',
    source: `<template><p /></template>\n<style ${attributes}>\n${css}\n</style>`,
  },
]

/** What Vue writes out of a scoped rule, on one line. */
const compiled = (source: string) =>
  compileStyle({ filename: 'Row.vue', id: 'data-v-x', scoped: true, source }).code.replaceAll(
    /\s+/gu,
    ' ',
  )

test('a child told by pseudo-classes alone is refused, since Vue scopes it to the grandchildren', () => {
  for (const child of ['> :not(.room)', '+ :first-child', '> .kept, > :not(.room)']) {
    assert.match(compiled(`.tail { ${child} { margin: 0; } }`), /\[data-v-x\] ?[>+] ?:/u, child)
    assert.deepEqual(scanNestedScope(styled(`.tail { ${child} { margin: 0; } }`)), [
      `future/Row.vue:3: ${child} is scoped to the grandchildren; name the child, or write "> *"`,
    ])
  }
})

test('a rule for slotted content that holds a nested rule is refused', () => {
  // Slotted content carries the `-s` attribute alone.
  assert.match(compiled(':slotted(.box) { width: 16px; }'), /\[data-v-x-s\]/u)
  assert.doesNotMatch(
    compiled(':slotted(.box) { width: 16px; &:focus { width: 18px; } }'),
    /\[data-v-x-s\]/u,
  )
  assert.deepEqual(
    scanNestedScope(styled(':slotted(.box) { width: 16px; &:focus { width: 18px; } }')),
    [
      'future/Row.vue:3: :slotted(.box) holds a nested rule, and so matches nothing slotted; write that rule beside it',
    ],
  )
})

test('what Vue can stamp passes, and so does a sheet it does not scope', () => {
  for (const css of [
    '.tail { > * { margin: 0; } }',
    '.tail { > .part:not(.room) { margin: 0; } }',
    '.tail { > span:first-child { margin: 0; } }',
    '.tail { > :is(.part, .room) { margin: 0; } }',
    '.tail { &:not(.room) { margin: 0; } }',
    // Without a combinator it is any first child inside, as nesting reads it.
    '.tail { :first-child { margin: 0; } }',
    ':slotted(.box) { width: 16px; } :slotted(.box:focus) { width: 18px; }',
  ])
    assert.deepEqual(scanNestedScope(styled(css)), [], css)
  assert.deepEqual(
    scanNestedScope(styled('.tail { > :not(.room) { margin: 0; } }', 'lang="css"')),
    [],
  )
})

test('every component of the product keeps to it', () => {
  assert.deepEqual(scanNestedScope(collectVueSources()), [])
})
