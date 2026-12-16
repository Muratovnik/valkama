/**
 * What only a shared primitive may write, as `npm run lint` holds it (`eslint-ui-owners.js`):
 * every other file is refused, the owners are let through, and what only looks like the thing —
 * a comment, a word, a key — is not refused.
 */
import assert from 'node:assert/strict'

import { test } from 'vitest'

import { lintTrees } from './support/lintTree'
import type { Finding } from './support/lintTree'

/** What each ban says, as the rule list words it. */
const SAYS = {
  select: 'Product selections must use the shared custom control.',
  reka: 'Reka selection primitives belong to ChoiceSelect or CommandList.',
  selection: 'Selection semantics belong to shared choice or command controls.',
  pressed: 'A pressed-button group belongs to SegmentedControl.',
  tabs: 'Tabs and their panels belong to SegmentedControl and TabPanel.',
  field: 'A text field belongs to VTextInput.',
  icon: 'Generic interface icons must use VIcon.',
  overlay: 'OverlayHost behavior belongs to the approved surface frames.',
  dialog: 'Dialog semantics belong to OverlayHost and shared surface frames.',
  disclosure: 'A disclosure belongs to VDisclosure.',
  gradient: 'Gradients are outside the Project Console visual contract.',
  uppercase: 'Hierarchy comes from weight and tone, not from uppercase.',
  glass: 'Glass and glow effects are outside the Project Console visual contract.',
  kind: "A kind's colour draws its glyph and its word, never a surface.",
  alias: 'Obsolete visual identity aliases are not compatibility APIs.',
} as const

type Ban = keyof typeof SAYS | 'utility'

const UTILITY = /^'.+' class is not allowed\.$/u

/**
 * Which bans a finding speaks for, if any. `no-restricted-imports` puts what was imported
 * before the reason, so a reason may also end the message.
 */
function banOf({ message, rule }: Finding): Ban | null {
  if (rule === 'vue/no-restricted-class' && UTILITY.test(message)) return 'utility'
  const ban = (Object.keys(SAYS) as (keyof typeof SAYS)[]).find(
    (key) => message === SAYS[key] || message.endsWith(` ${SAYS[key]}`),
  )
  return ban ?? null
}

/** The bans each file of a tree is refused for, as `file: ban, ban`. */
function bansIn(found: Finding[]) {
  const byFile = new Map<string, Set<Ban>>()
  for (const finding of found) {
    const ban = banOf(finding)
    if (!ban) continue
    byFile.set(finding.file, (byFile.get(finding.file) ?? new Set()).add(ban))
  }
  return Object.fromEntries([...byFile].map(([file, bans]) => [file, [...bans].sort()]))
}

/** A component with `code` in its template and `script` in its script. */
const view = (template: string, script = '') =>
  `<script setup lang="ts">\n${script}\n</script>\n<template>${template}</template>\n`

/** Every refused file, and the bans it must be refused for: these and no others. */
const REFUSED: Record<string, [source: string, bans: Ban[]]> = {
  'widgets/future/nested/NewChoice.vue': [
    view('<select><option>One</option></select>'),
    ['select'],
  ],
  'widgets/future/nested/NewRekaChoice.vue': [
    view(
      '<SelectRoot><SelectTrigger /></SelectRoot>',
      "import { SelectRoot, SelectTrigger } from 'reka-ui'",
    ),
    ['reka'],
  ],
  'widgets/future/nested/NewAriaChoice.vue': [
    view(
      '<button type="button" role="combobox">Choose</button><div role="listbox"><button type="button" role="option">One</button></div>',
    ),
    ['selection'],
  ],
  'features/finder/NewCommand.vue': [
    view(
      '<ListboxRoot><ListboxFilter role="combobox" /></ListboxRoot>',
      "import { ListboxFilter, ListboxRoot } from 'reka-ui'",
    ),
    ['reka', 'selection'],
  ],
  'widgets/future/nested/NewIcon.vue': [view('<svg aria-hidden="true" />'), ['icon']],
  'widgets/future/NewModal.vue': [
    view('<OverlayHost role="dialog" />', "import OverlayHost from '@/shared/ui/OverlayHost.vue'"),
    ['dialog', 'overlay'],
  ],
  'widgets/future/NativeDialog.vue': [view('<dialog open>Hi</dialog>'), ['dialog']],
  'widgets/future/PressedSwitch.vue': [
    view('<button type="button" :aria-pressed="active">Board</button>', 'const active = true'),
    ['pressed'],
  ],
  'widgets/future/StaticPressed.vue': [
    view('<button type="button" aria-pressed="true">Board</button>'),
    ['pressed'],
  ],
  'widgets/future/RadioSwitch.vue': [
    view(
      '<button type="button" role="radio" :aria-checked="active">Board</button>',
      'const active = true',
    ),
    ['pressed'],
  ],
  'widgets/future/PressedBag.vue': [
    view(
      '<button type="button" v-bind="attrs">Board</button>',
      "const attrs = { 'aria-pressed': true }",
    ),
    ['pressed'],
  ],
  'widgets/future/TabList.vue': [
    view('<div role="tablist"><button type="button" role="tab">One</button></div>'),
    ['tabs'],
  ],
  'widgets/future/TabSection.vue': [
    view('<section role="tabpanel" aria-labelledby="one" />'),
    ['tabs'],
  ],
  'widgets/future/BoundTab.vue': [
    view('<button type="button" :role="kind">One</button>', "const kind = 'tab'"),
    ['tabs'],
  ],
  'widgets/future/InlineTab.vue': [
    view(`<button type="button" v-bind="{ role: 'tab' }">One</button>`),
    ['tabs'],
  ],
  'widgets/future/TabBag.vue': [
    view('<div v-bind="attrs" />', `const attrs = { 'role': "tablist", 'aria-label': 'Sections' }`),
    ['tabs'],
  ],
  'widgets/future/ChosenTab.vue': [
    view('<section :role="kind" />', 'const kind = String(Math.random()) ? `tabpanel` : `region`'),
    ['tabs'],
  ],
  // A composable is a module, and its object reaches a template through v-bind.
  'widgets/future/useSections.ts': [
    "export const tabAttrs = () => ({ role: 'tab', tabindex: -1 })\n",
    ['tabs'],
  ],
  'widgets/future/TextForm.vue': [
    view('<input v-model="q" type="text" />', "const q = ''"),
    ['field'],
  ],
  'widgets/future/NoteForm.vue': [
    view('<textarea v-model="note" rows="3" />', "const note = ''"),
    ['field'],
  ],
  'widgets/future/NumberForm.vue': [
    view('<input v-model="target" type="number" />', 'const target = 1'),
    ['field'],
  ],
  'widgets/future/BoundTypeForm.vue': [
    view(`<input :type="kind" />`, "const kind = 'text'"),
    ['field'],
  ],
  'pages/future/RawDisclosure.vue': [
    view('<details><summary>More</summary><p /></details>'),
    ['disclosure'],
  ],
  'widgets/future/UpperSummary.vue': [view('<div><SUMMARY>More</SUMMARY></div>'), ['disclosure']],
  'features/future/RekaDisclosure.vue': [
    view(
      '<CollapsibleRoot><CollapsibleTrigger /></CollapsibleRoot>',
      "import { CollapsibleRoot, CollapsibleTrigger } from 'reka-ui'",
    ),
    ['disclosure'],
  ],
  'widgets/future/Utility1.vue': [
    view('<div class="mt-4 flex items-center gap-2" />'),
    ['utility'],
  ],
  'widgets/future/Utility2.vue': [
    view('<p class="text-sm text-[var(--color-text-muted)]" />'),
    ['utility'],
  ],
  'widgets/future/Utility3.vue': [
    view('<span class="rounded-[var(--radius-control)] bg-[var(--color-surface)]" />'),
    ['utility'],
  ],
  'widgets/future/Utility4.vue': [
    view('<section class="grid min-w-0 grid-cols-2" />'),
    ['utility'],
  ],
  'widgets/future/BoundUtility.vue': [view(`<p :class="{ 'p-2': true }" />`), ['utility']],
  // A declaration in a script's string is refused as stylelint refuses it in a stylesheet.
  'widgets/future/strip.ts': [
    "export const paint = (el: HTMLElement) => {\n  el.style.background = 'url(https://example.com/a), linear-gradient(red, blue)'\n}\n",
    ['gradient'],
  ],
  'widgets/future/BoundGradient.vue': [
    view(`<p :style="{ background: 'radial-gradient(red, blue)' }" />`),
    ['gradient'],
  ],
  'widgets/future/caps.ts': ["export const caps = 'text-transform: uppercase'\n", ['uppercase']],
  'widgets/future/glass.ts': [
    'export const glass = `backdrop-filter: blur(4px)`\nexport const soft = "filter: blur(2px)"\n',
    ['glass'],
  ],
  'widgets/future/kind.ts': [
    "export const card = 'background: var(--color-kind-goal)'\n",
    ['kind'],
  ],
  'widgets/future/alias.ts': ["export const ink = 'var(--ink-navy)'\n", ['alias']],
}

/** Files that only look like a ban's subject, or that own it. Each is refused for nothing. */
const QUIET: Record<string, string> = {
  // A radio input is a form's own control, as a question's choices are.
  'widgets/future/Choice.vue': view(
    '<input v-model="on" type="checkbox" /><input v-model="role" type="radio" value="executor" /><input :value="q" type="search" /><input type="color" />',
    "const on = true\nconst role = 'x'\nconst q = ''",
  ),
  'widgets/future/Keys.vue': `<script setup lang="ts">
// A role: 'tab' here would be the shared row's; this file only walks keys.
const walk = (event: KeyboardEvent) => event.key === 'Tab'
</script>
<template><span class="count" @keydown="walk">1</span></template>
<style scoped>.count { font-variant-numeric: tabular-nums; }</style>
`,
  'widgets/future/keys.ts': "/* role: 'tablist' belongs elsewhere */ export const TAB = 'Tab'\n",
  'pages/future/Note.vue': view(
    '<!-- not a <details> here, nor <select> or <svg> --><p>{{ summary }}</p>',
    "const summary = 'More'",
  ),
  'shared/lib/future.ts': "export const html = '<details><select><svg>'\n",
  'widgets/future/Named.vue': view(
    '<div class="content-grid" /><div class="flow-strip readiness-panel" /><div class="analysis-command-bar" />',
  ),
  'widgets/future/Commented.vue': `<script setup lang="ts">
// el.style.background = 'linear-gradient(red, blue)'
/* const attrs = { 'aria-pressed': true, role: 'tab' } */
const ready = true // import { SelectRoot } from 'reka-ui'
</script>
<template><p>{{ ready }}</p><!-- <textarea /> <dialog /> --></template>
`,
  'shared/ui/LayerKey.vue': view('<button :aria-pressed="shown" />', 'const shown = true'),
  'shared/ui/ToggleChip.vue': view('<button :aria-pressed="pressed" />', 'const pressed = true'),
  'shared/ui/VIcon.vue': view('<svg />'),
  'shared/ui/SegmentedControl.vue': view(
    `<button type="button" role="radio" :aria-checked="on" /><div v-bind="{ role: 'tab' }" />`,
    'const on = true',
  ),
  'shared/ui/TabPanel.vue': view('<div :role="kind" />', "const kind = 'tabpanel'"),
  'shared/ui/VTextInput.vue': view('<input type="text" /><textarea />'),
  'shared/ui/DialogFrame.vue': view(
    '<OverlayHost />',
    "import OverlayHost from '@/shared/ui/OverlayHost.vue'",
  ),
  'shared/ui/ResizableInspector.vue': view(
    '<OverlayHost />',
    "import OverlayHost from '@/shared/ui/OverlayHost.vue'",
  ),
  'shared/ui/OverlayHost.vue': view('<section role="dialog" />'),
  'shared/ui/ChoiceSelect.vue': view(
    '<SelectRoot /><button type="button" role="combobox" /><div role="listbox" />',
    "import { SelectRoot } from 'reka-ui'",
  ),
  'shared/ui/CommandList.vue': view(
    '<ListboxRoot><ListboxFilter role="combobox" /></ListboxRoot>',
    "import { ListboxFilter, ListboxRoot } from 'reka-ui'",
  ),
  'shared/ui/VDisclosure.vue': view(
    '<CollapsibleRoot />',
    "import { CollapsibleRoot } from 'reka-ui'",
  ),
}

// Linted as the file loads, like the other source guards: the tests only read the findings.
const trees = await lintTrees({
  refused: Object.fromEntries(Object.entries(REFUSED).map(([file, [source]]) => [file, source])),
  quiet: QUIET,
})

test('every file that writes what a primitive owns is refused for exactly that', () => {
  const found = bansIn(trees.refused)
  const expected = Object.fromEntries(
    Object.entries(REFUSED).map(([file, [, bans]]) => [file, [...bans].sort()]),
  )
  assert.equal(Object.keys(expected).length, 36)
  assert.deepEqual(found, expected)
})

test('the owners, comments, words and keys that resemble a ban are refused for nothing', () => {
  // The control: the same rules refuse the refused tree, so an empty answer here is theirs.
  assert.ok(Object.keys(bansIn(trees.refused)).length > 0)
  assert.equal(Object.keys(QUIET).length, 19)
  assert.deepEqual(bansIn(trees.quiet), {})
})
