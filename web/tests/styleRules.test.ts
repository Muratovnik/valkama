import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

import stylelint from 'stylelint'
import { test } from 'vitest'

const configFile = fileURLToPath(new URL('../stylelint.config.ts', import.meta.url))

/**
 * How many type-selector warnings one file earns under the real config. The file is named from
 * the config's own folder, not the working one: the overrides are matched against the config's
 * path, and on Windows a working folder spelled `c:` beside a config at `C:` matches none.
 */
const typeSelectors = async (file: string, code: string) => {
  const codeFilename = fileURLToPath(new URL(`../${file}`, import.meta.url))
  const { results } = await stylelint.lint({ code, codeFilename, configFile })
  return results[0].warnings.filter((warning) => warning.rule === 'selector-max-type').length
}

/**
 * Lint one declaration per rule and report which of them the value rule refused.
 *
 * A configured rule that never runs is worse than no rule, because the gate
 * then reports the invariant as held. This asks the real linter with the real
 * config rather than re-implementing the regexes here, which would only prove
 * that a copy of them agrees with itself.
 */
async function rejectedIndexes(declarations: string[]) {
  const code = declarations
    .map((declaration, index) => `.probe-${index} { ${declaration} }`)
    .join('\n')
  const { results } = await stylelint.lint({ code, codeFilename: 'src/probe.css', configFile })
  const rejected = new Set<number>()
  for (const warning of results[0].warnings) {
    if (warning.rule === 'declaration-property-value-allowed-list') rejected.add(warning.line - 1)
  }
  return [...rejected].sort((left, right) => left - right)
}

/** Every index, which is what a list of refused declarations must come back as. */
const all = (declarations: string[]) => declarations.map((_, index) => index)

// Load the real rules and compile the config with the suite. Each timed assertion
// still runs its own lint, regardless of which other test files the worker loaded.
await stylelint.lint({ code: '', codeFilename: 'src/probe.css', configFile })

/**
 * The type ramp, enforced.
 *
 * This invariant used to live in `check:ui-system` as a regex over the file
 * text. It moved here when stylelint gained the value rules, because a value
 * rule is what that linter is for: it reads the declared property instead of
 * guessing at one from a pattern. The rule moved; the test moved with it.
 *
 * A size that happens to land on the ramp is still a literal and still refused —
 * the remedy is the token, not a luckier number.
 */
test('a size and a leading are named from the ramp, never spelled out', async () => {
  const spelled = [
    'font-size: 18px;',
    'font-size: 1.3rem;',
    'line-height: 1.4;',
    // Solid leading is on the ramp as `--line-height-flat`; the number is not.
    'line-height: 1;',
  ]
  assert.deepEqual(await rejectedIndexes(spelled), all(spelled))

  const named = [
    'font-size: var(--font-size-interface);',
    'font-size: var(--font-size-title) !important;',
    // Nothing at all: `inherit` takes whatever the ramp chose one level up.
    'font-size: inherit;',
    'line-height: var(--line-height-flat);',
  ]
  assert.deepEqual(await rejectedIndexes(named), [])
})

/**
 * The `font` shorthand, which is how most of this app's typography is written.
 *
 * A rule on `font-size` alone would have covered a third of it, and that gap is
 * the reason this test exists separately: the shorthand sets a size without
 * ever naming the property.
 */
test('the font shorthand carries the ramp in both its size and its leading', async () => {
  const spelled = [
    'font: 600 21px/1.2 var(--font-family-interface);',
    // Half-named is not named: the leading is still a number.
    'font: 600 var(--font-size-interface)/1.2 var(--font-family-interface);',
    'font: 13px var(--font-family-mono);',
    // Leaving the family out resets it to the initial value, which is a silent
    // way to lose the interface font.
    'font: var(--font-size-interface)/var(--line-height-snug);',
  ]
  assert.deepEqual(await rejectedIndexes(spelled), all(spelled))

  const named = [
    'font: 400 var(--font-size-interface)/var(--line-height-snug) var(--font-family-interface);',
    'font: normal var(--font-size-interface)/var(--line-height-snug) var(--font-family-interface);',
    // The weight and the leading slots are both optional in the shorthand.
    'font: var(--font-size-title)/var(--line-height-interface) var(--font-family-interface);',
    'font: var(--font-size-interface) var(--font-family-mono);',
    'font: inherit;',
  ]
  assert.deepEqual(await rejectedIndexes(named), [])
})

/**
 * The spacing ladder, enforced.
 *
 * 509 literals had been written against a grid that lived only as a sentence in
 * DESIGN.md, and 299 of them were off it. They snapped in one pass; this is
 * what stops the next one arriving.
 */
test('a space is a step on the ladder, not a number someone liked', async () => {
  const spelled = [
    'padding: 10px;',
    'gap: 7px;',
    'margin-block: 13px;',
    // On the grid but still spelled: the remedy is the token, not the number.
    'margin: 16px;',
    'padding-inline-start: 8px;',
  ]
  assert.deepEqual(await rejectedIndexes(spelled), all(spelled))

  const named = [
    'padding: var(--space-3);',
    'gap: var(--space-2) var(--space-4);',
    // Neither of these names a distance at all.
    'margin: 0 auto;',
    // The gutter and the inset belong to the panel's edges rather than to the rhythm.
    'padding: var(--space-6) var(--size-page-gutter) var(--space-12) var(--size-page-inset);',
    'padding: var(--space-6) var(--space-page-end) var(--space-12) var(--space-page-start);',
    // How a negative margin is spelled, so the pair it belongs to moves with it.
    'margin-block: calc(-1 * var(--space-3));',
    'padding: var(--space-6) clamp(12px, 3vw, 32px) var(--space-16);',
  ]
  assert.deepEqual(await rejectedIndexes(named), [])
})

test('a bounded surface carries a corner from the scale', async () => {
  const spelled = ['border-radius: 5px;', 'border-radius: 11px;', 'border-top-left-radius: 12px;']
  assert.deepEqual(await rejectedIndexes(spelled), all(spelled))

  const named = [
    'border-radius: var(--radius-card);',
    'border-top-left-radius: var(--radius-shell);',
    // A pill is round because the thing is short, not because someone measured
    // half its height; and a corner inside a corner states its own derivation.
    'border-radius: 999px;',
    'border-radius: 50%;',
    'border-radius: calc(var(--radius-control) - var(--space-half));',
  ]
  assert.deepEqual(await rejectedIndexes(named), [])
})

/**
 * An element is styled for what it is, not for what tag it happens to be.
 *
 * `.detail-head h2` breaks the day the heading becomes an h3 for the outline,
 * and it silently claims every future h2 someone puts in that box. The rule is
 * on everywhere; the files that still owe the cleanup are named in `overrides`,
 * which is what stops the list growing while it shrinks.
 */
test('a new file may not style an element by its tag', async () => {
  assert.equal(
    await typeSelectors(
      'src/shared/ui/NewThing.vue',
      '<template><div /></template><style scoped>.panel h2 { color: red; }</style>',
    ),
    1,
  )
  assert.equal(await typeSelectors('src/app/styles/other.css', '.panel h2 { color: red; }'), 1)
  assert.equal(
    await typeSelectors(
      'src/shared/ui/NewThing.vue',
      '<template><div /></template><style scoped>.panel-title { color: red; }</style>',
    ),
    0,
  )
  // `base.css` gives the document's own tags a starting appearance, which is
  // what a type selector is for; a class there would make every `<p>` opt in.
  assert.equal(await typeSelectors('src/app/styles/base.css', 'h2 { margin: 0; }'), 0)
})

/** Which lines the repeated-compound rule refused, under the real config. */
const repeatedCompounds = async (code: string) => {
  const { results } = await stylelint.lint({ code, codeFilename: 'src/probe.css', configFile })
  return results[0].warnings
    .filter((warning) => warning.rule === 'valkama/selector-list-no-repeated-compound')
    .map((warning) => warning.line)
}

/**
 * A selector list that says the same compound in every member.
 *
 * The rule is local, which means nothing but this test stands between it and
 * going quiet: it reports by comparing comma members to each other, and a
 * comparison that stops matching reports a clean tree rather than an error. It
 * has already been silent once, on a list written across two lines — the parser
 * hands back the newline after the comma as part of the next member's first node,
 * so `.a` and a newline plus `.a` looked like two different compounds.
 *
 * The negatives matter as much: a rule that fired on a list it cannot safely fold
 * would be telling the reader to change what the cascade does.
 */
test('a selector list may not repeat a compound in every member', async () => {
  const reported = [
    '.tone-info .dot,\n.tone-ok .dot { background: red }',
    '.panel > section,\n.panel > footer { padding: 0 }',
    '.a:hover .grip,\n.a:focus-visible .grip { width: 2px }',
    '.md { & h1,\n  & h2 { margin: 0 } }',
  ]
  for (const code of reported) {
    assert.deepEqual(await repeatedCompounds(code), [1], code)
  }

  const allowed = [
    // Nothing is shared.
    '.left .a, .right .b { color: red }',
    // One compound per member, so there is no fragment to share.
    '.a, .b { color: red }',
    // Reached two different ways: folding would give the child reach to the
    // descendant, or the other way round.
    '.recovery > button, .choices button { color: red }',
    // Unequal specificity: `:is()` takes the largest and would move the second.
    '.a > header button, .b button { color: red }',
    // Already said once.
    ':is(.tone-info, .tone-ok) .dot { background: red }',
  ]
  for (const code of allowed) {
    assert.deepEqual(await repeatedCompounds(code), [], code)
  }
})

/** What the refused-value rules say about one component's style block, reason by reason. */
async function refusals(css: string) {
  const codeFilename = fileURLToPath(new URL('../src/widgets/future/Strip.vue', import.meta.url))
  const code = `<template><p /></template>\n<style scoped>\n${css}\n</style>\n`
  const { results } = await stylelint.lint({ code, codeFilename, configFile })
  return results[0].warnings
    .filter(({ rule }) =>
      ['declaration-property-value-disallowed-list', 'property-disallowed-list'].includes(rule),
    )
    .map(({ text }) => text.replace(/ \([\w-]+\)$/u, ''))
}

const GRADIENT =
  'Gradients are outside the Project Console visual contract; a mask image may fade an edge.'

/**
 * A gradient draws nowhere but in a mask's own image. A mask reads only how opaque each point
 * of its image is, so a gradient there fades an edge and adds no colour. This was the guard's,
 * as a regular expression over the file with mask declarations cut out of it; a comment between
 * a block's brace and its mask hid the declaration from it, and one that named a gradient drew
 * one. A value rule reads the declaration, comments out.
 */
test('a gradient fades a mask image and is refused anywhere else', async () => {
  const masks = [
    '.strip { mask-image: linear-gradient(to left, transparent, black var(--space-8)); }',
    '.strip { -webkit-mask-image: linear-gradient(to right, transparent, black 32px); }',
    '.strip {\n  overflow-x: auto;\n\n  &.more-before.more-after {\n    mask-image: linear-gradient(\n      to right,\n      transparent,\n      black var(--space-8),\n      transparent\n    );\n  }\n}',
    '.strip { /* fade */ mask-image: linear-gradient(black, transparent) }',
    '.strip { mask-image: /* opaque; then clear */ linear-gradient(black, transparent) }',
    '/* a linear-gradient(red, blue) would tint it */ .surface { color: var(--color-text) }',
  ]
  for (const css of masks) assert.deepEqual(await refusals(css), [], css)

  const colours = [
    '.surface { background: linear-gradient(red, blue); }',
    '.surface { background-image: radial-gradient(circle, red, blue); }',
    '.surface { border-image: conic-gradient(red, blue) 1; }',
    '.surface { background: repeating-linear-gradient(red, blue 4px); }',
    // Only the mask's image is let through, not the shorthand that sets it with the rest.
    '.strip { mask: linear-gradient(to left, transparent, black); }',
    // A property holding one would carry it to any declaration that reads it.
    '.strip { --fade: linear-gradient(to left, transparent, black); }',
    // A mask's exemption ends at its own declaration.
    '.strip { mask-image: linear-gradient(black, transparent); background: linear-gradient(red, blue); }',
    '.strip { mask-image: none; /* then */ background: linear-gradient(red, blue) }',
  ]
  for (const css of colours) assert.deepEqual(await refusals(css), [GRADIENT], css)
})

test('a kind colour may draw a mark but never a surface', async () => {
  const reason = "A kind's colour draws its glyph and its word, never a surface."
  for (const css of [
    '.tile { background: var(--color-kind-ink); }',
    '.tile { color: red; background-color: var(--color-kind-container); }',
    '.card { background: var(--color-kind-goal); }',
    '.card { background-color: var(--color-kind-task); }',
  ])
    assert.deepEqual(await refusals(css), [reason], css)
  assert.deepEqual(await refusals('.glyph { color: var(--color-kind-ink); }'), [])
  assert.deepEqual(await refusals('.glyph { color: var(--color-kind-goal); }'), [])
})

test('uppercase, glass and glow, and an old alias are refused', async () => {
  const refused: [css: string, reason: string][] = [
    [
      '.kicker { text-transform: uppercase; }',
      'Hierarchy comes from weight and tone, not from uppercase.',
    ],
    [
      '.kicker { text-transform: uppercase full-width; }',
      'Hierarchy comes from weight and tone, not from uppercase.',
    ],
    [
      '.glass { backdrop-filter: blur(4px); }',
      'Glass and glow effects are outside the Project Console visual contract.',
    ],
    [
      '.glass { -webkit-backdrop-filter: blur(4px); }',
      'Glass and glow effects are outside the Project Console visual contract.',
    ],
    [
      '.glow { text-shadow: 0 0 1px var(--color-text); }',
      'Glass and glow effects are outside the Project Console visual contract.',
    ],
    [
      '.soft { filter: blur(2px); }',
      'Glass and glow effects are outside the Project Console visual contract.',
    ],
    [
      '.old { color: var(--ink-navy); }',
      'Obsolete visual identity aliases are not compatibility APIs.',
    ],
    [
      ':root { --ledger-rule: var(--color-rule); }',
      'Obsolete visual identity aliases are not compatibility APIs.',
    ],
  ]
  for (const [css, reason] of refused) assert.deepEqual(await refusals(css), [reason], css)

  const allowed = [
    '.label { text-transform: none; }',
    '.dim { filter: grayscale(1); }',
    '/* text-transform: uppercase; backdrop-filter: blur(4px) */ .a { color: inherit; }',
  ]
  for (const css of allowed) assert.deepEqual(await refusals(css), [], css)
})
