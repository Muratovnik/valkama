import assert from 'node:assert/strict'

import { test } from 'vitest'

import { scanColumns } from '../scripts/ui-system/columns.mjs'
import { collectVueSources } from '../scripts/ui-system/sources.mjs'

const styled = (css: string) => [
  {
    file: 'future/Page.vue',
    source: `<template><p /></template>\n<style scoped>\n${css}\n</style>`,
  },
]

test('a width of a page spelled in its own file is refused, however it is written', () => {
  for (const [css, length] of [
    ['.page { max-width: 1360px; }', '1360px'],
    ['.page { max-inline-size: 60rem; }', '60rem'],
    ['.page { width: min(100%, 45.5rem); }', '45.5rem'],
    ['.page { grid-template-columns: minmax(0, 46rem) minmax(16rem, 1fr); }', '46rem'],
    ['@media (width > 900px) { .page { inline-size: 640px; } }', '640px'],
  ])
    assert.deepEqual(
      scanColumns(styled(css ?? '')),
      [
        `future/Page.vue: .page spells a column's width, ${length}; read --size-page-column, --size-form-column or --size-reading-column`,
      ],
      css,
    )
})

test('a named column passes, and so does the width of a part', () => {
  for (const css of [
    '.page { max-inline-size: var(--size-reading-column); }',
    '.menu { max-width: min(440px, calc(100vw - 24px)); }',
    '.note { max-width: 72ch; }',
    '.rail { grid-template-columns: 16rem minmax(0, 1fr); }',
    '@container (width > 900px) { .menu { max-width: 20rem; } }',
  ])
    assert.deepEqual(scanColumns(styled(css)), [], css)
})

// Read as the file loads, not in a test (`collectVueSources`).
const productSources = collectVueSources()
const productFindings = scanColumns(productSources)

test('no file of the tree spells a column of its own', () => {
  assert.ok(productSources.some(({ source }) => source.includes('--size-reading-column')))
  assert.deepEqual(productFindings, [])
})
