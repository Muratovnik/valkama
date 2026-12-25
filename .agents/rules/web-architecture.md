# The web app: layers, slices, one style system, and components as black boxes

Routed from `AGENTS.md`. Read this before changing anything under `web/src`.

The web app in `web/src` is laid out in Feature-Sliced Design layers, from
the top down:

    app/       what exists once: entry point, root component, router, the
               shell's own composables, and the global stylesheet
    pages/     one slice per platform module, each holding that module's screen
    widgets/   composite blocks a page arranges: nav, drawers, the board and graph
    features/  one thing the operator does: compose a card, write a summary,
               launch an attempt, open its client session
    entities/  what the product is about: work items, session identity and
               references to project knowledge
    shared/    segments with no business context: api, ui, lib, i18n, types,
               stores

Two rules, and `npm run lint` fails either (`web/eslint-layers.js`). A file
imports only from a layer strictly below its own, so any layer can be lifted off
the top without touching what is under it. A slice never imports a sibling slice of its own
layer, because two slices that import each other are one slice filed under two
names. Cross-file imports use the `@/` alias, never relative chains.

The same file rejects a runtime import cycle. Downward-only imports make a
cycle across layers impossible, so what is left is a cycle inside one layer, and
`shared/` is where it happens. Type-only edges do not count: `import type` is
erased, so the contract modules in `shared/api` may name each other's types, and
two of them do.

Which element, role or import only a shared primitive may write is
`npm run lint`'s too: `web/eslint-ui-owners.js` holds each ban with its owners
and its reason, and `web/stylelint.config.ts` the values a declaration may not
carry. `npm run check:ui-system` holds the rules no linter can say — a ledger,
a register of exceptions, an invariant across files. Each family lives in a
file of its own under `web/scripts/ui-system/`, which
`web/scripts/check-ui-system.mjs` lists, and a family that allows something
only in named files — an `@media` query on the window's width, a native
`title` — keeps that list, with each reason, in its own file.
Read the family's file before writing what it covers, rather than learning its
rule from a refusal. Those lists describe the product tree alone (`scanUiTree`):
a test's fixture tree owes none, so the guard refuses a fixture that breaks a
rule even where a product file of the same name is allowed.

Inside a slice the segments are `components/`, `composables/` and `utils/`. A
slice whose content is all one kind keeps its files directly: a segment folder
holding the slice's only files repeats the slice name and says nothing else.

Styling is one system — semantic tokens plus named classes, with `tokens.css`,
`base.css` and `shell.css` behind `app/styles/index.css`; there is no utility
framework, and `npm run lint` rejects one reappearing.

A component is a black box, and two checks make that a fact rather than a habit.
`eslint-plugin-vue-scoped-css` refuses a scoped selector no template in the same
file can produce, so a class in a style block has to be a class that file writes;
`scanScopeEscapes` in the UI-system guard holds `:deep()` and `:global()` to a
list of files with a reason each. A class written on a floating Reka part such as
`DropdownMenuContent` lands inside Reka's wrapper without the scope, so
`scanFloatingPartScopes` refuses a scoped rule for it. What a host needs is
almost always the channel Vue already has: a class written on a child component tag lands on that child's
root together with the host's scope id, so `<VIcon class="note-icon" />` styles
the same element `svg` used to reach and survives the icon becoming something
other than an `svg`. Deeper than a root there are two more — the child placing
its own slot with `:slotted()`, and a custom property the host declares and the
child reads with a fallback, which is what `--color-count-badge-ring` and
`--size-text-area-max-height` are.

The failure this prevents is silent. `.registry-row > .semantic-state` once named
two other components' classes to move one element: rename either and the rule
matches nothing, reports nothing, and the layout quietly loses a rule, because
scoped CSS has no idea which file a class came from. `.button` and a bare `svg`
were the same bet on `VButton`'s root tag and Lucide's element. `:slotted()` needs
no permission and is not an escape — it is a component placing content handed to
its own slot — but a component that uses it carries a test that the stamp
arrives, because a `:slotted` rule whose attribute never lands also fails without
saying so.

Two nested forms lose their meaning the same silent way once Vue scopes them: a
child told by pseudo-classes alone (`> :not(.room)`) is scoped to the
grandchildren, and a `:slotted()` rule that holds a nested rule matches nothing
slotted. `check:ui-system` refuses both.
