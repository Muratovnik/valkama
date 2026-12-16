import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { test } from 'vitest'

import { scanBorderBudget, scanControlSizes, scanHiddenRules } from '../scripts/ui-system/lines.mjs'
import { SEMANTIC_TONES } from '../scripts/ui-system/semantic-colors.mjs'
import { scanMeaningFills } from '../scripts/ui-system/styles.mjs'
import { scanFixture, scanFixtures } from './support/uiTree'

/** One file with one style block, which is what most of these fixtures are. */
const styled = (name: string, css: string) => ({
  file: `future/${name}.vue`,
  source: `<style>${css}</style>`,
})

/** The wrapper nine fixtures spelled out around the one rule under test. */
const scoped = (css: string) => `<style scoped>${css}</style>`

/** One file in the control band, carrying exactly the declaration under test. */
const control = (declaration: string) => [
  { file: 'future/Control.vue', source: `<style>.a { ${declaration}; }</style>` },
]

test('the recurrence gate rejects obsolete visual identity names and literal colours', () => {
  // A revived alias token is stylelint's to refuse (styleRules.test.ts); its literal colour and
  // the identity's names in the interface's words are the guard's.
  const violations = scanFixture('future/LegacySurface.css', ':root { --paper-blue: #abc; }')
  assert.deepEqual(violations, [
    'future/LegacySurface.css: local colors #abc must be semantic tokens',
  ])
  assert.deepEqual(
    scanFixture('future/Title.vue', '<template><h1>The Maintenance Ledger</h1></template>'),
    ['future/Title.vue: obsolete visual identity aliases are not compatibility APIs'],
  )
})

test('a literal color is rejected in stylesheets and modules, not only components', () => {
  for (const file of ['future/panel.css', 'future/palette.ts']) {
    const violations = scanFixture(file, 'export const brand = "#3355ff"')
    assert.equal(violations.length, 1, file)
    assert.match(violations[0], /must be semantic tokens/)
  }
})

test('the guarded meaning colours are exactly the tones the state owner paints with', () => {
  // The family was three regexes in three rules. The one owner of which tones
  // exist is `uiSystem.ts`; a tone added there and not here would be a meaning
  // colour free to tint a surface, which is the failure this pins.
  const owner = readFileSync(
    fileURLToPath(new URL('../src/shared/lib/uiSystem.ts', import.meta.url)),
    'utf8',
  )
  const body = /SEMANTIC_TONE_TOKENS[^=]*=\s*\{([^}]*)\}/.exec(owner)?.[1] ?? ''
  const painted = [...body.matchAll(/(\w+):\s*'--color-([\w-]+)'/g)]
    .filter(([, tone]) => tone !== 'neutral')
    .map(([, tone]) => tone)
    .sort()
  assert.deepEqual(painted, [...SEMANTIC_TONES].sort())
  for (const tone of SEMANTIC_TONES) {
    const tinted = scanFixture(
      'future/Alert.vue',
      scoped(`.note { background: color-mix(in srgb, var(--color-${tone}) 8%, transparent); }`),
    )
    assert.equal(tinted.length, 1, tone)
    assert.match(tinted[0], /tints a surface/, tone)
  }
})

test('a status color may mark an edge but may not tint a surface', () => {
  const tinted = scanFixture(
    'future/Alert.vue',
    scoped('.note { background: color-mix(in srgb, var(--color-danger) 8%, transparent); }'),
  )
  assert.equal(tinted.length, 1)
  assert.match(tinted[0], /tints a surface/)

  const marked = scanFixture(
    'future/Alert.vue',
    scoped('.note { border-inline-start: 3px solid var(--color-danger); }'),
  )
  // The status-tint rule lets the edge through. The one voice that still
  // speaks is the drawn-line ledger, which wants the new line recorded.
  assert.equal(marked.length, 1)
  assert.match(marked[0], /LINE_BUDGET/)
})

test('the drawn-line ledger is exact in both directions and names its tokens', () => {
  const divider = [styled('Panel', '.a { border-bottom: 1px solid var(--color-rule); }')]
  assert.deepEqual(scanBorderBudget(divider, new Map([['future/Panel.vue', 1]])), [])
  assert.match(scanBorderBudget(divider, new Map())[0], /draws 1 border line/)

  // A vanished line fails too, so an entry stays a record rather than a
  // ceiling: delete the line and the ledger in the same commit.
  assert.match(scanBorderBudget(divider, new Map([['future/Panel.vue', 2]]))[0], /says 2/)

  // So does a vanished file: its entry is lines the tree no longer draws.
  assert.deepEqual(
    scanBorderBudget(
      divider,
      new Map([
        ['future/Panel.vue', 1],
        ['future/Gone.vue', 1],
      ]),
    ),
    ['future/Gone.vue: LINE_BUDGET keeps an entry for a file the tree does not have; remove it'],
  )

  const literal = [styled('Panel', '.a { border: 1px solid #303030; }')]
  assert.ok(
    scanBorderBudget(literal, new Map([['future/Panel.vue', 1]])).some((violation) =>
      /names a rule token/.test(violation),
    ),
  )

  // A transparent border reserves layout space without drawing; it costs
  // nothing from the budget.
  const reserved = [styled('Panel', '.a { border: 1px solid transparent; }')]
  assert.deepEqual(scanBorderBudget(reserved, new Map()), [])
})

test('a meaning colour that fills an area is a recorded exception, exactly', () => {
  // The case that earned the ledger: a thrown switch painted the green of
  // finished work, which the tint rule could not see because nothing was mixed.
  const track = [styled('Switch', '.on .track { background: var(--color-success); }')]
  assert.match(scanMeaningFills(track, new Map())[0], /fills 1 area\(s\).*FILL_BUDGET/)
  assert.deepEqual(scanMeaningFills(track, new Map([['future/Switch.vue', 1]])), [])

  // Every member of the family counts, in either property spelling.
  for (const tone of SEMANTIC_TONES) {
    const dot = [styled('Dot', `.dot { background-color: var(--color-${tone}); }`)]
    assert.equal(scanMeaningFills(dot, new Map()).length, 1, tone)
  }

  // Exact in both directions: a fill that went away fails until its entry does.
  assert.match(scanMeaningFills(track, new Map([['future/Switch.vue', 2]]))[0], /says 2/)
  assert.deepEqual(
    scanMeaningFills(
      track,
      new Map([
        ['future/Switch.vue', 1],
        ['future/Gone.vue', 1],
      ]),
    ),
    ['future/Gone.vue: FILL_BUDGET keeps an entry for a file the tree does not have; remove it'],
  )

  // Not fills: a neutral ground, a tint (the tint rule's), a line, text, and a
  // comment that names the colour.
  const marks = [
    styled(
      'Marks',
      [
        '.a { background: var(--color-control-surface); }',
        '.b { background: color-mix(in srgb, var(--color-danger) 8%, transparent); }',
        '.c { border-inline-start: 3px solid var(--color-info); }',
        '.d { color: var(--color-warning); }',
        '/* .e { background: var(--color-success); } */',
      ].join('\n'),
    ),
  ]
  assert.deepEqual(scanMeaningFills(marks, new Map()), [])
})

test('a hairline drawn as a ground is counted as the line it is', () => {
  const seams = [
    styled('Facts', '.grid { gap: var(--space-hair); background: var(--color-rule); }'),
  ]
  assert.match(scanHiddenRules(seams)[0], /hairline at every seam/)

  // Nesting is what nearly took this rule out. The scanner was one regex over
  // flat rules, so a container holding a nested rule stopped matching at all and
  // the guard reported a clean pass. The seam is found wherever it sits, on
  // whichever side of a nested rule its two halves are written.
  for (const shape of [
    '.grid { gap: var(--space-hair); background: var(--color-rule); .cell { padding: 0; } }',
    '.grid { & > .cell { padding: 0; } gap: var(--space-hair); background: var(--color-rule); }',
    '.grid { display: grid; .row { gap: var(--space-hair); background: var(--color-rule); } }',
  ]) {
    assert.match(scanHiddenRules([styled('Facts', shape)])[0], /hairline at every seam/, shape)
  }

  // Either half alone is not a line. A rule token is also the neutral fill of a
  // 7px status dot, and a hairline gap on its own shows whatever is behind it.
  assert.deepEqual(scanHiddenRules([styled('Dot', '.dot { background: var(--color-rule); }')]), [])
  assert.deepEqual(scanHiddenRules([styled('Row', '.row { gap: var(--space-hair); }')]), [])
  // Air between blocks is the way through.
  assert.deepEqual(scanHiddenRules([styled('Facts', '.grid { gap: var(--space-1); }')]), [])
})

test('a literal control height is rejected inside the band and ignored outside it', () => {
  // Inside the band a number is a control that opted out of the scale.
  assert.match(
    scanControlSizes(control('min-height: 44px'), new Map())[0],
    /writes 1 literal control height/,
  )
  assert.match(
    scanControlSizes(control('height: 36px'), new Map())[0],
    /--size-control-height-compact/,
  )
  assert.deepEqual(
    scanControlSizes(control('min-block-size: 40px'), new Map([['future/Control.vue', 1]])),
    [],
  )

  // Outside it are dots, badges and glyphs below, panels and charts above.
  assert.deepEqual(scanControlSizes(control('height: 18px'), new Map()), [])
  assert.deepEqual(scanControlSizes(control('min-height: 220px'), new Map()), [])
  assert.deepEqual(scanControlSizes(control('min-height: 60px'), new Map()), [])

  // The tokens are the way through, including the pointer target for a control
  // with no label to widen it.
  for (const token of [
    '--size-control-height',
    '--size-control-height-compact',
    '--size-control-target',
  ]) {
    assert.deepEqual(scanControlSizes(control(`min-height: var(${token})`), new Map()), [])
  }

  // A component-local alias does not turn an off-scale control measurement
  // into a system token. Control and filter sizes are owned by tokens.css.
  assert.match(
    scanControlSizes(control('--size-skills-filter-height: 52px'), new Map())[0],
    /writes 1 literal control height/,
  )
  assert.deepEqual(
    scanControlSizes(
      [{ file: 'app/styles/tokens.css', source: ':root { --size-control-height: 40px; }' }],
      new Map(),
    ),
    [],
  )

  // Exact in both directions, like the line ledger: an entry is a record of
  // what the file writes, never a ceiling to grow into.
  assert.match(
    scanControlSizes(control('min-height: 44px'), new Map([['future/Control.vue', 2]]))[0],
    /the ledger says 2/,
  )
  assert.match(
    scanControlSizes(control('height: 18px'), new Map([['future/Gone.vue', 1]]))[0],
    /CONTROL_SIZE_BUDGET keeps an entry for a file the tree does not have/,
  )
})

test('the recurrence gate rejects self-justifying UI disclaimers and generic claims', () => {
  const violations = scanFixture(
    'i18n.ts',
    `export const messages = { en: { note: 'It does not run, install, or trust anything.', tail: 'Links records; AgentMemory itself is unchanged.' }, ru: { intro: 'Правдивый список сервисов.' } }`,
  )
  assert.equal(violations.length, 2)
  assert.ok(violations.some((message) => message.includes('state the useful behavior once')))
  assert.ok(violations.some((message) => message.includes('concrete product fact')))

  const russianTail = scanFixture(
    'i18n.ts',
    `export const messages = { note: 'Ссылка на блок плана; текст плана не копируем.' }`,
  )
  assert.equal(russianTail.length, 1)
  assert.match(russianTail[0], /state the useful behavior once/)
})

test('off-scale weights are rejected as hierarchy devices', () => {
  // Uppercase is the other device, refused by stylelint (styleRules.test.ts).
  const weight = scanFixture(
    'future/LaneHead.vue',
    scoped(
      '.head { font-weight: 650; } .sub { font: 620 var(--font-size-dense)/var(--line-height-flat) var(--font-family-interface); }',
    ),
  )
  assert.equal(weight.length, 2)
  assert.ok(weight.every((message) => /off the 400\/500\/600\/700 scale/.test(message)))

  // A variable-font registration is a range, not a stop on the scale.
  assert.deepEqual(
    scanFixture(
      'future/fonts.css',
      '@font-face { font-family: "Onest Variable"; font-weight: 100 900; }',
    ),
    [],
  )
})

test('a component names the semantic tier, never a palette primitive', () => {
  // The palette is two tiers, and it is only two while nothing outside it names
  // the lower one. A component pinned to `--color-gray-900` is pinned to a step
  // rather than to a meaning, and the next palette move goes around it.
  // Every token the fixture declares is also consumed, so the only finding left
  // for the tier rule to make is the one the test is about.
  const palette = [
    ':root {',
    '  --color-gray-900: #181818;',
    '  --font-size-dense: 13px;',
    '  --color-canvas: var(--color-gray-900);',
    '}',
  ].join('\n')

  const reached = scanFixtures({
    'app/styles/tokens.css': palette,
    'future/Panel.vue': scoped(
      '.a { background: var(--color-gray-900); color: var(--color-canvas); font-size: var(--font-size-dense); }',
    ),
  })
  assert.equal(reached.length, 1)
  assert.match(reached[0], /--color-gray-900 is a palette primitive/)

  // The size scales are primitives too, and are named directly on purpose:
  // the rule reads the declared value, not the name.
  assert.deepEqual(
    scanFixtures({
      'app/styles/tokens.css': palette,
      'future/Panel.vue': scoped(
        '.a { background: var(--color-canvas); font-size: var(--font-size-dense); }',
      ),
    }),
    [],
  )
})

test('layout asks its container, not the window', () => {
  const asked = scanFixture(
    'future/Panel.vue',
    scoped('@media (width <= 620px) { .a { display: grid; } }'),
  )
  assert.equal(asked.length, 1)
  assert.match(asked[0], /not the window/)

  assert.deepEqual(
    scanFixture(
      'future/Panel.vue',
      scoped('@container workspace (width <= 556px) { .a { display: grid; } }'),
    ),
    [],
  )
  // Motion preference is not a width, and the two elements that size themselves
  // cannot ask a container without asking themselves.
  assert.deepEqual(
    scanFixture('future/Panel.vue', scoped('@media (prefers-reduced-motion: reduce) {}')),
    [],
  )
  assert.deepEqual(
    scanFixture(
      'widgets/app-nav/components/AppNav.vue',
      scoped('@media (width <= 760px) { .app-nav-shell { width: 64px; } }'),
    ),
    [],
  )
  // And `shell.css` is no longer one of them: the rail asks about its own width in
  // its own file, and the shell's last width question was a 4px nudge of a
  // focus-revealed skip link.
  assert.deepEqual(
    scanFixture(
      'app/styles/shell.css',
      '@media (width <= 760px) { .app-nav-shell { width: 64px; } }',
    ),
    ['app/styles/shell.css: ask the container how much room there is, not the window'],
  )
})

test('the second rule to assemble a type style by hand is the one that fails', () => {
  const shorthand = scoped(
    '.a { font: 600 var(--font-size-dense)/var(--line-height-flat) var(--font-family-interface); }',
  )
  const longhands = scoped(
    '.b { font-size: var(--font-size-dense); font-weight: 600; line-height: var(--line-height-flat); }',
  )
  // Spelled two ways, so the rule is comparing the style rather than the text.
  const violations = scanFixtures({ 'future/A.vue': shorthand, 'future/B.vue': longhands })
  assert.equal(violations.length, 1)
  assert.match(violations[0], /future\/B\.vue/)
  assert.match(violations[0], /600 dense\/flat sans/)
  assert.match(violations[0], /--font-\* role/)
  // One rule may assemble whatever no other rule assembles.
  assert.deepEqual(scanFixtures({ 'future/A.vue': shorthand }), [])
  // And naming the role is the fix, however many rules name it.
  assert.deepEqual(
    scanFixtures({
      'future/A.vue': scoped('.a { font: var(--font-label); }'),
      'future/B.vue': scoped('.b { font: var(--font-label); }'),
    }),
    [],
  )
})

test('a rule that leaves the leading to inheritance has not assembled a style', () => {
  // Two of three slots is a different decision from three, and it is one no role
  // token can carry: the `font` shorthand always sets a leading. `.fact-count`
  // names a size and a weight on `CountBadge`'s own root and leaves the leading
  // to the badge, which sets it solid so a number is the height of its digits.
  const partial = scoped('.a { font-size: var(--font-size-emphasis); font-weight: 600; }')
  assert.deepEqual(
    scanFixtures({ 'future/A.vue': partial, 'future/B.vue': partial.replace('.a', '.b') }),
    [],
  )
})
