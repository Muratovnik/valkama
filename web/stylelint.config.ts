// The preset is JavaScript because stylelint 17 transpiled this file into a
// temporary `.mjs` beside itself, where an imported `.ts` failed with
// ERR_UNKNOWN_FILE_EXTENSION. Since 18 Node's own type stripping loads this file
// and writes nothing beside it; the ignores of `stylelint.config.ts.*.mjs` stay
// while a checkout's modules can still be stylelint 17.
import propertyGroups from './stylelint-order-preset.js'
import selectorList from './stylelint-selector-list.js'

/**
 * The values a declaration is allowed to carry.
 *
 * This file used to be `.stylelintrc.json`, which could hold rules but not the
 * reason for one. Every machine rule in this repository carries the defect it
 * answers — `scripts/check-ui-system.mjs` is written that way throughout — and
 * the regexes below are unreadable without it.
 *
 * The division of labour with that guard: stylelint owns what a single
 * declaration may say, the guard owns composition, primitive ownership and
 * invariants that span files. Neither repeats the other, so a violation has one
 * owner and one message.
 */

/**
 * A size is named from the ramp in `tokens.css`, never spelled out.
 *
 * The ramp lived in DESIGN.md as prose while 238 declarations wrote the number,
 * which is how one overlay title came to exist at 19, 20, 20 and 21px in four
 * files and how 0.8rem — a 12.8px step the ramp does not contain — survived in
 * the palette itself. A size that happens to land on the ramp is still a
 * literal and still rejected: the remedy is the token, not a luckier number.
 *
 * The prefix is the whole check, which is only sound because it names one
 * dimension. While the ramp was spelled `--text-*` it shared that prefix with
 * the foreground colours, so `font-size: var(--text-muted)` satisfied this rule.
 */
const RAMP_SIZE = /^var\(--font-size-[a-z-]+\)$/

/** Leading is a step too, chosen by what the text is rather than by its size. */
const RAMP_LEADING = /^var\(--line-height-[a-z-]+\)$/

/**
 * The `font` shorthand, which is how this app's typography is written.
 *
 * A rule on `font-size` alone would have covered a third of it: `font: 600
 * var(--font-size-interface)/var(--line-height-flat) var(--font-family-interface)` sets a size
 * without ever naming the property.
 *
 * Two forms pass. A type role — `font: var(--font-label)` — is the one to write:
 * `tokens.css` holds the ten styles this app writes in, and naming one is
 * how a rule stops assembling a size, a leading and a weight by hand. Assembling
 * one is still allowed, because a style written once is not duplication, and the
 * UI-system guard is what tells the two apart: it fails when a second rule
 * assembles a style that already exists.
 *
 * In the assembled form the optional prefix is the style and weight slots; the
 * leading is optional because a control that sets none inherits one; the family
 * is required because the shorthand resets it to the initial value when it is
 * left out, which is a silent way to lose the interface font. The weight slot
 * stays loose here on purpose — `check:ui-system` owns the three-stop weight
 * scale in both the shorthand and the longhand, including the variable-font
 * range in `@font-face` that is a registration rather than a stop. One
 * invariant, one owner.
 */
const TYPE_ROLE = /^var\(--font-(?!size-|family-)[a-z-]+\)$/

const RAMP_FONT =
  /^(?:(?:normal|italic|oblique|small-caps|\d{3})\s+)*var\(--font-size-[a-z-]+\)(?:\s*\/\s*var\(--line-height-[a-z-]+\))?\s+var\(--font-family-[a-z-]+\)$/

/**
 * A space is a step on the ladder, not a number someone liked.
 *
 * 509 literals were written against a grid that existed only as a sentence in
 * DESIGN.md, and 299 of them were off it: six sizes of "about eight pixels",
 * three of "about a dozen". They snapped to the ladder in one pass; this is
 * what stops the next one arriving.
 *
 * Four things that are not ladder steps stay legal. `0` and `auto` name no
 * distance at all. The gutter is what a module keeps from the panel edge, which
 * is a property of the panel rather than of the rhythm. And a computed value
 * carries its own arithmetic — `calc(-1 * var(--space-3))` is how a negative
 * margin is spelled here, so that the pair it belongs to moves when the step
 * does.
 */
const LADDER_STEP = String.raw`var\(--space-[a-z\d-]+\)`

/**
 * The three structural distances that are not steps in the rhythm.
 *
 * The page inset is the left edge every section starts on, the page gutter is
 * what a module keeps from the panel's right edge, and the column gutter is how
 * far apart two columns of one record stand. They are properties of a layout
 * rather than of the vertical rhythm, and each had drifted into several values
 * before it was named — 16px and 20px for the inset, four clamps for the
 * gutter, 24px and 12px for the columns of two tables that show the same kind
 * of thing.
 */
const GUTTER = String.raw`var\(--size-(?:page-inset|page-gutter|column-gutter)\)`
const COMPUTED = String.raw`(?:calc|clamp|min|max)\((?:[^()]|\([^()]*\))*\)`
const spacing = (extra = '') =>
  new RegExp(
    `^(?:${LADDER_STEP}|${GUTTER}|${COMPUTED}|0|auto${extra})(?:\\s+(?:${LADDER_STEP}|${GUTTER}|${COMPUTED}|0|auto${extra}))*$`,
  )
const SPACING = spacing()

/** Prose sets its own rhythm from its own size, so the markdown owner adds `em`. */

/**
 * A transition names its duration and its curve from the scale.
 *
 * Eleven of them had been written by hand at 0.12s, 0.14s, 0.18s and 120ms,
 * with three different easings, which is four speeds for what is one idea: a
 * control answering a click. The shorthand is what this app writes, so the
 * pattern reads the whole value rather than the longhand it rarely uses.
 *
 * `animation` is deliberately not here. A looping indicator's period is a
 * rhythm rather than a transition duration, and forcing the two together made
 * a spinner turn three times as fast the first time it was tried.
 */
/**
 * `0s` is not a duration someone chose; it is how the shell turns transitions off
 * for a reader who asked for less motion (`shell.css`). A transition of an instant
 * (`0.01ms`) gave every property of every element one, begun at the value being
 * left, so a control coming back from `visibility: hidden` refused the focus given
 * it in the same task. Nothing in the app waits for a `transitionend`.
 */
const MOTION = /^(?:var\(--duration-[a-z-]+\)|0s)$/
const TRANSITION =
  /^(?:none|(?:[\w-]+\s+var\(--duration-[a-z-]+\)\s+var\(--ease-[a-z-]+\))(?:\s*,\s*[\w-]+\s+var\(--duration-[a-z-]+\)\s+var\(--ease-[a-z-]+\))*)$/

/**
 * A bounded surface carries a corner; only the side glued to an edge is square.
 *
 * `999px` is a pill — round because the thing is short, not because someone
 * measured half its height — and a computed radius is how a corner drawn inside
 * another corner states its own derivation instead of landing on a number.
 */
const RADIUS_PART = String.raw`(?:var\(--radius-[a-z-]+\)|${COMPUTED}|0|50%|999px)`
const RADIUS = new RegExp(`^${RADIUS_PART}(?:\\s+${RADIUS_PART})*$`)

/**
 * The aliases of a visual identity this product left: `--ink-navy`, `--paper-blue` and the
 * `--ledger-*` family. They are not compatibility APIs, so neither a declaration nor a
 * reference may bring one back.
 */
const OBSOLETE_ALIAS =
  /--(?:ink-navy|paper-blue|chalk|graphite|coral|safety-orange|ledger-[\w-]*)\b/i

/**
 * Values a declaration may not carry, each with the reason it is refused.
 *
 * Each was a regular expression of the UI-system guard over the file's text until a value rule
 * read it from the declaration: one value, one property, which is this linter's job by the
 * division above. A value refused here in a script's string — `el.style.background = '…'` —
 * is ESLint's, in `eslint-ui-owners.js`, with the same reasons.
 */
const REFUSED_VALUES = [
  {
    // A card that took its kind's colour would argue with the state the card speaks for.
    property: /^background(?:-color|-image)?$/,
    value: /--color-kind-/,
    reason: "A kind's colour draws its glyph and its word, never a surface.",
  },
  {
    // A mask reads only how opaque each point of its image is, so a gradient there fades an
    // edge and adds no colour; anywhere else, `background` and the `mask` shorthand included,
    // and a custom property that would carry it to any declaration, it is refused.
    property: /^(?!(?:-webkit-)?mask-image$)/,
    value: /\b(?:linear|radial|conic)-gradient\(/i,
    reason:
      'Gradients are outside the Project Console visual contract; a mask image may fade an edge.',
  },
  {
    // Uppercase is texture, not hierarchy. Six lane names, five table headers and four kickers
    // set in caps turn every heading into a band the eye has to read past; weight and the text
    // tones carry the same rank quietly.
    property: /^text-transform$/,
    value: /\buppercase\b/i,
    reason: 'Hierarchy comes from weight and tone, not from uppercase.',
  },
  {
    property: /^(?:-webkit-)?filter$/,
    value: /\bblur\(/i,
    reason: 'Glass and glow effects are outside the Project Console visual contract.',
  },
  {
    property: /.*/,
    value: OBSOLETE_ALIAS,
    reason: 'Obsolete visual identity aliases are not compatibility APIs.',
  },
]

/** The reason a refused declaration is given: that of the first entry it breaks. */
const refusalOf = (property: string, value: string) =>
  REFUSED_VALUES.find((entry) => entry.property.test(property) && entry.value.test(value))
    ?.reason ?? `"${value}" is refused for ${property}.`

/** The entries as the rule takes them: a property pattern, and the values refused under it. */
const refusedValues = Object.fromEntries(
  REFUSED_VALUES.map(({ property, value }) => [`/${property.source}/`, [value]]),
)

/**
 * Properties no declaration may set. A blur behind a surface and a shadow under text are the
 * glass and glow the visual contract leaves out; an obsolete alias may not be declared again.
 */
const REFUSED_PROPERTIES = [
  { property: /^(?:-webkit-)?backdrop-filter$/, reason: REFUSED_VALUES[3].reason },
  { property: /^text-shadow$/, reason: REFUSED_VALUES[3].reason },
  { property: new RegExp(`^${OBSOLETE_ALIAS.source}`, 'i'), reason: REFUSED_VALUES[4].reason },
]

const refusedPropertyOf = (property: string) =>
  REFUSED_PROPERTIES.find((entry) => entry.property.test(property))?.reason ??
  `${property} is refused.`

export default {
  extends: ['stylelint-config-standard'],
  plugins: ['stylelint-order', 'stylelint-use-nesting', selectorList],
  overrides: [
    {
      files: ['**/*.vue'],
      customSyntax: 'postcss-html',
    },
    {
      // Element defaults, which is what a type selector is for. `base.css` is
      // where the document's own tags are given a starting appearance; naming a
      // class there would mean every `<p>` in the product had to opt in.
      files: ['src/app/styles/base.css'],
      rules: { 'selector-max-type': null },
    },
    {
      // A primitive telling its own two element forms apart. `VTextInput`
      // renders either an `<input class="control">` or a `<textarea class=
      // "control">`, and the tag is the real difference between them — a
      // textarea resizes and an input does not — so a class would only rename
      // a distinction the element already makes.
      files: ['src/shared/ui/VTextInput.vue'],
      rules: { 'selector-max-type': null },
    },
    {
      // A dependency's own SVG. Vue Flow draws the field's dot grid as a
      // `<pattern>` of `<circle>`s inside its background layer, and there is no
      // class to hand an element this product does not render. Every other
      // selector in that file names a class.
      files: ['src/widgets/work-item-graph/components/GraphField.vue'],
      rules: { 'selector-max-type': null },
    },
  ],
  ignoreFiles: ['dist/**', 'node_modules/**', 'test-results/**', 'playwright-report/**'],
  rules: {
    /*
     * A relationship between two rules is written as nesting, not repeated in a
     * selector. `.grant-actions .revoke[data-armed]` names its parent a second
     * time and puts the reader's eye on the wrong end of the selector; nested,
     * everything that styles one element is in one place.
     *
     * The rule is `stylelint-use-nesting` from csstools, and it is here rather
     * than as a local rule because it finds four shapes a hand-written check
     * would have missed: a compound refinement (`.note.padded`), a state
     * (`.link:focus`), an ancestor-qualified variant (`.bar.live &`), and a
     * selector list that shares one parent. It also fixes them, which is how 84
     * of them were converted in one pass.
     *
     * Nesting is safe for these stylesheets on two counts that were checked
     * before any of it was written. Vue's scoped transform stamps the innermost
     * compound selector either way, so the scope id lands where it did; and the
     * build sets `cssTarget: 'chrome150'`, so esbuild ships the nesting instead
     * of flattening it back.
     */
    'csstools/use-nesting': 'always',
    /*
     * The same idea one level down: a selector *list* must not repeat a compound
     * either. `.tone-info .state-dot, .tone-success .state-dot, …` said
     * `.state-dot` four times to make one statement about it, so the reader had
     * to diff four lines to find the one word that differed.
     *
     * This one is local because nothing published answers it. `use-nesting`
     * above compares two rules and never looks inside a list;
     * `stylelint-no-restricted-syntax` queries the AST by attribute and cannot
     * compare one comma member with another; stylelint ships no core rule about
     * the shape of a list. `stylelint-selector-list.js` carries the reasoning,
     * including why it stays silent when the members differ in specificity.
     */
    'valkama/selector-list-no-repeated-compound': true,
    'no-descending-specificity': null,
    'value-keyword-case': ['lower', { ignoreFunctions: ['v-bind'] }],
    'selector-pseudo-class-no-unknown': [
      true,
      { ignorePseudoClasses: ['deep', 'slotted', 'global'] },
    ],
    'selector-class-pattern': '^[a-z][a-z0-9]*([-_]{1,2}[a-z0-9]+)*$',
    /*
     * Focus is styled on `:focus-visible`, never on `:focus`. A press of the
     * pointer focuses even an element only the app means to focus — a heading, how
     * a question ended — and three rings on `:focus` stood around whatever a reader
     * clicked. `:focus-visible` holds after the keyboard and after a move the app
     * asks to show (`moveFocus`); a field matches it on a press as well, which is
     * what its edge wants. `:focus-within` stays allowed: it asks whether focus is
     * inside, not how it got there.
     */
    'selector-pseudo-class-disallowed-list': [
      ['focus'],
      { message: 'Style focus on :focus-visible; a press of the pointer must not draw it.' },
    ],
    'custom-property-pattern': '^[a-z][a-z0-9]*(-[a-z0-9]+)*$',
    'at-rule-no-unknown': [true, { ignoreAtRules: ['import', 'apply', 'theme'] }],
    'declaration-property-value-allowed-list': {
      // `inherit` is the one keyword that names no size at all: it takes
      // whatever the ramp already chose one level up.
      'font-size': [RAMP_SIZE, 'inherit'],
      'line-height': [RAMP_LEADING],
      'font': [TYPE_ROLE, RAMP_FONT, 'inherit'],
      // Every padding, margin and gap longhand, however it is spelled. The
      // positional family — top, left, inset — is deliberately absent: a sticky
      // offset is the height of the header above it and a badge nudge is half a
      // glyph, so putting either on a rhythm ladder would be a lie in a token.
      '/^(?:padding|margin)/': [SPACING],
      '/^(?:row-|column-)?gap$/': [SPACING],
      '/^border(?:-[a-z]+)*-radius$/': [RADIUS],
      'border-radius': [RADIUS],
      'transition': [TRANSITION],
      'transition-duration': [MOTION],
      'transition-timing-function': [/^var\(--ease-[a-z-]+\)$/],
    },
    'declaration-property-value-disallowed-list': [refusedValues, { message: refusalOf }],
    'property-disallowed-list': [
      REFUSED_PROPERTIES.map(({ property }) => property),
      { message: refusedPropertyOf },
    ],
    // A custom property declared twice in one block is a value someone edited
    // and a value someone forgot, and the tokens file is where that costs most.
    'declaration-block-no-duplicate-custom-properties': true,
    // One spelling for a URL, so a search for an asset finds every reference.
    'function-url-quotes': 'always',
    'shorthand-property-no-redundant-values': true,
    'block-no-empty': true,
    // Two decimals is past the point a browser rounds a pixel, so a third one
    // is the residue of a calculation someone pasted. `em` is exempt because
    // tracking is genuinely written at that scale: -0.015em is a typographic
    // value, not the tail of a division.
    'number-max-precision': [2, { ignoreUnits: ['em'] }],
    // Zero is zero in every unit, except in a custom property, where the unit is
    // what tells `calc()` the token is a length rather than a bare number.
    'length-zero-no-unit': [true, { ignore: ['custom-properties'] }],
    // `!important` is a declaration announcing that the cascade below it was
    // built wrong. Left on as an error so the fix is either the cascade or a
    // disable comment saying which third-party rule made it unavoidable.
    'declaration-no-important': true,
    // A value the property cannot take, reported as a warning because the check
    // does not know every function a browser has. `v-bind()` is Vue's compiler
    // handing the block a runtime value and is unknowable to any CSS parser —
    // the pattern anchors on the call so a typo like `v-binds(x)` is still read.
    'declaration-property-value-no-unknown': [
      true,
      { severity: 'warning', ignoreProperties: { '/.+/': '/^v-bind\\(/' } },
    ],

    // One order inside a block, so the answer to "where does this box sit and
    // how big is it" is always in the same place. `stylelint-order-preset.js`
    // carries the reasoning; custom properties lead because a block that
    // defines a token is defining it for everything under it.
    'order/order': ['custom-properties', 'declarations'],
    'order/properties-order': propertyGroups,

    // An element is styled for what it is, not for what tag it happens to be.
    // `.detail-head h2` breaks the day the heading becomes an h3 for the
    // outline, and it silently claims every future h2 someone puts in that box.
    // The exceptions below are listed in `overrides`, each with what it owes.
    'selector-max-type': 0,
  },
}
