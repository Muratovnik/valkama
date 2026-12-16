/**
 * The Feature-Sliced import rules, as `npm run lint` holds them (`eslint-layers.js`): a file
 * imports only from a layer below its own, never a sibling slice, through the `@/` alias, and no
 * runtime import closes a cycle.
 */
import assert from 'node:assert/strict'

import { test } from 'vitest'

import { lintTrees } from './support/lintTree'
import type { Finding } from './support/lintTree'

const UPWARD = 'import-x/no-restricted-paths'
const CYCLE = 'layers/runtime-cycle'
const SYNTAX = 'no-restricted-syntax'

/** A component whose script is `code`. */
const component = (code: string) => `<script setup lang="ts">\n${code}\n</script>\n`

/** A module that a fixture imports, so the resolver finds a file there. */
const exported = 'export const x = 1\nexport type X = number\nexport default x\n'

/** The import rules' findings in a tree, as `file rule`. */
const layerFindings = (found: Finding[]) =>
  found
    .filter(({ rule }) => rule === UPWARD || rule === CYCLE || rule === SYNTAX)
    .map(({ file, message, rule }) => `${file} ${rule} ${message}`)

/** Two `shared` modules: `a.ts` as given, and `b.ts` re-exporting `a` back to it. */
const cycle = (source: string) => ({
  'shared/lib/a.ts': `${source}\nexport const a = 1\n`,
  'shared/lib/b.ts': "export type B = number\nexport { a } from '@/shared/lib/a.ts'\n",
})

// Linted as the file loads, like the other source guards: the tests only read the findings.
const trees = await lintTrees({
  sharedToEntities: {
    'shared/ui/Thing.vue': component("import x from '@/entities/session/sessionDerivations.ts'"),
    'entities/session/sessionDerivations.ts': exported,
  },
  sharedToApp: {
    'shared/lib/thing.ts': "import x from '@/app/App.vue'\nexport default x\n",
    'app/App.vue': '<template><p /></template>\n',
  },
  entitiesToWidgets: {
    'entities/improvement/components/ImprovementStatusBadge.vue': component(
      "import x from '@/widgets/work-item-views/components/WorkItemColumn.vue'",
    ),
    'widgets/work-item-views/components/WorkItemColumn.vue': '<template><p /></template>\n',
  },
  widgetsToPages: {
    'widgets/app-nav/components/AppNav.vue': component(
      "import x from '@/pages/skills/components/SkillsView.vue'",
    ),
    'pages/skills/components/SkillsView.vue': '<template><p /></template>\n',
  },
  lazyUpward: {
    'shared/ui/lazyThing.ts':
      "export const view = () => import('@/pages/settings/SettingsView.vue')\n",
    'pages/settings/SettingsView.vue': '<template><p /></template>\n',
  },
  sideEffect: { 'shared/lib/a.ts': "import '@/pages/a.ts'\n", 'pages/a.ts': exported },
  relativeReExport: {
    'shared/lib/a.ts': "export { x } from '../../pages/a.ts'\n",
    'pages/a.ts': exported,
  },
  typeImportUpward: {
    'shared/lib/a.ts': "export type X = import('@/pages/a.ts').X\n",
    'pages/a.ts': exported,
  },
  templatePath: {
    'shared/lib/a.ts': 'export const lazy = () => import( /* chunk */ `@/pages/a.ts` )\n',
    'pages/a.ts': exported,
  },
  twoScripts: {
    'shared/ui/A.vue':
      '<script lang="ts">import "@/pages/a.ts"</script><script setup lang="ts">const x = 1</script>\n',
    'pages/a.ts': exported,
  },
  relativeInSetup: {
    'shared/ui/A.vue':
      '<template><p>hello</p></template><script setup lang="ts">import "../../pages/a.ts"</script>\n',
    'pages/a.ts': exported,
  },
  quotedOnly: {
    'shared/lib/a.ts': `export const note = "from '@/pages/a.ts'"\n// import '@/pages/a.ts'\n`,
    'shared/ui/A.vue': `<template><p>from '@/pages/a.ts'</p><!-- import '@/pages/a.ts' --></template>\n`,
    'shared/ui/B.vue': component(
      "// import Page from '@/pages/a.ts'\n/* import '@/pages/a.ts' */\nconst ready = true /* from '@/pages/a.ts' */\nconsole.log(ready)",
    ),
    'pages/a.ts': exported,
  },
  siblingWidget: {
    'widgets/work-item-inspector/components/WorkItemInspector.vue': component(
      "import x from '@/widgets/work-item-views/components/WorkItemColumn.vue'",
    ),
    'widgets/work-item-views/components/WorkItemColumn.vue': '<template><p /></template>\n',
  },
  siblingPage: {
    'pages/planning/PlanningWorkspace.vue': component(
      "import x from '@/pages/skills/components/SkillsView.vue'",
    ),
    'pages/skills/components/SkillsView.vue': '<template><p /></template>\n',
  },
  siblingEntity: {
    'entities/analytics/api/analyticsApi.ts':
      "import x from '@/entities/session/sessionDerivations.ts'\nexport default x\n",
    'entities/session/sessionDerivations.ts': exported,
  },
  allowed: {
    'shared/ui/Thing.vue': component("import x from '@/shared/lib/uiSystem'\nconsole.log(x)"),
    'shared/lib/uiSystem.ts': exported,
    'pages/planning/PlanningWorkspace.vue': component(
      "import x from '@/shared/api/platformRoute.ts'\nconsole.log(x)",
    ),
    'shared/api/platformRoute.ts': exported,
    'widgets/work-item-views/components/WorkItemColumn.vue': component(
      "import x from '@/entities/session/sessionDerivations.ts'\nconsole.log(x)",
    ),
    'entities/session/sessionDerivations.ts': exported,
    'app/App.vue': component("import x from '@/pages/sessions/SessionsView.vue'\nconsole.log(x)"),
    'pages/sessions/SessionsView.vue': '<template><p /></template>\n',
    // shared has segments, not slices, so two of them may refer to each other.
    'shared/lib/notifications.ts':
      "import x from '@/shared/api/platformApi.ts'\nexport default x\n",
    'shared/api/platformApi.ts': exported,
    // One slice's own files are one unit however deeply they are segmented.
    'widgets/work-item-graph/components/GraphView.vue': component(
      "import x from '@/widgets/work-item-graph/utils/graphLayout.ts'\nconsole.log(x)",
    ),
    'widgets/work-item-graph/utils/graphLayout.ts': exported,
  },
  relativeOverlay: {
    'shared/ui/DialogFrame.vue':
      '<script setup lang="ts">import OverlayHost from "./OverlayHost.vue"</script><template><OverlayHost /></template>\n',
    'shared/ui/OverlayHost.vue': '<template><p /></template>\n',
  },
  cycleSideEffect: cycle("import '@/shared/lib/b.ts'"),
  cycleRelative: cycle("import './b'"),
  cycleStar: cycle("export * from '@/shared/lib/b.ts'"),
  cycleTypeImport: cycle("import type { B } from '@/shared/lib/b.ts'\nexport type A = B"),
  cycleWorker: cycle("import '@/shared/lib/b.ts?worker'"),
  cycleTypeExport: cycle("export type { B } from '@/shared/lib/b.ts'"),
  cycleTypes: cycle("export type * from '@/shared/lib/b.ts'"),
  cycleThree: {
    'shared/lib/a.ts': "import x from '@/shared/lib/b.ts'\nexport default x\n",
    'shared/lib/b.ts': "import x from '@/shared/lib/c.ts'\nexport default x\n",
    'shared/lib/c.ts': "import x from '@/shared/lib/a.ts'\nexport default x\n",
  },
  cycleExtensionless: {
    'shared/lib/left.ts': "import x from '@/shared/lib/right'\nexport default x\n",
    'shared/lib/right.ts': "import x from '@/shared/lib/left'\nexport default x\n",
  },
  cycleIndex: {
    'shared/types/index.ts': "import x from '@/shared/api/platformApi.ts'\nexport default x\n",
    'shared/api/platformApi.ts': "import x from '@/shared/types'\nexport default x\n",
  },
  cycleThroughComponent: {
    // Type syntax, which only the TypeScript parser reads.
    'shared/ui/Panel.vue': component(
      "import { b } from '@/shared/ui/panelParts.ts'\nconst shown: unknown = b\nconsole.log(shown)",
    ),
    'shared/ui/panelParts.ts':
      "import Panel from '@/shared/ui/Panel.vue'\nexport const b = Panel\n",
  },
  typeOnlyPair: {
    'shared/api/left.ts': "import type { B } from '@/shared/api/right.ts'\nexport type A = B | 1\n",
    'shared/api/right.ts': "import type { A } from '@/shared/api/left.ts'\nexport type B = A | 2\n",
  },
  mixedPair: {
    'shared/api/left.ts':
      "import { validate, type A } from '@/shared/api/right.ts'\nexport const check = validate\nexport type B = A\n",
    'shared/api/right.ts':
      "import { check, type B } from '@/shared/api/left.ts'\nexport const validate = check\nexport type A = B\n",
  },
  lazyPair: {
    'shared/lib/a.ts': "export const a = () => import('@/shared/lib/b.ts')\n",
    'shared/lib/b.ts': "import { a } from '@/shared/lib/a.ts'\nexport const b = a\n",
  },
  commentedPair: {
    'shared/lib/a.ts': "// import { b } from '@/shared/lib/b.ts'\nexport const a = 1\n",
    'shared/lib/b.ts': "import { a } from '@/shared/lib/a.ts'\nexport const b = a\n",
  },
  diamond: {
    'shared/ui/Panel.vue': component("import x from '@/shared/lib/format.ts'\nconsole.log(x)"),
    'shared/ui/Row.vue': component("import x from '@/shared/lib/format.ts'\nconsole.log(x)"),
    'shared/lib/format.ts': 'export default String\n',
  },
})

/** The one finding of `rule` a tree must have, matching `expected`, in `file`. */
function refused(name: keyof typeof trees, file: string, rule: string, expected: RegExp) {
  const found = trees[name].filter((finding) => finding.rule === rule)
  assert.equal(found.length, 1, `${name}: ${JSON.stringify(layerFindings(trees[name]))}`)
  assert.equal(found[0].file, file, name)
  assert.match(found[0].message, expected, name)
}

test('a layer may not import one above it, statically or lazily', () => {
  refused('sharedToEntities', 'shared/ui/Thing.vue', UPWARD, /shared\/ must not import entities\//u)
  refused('sharedToApp', 'shared/lib/thing.ts', UPWARD, /shared\/ must not import app\//u)
  refused(
    'entitiesToWidgets',
    'entities/improvement/components/ImprovementStatusBadge.vue',
    UPWARD,
    /entities\/ must not import widgets\//u,
  )
  refused(
    'widgetsToPages',
    'widgets/app-nav/components/AppNav.vue',
    UPWARD,
    /widgets\/ must not import pages\//u,
  )
  refused('lazyUpward', 'shared/ui/lazyThing.ts', UPWARD, /shared\/ must not import pages\//u)
})

test('a side effect, a re-export and a second script block obey the same direction', () => {
  for (const name of ['sideEffect', 'relativeReExport', 'twoScripts', 'relativeInSetup'] as const)
    assert.ok(
      trees[name].some(
        ({ message, rule }) => rule === UPWARD && /shared\/ must not import pages\//u.test(message),
      ),
      `${name}: ${JSON.stringify(layerFindings(trees[name]))}`,
    )
})

test('a path the layer rules cannot read is refused for being written so', () => {
  // A type named through import('…') and a lazy import given a template literal pass the
  // resolver unseen, so the tree writes neither and the syntax rule refuses both.
  refused('typeImportUpward', 'shared/lib/a.ts', SYNTAX, /Name a type with `import type`/u)
  refused('templatePath', 'shared/lib/a.ts', SYNTAX, /plain string/u)
})

test('a quoted or commented path is no import', () => {
  assert.deepEqual(layerFindings(trees.quotedOnly), [])
})

test('a slice may not import a sibling slice of its own layer', () => {
  refused(
    'siblingWidget',
    'widgets/work-item-inspector/components/WorkItemInspector.vue',
    UPWARD,
    /widgets slice work-item-inspector must not import a sibling slice/u,
  )
  refused(
    'siblingPage',
    'pages/planning/PlanningWorkspace.vue',
    UPWARD,
    /pages slice planning must not import a sibling slice/u,
  )
  refused(
    'siblingEntity',
    'entities/analytics/api/analyticsApi.ts',
    UPWARD,
    /entities slice analytics must not import a sibling slice/u,
  )
})

test('the allowed directions stay allowed', () => {
  assert.deepEqual(layerFindings(trees.allowed), [])
})

test('a cross-file import names the alias, even an overlay owner importing its host', () => {
  refused(
    'relativeOverlay',
    'shared/ui/DialogFrame.vue',
    SYNTAX,
    /Use @\/ for a cross-file import/u,
  )
  refused('relativeReExport', 'shared/lib/a.ts', SYNTAX, /Use @\/ for a cross-file import/u)
})

const cycleFiles = (found: Finding[]) =>
  found
    .filter(({ rule }) => rule === CYCLE)
    .map(({ file }) => file)
    .sort()

test('static side effects, re-exports and value imports close a cycle', () => {
  for (const name of [
    'cycleSideEffect',
    'cycleRelative',
    'cycleStar',
    'cycleThree',
    'cycleWorker',
    'cycleExtensionless',
    'cycleIndex',
    'cycleThroughComponent',
    'mixedPair',
  ] as const)
    assert.ok(
      trees[name].some(({ rule }) => rule === CYCLE),
      `${name}: ${JSON.stringify(layerFindings(trees[name]))}`,
    )
  // Every file of a cycle hears of it, whichever it is entered from: a module that imports a
  // component reads the component's TypeScript script as well as the component itself does.
  assert.deepEqual(cycleFiles(trees.cycleThree), [
    'shared/lib/a.ts',
    'shared/lib/b.ts',
    'shared/lib/c.ts',
  ])
  assert.deepEqual(cycleFiles(trees.cycleThroughComponent), [
    'shared/ui/Panel.vue',
    'shared/ui/panelParts.ts',
  ])
})

test('erased, lazy and commented edges close no cycle, and a diamond is none', () => {
  // Two contract modules naming each other's types compile to no edge at all, which is why the
  // shared/api pair does this on purpose; a lazy import cannot close a static initialization
  // cycle.
  for (const name of [
    'cycleTypeImport',
    'cycleTypeExport',
    'cycleTypes',
    'typeOnlyPair',
    'lazyPair',
    'commentedPair',
    'diamond',
  ] as const)
    assert.deepEqual(
      trees[name].filter(({ rule }) => rule === CYCLE),
      [],
      name,
    )
})
