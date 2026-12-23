import assert from 'node:assert/strict'

import { test } from 'vitest'

import { scanScrollers } from '../scripts/ui-system/scrollers.mjs'
import { collectVueSources } from '../scripts/ui-system/sources.mjs'

const styled = (css: string) => [
  {
    file: 'future/Pane.vue',
    source: `<template><p /></template>\n<style scoped>\n${css}\n</style>`,
  },
]

test('a scroller that would let its placed content out is refused, however it scrolls', () => {
  for (const css of [
    '.pane { overflow: auto; }',
    '.pane { overflow-y: scroll; }',
    '.pane { overflow: hidden auto; }',
    '.pane { overflow-inline: auto; }',
    '.pane { position: static; overflow: auto; }',
    // A query container no longer contains the layout of what it holds.
    '.pane { container-type: inline-size; overflow: auto; }',
    // The one that holds it is another element.
    '.pane { overflow: auto; } .row { position: relative; }',
    '@media (height <= 480px) { .pane { overflow: auto; } }',
  ]) {
    assert.deepEqual(
      scanScrollers(styled(css)),
      [
        'future/Pane.vue: .pane scrolls and holds nothing placed inside it; give it position: relative',
      ],
      css,
    )
  }
})

test('a scroller that holds its placed content passes, and so does what only clips', () => {
  for (const css of [
    '.pane { position: relative; overflow: auto; }',
    '.pane { position: sticky; overflow-y: auto; }',
    '.pane { contain: layout; overflow: auto; }',
    '.pane { position: absolute; } .pane { overflow: auto; }',
    '.pane { position: relative; } @media (height <= 480px) { .pane { overflow: auto; } }',
    '.pane { overflow: hidden; }',
    '.pane { overflow-wrap: anywhere; }',
  ])
    assert.deepEqual(scanScrollers(styled(css)), [], css)
})

// Read as the file loads, not in a test (`collectVueSources`).
const productSources = collectVueSources()
const productFindings = scanScrollers(productSources)

test('every scroller of the tree holds what is placed inside it', () => {
  assert.ok(productSources.some(({ source }) => source.includes('overflow: auto')))
  assert.deepEqual(productFindings, [])
})
