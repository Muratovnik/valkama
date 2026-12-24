import assert from 'node:assert/strict'

import { test } from 'vitest'

import { scanFocusRings } from '../scripts/ui-system/focus-rings.mjs'
import { collectVueSources } from '../scripts/ui-system/sources.mjs'

const RING = "a focus ring's width is var(--size-focus-ring)"

const styled = (css: string) => [
  {
    file: 'future/Row.vue',
    source: `<template><p /></template>\n<style scoped>\n${css}\n</style>`,
  },
]

// The ring stands on line 6: the script's `"<style>"` string is no style block.
const pill = (width: string) => [
  {
    file: 'future/Pill.vue',
    source: [
      '<script setup>',
      'const s = "<style>"',
      '</script>',
      '<template><p /></template>',
      '<style scoped>',
      `.a:focus-visible { outline: ${width} solid var(--color-focus-ring); }`,
      '</style>',
    ].join('\n'),
  },
]

test('a focus ring that writes its own width is refused, however it writes it', () => {
  for (const css of [
    '.a:focus-visible { outline: 2px solid var(--color-focus-ring); }',
    '.a:focus { OUTLINE: 2PX solid; }',
    '.a:focus-visible { outline: solid var(--color-focus-ring); outline-width: 2px; }',
    '.a:focus-visible { outline-width: var(--ring, 2px); }',
    '.a:focus-visible {\n  outline:\n    2px dashed var(--color-focus-ring);\n}',
    // In rem, in a sum, in a keyword: still a width written out.
    '.a:focus-visible { outline: 0.125rem solid var(--color-focus-ring); }',
    '.a:focus-within { outline: calc(1px + 1px) solid; }',
    '.a:focus-visible { outline: thin solid; }',
    // Through a property the same file sets to one, here or on a host the rule sits under.
    '.a { --ring: 2px; &:focus-visible { outline: var(--ring) solid; } }',
    '.host { --ring: 2px; } .host .a:focus-visible { outline-width: var(--ring); }',
    // A focus state named by a rule it is nested in, or beside another state.
    '.a:focus-visible { .icon { outline: 2px solid; } }',
    '.a { & :focus-visible { outline: 2px solid } }',
    '.a:hover, .a:focus-visible { outline: 2px solid; }',
  ]) {
    const found = scanFocusRings(styled(css))
    assert.equal(found.length, 1, css)
    assert.match(found[0] ?? '', /^future\/Row\.vue:\d+: writes the width of a focus ring itself; /)
  }
  const sheet = [
    {
      file: 'future/ring.css',
      source: '.a:focus-visible { outline: 2px solid; } .b:focus { outline: 2px solid; }',
    },
  ]
  assert.deepEqual(scanFocusRings(sheet), [
    `future/ring.css:1: writes the width of a focus ring itself; ${RING}`,
    `future/ring.css:1: writes the width of a focus ring itself; ${RING}`,
  ])
})

test('a focus ring that writes its own distance is refused, out of its element and inside it', () => {
  for (const css of [
    '.a:focus-visible { outline-offset: 2px; }',
    '.a:focus-visible { outline-offset: -2px; }',
    '.a { &:focus-visible { outline-offset: calc(-1 * (var(--size-focus-ring) + 2px)); } }',
    '.a:focus-within { outline-offset: 0.125rem; }',
  ]) {
    const found = scanFocusRings(styled(css))
    assert.equal(found.length, 1, css)
    assert.match(
      found[0] ?? '',
      /^future\/Row\.vue:\d+: writes how far a focus ring stands itself; /,
    )
  }
  for (const css of [
    '.a:focus-visible { outline-offset: calc(-1 * var(--size-focus-ring)); }',
    '.a:focus-visible { outline-offset: 0; } .b:focus-visible { outline-offset: 0px; }',
  ])
    assert.deepEqual(scanFocusRings(styled(css)), [], css)
})

test('a component is read through its parsed style blocks, so a "<style>" in its script hides no ring', () => {
  assert.deepEqual(scanFocusRings(pill('2px')), [
    `future/Pill.vue:6: writes the width of a focus ring itself; ${RING}`,
  ])
  assert.deepEqual(scanFocusRings(pill('var(--size-focus-ring)')), [])
})

test('a refused ring is reported on its own line, in whichever style block it stands', () => {
  const source = [
    '<template><p /></template>',
    '<style>.a { color: red; }</style>',
    '<style scoped>',
    '.b:focus-visible { outline: 2px solid; }',
    '</style>',
  ].join('\n')
  assert.deepEqual(scanFocusRings([{ file: 'future/Row.vue', source }]), [
    `future/Row.vue:4: writes the width of a focus ring itself; ${RING}`,
  ])
})

test('a style block the stylesheet parser cannot read does not hide the blocks after it', () => {
  const source = [
    '<style>.a { color: red;</style>',
    '<style scoped>.b:focus-visible { outline: 2px solid; }</style>',
  ].join('\n')
  assert.deepEqual(scanFocusRings([{ file: 'future/Row.vue', source }]), [
    `future/Row.vue:2: writes the width of a focus ring itself; ${RING}`,
  ])
})

test('the tokens, an outline for no focus state and a comment are not refused', () => {
  for (const css of [
    '.a:focus-visible { outline: var(--size-focus-ring) solid var(--color-focus-ring); }',
    '.a:focus-visible { outline-width: var(--ring, var(--size-focus-ring)); }',
    '.a { --ring: var(--size-focus-ring); &:focus-visible { outline: var(--ring) solid; } }',
    '.a:focus-visible { outline: none; } .b:focus-visible { outline: 0; }',
    '.a:focus-visible { outline: var(--size-focus-ring) solid; outline-offset: var(--space-half); }',
    // Outlines that are no focus ring keep their own widths.
    '.a.is-drop-target { outline: 2px dashed var(--color-accent); }',
    '.a { outline: 1px solid CanvasText; outline-offset: 2px; }',
    '.a[data-highlighted] { outline: 1px solid var(--color-focus-ring); }',
    '.a:not(:focus-visible) { outline: 1px solid; }',
    '.a { content: "; outline: 2px"; }',
    '/* .a:focus-visible { outline: 2px solid } */ .a { color: red; }',
  ])
    assert.deepEqual(scanFocusRings(styled(css)), [], css)
  // A script names no focus state: what it writes into an inline style is not read here.
  const scripts = [
    { file: 'future/ring.ts', source: "el.style.outline = '2px solid'" },
    {
      file: 'future/Row.vue',
      source:
        '<script setup>const css = "a:focus { outline: 2px }"</script>\n<template><p style="outline: 2px solid" /></template>',
    },
  ]
  assert.deepEqual(scanFocusRings(scripts), [])
})

// Read as the file loads, not in a test (`collectVueSources`).
const productFindings = scanFocusRings(collectVueSources())

test('every focus ring in the tree takes its width and its distance from the tokens', () => {
  assert.deepEqual(productFindings, [])
})
