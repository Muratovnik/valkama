/**
 * What only one shared primitive may write, and the files that are that primitive.
 *
 * A native `<select>`, a text field, an icon drawn by hand, a dialog, a disclosure, a row of
 * tabs or of pressed buttons: each was written again by screens that could not agree on its
 * height, its radius or what "pressed" looks like, so each now belongs to one file in
 * `shared/ui`, and every other file uses that one. Each ban below names what it refuses, why,
 * and the files that own it; a file that owns a ban is let through by a configuration block of
 * its own, generated from the same table, so a primitive's exception is written once.
 *
 * The UI-system guard held these as regular expressions over a file's text. Here each is the
 * rule that reads the thing itself: an element or an attribute of the template, a string the
 * script holds, a name a module imports. The regular expressions also matched a tag spelled in
 * a script's string, such as `'<select>'`; nothing renders such a string here, since
 * `vue/no-v-html` keeps markup out of strings, so a template is where these things are written.
 *
 * It sits beside `eslint.config.ts` for the reason `eslint-restricted-syntax.js` does.
 */

// The chain's scope chart and branch map are drawings of data, not icons: the
// chart plots two lines from a series, and the map draws one segment per member
// along the lane it came from, which no icon set can draw. A window's step line draws its
// readings as steps beside a sloped line of steady pace, which boxes of HTML cannot draw. A ring
// of shares draws each part as a band of an annulus, a shape the pointer and the focus take
// whole, which boxes of HTML cannot draw either. A timeline's lane draws hundreds of stretches
// along one axis, cut where idle hours fold and drawn anew at each zoom, as bands of one drawing.
// The ring round a graph card being worked on
// is a stroke whose width keeps its fraction of a pixel under the field's zoom, where a
// border's is cut down to whole pixels before the zoom scales it. The brand mark is a filled
// drawing in two colours that no icon font or stroke set can carry, and it exists once so the
// tab, the tray and the shell show the same one.
const svgOwners = [
  'shared/ui/VIcon.vue',
  'shared/ui/BrandMark.vue',
  'shared/ui/DonutChart.vue',
  'shared/ui/StepLine.vue',
  'shared/ui/TimelineLane.vue',
  'widgets/work-item-inspector/components/ChainBranchMap.vue',
  'widgets/work-item-inspector/components/ChainScopeChart.vue',
  'widgets/work-item-graph/components/GraphNodeCard.vue',
]
const overlayOwners = [
  'shared/ui/DialogFrame.vue',
  'shared/ui/ResizableInspector.vue',
  'shared/ui/SidePanel.vue',
]
const dialogOwners = ['shared/ui/OverlayHost.vue']
/**
 * The file allowed to author a disclosure. Four screens used the browser's `<details>`, whose
 * triangle took the weight of the words around it and stood on a line of its own above a
 * summary laid out as a row, beside a product whose every other disclosure is a chevron.
 */
const disclosureOwners = ['shared/ui/VDisclosure.vue']
/**
 * Files allowed to author selection semantics. CommandList owns keyboard navigation of search
 * results; ChoiceSelect owns form values; MarkdownSuggestions owns the completions a text field
 * offers as it is typed in, whose keys stay with the field (`aria-activedescendant`) rather than
 * with a list. `VTextInput` names a one-line field that drives a list a combobox; `OptionGroups`
 * is the grouped multi-choice list such a field drives (the Work filter's menu).
 * `SearchCombobox` is a form value found by typing — one, or several as chips — which takes only
 * what its list holds, unless typed words may be added.
 */
const selectionOwners = [
  'shared/ui/ChoiceSelect.vue',
  'shared/ui/CommandList.vue',
  'shared/ui/MarkdownSuggestions.vue',
  'shared/ui/OptionGroups.vue',
  'shared/ui/SearchCombobox.vue',
  'shared/ui/VTextInput.vue',
]
/**
 * Files allowed to author `aria-pressed` or a `radio` role. `ToggleChip` is one toggle on its
 * own — a preset that is on or off beside others that are too — rather than one of a row of
 * exclusive choices, which stays the segmented control's: a radio group, each segment a `radio`.
 * `LayerKey` is a legend's key of a layer a chart draws beside its data, turned off and on on its
 * own as a line of the legend, not a chip standing in it. A native radio input is a form's own
 * control and is not counted.
 */
const segmentedOwners = [
  'shared/ui/LayerKey.vue',
  'shared/ui/SegmentedControl.vue',
  'shared/ui/ToggleChip.vue',
]
/**
 * Files allowed to author a tab role. A row that switches panels is the same segmented row with
 * tab semantics, and its panel has to name the tab that shows it: two halves of one contract, so
 * a screen that wrote either half for itself would let the two disagree.
 */
const tabOwners = ['shared/ui/SegmentedControl.vue', 'shared/ui/TabPanel.vue']
/**
 * Files allowed to author a text control.
 *
 * Checkboxes, radios and the search box are excluded: the first two are a different control
 * with no styling of their own to diverge, and a search box is an icon-leading control named by
 * its placeholder rather than a field in a form. What did diverge was the text field — six
 * screens wrote their own, and no two agreed on the fill, the hairline or the radius, which was
 * 4px in three of them while the token said 8px. `ChoiceSelect` keeps its own because a
 * combobox's text box is part of the selection widget rather than a field in a form.
 */
const textFieldOwners = [
  'shared/ui/VTextInput.vue',
  'shared/ui/ChoiceSelect.vue',
  'shared/ui/CommandList.vue',
]

/** An element of the template, in any case: Vue renders `<SELECT>` as a select too. */
const element = (names) => `VElement[rawName=/^(?:${names})$/i]`

/** A quoted value of a script or a template expression, whole. */
const quoted = (pattern) => [
  `Literal[value=${pattern}]`,
  `TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=${pattern}]`,
]

const TABS = '/^tab(?:list|panel)?$/'

/**
 * A declaration written in a script's string or a template's binding, such as
 * `el.style.background = '…'`, refused for the reason stylelint refuses it in a stylesheet
 * (`REFUSED_VALUES` in `stylelint.config.ts`), in a component and a module alike.
 */
const inStrings = (message, pattern) => {
  const selectors = [`Literal[value=${pattern}]`, `TemplateElement[value.cooked=${pattern}]`]
  return { message, modules: true, script: selectors, template: selectors }
}

const declarationsInStrings = [
  inStrings(
    "A kind's colour draws its glyph and its word, never a surface.",
    '/background(?:-color|-image)?\\s*:[^;{}]*--color-kind-/',
  ),
  inStrings(
    'Gradients are outside the Project Console visual contract.',
    '/(?:linear|radial|conic)-gradient\\s*\\(/i',
  ),
  inStrings(
    'Hierarchy comes from weight and tone, not from uppercase.',
    '/text-transform\\s*:\\s*uppercase/i',
  ),
  inStrings(
    'Glass and glow effects are outside the Project Console visual contract.',
    '/\\b(?:backdrop-filter|text-shadow)\\s*:|filter\\s*:\\s*blur\\s*\\(/i',
  ),
  inStrings(
    'Obsolete visual identity aliases are not compatibility APIs.',
    '/--(?:ink-navy|paper-blue|chalk|graphite|coral|safety-orange|ledger-[\\w-]*)\\b/i',
  ),
]

/**
 * Every ban: the rule that carries it, its entries, the files that own it, and whether a module
 * (`.ts`) is held to it as well as a component. `script` is `no-restricted-syntax` over a script,
 * `template` its template-aware copy, `imports` a pattern of `no-restricted-imports`, `attributes`
 * and `bindings` `vue/no-restricted-static-attribute` and `vue/no-restricted-v-bind`.
 */
const BANS = [
  {
    message: 'Product selections must use the shared custom control.',
    template: [element('select')],
  },
  {
    message: 'Reka selection primitives belong to ChoiceSelect or CommandList.',
    owners: selectionOwners,
    imports: [
      {
        group: ['reka-ui'],
        importNamePattern:
          '^(?:Select|Combobox|Listbox)(?:Root|Trigger|Content|Item|Portal|Viewport|Value|Input|Filter)$',
      },
    ],
  },
  {
    message: 'Selection semantics belong to shared choice or command controls.',
    owners: selectionOwners,
    attributes: [{ key: 'role', value: '/^(?:combobox|listbox|option)$/i' }],
  },
  {
    // A row of mutually exclusive buttons is a segmented control. Four screens grew their own
    // before one existed, and no two agreed on height, radius or what "pressed" looks like.
    message: 'A pressed-button group belongs to SegmentedControl.',
    owners: segmentedOwners,
    attributes: [{ key: 'aria-pressed' }, { key: 'role', value: '/^radio$/i' }],
    bindings: [{ argument: 'aria-pressed' }],
    // An attribute bag in the script or in a bound object hands the template the same state.
    script: ['Literal[value=/\\baria-pressed\\b/]'],
    template: ['Literal[value=/\\baria-pressed\\b/]'],
  },
  {
    // A role handed over as data rather than written on the element counts: `v-bind="{ role:
    // 'tab' }"`, an attribute bag in a script or a composable, a variable a `:role` reads. Any
    // quoted `tab`, `tablist` or `tabpanel` counts, in the lower case a role is written in, so
    // the `Tab` key and `tabular-nums` do not. What no rule can see is a role assembled while the
    // page runs, which the browser suite's role and axe checks meet.
    message: 'Tabs and their panels belong to SegmentedControl and TabPanel.',
    owners: tabOwners,
    modules: true,
    attributes: [{ key: 'role', value: '/\\btab(?:list|panel)?\\b/i' }],
    script: quoted(TABS),
    template: quoted(TABS),
  },
  {
    message: 'A text field belongs to VTextInput.',
    owners: textFieldOwners,
    template: [
      element('textarea'),
      `${element('input')}:not(:has(VAttribute[directive=false][key.name='type'][value.value=/^(?:checkbox|color|radio|search)$/i]))`,
    ],
  },
  {
    message: 'Generic interface icons must use VIcon.',
    owners: svgOwners,
    template: [element('svg')],
  },
  {
    message: 'OverlayHost behavior belongs to the approved surface frames.',
    owners: overlayOwners,
    template: [element('OverlayHost|overlay-host')],
    imports: [{ regex: 'OverlayHost(?:\\.vue)?$' }],
  },
  {
    message: 'Dialog semantics belong to OverlayHost and shared surface frames.',
    owners: dialogOwners,
    template: [element('dialog')],
    attributes: [{ key: 'role', value: '/^dialog$/i' }],
  },
  {
    message: 'A disclosure belongs to VDisclosure.',
    owners: disclosureOwners,
    template: [element('details|summary')],
    imports: [{ group: ['reka-ui'], importNamePattern: '^Collapsible(?:Root|Trigger|Content)$' }],
  },
  ...declarationsInStrings,
]

/**
 * Classes of a utility framework, which is not the styling system here: tokens and named
 * classes are. A size or a spacing step after a prefix (`mt-4`, `text-sm`, `bg-[…]`) is one,
 * and so is a flex or grid layout word that names an axis (`items-center`, `grid-cols-2`).
 */
const utilityClasses = [
  '/\\b(?:gap|p[xytblr]?|m[xytblr]?|w|h|min-w|min-h|max-w|size|text|bg|border|rounded|ring|opacity|z|inset|top|left|right|bottom|space-[xy]|leading|tracking)-(?:\\[|\\d|(?:xs|sm|base|lg|xl|full|px|auto)\\b)/',
  '/^(?:items|justify)-/',
  '/^(?:grid-cols|flex-col)\\b/',
]

/** The bans a file is held to: those it does not own, of its kind. */
const bansFor = (file, module) =>
  BANS.filter((ban) => !(ban.owners ?? []).includes(file) && (!module || ban.modules))

/** The rule entries of a list of bans, beside the entries every file of its kind already has. */
function rulesOf(bans, base) {
  const entries = (part) =>
    bans.flatMap((ban) => (ban[part] ?? []).map((entry) => withMessage(entry, ban)))
  const imports = entries('imports')
  // Severity alone inherits the previous block's options. Owners with no bans need the rule off.
  const bindings = entries('bindings')
  return {
    'no-restricted-syntax': ['error', ...base.script, ...entries('script')],
    'vue/no-restricted-syntax': ['error', ...base.template, ...entries('template')],
    'vue/no-restricted-static-attribute': ['error', ...entries('attributes')],
    'vue/no-restricted-v-bind': bindings.length ? ['error', ...bindings] : 'off',
    'no-restricted-imports': imports.length ? ['error', { patterns: imports }] : 'off',
  }
}

/** A selector becomes `{ selector, message }`; any other entry takes the ban's message. */
const withMessage = (entry, ban) =>
  typeof entry === 'string'
    ? { selector: entry, message: ban.message }
    : { ...entry, message: ban.message }

/**
 * The configuration blocks for the files under `src`: every component and every module held to
 * the bans of its kind, then each owner let through what it owns. `base` holds the entries of
 * `no-restricted-syntax` and its template copy that every file of `src` has besides these.
 */
export function ownerBlocks(base) {
  const owners = [...new Set(BANS.flatMap((ban) => ban.owners ?? []))]
  return [
    { files: ['src/**/*.ts'], rules: rulesOf(bansFor('', true), base) },
    {
      files: ['src/**/*.vue'],
      rules: {
        ...rulesOf(bansFor('', false), base),
        'vue/no-restricted-class': ['error', ...utilityClasses],
      },
    },
    ...owners.map((file) => ({
      files: [`src/${file}`],
      rules: rulesOf(bansFor(file, file.endsWith('.ts')), base),
    })),
  ]
}
