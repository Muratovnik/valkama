---
name: Valkama
description: A dense, calm, dark operations console for planning, executing, and reviewing agent work.
colors:
  navigation: "#030405"
  navigation-raised: "#191a1b"
  navigation-active: "#262728"
  canvas: "#181818"
  surface: "#252525"
  surface-muted: "#333"
  surface-hover: "#3d3d3d"
  surface-active: "#464646"
  text: "#ececec"
  text-muted: "#c4c4c4"
  text-tertiary: "#a8a8a8"
  navigation-text-muted: "#8f8f8f"
  rule: "rgb(255 255 255 / 8%)"
  rule-strong: "rgb(255 255 255 / 18%)"
  scrollbar-thumb: "#464646"
  scrollbar-thumb-hover: "#5c5c5c"
  accent: "#ececec"
  brand-body: "#ececec"
  brand-accent: "#08c5d5"
  action-primary: "#ececec"
  danger: "#f99a8f"
  success: "#7bd6a1"
  warning: "#d9b06a"
  kind-bug: "#ff9db5"
  kind-container: "#cfa0ff"
  kind-improvement: "#7defdc"
  kind-task: "#b4c6e0"
  series-1: "#3987e5"
  series-2: "#d95926"
  series-3: "#199e70"
  series-4: "#bf51b0"
  series-5: "#c98500"
  series-6: "#9085e9"
  series-apart: "#e6e6e6"
  series-other: "#a8a8a8"

typography:
  scale:
    count: "12px"
    interface: "13px"
    reading: "15px"
    title: "18px"
  title:
    fontFamily: "'Inter Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "24px"
  heading:
    fontFamily: "'Inter Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: "24px"
  reading:
    fontFamily: "'Inter Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "15px"
    lineHeight: "24px"
  interface:
    fontFamily: "'Inter Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "13px"
    lineHeight: "20px"
  line:
    fontFamily: "'Inter Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "13px"
    lineHeight: "16px"
  count:
    fontFamily: "'Inter Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: "16px"
  metadata:
    fontFamily: "'Cascadia Mono', Consolas, monospace"
    fontSize: "13px"
    lineHeight: "20px"
rounded:
  control: "8px"
  panel: "10px"
  status: "6px"
  shell: "12px"
spacing:
  compact: "8px"
  component: "12px"
  panel: "16px"
  section: "36px"
  page-gutter: "clamp(20px, 2.5vw, 32px)"
  page-inset: "20px"
  page-column: "1296px"
  form-column: "800px"
  reading-column: "688px"
  properties-column: "360px"
  column-gutter: "24px"
  control-height: "36px"
  control-inline: "28px"
  control-target: "44px"
  nav-expanded: "260px"
  nav-collapsed: "64px"
  inspector-default: "620px"
---

# Design System: Valkama

## Direction

Valkama is a desktop workspace for reading and moving a large amount of work,
and every rule here serves one aim: a reader finds an item, what state it is
in and how much it matters at a glance, without reading every word on the
screen. The qualities the interface keeps — dense, calm, dark, low chrome,
text first, detail beside the work — are kept because they serve that aim. A
dark ground lets the few marks that carry meaning stand out; density keeps a
whole column of work in one view; a state written as a word reads without a
legend.

A rule earns its place by legibility and hierarchy, measured where it can be —
a contrast ratio, a count, a size — and never by resemblance to another
product. The look was first pointed at with a reference application's mood;
that reference was a direction for the mood, not a specification, and
matching it is not a criterion anywhere in this document. No third-party brand
assets (logos, proprietary typefaces, names) are used, with one narrow exception:
an agent client's or editor's own mark may stand for that product as a client or
a place to open in, and nowhere else. It is the vendor's published file, unchanged, in the variant the vendor gives for a dark ground,
never the vendor's bright colours, sized like the glyphs beside it by the icon owner, which
records its source beside it. The name always stands with it. Three are drawn. Cursor's cube, the
light one-colour file of its brand page. VS Code's icon in Microsoft's white variant, which
Microsoft allows "only when there isn't enough contrast otherwise": the blue's darkest band has
2.5:1 on a list, 1.8:1 on a control and 1.5:1 on a highlighted row, under the 3:1 WCAG 1.4.11
asks of a graphic. Codex's is the exception to the file: OpenAI publishes only its mark with the
product's name, which no glyph's square holds, so it is the one-colour icon OpenAI draws for
Codex in its own client, and OpenAI has not said it may be used. Claude keeps a neutral glyph,
because Anthropic allows its marks only in materials it approves. A place with no mark of its own keeps a neutral glyph and
never borrows another product's.

This is an application, not a themed dashboard. The shell is dark throughout;
hierarchy comes from tonal steps, typography, and a small set of colours that
each mean one thing. There are no paper surfaces, textures, decorative
diagrams, glass, gradients, glow, oversized marketing headings, or game-like
chrome. The one gradient allowed is inside `mask-image`, where it adds no colour
and only fades the end of a strip that scrolls on past it.

## System rules

- Navigation starts as a 260px rail on wide windows. A narrow window has a
  labelled top bar that opens the sections and the conversations separately.
- Spacing stays on the four-pixel grid: label/value gaps are 8px, heading/content
  gaps are 12px and panel spacing is 16px. What a module lays out stands at four
  levels, each with its own gap: sections 36px apart, the groups of a section
  24px, the blocks of a group 16px and the lines of a block 4–8px. The air between the
  parts of a section is declared once, on the section, and two blocks a section lays out side
  by side stand that far apart one under the other, so the air after every part of a section
  is the same whichever view each block shows: the day chart stood 16px under a ring, whose
  drawing reaches its block's foot, and its heading read as stuck to it. A heading says
  its level before it is read, by its size and weight together, the same in every module:
  the open object's name is 18px at 600, a section 15px at 600, a group
  13px at 600, a block 13px at 500, and a label over a block's lines takes the quieter
  ink — so no heading is as strong as the one over it. Everything on a line of a
  heading's row shares one centre line — the heading, an icon-only control, a text button, a
  switch. In particular, the actions menu stays centred beside the quota account name
  even when the name wraps. With no group level, an account of the quota stood
  16px from the next like any block, under a heading as large as its section's,
  and six accounts ran together into one 4279px list. What a module shows starts
  `--size-page-inset` from the panel's edge, 20px, and 12px in a panel up to 586px wide: a phone's,
  or half of a pair. The token is the one owner of that edge: each module's own number had put
  «Needs my answer» 4px to the left of the rest. At its other side a module that scrolls keeps
  `--size-page-gutter`, which holds its scrollbar too; a space's page does not scroll, so its two
  sides stand alike. The board scrolls from edge to edge of the panel with the inset inside its
  scroller: a column that goes on past the window is cut by the panel's edge, never in open
  ground before it (`production-board-edges.spec.ts`). A module's first row stands 20px under the panel's top in every module as well, so
  switching sections moves no control up or down. Density comes from alignment and
  disclosure, not from tiny type or cramped targets; taking it from the gaps
  instead is what made the shell read as crowded — rows whose parts touch are
  read as one blur rather than scanned.
- One thing has one word. Work is a task in every sentence, count, column and button,
  a goal or a stage where the sentence is about one. «Card» names only what is drawn of it on the
  screen: the panel an open task stands in and its tile («Open the card», «Refresh the card»).
  Volumes counted open tasks and, a line below, commits on no card, and a reader looked for the
  difference between the two.
- A time is written on one clock of 24 hours in both languages, its day of the month without a
  leading zero: «Dec 4, 16:05», «4 дек., 16:05». The named formats of `d()` carry it, and a place
  that shapes a time of its own names the same clock. English wrote «02:16 AM» on a card and
  «10:03» in Analytics, and two times of one evening could not be compared at a glance.
- The tab names a section, a board included, and nothing in the section says that name again: a
  heading of the first level carries it for a screen reader alone. The rail, the tab and then a
  title in a bar of its own said «Analytics» three times and took a row of the screen for it.
  A card is an open object and says its own name, at 18px. Avoid introductory copy that
  merely fills space: every module once carried a sentence describing what the module is.
- A permanent explanation is not placed. A paragraph that stands over a section
  saying what it holds or what its search searches is read once and then pushes
  the content down on every visit; a card's History and its intro
  each carried one, and they came back after being taken out once. Where an
  action is not predictable from its control, the control says it in its own
  place: a placeholder in the field, the empty state when there is nothing, or
  a `detail` hint on the control. A field's own hint under it (`VField`) is part
  of that field, not a paragraph over a section.
- The shell has two zones and they must read as two. The chrome — the
  navigation rail and the row of tabs — is the dark backing of the whole
  window, and the workspace is a lighter panel lying on it. Two adjacent zones
  separated only by a sub-threshold delta collapse into one dark mass, which
  this palette has now managed three times: `#0d0d0d`/`#121212`, after the
  direction was inverted the first time `#181818` chrome against a `#121212`
  canvas, and then a `#0e0f10` graphite under the `#181818` panel — 1.08:1,
  which the owner read as everything merging into the graphite.
- The left and top chrome use near-neutral graphite with a subtle cold
  undertone; the workspace stays neutral. A neutral `#0d0d0d` under the rail
  read as absence rather than as a surface — the owner asked twice for a color
  there — which led to a cool backing. The graphite has a two-point channel
  spread, much less blue than the earlier ramp, and it now stands at
  `#030405`, darker than that `#0d0d0d`: it is the one rung that can carry the
  1.15 seam to the panel (the ladder below says why), so the cold lean is
  what remains of the colour there. A violet chrome once
  tried to solve the same problem and tinted every panel in the shell instead,
  which is a color the product does not mean, so the panel's neutrality remains
  essential.
- `designTokens.test.ts` checks two distinct measures at this seam. The
  minimum contrast ratio is 1.15:1. The separate comparison of weighted RGB
  channels requires 1.6 for neutral graphite with at most two points of
  channel spread. For a visibly tinted chrome the weighted comparison
  allows 1.35 when the cast falls between 6 and 14. Below that
  there is nothing to see, above it the shell is painted rather than lit. The
  workspace must be neutral in either case. The floor is the part that has
  been wrong before: at 1.2 the test passed both merged pairings above, and so
  certified the very defect it was written for, which is why the oracle now
  carries the failing pairings as cases rather than as prose. The three chrome
  tokens must stay on the same chosen branch, since a mismatched hover would
  make a seam one state deeper.
- The chrome is one ground with a corner in it, painted from one token. The
  rail and the bar over the panel drew from two, so the corner where they meet had a
  seam and the header read as a third zone; the same test pins both to
  `--color-navigation`.
- The workspace panel is the only element that breaks out of the chrome, and it
  does so at one corner: the top-left, where the rail and the row of tabs hand
  over, at `--radius-shell`. The tone step between the two zones is the whole
  boundary — the corner drew a hairline on its two edges once, which was a
  second divider on a boundary the tone had already divided. Its other three
  sides run to the window, so the shape costs no working width. Clip the
  whole pane area once, keeping the same corner when a card, a board or
  a reader occupies the left pane. The inner divider stays straight.
- Surfaces are one ramp and depth is a step on it: chrome, workspace panel,
  ground, sheet. An object lies one step above the container holding it — a card
  on a lane, a lane on the workspace — and never level with it. Each rung has
  exactly one token, and the two that are positions rather than tones are named
  as such. The contrast is the WCAG 2 ratio to the rung the thing lies on:

  | Rung | Token | Value | Contrast to what it lies on | What stands there |
  | --- | --- | --- | --- | --- |
  | chrome | `--color-navigation` | `#030405` | — | the rail and the row of tabs |
  | workspace panel | `--color-canvas` | `#181818` | 1.16 on the chrome | the module panel |
  | ground | `--color-surface` | `#252525` | 1.16 on the panel | a lane, a list, a table, a drawer |
  | sheet | `--color-surface-sheet` | `#333333` | 1.21 on its lane | a card, a panel lying on a ground |
  | control | `--color-control-surface` | `#3d3d3d` | 1.16 on a card | a resting control, a hovered card |
  | pressed | `--color-surface-active` | `#464646` | 1.15 on a control | a hovered or chosen control |
  | recess | `--color-surface-recess` | `#181818` | 1.41 under a card | a goal's well, a strip cut into a card |

  Separation without a line is a contrast, so it is measured as one. Every
  pair of grounds that stand side by side owes 1.15 — the workspace on the
  chrome, a lane on the panel, a pointed-at card over its rest, a control and
  its hover, a rail row pointed at and the chosen row beside it — and a card
  owes 1.20 to its lane, the smallest seam the interface already showed as two
  surfaces. The ladder before stood 1.08–1.10 at every seam and read as one
  grey mass, and the one after it still left the chrome at 1.08 under the
  panel and a pointed-at card at 1.13 over its rest, which the owner read as
  everything merging. Hovered and pressed are one rung, so a control has one
  step to make, not two. The ratio's `+0.05`
  models glare on a real screen, which is why a channel difference cannot stand
  in for it: eight hex units at the dark end are a large ratio of two tiny
  luminances that a good panel in a dark room shows and an office monitor in
  daylight does not. It is also why the chrome carries the seam to the panel:
  at the dark end 1.15 costs the most, and every rung above the chrome is at
  its ceiling — the pressed step holds the danger action's red word at 4.52:1
  and cannot lighten, and each step under it is the lightest that still owes
  its floor to the next — so lifting the panel would have lifted the whole
  workspace into that red word. `designTokens.test.ts` holds the floors by
  name and keeps both ladders that blended as cases it must reject.

  Inside a text, code stands on `--color-chip-face`, a percentage of white as a chip's face is,
  so it reads the same on the panel, in a comment's sheet and in a table; on the recess it had a
  ground in a comment and none in a description. A block of code, a picture and a call with its
  output stand on `--color-well`: a recess in a sheet or a drawer, and on the workspace panel,
  whose own tone that is, the ground above it (`.module-stage`).

  `--color-surface-sheet` and `--color-surface-recess` are roles: a container
  standing on another rung may re-point one to stay a step above itself — the
  drawer stands on `--color-surface`, the rung the default sheet already sits
  above, so it re-points nothing — and a rule that must be one exact tone
  wherever it renders names the palette step instead. The panel that says a read
  failed reads its fill from `--color-state-panel-surface`, which falls back to the
  sheet; a host lying on the workspace panel itself — the Work module's frame, every
  project's work, installation health, the shell's recovery, a task's link — names
  the ground there instead, because the sheet stood two steps up, 1.41 to the panel.
  What a chart's table keeps in place while the rest passes under it — the names at
  its frame's start, a section table's heading row and total — is painted in
  `--color-chart-table-ground`, the canvas unless its host names the ground it lies
  on: a quota account, on a surface of its own, names that surface, where the canvas
  stood as dark blocks on it.
  A question asked in place (`ConfirmStrip`) is a block of the sheet's tone where it
  stands on a ground; on a sheet, whose tone that already is, it draws no ground and
  no inset and its words start on the sheet's edge. The strip reads which of the two
  it stands on, since a flag every host had to set was left off a refusal, where it
  drew a block nobody could see and a third left edge. A third answer stands between the way back
  and the way on, never under the strip. A rung that names the
  same palette step as another rung is a duplicate and fails
  `designTokens.test.ts`, which reads the rungs out of the palette; a role names
  the rung it stands on (`--color-surface-hover` is the resting control's rung,
  which is where a pointed-at card or row lifts to). The palette shipped
  `--surface-panel` and `--color-surface-sheet` painted identically, and later
  `--color-surface-hover` and `--color-control-surface` as two rungs of one
  grey, while the check read a hand-written list of two. A group cut into
  a ground is the one move that goes the other way: a goal's bundle is a well one
  step *down* from the lane, because a second outline around cards that already
  have one would be two frames deep. What lies in a well still counts its step
  from the ground the well is cut into, not from the floor of the well, or the
  cards inside it would sink to the ground's own tone and the group would read
  as a hole with nothing in it. The direction keeps the work brightest: the
  window's under-colour is the darkest thing on screen and the content lies on
  it as a lighter rounded panel, so the eye starts where the work is. The
  chrome uses a near-neutral graphite ramp (`#030405`/`#191a1b`/`#262728`) with
  a two-point channel spread at each navigation step, keeping the shell subtly
  cool while the workspace remains neutral.
- The canvas, lists, panels, fields, and inspectors use the neutral ladder
  above. Light tones are reserved for text and the primary action button, never
  for large page surfaces.
- Three text tones carry rank inside a row — full, muted, tertiary — and each
  holds 4.5:1 on every ground it is drawn on. The tertiary tone is drawn on a
  hovered card, so that is the ground it is measured on; a control and its
  pressed state carry only the full and muted tones. Lifting the grounds lifts
  the text: the tertiary tone stood at 4.08:1 on a hovered card before the
  ladder moved. The three stay three — full over muted at least 1.4, muted
  over tertiary at least 1.3.
- The primary action is a light button on the dark ground. The accent is the full ink and has
  no hue. It identifies selection, focus and links, as a ground, a ring, an outline or a line
  under the words; a state never draws a ring. One blue once meant all of these and work under
  way as well, so a session's number, a chosen row and a running task looked alike.
- A chosen row is told by its ground alone, with no bar on its edge and no heavier words: words
  that gain weight gain width, and what stood after them moved as the row was chosen. A chosen
  chip is told by its outline.
- A link in a text keeps the text's ink over a thin line, which comes to the full ink under the
  pointer. A task, a file, a commit and an address are drawn alike, in the text's own face and size,
  written as code or not: a path and a commit once kept the monospace face, a size smaller, and one
  sentence held three kinds of link. A path nothing opens stays code on its ground, and one that is
  not on the disk copies itself and says so by a dotted line. In a list, a table, a menu and a bar a name that opens
  something carries no line until it is pointed at (`.text-link`, `base.css`), and what stands on
  a ground of its own, a tile, a chip or a button, carries none at all: the ground already says
  that it is pressed.
- A colour on a work item means one thing, everywhere it appears, and ordinary
  work carries none. `uiSystem.ts` assigns them and nothing else does:

  | Tone | Means | On a work item |
  | --- | --- | --- |
  | `info` (blue) | work moving | in progress, a held item on the graph |
  | `success` (green) | finished, healthy | done |
  | `warning` (amber) | a decision waiting, or high priority | review, awaiting confirmation, a stale claim, high |
  | `danger` (red) | stopped, or urgent | blocked, urgent |
  | `neutral` | nothing to act on | triage, deferred, ready, cancelled, not started, low and medium priority, workable |

  Hue says how much it asks of the reader and shape says which fact it is, so a
  state and a priority that share a hue never share a shape. A kind is not on
  this table: it says what an item is, so it has a colour of its own below and
  no tone. A colour that appears on every card is a colour nobody reads: in
  progress used to be the green of done, the queue the blue of focus, and
  workable — the ordinary condition of work waiting to be taken — a green line on every
  second card, which made it the loudest colour on the board and the one that
  meant least. Each hue holds 4.5:1 as text on a hovered card and 3:1 as a mark
  on a pressed control (WCAG 1.4.3 and 1.4.11); `designTokens.test.ts` holds
  both, and `uiSystem.test.ts` holds the meanings.
- Color is never the only state signal. Every status has a stable text label
  and uses the shared semantic-state component.
- A kind's colour names the kind and never argues with a state. It draws the kind's
  glyph and nothing else, its word staying in the ink of its line: a card, a column, a frame and the zoomed-out
  graph node stay the state's to speak on. Its hues keep out of the state's way: a
  goal and a stage share one colour, as they share one sign, an epic loot's purple lifted
  until it reads (`#a335ee` stands at 1.93:1 on the hover card), a bug is rose because the coral beside it is blocked, an improvement
  turquoise because green is done, a task a grey-blue because blue is in progress. Each
  default holds 4.5:1 on every ground a mark stands on, the hover card being the
  lightest, and the four stay apart under protanopia, deuteranopia and tritanopia;
  `kindColors.test.ts` holds both, and the glyph and the word carry the kind regardless.
  `check:ui-system` refuses one on a background. There is one way to it: the facet
  registry names a mark's kind, an element says it with `data-kind`, `shell.css` turns
  that into `--color-kind-ink`, and what draws the kind reads that. Nothing else names a kind's colour. The owner's choice lands on the
  document's root over `--color-kind-*`, before anything is drawn. A forced palette
  takes all four back for its own ink.
- A meaning colour may occupy a mark or an edge, never a surface. A dot, a glyph,
  the text itself, or a 3px inline-start marker carries the state; a tinted
  panel spends a whole surface on what its own sentence already says, and a
  screen holding several of them reads as a screen full of alarms.
  `check:ui-system` rejects a meaning colour blended into a background or a
  container border, and holds the few areas filled with one straight — a dot,
  a 3px edge, a ticked step's box, the zoomed-out graph node — to an exact
  ledger (`FILL_BUDGET`), each with its role. A control's own state is not on
  it: a switch that is on, a checked box and a chosen option take neutral
  ink — the primary-action fill, the text tone — because "on" is where a
  control stands, and the green that painted it said "done". The family it guards is declared once
  (`scripts/ui-system/semantic-colors.mjs`) and shared by the tint rule, the
  line ledger and the state-ownership rule; a test holds it equal to the tones
  `uiSystem.ts` paints with, so a new meaning colour cannot arrive unguarded.
  The guard never decided which facts get a colour — the tone map does, and
  `uiSystem.test.ts` is what holds it.
- Separation is tone and air; a drawn line is an earned exception. The review
  that forced this law counted 151 one-pixel lines across 42 files — every
  control outlined, every panel boxed — and named the signature: a designer
  differentiates with color and fill, a generator draws a border around
  everything. Four roles earn a line, and only these: a **divider** between
  rows or sections that share one ground (`--color-rule`); the **field** edge of a
  place to type (`--color-rule-field`), at 3:1 to the well it rings and to the ground the well
  is cut into, so a search over chips never reads as one more chip; the **overlay** hairline that keeps a
  floating surface from melting into what it covers, always lighter than both
  grounds; and a **status** edge — 2-3px in a semantic color that carries real
  state. One boundary, one divider: a container whose tone already separates it
  draws no line, and a header band above a hairline is two dividers saying the
  same thing, so one of them goes. `check:ui-system` keeps the ledger
  (`LINE_BUDGET`): every file's drawn-line count is recorded exactly, and both
  a new line and a silently vanished one fail the gate until the ledger is
  changed in the same commit, with the role named.
- A line drawn as a ground is still a line. Seven containers set their gap to
  one pixel and painted `--color-rule` behind their children, which draws a hairline
  at every seam — a list of eight rows drew seven — and cost the ledger nothing,
  because the ledger reads borders. That is why the interface could read as
  ruled everywhere while the ledger said the product barely drew a line.
  Separate those with air and a ground of their own; `check:ui-system` rejects
  the pair.
- A control is a fill, never an outline: rest one step above its ground
  (`--color-control-surface`), hover one step further (`--color-surface-active`); in the
  chrome the same grammar runs on the chrome's own ramp. The control fill and
  `--color-surface-hover` are one tone, so a hover written with the second over
  the first draws nothing, which two controls did. The primary action is
  the light fill; an outlined control reads as lower emphasis than a filled one
  everywhere the pattern is documented, which is the opposite of what an
  interface means by a button.
- One rule weight, expressed as a percentage of white rather than a fixed grey,
  so a hairline reads the same on every step of the ladder.
- Statuses have exactly one owner. `uiSystem.ts` maps a typed dimension and
  state to a tone; components render the tone. A second mapping keyed on the
  same state in CSS is how `todo` came to have a dot and no border while `dev`
  had a border that disagreed with its dot.
- The palette has two tiers and the application only ever names the upper one.
  Primitives are raw values — the gray ramp, the blues, the size scales — and
  semantic tokens say what a value is for and resolve to a primitive.
  `check:ui-system` rejects a component reaching for a color primitive, because
  a screen pinned to `--color-gray-900` is pinned to a step rather than to a meaning
  and the next palette move goes around it. That was not hypothetical: the
  raised chrome and the canvas were `#181818` written twice, with no way to move
  one without the other — which is exactly what tinting the chrome requires. The
  size scales are primitives that are named directly on purpose, so the rule
  reads a token's value rather than its name. Two tiers and not three: Primer
  and Pajamas both mark their component tier "limited in use" and USWDS ships
  two, which is the right size for one product on one platform.
- `tokens.css` is the source and every other copy of a token is generated from
  it by `scripts/sync-tokens.mjs` — the semantic tone map, the favicon,
  the Windows ICO, the Electron window and its offline page, the page a listener
  answers when the app takes a link, and this document's
  own frontmatter. Copies exist because a browser tab, an ICO and a
  window frame resolve no custom property, and every one of them had drifted at
  least once; tests caught that drift but could not fix it, so a palette change
  meant editing seven files by hand. Each site names an anchor that must match
  exactly once, so a moved anchor fails loudly instead of silently doing
  nothing. The document's `spacing:` block is not generated yet.
- How tall a control stands and how large a pointer target it offers are two
  measurements with two tokens. `--size-control-height` is the row a control
  occupies in a toolbar, a form or a dialog, 36px, and belongs on its outermost box;
  `--size-control-inline` is the same for a control inside a row of content, 28px. There is
  no third: the switches of one page stood at 40 and 36px beside each other while a second
  toolbar height existed. A `compact` control is narrower, never lower.
  `--size-control-target` is the
  pointer area, and it is spent only where there is no label to widen the box —
  an icon button, a tag in a card foot, a 22px switch — where the extra pixels
  go on a hit area rather than on the drawing: under a finger or on a phone-wide
  screen an icon button or a toggle shown as its glyph alone (`VButton`, `ToggleChip`)
  answers a press across the target around what it draws, and its row keeps its height;
  a line of inline icons too close together to reach grows each icon's box instead, and a
  segment that shows a sign alone widens its box to the target, so a chart's views do not
  share a strip.
  Neighbours need room for both targets. Use `reach-compact-row` to space
  compact icons. Two 36px icons 4px apart otherwise
  share a 4px strip where a tap intended for History opens Edit. For icons
  stacked down a list, give the end of each line at least `--reach-target` in
  height. Check both edges with `answersTap` on neighbouring controls, including
  a wide touch screen and a narrow window with a mouse.
  Whether a finger presses is asked once, in `reach.css`, and every control takes its
  target from there; `check:ui-system` refuses a window width anywhere else in a query
  list. The rail's own buttons do not reach yet. The floor everything clears is
  WCAG 2.5.8 at 24px; 44 is the 2.5.5 AAA figure and this product spends it
  wherever a control has no label of its own to widen the box, which is where
  the difference is felt. One token used to answer both,
  which is how a 2px-inset tab track came to stand 48px beside a 44px button in
  the same toolbar: a control that sizes its inner element is structurally
  taller than the thing it wraps. A track takes the row and subtracts its own
  inset. `check:ui-system` keeps a ledger of literal heights in the 28-56px
  band, exact in both directions like the line ledger. The base rule gives every
  `button` the control's height, so a button that is a line of text and not a
  control gives it back: a tile's title stood centred in a control's height with a
  hole around it, and a list row's reference moved the row's shared baseline down
  13px, for as long as nothing compared the two boxes. A compact field gives it
  back too, or it stands over the controls beside it.
- **Controls of one row are one size.** A row's owner names the size, not each
  control in it: `SectionHeader` hands its actions slot one size, compact, so a
  section's switch and its button cannot drift apart again — the chain's heading
  held a 36px scope switch beside a 28px «На графе». A field holding chips keeps the
  field's height: a chip's remove button gives the base rule's height back, which
  had stood the new-task labels field 12px taller than the parent field beside it. A field's
  advice for an empty field is its placeholder, never a hint under one field of a
  pair, which stands that field taller than its neighbour.
  `production-row-controls.spec.ts` measures each such row's heights and top edges.
- **A label gives its words the same room on every side.** Its face is 20px tall
  (`--size-chip-face`) with 5px at the ends on a tile, in a list row and on the card alike, so
  5px stand between the drawn letters and each edge. A line of text already holds room over its
  capitals and under their foot, so padding of one number round the line left the words nearer to
  one pair of edges than to the other. The face is what is drawn; the press reaches 28px, the
  height of the «+» beside it on the card. `labelInsets.ts` measures the letters' ink against the
  face, not the line's box. Among the card's facts a label is a value between menus: it stands on
  their ground, 28px tall with their 8px corners, in their ink, and rises under the pointer as
  they do. On its own faint face it read as something else than the values over and under it.
- **A menu draws a value as its button does.** A list of priorities, kinds or states
  — the card's state and priority, the new task's kind and priority, the filter's
  kinds, priorities and states — draws each value with the registry's mark
  (`choiceMark` in `facets.ts`, `useFacetChoices`, `FacetChoiceMark`): a priority's
  glyph in its tone, its word and what it means as the row's note; a kind's glyph and
  word in its colour; a state's dot and name. Its button draws the chosen value the
  same way, so a value reads one way above the list and in it. Priorities stand most
  pressing first everywhere they are offered. `ChoiceSelect` takes the drawing through
  its `option` slot and `OptionGroups` through its `text` slot; neither knows a facet.
  `production-choice-marks.spec.ts` compares each row with its button.
- **A form asks in the order the card reads.** The new-task dialog asks for the title,
  then the kind and the priority, then the project and the labels, then the parent on a
  row of its own, then the description, and the conditions last: its rows come from
  `FACET_ORDER` (`COMPOSER_ROWS`), the order every surface reads an item's facets in, the
  project before the labels as what the work changes before how it is marked, and the
  description follows the facts, and the conditions the description, as they do on the
  card. The project and the labels share a row where each has 240px and stand one under
  the other on a phone, where a chip and the input took two lines in half the dialog; the
  project is named above its input as the labels are, so the two inputs stand level. It
  used to ask for the description between the two pairs.
  A label typed and not chosen from the list is kept when focus leaves its field
  (`SearchCombobox`, `keepTyped`).
- **A line is a condition.** «Условия» in the new-task dialog is a plain text field: each line
  becomes a step of the new item's checklist, in order, in the same write as the item. An empty
  line is none, and the mark of a pasted list («-», «- [ ]», «1.») is dropped, so the hint under
  the field says how many conditions the text makes. A field in a dialog scrolls with its hint:
  while the two fit, neither the foot nor the words over it cover the hint, and it stays in sight
  as the field grows (`DialogFrame`). An outline the description can start from, one for each kind
  of work, is chosen in the menu «Шаблон» on the description's label line, where it takes no row of
  the form (`ComposerTemplates`), as GitLab offers its description templates over the field. It goes
  under what is already written, never in its place; one nobody has written in gives way to
  another, and «Без шаблона» takes it out. One bare line of bold words, «Вставить заготовку для
  ошибки», stood there before: nothing said it could be pressed, and it served one kind of four. The server's limits, 100 conditions of 1000
  characters, are said over the dialog's foot while the text breaks one, naming the line and by
  how much, and the create button waits; the text is never cut (`conditionLines`).
- **Keep the whole label.** In the new item, on the card and in participation settings, a
  label can have 64 Unicode code points after trimming.
  Leave longer text available to edit and explain the limit before a change.
  An unbroken label wraps in the settings row.
- **«Новая работа» says what the new work is and where it starts.** A stage is a goal
  under a parent, so the kind offers no stage of its own: «Цель» chosen with a parent reads
  «Этап», with a stage's mark, and is sent as a goal, which the server makes a stage
  (`composerKinds`). A stage offered on its own was refused for want of a parent. The
  project field starts on the project the workspace stands on: the one the address narrows
  to, else the one project the filter lets through, else the space's default. It offers the
  space's projects; the dialog names a
  project only where another than the default is chosen, and the server reads the default
  otherwise. A goal or stage holds the work of any project and names none, which the server
  enforces, so for one the field says «Любой проект», takes no choice and says why in its
  accessible description. Keep a selected external project visible even when the local
  project list is empty. Omit the field only if there are no choices or selection to show.
  A switch under the description, «В „Не разобрано“», named by the workflow's
  one triage state as the interface names it, leaves the new card there, for work raised
  before it is sorted: the owner's own write otherwise lands where the workflow puts it. A
  workflow with no such state, or two, draws no switch (`triageState`). Every field starts
  over each time the dialog opens, and the title field takes focus.
  Before Create, name the destination space and the initial state below the fields.
  Read both from the selected project's home workflow; a parent in the current space
  keeps the item there instead. A workflow that has not loaded blocks creation and offers
  a retry without discarding the draft. After creation, open the new card even when the
  current filter excludes it.
- **«Новая работа» chooses its parent from the tree.** The field offers «Без цели» first,
  then every open goal and stage of the space at any depth, laid out by the tree's model
  (`treeRows`) as the list draws them: each under the one it stands in and the newest first
  among the ones beside it. If the selected parent closes, the form asks for another parent
  or for the field to be cleared before submitting. An option's note is the path
  above it, the references of the goals and stages it stands in, and its state, and
  the search reads the note too, so a stage five levels down is found by its title or
  by the number of any goal above it. Another space's goal is not offered: it holds
  work only in its own space. A space with no goal or stage offers «Без цели» alone.
  Only goals at the top level were offered, so a stage could not be chosen at all.
- **A failed write keeps the dialog as it was typed.** The title, the kind, the
  priority, the labels, the parent and the description all stay, and the reason
  stands below them in the dialog's own words: «Работа не создана:» and why the server
  refused, in the reader's language (**A refusal in the reader's language**), «сервер не
  ответил» with a request to try again where it did not answer or failed itself, and «Работа
  не создана» alone for an answer the client could not read. The dialog showed the error as
  the client caught it, the server's sentence bare or `HTTP 503`, which named no work and
  said nothing of what to do next.
- Corners stay at 8px for controls, 10px for panels and 12px for the one shell
  corner; small status chips may round fully. Depth is primarily tonal; shadow
  is reserved for an overlay that must be distinguished from its owner surface.
  What a modal drops on the window and what a floating surface casts are two
  tokens, `--color-overlay-scrim` and `--color-shadow`. Both were literals written
  into four components in four different near-blacks at four strengths, unseen
  by the color guard because it read `#hex` and these were `rgb()`; the scrim
  was the weakest of them, dimming the canvas by about one step of the grey
  ramp, which is the distance between two ordinary surfaces — so a dialog read
  as one more panel rather than as something over the window.
- Two columns of one record stand `--size-column-gutter` apart. A grid spends the
  whole gutter as its gap and a real `<table>` spends half of it inside each
  cell, which is why the same idea had drifted to 24px in one table and 12px in
  another, close enough there for a name ending in an ellipsis to touch the
  next column's text.
- A type style is one decision, so it is one token. A size, a leading and a
  weight are read together and mean nothing apart, and 139 rules were assembling
  them by hand. `tokens.css` names ten as `--font-<role>`, a whole `font`
  shorthand under one name, and a component writes `font: var(--font-label)`:

  | Role | Size/leading, weight | What it is for |
  |---|---|---|
  | `title` | 18/24, 600 | the name of the open object |
  | `heading` | 15/24, 600 | a section inside a card, a report or a document; a leading figure |
  | `reading` | 15/24, 400 | text a person reads or writes at length |
  | `label` | 13/20, 600 | a group inside a section, a label over lines |
  | `name` | 13/20, 500 | a control, a tab, a tile's title, a block, a field and a column head |
  | `detail` | 13/20, 400 | everything else: the body's own style |
  | `line` | 13/16, 400 | a row that holds one line, a tile's facts and a conversation's line in the panel |
  | `chip` | 13/16, 500 | a chip and a count standing in a line |
  | `count` | 12/16, 600 | the number inside a badge |
  | `code` | 13/20 mono | code and what is compared character by character |

  A name exists for a look, not for a place: two roles of one size, leading and weight are
  one role, and the second name is removed. There were 22, with four leadings at the 13px
  size alone.
  `check:ui-system` fails the *second* rule to assemble a style by hand: a style
  written once is not duplication and stays where it is written. A rule that
  decides two of the three slots and leaves the third to inheritance has not
  assembled a style and is not asked to name one — a role token cannot express
  it, because the shorthand always sets a leading.
  A type role is not a utility class and does not become one. The class still
  says what the element is and lives with the element; only the value is shared,
  exactly as a colour is. A `.text-label` in `base.css` would put a class a
  component cannot see inside that component's markup, which is the failure
  scoped styles exist to prevent — and it would delete 6 of the 114 rules,
  because the other 108 set a colour or a padding too and stay either way.
- Two font families, not four names for two values. `display`, `body` and
  `utility` were byte-identical, so 63 rules chose one of three names for one
  font; what this product distinguishes is `--font-family-interface` and
  `--font-family-mono`.
- A size is named, never spelled. `tokens.css` owns the ramp as `--font-size-*`
  and the leadings as `--line-height-*`; a component names a step. The ramp used to live
  only in this document while every component wrote the number, which is how
  one overlay title came to exist at 19, 20, 20 and 21px in four files, and how
  `0.8rem` — a 12.8px step nothing had chosen — survived in the palette itself.
  stylelint rejects a literal size or leading, including one that lands on the
  ramp by luck, and it reads the `font` shorthand as well as the two longhands —
  most of this app's typography is written as a shorthand, so a rule on
  `font-size` alone would have covered a third of it. A fallback is a literal
  too: `var(--text-secondary-size, 0.75rem)` spelled 12px behind a token that
  was never missing.
- Layout asks its container how much room there is, never the window. The rail
  is 260px or 64px depending on a state the viewport knows nothing about, the
  inspector's width is dragged by the operator, and a dialog stops growing at
  640px — so a viewport threshold names the wrong box by up to 196px in the
  shell, and a dialog was rearranging its fields on news about the monitor.
  Named containers: `main` right of the rail, `workspace` for the module panel,
  `overlay` for a dialog, drawer or inspector, plus `nav`, `card`,
  `filters`. A shared primitive queries
  the nearest unnamed container, because it stands in more than one of them.
  The two exceptions are the elements that size themselves — the rail and the
  drawer — and `check:ui-system` owns that list.
- Styling has one system: semantic tokens plus class names that say what the
  element is. A utility framework is not a second system to fall back to, and a
  class named after its own declarations is the same mistake by another route.
  Tokens live in `tokens.css`, element defaults in `base.css`, application
  chrome in `shell.css`, and everything else in its component's scoped block.
- The stylesheet language is CSS, and nesting is native and shallow. Chromium
  156 — what the desktop app runs — ships nesting, `:has()`, `@container` and
  `@property`, so a preprocessor would buy none of them. It would also bring a
  second nesting language: Sass desugars textually without `:is()`, so the same
  source resolves to a different specificity than the browser gives it, and the
  one thing Sass alone still has — `@mixin` — has no counterpart to replace,
  because every repeated recipe here belongs to a primitive that already exists.
  Nesting goes two levels at most; `&` names a state or modifier of the same
  element and never concatenates one (`&__title` is Sass syntax and invalid
  CSS); and `&` carries the specificity of `:is()`, the highest in its parent
  list, so a nested rule is not automatically the weaker one. `vite.config.ts`
  pins `cssTarget` to `chrome150` so the bundler ships that nesting rather than
  flattening it back out.
- A component's class names are one family, not several. Every class names a part
  of that component and carries the component's own stem, so a reader can tell at
  a glance which file a name belongs to and how the parts relate: `card-foot`,
  `card-foot-labels`, `card-foot-label`, `card-foot-counts`. A modifier is the
  exception and takes no stem, because it is an adjective rather than a part
  — `active`, `selected`, `stale`, `recessed` — and it is always written
  beside the part it qualifies.
  The failure this ends is a file whose classes share nothing: `SessionActions`
  named its five parts `detail-actions`, `link-button`, `ack-inline`,
  `open-notice` and `no-card`, five families for five parts, and none of them
  said which component they came from. `.panel-kicker` is the other half of the
  same problem, copied into a second component with the rule left behind in the
  scope it came from, where it had been rendering as plain text for as long as
  nobody looked.
- A repeated recipe belongs to an owner, in this order: a primitive component,
  then an existing class in `shell.css` or `base.css`, then — only when the
  recipe belongs to no component — a new named class recorded here. It is named
  for what the thing is, never for what it declares; a per-property utility is
  the second styling system arriving under another name.
- Hashes, paths, and code use the monospace face — what a person compares
  character by character — except where they are links inside a text, which all look alike. A task's number is a name and stays in the interface font, on the
  graph and in the finder too. A timestamp is read rather than compared and stays in
  the interface font; six of them set in mono is what made the session ledger
  look like a log file.
- Text has three sizes. 13px is the interface: lists, tiles, tables, controls, labels and
  code. 15px is reading and writing, and the headings inside a card or a report. 18px is
  the name of the open object, once on a screen, and a space's on its card at home, which
  says nothing else; a section says its name in its tab, so nothing else in a section stands
  at 18px. The three
  stand 15 to 20% apart, which the eye tells apart; the six before them, 12, 13, 14, 15, 16
  and 18px, stood 7% apart where they met, and a screen of them read as one size drawn
  unevenly. Everything between two sizes is said by weight, by the three text tones and by
  room. When the content will not fit, reconsider what must be visible together before
  shrinking the type.
- 12px is the number inside a badge and nothing else. Every word a person reads is 13px or
  larger.
- A leading is a whole step of the four-pixel grid: 16px where a row holds one line, 20px
  for the interface, 24px for reading and headings. It is a ratio of the size and grows
  with it, so text at 200% keeps its lines apart; no box of a fixed height holds text.
- **A row stands on the four-pixel grid.** A row of a list, a board or a table is a whole
  number of 4px steps tall, so lists beside each other keep one rhythm. The insets come
  from the spacing scale, and a rule drawn between rows is taken out of the row's own
  inset. Rows had come out at 57.4, 74.5 and 117.4px from the leadings of six sizes.
  `production-type-scale.spec.ts` reads every text and every row of the main screens, on a
  desktop and on a phone.
- Weights come in three stops: 400, 500, 600. Seven ad-hoc stops (620, 650,
  680, 720, 750…) crept in and made near-equal text argue about emphasis;
  `check:ui-system` rejects a weight outside the scale.
- A scan surface — a board card, a table row — uses at most two type sizes: one
  for its title, one for everything else. Rank inside the row comes from tone
  and weight, never from a third size.
- A screen decides what leads, and on a scan surface one thing does. The
  `--font-name` role stands at 500, a step under a section's heading; what
  stops the work and who holds it take the muted ink, and identity and labels the
  tertiary one. The role stood at 600, which put 73% of a board's characters at a
  heading's weight while the same title in a list row stood at 400: earlier work
  settled how each fact is drawn and never which of them a reader meets first, so
  everything was shown at once at one weight. A second question a screen can
  answer goes behind one action rather than beside the first.
  `production-density.spec.ts` holds this where it is drawn.
- Use one figure style within a row. A label that wraps should not push
  its figure out of alignment with its peers. Volumes puts the number above
  the label. Metric groups align the figures below their labels.
- Name the module once in the workspace. A page does not repeat that
  name in a display heading, and a section heading inside a page is a section
  size, not a page size.
- A background refresh never blanks or rebuilds what is already drawn. The old
  projection stays until its replacement is ready, and a stream frame is
  written only when the payload actually changed (`EventFrames` on the server,
  frame dedup in the planning view). The degraded banner and the endlessly
  reloading graph were both this one invariant, violated in two places. It has
  a geometric half too: background work takes no room while something is
  drawn. It is announced to assistive technology, and said on screen only once
  it has run long enough to be noticed (the graph's re-layout after 600ms), in
  space the layout already holds — never as a line pushed into the flow, which
  is how a status above the graph moved the field 43px on every refresh, and
  never by putting "Loading…" in place of a list it is reading again.
- A first read of what a view shows, a space opened or switched to, takes the stage under
  the view's bar and never the bar: the controls that say how the work is looked at are the
  operator's, not the data's, and a switch of space that took them away for the length of
  a read read as the view being lost. What the bar counts it says only once it has read it.
- Every wait is one of these, whatever screen it is on:

  | What is waited for | What is on screen |
  | --- | --- |
  | The first read of a screen or a section | The outline of what is coming, in its place |
  | The next task | Its identity line and title at once, as the space already knows them, over the outline of the rest; a card read before, or ahead of the press, stands whole |
  | The next period, filter or scope of a report | The figures on show, dimmed, until the new ones replace them |
  | A write or a refresh somebody pressed for | The pressed control, busy in itself |
  | More of a list | The list, with an outline under it; a conversation reads its earlier part before its start is reached |
  | Long work of a known size | How much of it is done, in numbers |
  | A refresh nobody pressed for | Nothing |

  `web/src/shared/ui/wait/` draws them. A form (`waitForms.ts`) is the parts of a screen as bars
  and boxes, each where the part will stand and about as large, so the answer comes into a place
  already laid out: a board's columns, a list's rows, a graph's groups, a card, a conversation,
  a report, a table, questions beside their list, cards, settings, a document. A screen's form
  goes out towards the window's foot and gives nothing to scroll to, and on a narrow screen its
  rows keep what they say and drop what stands beside it. Over an answer kept from before a
  failed read `PlatformStatePanel` says so on one line, which holds «Retry» itself on every
  page: a card had the button on a row of its own under the line. A part of a page that failed to
  read says so with the same press beside its words (`ResultNotice`), and the press has one name wherever it
  stands. It never sends the reader to
  close and open the part, nor to a control elsewhere, and never tells a failed search as one that
  found nothing. That panel and the
  downloaded views take a form by name, a section stands in `WaitPlace`, and one that has to know
  about its own wait draws `WaitBlock`. Everything that stands in for something breathes alike
  (`waitBreath.css`), slowly, and stands still under reduced motion.
- An outline is painted only once the wait has lasted 500 ms, and then for at least 200 ms, with
  whatever arrives meanwhile held back until then; its place is held from the first moment, so
  nothing moves as it appears. `web/src/shared/ui/loadingPresence.ts` holds both numbers. The
  delay is 500 ms because that is the default of the spin-delay library and of
  Turbo's progress bar, and because Primer advises showing no indicator for a wait under
  a second. The minimum of 200 ms is the spin-delay default too; it keeps a read that only
  just outlasts the delay from flashing for a few dozen milliseconds. The earlier 300 ms
  delay was too short for a cold first entry: a reply that arrived just after 300 ms
  lengthened the wait by about 370 ms, in 2 of 10 cold board entries and 3 of 10 list
  entries. A switch of space on a two-megabyte board reads in about 170–200 ms, which
  the 500 ms delay also covers with room to spare. A search counts the delay from the keystroke.
- A place that stands over others keeps, while it waits, the height it had the last time on this
  device (`vWaitRoom`, `shared/ui/wait/waitRoom.ts`): blocks read each on its own used to move the
  ones below with every answer. The height is a guess taken only at the width it was measured at.
- A switch over content it changes stays where it was pressed (`vHoldPlace`): when the new content is
  shorter, the page keeps the empty room under it until the reader scrolls back up.
- A wait is not written on screen. Its one word, «Загрузка», "Loading", is for a screen reader:
  a view says it in a `role="status"` region that stands, empty, before the wait begins
  (`WaitStatus`), so it is heard once and only when the eye sees the wait; a section inside a
  view keeps the word beside its outline and announces nothing of its own, so one wait is not
  said twice. `aria-busy` only marks what is being read — most screen readers ignore it — and is
  absent rather than `false` when nothing is. Sixteen sentences had come to say that something
  was loading, and `check:ui-system` refuses another (`waiting-words.mjs`). Two things that are
  no read keep words of their own: the graph being laid out, said over the drawing after 600 ms,
  and a search told to open its first match.
- Before the application mounts, `web/index.html` draws the shell's chrome and nothing
  else: the rail with its mark and the outline of its first entries, the row of tabs and
  the workspace panel, each where the shell draws it, so the shell takes its place
  without a jump and a slow bundle never leaves the bare ground on screen. The desktop
  window's starting page draws the same chrome while it finds the server. After one
  second the mark pulses in the panel. It stays still under reduced motion. A restart
  names the operation immediately and a failure keeps the recovery actions. Neither page
  draws a row of content, a count or a word of what the workspace will show: loading the
  code is not a read, and the board's own read wait is the rule above, unchanged.
- Once the application mounts, a late answer never moves what is already drawn. The context
  bar of an address still being restored stands inside the workspace box, where the open tab
  draws its own. The rail keeps the room of its four built-in destinations until the module
  list arrives. Until the context says which store can be written, the board's bar keeps the
  place of its action empty and does not say that a right is missing.
  `web/tests/browser/production-open-shift.spec.ts` opens the board and the settings on slow
  answers and bounds the layout shift.
  `web/tests/startupSkeleton.test.ts` holds the two pages to one set of rules, and
  `production-first-launch.spec.ts` holds each part to the shell's box within half a pixel.
- A window made narrower scrolls nothing for the keyboard, since the reader may be reading.
  A focused choice it left past the screen's end comes back into sight with the key that opens
  its list (`showPressed`), so a list never opens beside nothing.
- The first screen downloads what the shell and the board draw, and nothing else. The
  card, the list of questions waiting for an answer, the graph, Settings and Analytics
  each download behind `web/src/shared/ui/lazyView.ts`: the card once the board stands and
  the page is idle, because opening one is the board's first action; the questions when
  their section first opens, beside the read that opening starts. One opened before its
  code has arrived waits as its first read does, under the outline of the view in the place it
  will stand — the drawer, the stage or a page's own inset (`WaitPage`). One whose code
  failed to arrive, as it does while the connection is lost, says so with «Retry» and asks
  again by itself, so it comes back with the rest of the screen. A view that
  draws its own frame around its own waits hands that frame to the boundary (`frame`), and
  the download's wait and failure stand in it: the card's stand in the headless frame it
  draws while its record is read (`InspectorWaitFrame`), with its bar and Close from the
  first frame, so the outline does not move when the card's own wait takes over. Only what is
  drawn inside such a place goes behind that boundary: a component that stands closed
  beside the shell, such as a dialog with its frame, would draw that wait in the shell's
  flow. `production-lazy.spec.ts` holds each of them.
- Interface copy leads with the useful action, state, or cause. Do not append
  self-justifying capability disclaimers, restate the inverse state, or use
  vague quality claims. Name a concrete boundary only where it changes the
  user's decision.
- Warning color and icon already establish attention. Do not add meta-headings
  such as “Why this needs attention”; state the concrete cause and recovery
  action directly.
- A number belongs to the thing it counts. `space-between` on a row of two
  related elements is not a layout decision, it is the absence of one: it sends
  a count to the opposite edge of the label it describes, and a column of such
  counts reads as a table nobody drew. Push apart what is genuinely two groups;
  keep a pair together with a gap.
- And the layout is what places it. A translation names the label alone;
  `CountBadge` carries the value beside it. `"Skills · 37"` welded the two
  together inside the string, which reads as a tab rather than as a fact and
  leaves no way to weight, wrap or move the number. The exception is a count
  that travels inside one control's own name — a segment of a segmented control
  is a single accessible name with no layout inside it, and there the separator
  stays.
- Content is never cut off silently. A box that clips without an ellipsis, a
  line clamp or a scrollbar has lost something the reader cannot know about, and
  the usual cause is a track that cannot be narrower than its own contents:
  `grid-template-columns: minmax(0, 1fr)` rather than the implicit `auto`, and
  `min-width: 0` on a flex child that has to shrink. What gives way first is a
  decision — a long agent name yields before the word that says what is
  happening — and it is spelled as shrink factors rather than left to chance.
  `tests/browser/overflow.ts` reads the browser's own answer on every module at
  two widths; it is the only check here that can see a defect no element's
  declared style is wrong for.
- A word whose neighbours centre on its letters is trimmed to them, by one class:
  `.trimmed-word` in `shell.css`. The trimmed box is the capitals' height, from the baseline
  up, so marks above the letters and descenders stand outside it and anything that clips at
  it cuts them;
  a card's words were written with the trim and an inherited `overflow: hidden`, and every
  «Высокий» read «Высокии». The class says the trim and the sideways-only clip together, and
  `check:ui-system` refuses `text-box` anywhere else. `production-card-alignment.spec.ts`
  holds the rest: a word's own box or an ancestor's that would still cut it.
- A row that carries anything but text aligns by centre. A flex or inline-flex
  box hands its baseline to its first item, so a row aligned by baseline lines
  its neighbours up with a 5px status dot or the bottom edge of a 13px icon
  rather than with the text beside it. Baseline is for a row that is text and
  nothing else. An icon that ends a line of words centres on that line, and on
  the first line once the words wrap, not on the middle of the block they make:
  a review group's chevron stood half a line under the title it ends. One rule
  does it, `LineEnd`: it holds the icons and lends them the baseline of the
  line they end, an unseen space centred where their targets are, and the row
  aligns by `first baseline`, which here aligns a line with a line. A target
  taller than the line moves the words down by half the difference rather than
  rising above the row, so each target keeps its size; a head of one line is
  centred on its icons as before. Aligned to the block, or started at the top
  in a target taller than the line, an icon stood 4–14px under the first line
  of an entry's head, a review's point and a field's label. An option's press
  that opens its description ends its label the same way, in a question and in
  a list under a comment, where a margin had left it 1.5px above the first line.
- A work item's marks read in one order on every surface, and one owner draws them
  (`FacetMarks`, `MarkHead`, `drawMarks.ts`): the kind, the number, then the priority,
  the state, the readiness, the labels, the holder, the parent and the steps
  (`FACET_ORDER`). A surface chooses which marks it prints, never their order, so a
  tile, a list row, a graph node and the hover card read the kind, the number, the
  priority, and the card's head the kind and the number. A search result still lays
  out its own lead, the priority first, and is the one surface that does. A mark's glyph stands in a box that is a line of the mark's
  text, and the mark lines that box up with its word by their baseline; so the glyph
  stands on the same middle as its words on every surface, and on the first line of a
  word that wraps. Centred on the line box instead, a glyph stood 1px high on a tile,
  2–3.5px off in the hover card and up to 3px off on the graph, a different amount on each.
- Every sign beside words — a mark's glyph, a state's dot, a chevron, the session's sign in
  the side panel, on a tile and on a graph card — stands its middle on the middle of the capitals of its
  line, `--size-text-middle` (`0.5cap`) above the baseline, and a box that centres a word
  trims it to its capitals (`.trimmed-word`). The capitals are the reference because the
  lines a sign stands beside are a reference, a number or a word that starts with one, and
  the middle of the lowercase letters, where `vertical-align: middle` and the x-height trim
  put signs, stood them 1–2.5px low beside a reference on every surface but the side
  panel. `production-card-alignment.spec.ts` measures the card and
  `production-sign-middle.spec.ts` every other surface, at 1280 and 390px in both languages,
  within half a pixel.
- What a block in a column draws first stands on the column's edge. A bare
  inline control may offset its hover inset (`--space-fill-inset`) only where
  the column has room for the whole fill and focus ring. At a scrolling edge
  keep the target inside the column. A mark in a target larger than itself
  stands on the edge and the target reaches outward. Inside a panel with a surface of its
  own, a menu, the headings take the rows' inset instead. A chain's rows once stood 8px in
  from their headings, a session 8px in from its label and a step's box 6px in from the
  checklist's heading, three edges in one column; a list without marks is no indent either,
  where a question's conditions stood 20px in from their label, and a refusal's list of the
  work it would cancel 20px in from its first line. `production-card-list-edges.spec.ts` and
  `production-question-cancel-edges.spec.ts` measure them. A row whose box is drawn in every
  state, as Analytics' rail entries are, and a table row, whose cells are the table's columns,
  draw that box first: the box stands on the edge and its words take the inset inside it, since
  a box that reached past the column in one state read as an entry pushed out of it
  (Analytics). A question's options and findings are such rows, on a ground in every state: the
  ground stands on the edge and the box is 12px inside it. A ranked row draws no ground at rest,
  so it takes the inset outside the column as other rows do: its name and its bar start on the
  heading's edge. Inset inside, every ranked name stood 8px in from its section's heading, in
  the page and in the value panel.
- Summaries in the inspector and Analytics share `metricGroup.css`.
  Each value starts under its own label. In one row, all values start at the same height
  even when one label wraps. Test long translated labels, missing values and the occupied
  width of each figure in the actual panel. A check for horizontal overflow alone misses
  ragged columns and detached units.
- A text action aligned with the first letter of a paragraph uses the flush text
  button. Its hover fill stays inside the column, including in a narrow panel.
  Keep a section's actions in the section whose content they affect.
- A section of the card that holds a list folds by its heading (`CardSection`): the heading's
  words and its count are the press, and the arrow after them stands at rest in the quiet ink, open
  and folded alike. Shown under the pointer alone, as over the left panel's two headings, it left
  the fold to be found by chance on every card. Folded, the heading keeps its count, and the
  section's actions go with what they act on. The fold belongs to the section and not to the
  card: put away once, it stands folded on every card, kept on the device (`useKeptOpen`).
  What leads into a folded section opens it for that visit and leaves the reader's fold as it
  was. The description and the talk do not fold: a long description is cut to its beginning by
  itself, and the talk ends the card, where links and answers lead.
- A disclosure button starts at the column edge. `VDisclosure`, chain details
  and additional chain members keep the 8px inset (`--space-fill-inset`) inside
  the button for its hover fill. Long summaries may wrap. The leading chevron
  uses `disclosure-closed` and `disclosure-open`, whose strokes start at the
  same edge of their square, so the label stays put as the chevron turns.
  The chain's Done toggle shares its edge with the other groups' status dots.
  Leading or trailing, the chevron's middle is the middle of the first line's capitals, and the
  two stand in the middle of the fill the press takes on hover.
  A trailing chevron on a full-width disclosure points right when collapsed
  and down when expanded. Its hover fill and focus ring stay inside the column.
  `production-card-list-edges.spec.ts` and `production-settings-layout.spec.ts`
  measure the control and the drawn stroke in both states.
- A box that scrolls holds what is placed inside it: it is the containing block of its
  absolutely placed content (`position: relative`). A label only a screen reader hears stood far
  down a question, was placed against the frame around the question instead, and stretched that
  frame to twice the window: the page had a scroll bar of its own beside the question's.
  `check:ui-system` refuses a scroller that holds nothing.
- A tab left behind keeps its scroll places and costs the window nothing: its content is not
  laid out until it is shown again. What changes a width (the divider between two panes, the
  edge of the rail) therefore follows the pointer in every place alike, and nothing moves a
  guide line and waits for the release. What is on show takes its new width as the edge moves;
  a board's tiles out of sight take it when the edge is let go, since they cost most of each
  frame (`movingEdge.ts`, `production-board-edge-drag.spec.ts`). What measures itself to choose a
  layout chooses when the edge is let go too (`atEdgeRest`): a section's tables keep their step and
  take the width in it, and a period's bar gives up more only once it runs past its end. Each choice
  laid the page out several times over, 140ms a step where a frame has 16.
- A module that takes the whole of its frame stands out of the frame's flow (`ModuleFrame`), so
  its page is laid out once, at the frame's own size. In the flow the frame was measured first
  with no height and then with its own, and a page that asks how tall its room is had everything
  in it styled again each time: 60 to 500ms for a change of one button, whatever had changed, and
  the timeline moved in jerks. `production-analytics-timeline.spec.ts` compares the cost of a
  small change with that of a new width.
- What is read stops growing before the panel does, and stands in the panel's middle. A page of
  figures or lists is 1296px wide (`--size-page-column`), the settings 800
  (`--size-form-column`), a card, a conversation and a question 688 (`--size-reading-column`). The
  board, the list and the graph take the whole panel. The width that counts is the panel's, so two
  cards side by side are laid out as one is. A table is scanned across rather than read along,
  so in a conversation and in a card's description one wider than the text starts where the text
  does and runs on into the empty margin past its end; it scrolls in its frame once that room is
  spent. The room beside the column is padding (`--space-page-start` and its kin), so a page still
  scrolls at the panel's edge. Six files each had a limit of their own at the left edge, and a wide window left
  everything beside it empty.
  `check:ui-system` refuses a width of a page spelled in a file.
- Vertical rhythm inside a component is one `gap` declared by the container,
  never a margin per child. Three regions of a card each setting their own
  margin is how the card came to read tighter at the top than at the bottom
  with nothing owning the answer, and a bottom margin on a list item is what
  made a goal's group inset 8px at the sides and 16px underneath. One container
  holds one of the four levels of the spacing rule above, so a container whose
  children are of two levels nests the lower one in a container of its own
  instead of spacing both with one gap: a quota window laid its heading, its
  bar, its facts and its caption 8px apart in one column, and nothing in it said
  what belonged to what.
- Omit a caption only when the value and context identify the field
  unambiguously. Keep the accessible name in either case. A project and a
  label can share a name, so show the field names in the composer.

## Shell and navigation

The expanded navigation shows icon, label, and optional count, and the count
stands next to the label it belongs to. It sat in a track pushed to the rail's
far edge, which put a two-word entry's own number an inch away from it and made
a right-hand column of six numbers that means nothing read on its own. In the top
bar the icon and the count share one line and are centred as a pair. The conversations
and waiting questions remain directly reachable even with the sections menu closed.

Work, Analytics and Settings own distinct icons. Settings is a destination like any other, in
the navigation landmark, and stands in the rail's footer at its floor, under the
connection state and refresh. It stood under the last navigation group, so a long
list of work going on now carried it into the middle of the rail and a short one
left it half way up; in the footer it is in one place whatever the list holds, and
a lost connection said above it does not move it. A lost connection is said there
and only there: the dot and the word change, the tooltip says that the app
reconnects by itself and what the button does, and assistive technology hears
it once. On narrow windows the same control stands in the top bar, outside the
sections menu. It has a full touch target and leaves the workspace in place.
While the connection is lost, the conversations’ button can drop its label to make room for the
warning and both counts. On recovery, focus on the warning returns to the sections
button. The connection word is gone, so a press on the dot while the
connection is lost opens the same sentence in a panel, which keeps the refresh
as its one action; the wide rail refreshes on the press as it always did. A
paragraph about paused updates once stood in the flow over the views and moved
the board and the graph 46px down for as long as the server
was away; a card read that never reached the server names the connection the
same way, not a record that could not be loaded.

The logo and «Home» in navigation lead to the same page and tab. The home answers, in this order,
what waits for the owner, what they were at, where to go and what came to an end while they were
away. It holds four blocks and nothing else: no greeting, no counters, and no work under way,
which the panel beside it already shows.

- «Waiting for you» takes two thirds of the first row: the first five of the questions, the
  sessions stopped in their client and the results to accept, from every space, whatever the
  section «Needs my answer» is narrowed to. It counts what the rail counts. While both kinds
  wait, a switch narrows the block to one; with more than five, «Show all» opens the section. A
  question opens where it is answered, a session opens its conversation.
- «Opened recently» takes the last third: the five tasks and conversations opened last on this
  device. A subagent's page belongs to its conversation. Narrower than 900px the two blocks
  stand one under another.
- «Spaces» holds a card for every space, in the directory's order, four to a row at the page's
  full width and 20px apart. A card is the space's name and key in one title, «Example / MAIN»,
  4px on each side of the slash, at 18px, and the card whole is the link that opens the board or resumes
  its tab: nine buttons «Open space» under nine names said one thing nine times. What stands in a
  space is its board's to say, so the card counts nothing and names no project. The gear comes up
  on the card under the pointer and the keyboard, only on a space of the main store. «New space»
  stands once, in the block's heading. The grid cards used to hold eight state counts, a list of
  projects and a digest each, and nine spaces filled two screens with numbers nobody compared.
- «Latest events» answers a reader who comes back, from the main store, as one of three lists.
  - «Outcomes» are the ends of work by the day: a task done, cancelled, blocked or handed over for
    a check, and a goal filed. A day's heading carries its totals, and under it stand the five
    goals that moved most, the newest end first: each row says its time, and an order the times
    contradict reads as no order. What ended under a goal is told in the goal's row, «Under it: 6 done,
    1 to review»; a task of no goal has a row of its own. Each task counts once, on the day of its
    newest end. The block opens on the last two days with an end in them, «4 more» opens a day
    whole in place, and «Show the day before» adds one, up to seven. The list used to hold the
    newest seven ends, which on a night of a hundred was the last quarter of an hour of it.
  - «Replies» are the agents' answers not read yet, seven of them: how each begins, on two lines
    under the conversation's name. A press opens the conversation and takes the row away, and «Show
    all replies» leads to «New» of «Needs my answer».
  - «Course of work» is how the work goes: filed, moved, asked, answered, reported, one row for
    one write to a task. Links, steps and claims are the card's to tell. It shows seven rows, and
    «Show more» adds twenty in place, up to 87: further back is the card's history.

  With more than one space, a choice narrows every list to one. Both choices are kept on this
  device; a space that is gone reads as all of them. A new choice starts from the top again.
  A list left for another is kept as it was read and reads itself again on the return, so a turn
  of the switch shows rows at once, and the block's head stays where it was pressed.

  The lists read themselves again while they stand open, and what is new comes on top. A row of
  the page under the pointer stays where it is: the page scrolls by what came above it, and a page
  with nothing left to scroll by grows for it. A press meant for one row used to open the one that
  had just come in its place. Rows scrolled into, with the list's start out of sight, stay as well.
  Read from its start with the pointer elsewhere, the list moves on. While the reader is among the
  rows the last ones are not dropped for the new, so «Replies» and «Course of work» grow past seven,
  and are cut back once the rest is out of sight.

Every row of the page is one template (`HomeRow`): a name of up to two lines to open, one quiet
line of what it is and where, two for an answer's words, and how long ago at the end. A list is
one ground (`.home-panel`) with everything that is its own on it: a day's heading is a band
across it, and the way to the rest of the rows is its last row (`HomeMore`). With the heading
above the ground and the press under it, a block read as three things. Each block reads, waits, is empty and
fails on its own (`HomeState`): a wait shows the outline of the rows or the cards the block
holds, a failure says what was not read beside the way to read it again, and an
absence is one quiet line. A wait takes the height the block stood at last on this device, at the same
width (`vWaitRoom`), as the panel's list of spaces does, so an answer moves nothing under it. An address that names a space this workstation lacks stands on this
page, saying which space is missing over the spaces there are.

A board has no scope choice: its tab names the space, its filter narrows it to a project, and
another space is opened from the panel or the home. Narrowed to one project by its address, it
says so twice while nothing is open: the tab names the project after the space, by the name a
reader knows and never its id, and the first chip under the bar, «Проект: Alpha», gives the whole
space back. A report opens both labelled scope choices
from the first control of its bar and Participation from the row of its sections. The button says
the space chosen. Place the space actions below the choices, only for a space the dialog can act
on, and separate creation from configuration. The first choice is «All spaces» or one space, named
by its key with its name under it.
The second choice appears only in
a space with more than one project to choose, and an address that
narrows to a project keeps it on show: «All projects» names the current space on its second line. Local projects
come first. External projects follow under the heading «From other spaces», and each names
its source space, for example «From SIDE».
Choosing it filters the current space. The new work form shows the same project and
source and submits the selected identifier. The form names an external project's home
in its title when the new task will open there. A task under a parent stays in the parent's
space. The board, the list and the graph show the work of the scope chosen. Saved views
belong to the space, so narrowing it to a project keeps them. A space or a project the
address names and this workstation lacks stands in its choice marked as missing, and
cannot be chosen. An address in the retired form, which named a project alone, opens
nothing: it says it is unavailable and offers «Choose a space», which opens the first
choice, and it carries none of its state or open card over. After the choices, where a
writable space of the main store is chosen, stands the menu «Space actions». It offers
«Configure space…» and «Add project…». The latter focuses the search above the project list. Inside a
folder draft, Enter adds the project to the draft. The outer save waits for that draft
to be added or cancelled. «New space…» stands last and requires a writable main store;
with nothing else to offer, at all spaces for one, the bar has no menu, and a space is created
from the home or from the panel's «+». Where the workspace is 586px wide or
narrower, the two choices stack at its full width and the menu stays on the space's line,
after it.

The space window creates a space of the main store and edits one, as one dialog with one
save. «New space» above the cards and «Create a space» in the empty state open
it for creation, which takes two steps: the name and the key, then the projects. «Next» waits for
a name and a key that can be sent. The second step opens on the search for a project and can be
left empty: its button then says «Create without projects». Nothing is written before that button,
«Back» keeps everything chosen, and a refusal of the name or the key returns to the first step. An
edit shows both parts at once. On an editable card, the «Configure space» gear sits in the
top right beside the heading. Its hint and accessible name include the space key.
The rail and the scope controls also open the window. An attached
store is read-only, so its cards have no settings gear. Under
the cards a quiet line names the registered projects that are in no space, and only while
there are some and the registry could be read; it stands twice as far from the cards as the
page's head does, so it does not read as one more of them, and each name keeps to one line
while the line has room for it, rather than breaking between two, with a comma and a space
between names. The empty state names them too, under «Create a space».
The window holds the name, the key, the space's projects and its workflow, which it names and
does not change, and keeps its scrollbar's room from the start, so a list that grows past the
window narrows nothing. A new space's key is the server's for the name until the reader types
one; a Russian name gives the Latin letters it sounds by. A name the server derives none from,
one of digits or in another script, leaves the field empty, and so does a server that did not
answer: the hint under it states the key's form. It is no error, since the reader has typed no key
yet, and the field said so in red before it was touched. The key's
field holds the room of every hint and reason it can come to say from the start, the hint that
names the key as wide as the widest key, so a reason appearing or another taking its place
moves nothing under the field; given room only while it stood, a reason a line longer than the
hint pushed the projects down at 390px. Check a typed key against the main store's
other spaces before saving. Keep the name and projects if a competing save takes
the key in the meantime, and let the reader choose a different key. Keys in
attached stores do not block a save. A key typed in place of the space's says that the
space's projects move to it; an emptied one gives the key's form instead, since there is no key
for them to move to. Show the saved name and key in the window title. Once the space has issued
a number, remove the key field. A renamed space says
that what names the space by its name will no longer find it under the form, over the foot's
buttons, from the first letter typed, and the foot's buttons go down by those words while the
form above stays where it stood in the window; no room is held for them, since held over the
buttons it stood there as a blank of some 100px while nothing was renamed, and held under the
name, as a gap between the name and the key farther than between any other two fields.
The projects stand one a row, by name as the interface's language orders names, whatever the
browser's language is, so a Russian interface puts Cyrillic names before Latin ones: a radio
that makes it the default, on the name's first line however the name wraps; its name and marks beside the remove control, with its folder right under it as one text,
cut in its middle so that its last folder, which tells one project from the next, stays
whole while the row has room for it, and shown whole in its hint, its «…» against that last
folder in every row: given the whole room before the last folder, the cut start hid whole
letters and left what was left of one empty after its «…», from none to some 8px; a last
folder cut too leaves the start its first letter and the whole «…», which a fixed share drew as
the letter and one dot; and its remove. The radio is named by the project's name and described
by its folder, so a reader walking the radios hears which folder each one is, and focus a key
brings onto it lays a cut folder whole (Hints). A focused remove that leaves with its row hands the
focus to the next row's remove, else the one before, else to «Add project», where the page lost
it. The first project added becomes the default. New rows take focus, and in an edit they carry a
draft mark until saved; in a new space every row would. The Projects heading offers help on the default folder.
Exclusion asks before changing the draft. For a departing default the next row, or the first
after the last, is proposed, and the reader can choose another before confirming. The last
project leaves the space without a default. Below the rows, «Add project» offers
a search for a registered project and a way to create one from a folder.
Search the projects the space does not have. Prefer name matches to folder
matches. Within each set, list unassigned projects first and explain the
effect of moving one from another space. Wrap long folder paths.
Another space's default that space keeps others beside is listed with its reason and
cannot be chosen. «New project from folder…» takes the folder's path, a name and an identifier,
on a ground of its own so that its own two buttons do not read as the window's foot; the folder
suggests its own name as the project's, in any script, and that name in an identifier's form,
each until the reader types one. While the registry cannot be read the window says so in place
of the projects, and an edit waits, since its save would leave the space with none. Only a
space with no work items offers «Remove space», at the start of the foot, and it asks in the
window before anything goes; where the foot cannot hold all three, the way out and the save
change lines together. A refused save keeps what was typed and says why, in the reader's
language, at the end of the form, and while the form is longer than the window at its lower
edge right above the foot's buttons, so it is seen with nothing scrolled, under a hairline of its
own, as every dialog's words there: without it «enter a title» stood under another field's label
and read as that field's. Where both stand,
what a rename says stands over the refusal, which keeps the place nearest the buttons. A save
whose space stood while the registry refused its projects says so above the fields and turns
its button into «Retry binding», which saves the same draft as that space's edit and never
creates a second one. After a save the shell follows the space: into a new one, onto a changed
key, and to «All spaces» from a removed one. Where the dialog is under 520px wide a project's
folder goes under its name.

The chrome says only what it has read. Until the module list names the module, its
title stands empty; until the spaces are read and the
place a launch comes back to is restored, the space choice keeps its box and paints
nothing, and the rail marks no entry as current. At launch it once said the module's id,
then «Global» and «Work» as current, and then wherever the app actually came back to.

Keep the same order of product destinations in the desktop rail, its folded
icon strip and the phone menu, as one list without group headings: over one to three entries a
heading said what the entries say. The reader can move a destination
with Alt+Shift+Up and Alt+Shift+Down. Beside each visible name, offer
the same moves and a reset in a separate menu. Keep focus on the moved control
and save the order on this device. The sections of Analytics move the same way. The grip that
opens the menu is the pointer's and no Tab stop: the row itself opens the menu with the right
button, the menu key or Shift+F10. With a stop at every grip, Tab took two presses for each of the
nineteen sections of Analytics on its way to what they show. The controls lie over the end of the row, whose ground runs
from edge to edge. Settings stays in the footer.

Drag a grip to move a destination, either section or a space
within its list. Release over a peer to take its position. Escape or release
outside the list cancels the move. Press the same grip to open its menu. Under a finger the
button opens the menu first, so there it is drawn as «…», though it drags too.

Under the destinations the panel holds two sections, «Spaces» and «Conversations», as the
clients agents run in do. The first is where work lies, the second is who is at it. They
replaced a queue of tasks, sessions, folds and pinned items beside a tree of spaces with their
conversations, where one conversation could stand twice under two names and a reader could not say
what the two lists were for.

Both headings are one control: a press folds the section, and its arrow comes up under the
pointer and stays while the section is folded. The reader can swap the two on this device. The
panel scrolls as a whole, under one bar, so no section has a height to share out.

«Spaces» lists names. A name opens the board; its menu configures the space, adds a project and
moves it; «+» in the heading makes a new one. The first five in the reader's order stand in sight
with the one on show, and «N more» opens the rest and stays open on this device: all of them would
push the conversations out of an ordinary window. The board on show marks its space, and a
conversation on show marks itself, never both.

«Conversations» lists the conversations of every space, one row each, whatever tasks each holds;
a held task whose session is not known has a row of its own. It takes its order from what is going
on: a conversation that asks a person, then pinned work, then what is under way, then the latest.
The reader cannot move a row, since the order is the news. The first ten stand in sight with every
one that asks and the one on show, the rest behind «N more». The search looks through all of them,
by name, task, reference, space and folder. Under what it finds there stand the conversations whose
client is closed, found by the server by their name and folder, eight at most, each with the day it
began: a person looks for a conversation here, not for an open client, and «No matches» was false
of one the home page named a click away.

A row is a sign, a name and one line. The name is the client's own title for the conversation, the
same words as on its tab, a card or a question. The list is drawn once the names are known or after
half a second, and a name still being read then stands as an outline (`AwaitedName`), so no row
appears under one name and changes to another. A list the server never sent says that the
conversations could not be read, and the way to connect again stands at the rail's foot. The sign (`SessionSign`)
turns for work and for agents at work, asks in the warning tone, and is a check for an answer the
reader has not opened. Opening the conversation, or having it in sight as it answers, takes the
check away: from then on the answer is no news here, on the home page and in «Needs my answer»
alike (`useSeenTurns`). The line says, in this order, the state in words,
how long, the first task's number with how many more it holds, a mark with the number of agents, and
for a conversation without a task where it runs, unless the folder is its name already. Work under way has no word, since the turning sign
says it. A fact that does not fit is dropped whole, last first, and only the place is cut. How long
is the largest whole unit and moves once a minute.

What a session does is found by one rule (`sessionDoing`) for this row, the sign before a
conversation's name, its card and the line under its log. The session's own turn speaks first. A turn
that is over while its agents work says that they work, and where no turn is known, the records of the
frame speak: a session with none of them at work has «no sign of work», never «active». An agent has
no turn of its own, so it counts as at work while its journal is written, and for two hours after, as
the service counts it: one that was cut off leaves no end. The button of a conversation's agents says
how many of all of them work, «1 of 12», beside the turning sign.

A press opens the conversation; the number opens the task's card. Everything else is in the row's
«…», which lies over the end of the line and comes up under the pointer and the keyboard
(`reveal-over`), so the name has the whole width: the client the conversation runs in, the pin, and
the latest ten of its tasks, a line each. A row's accessible description says all of the line in
a sentence, with every task by its name. A row under the pointer or the focus stays while it
fades from the frame.

A list that goes on under the rail's foot fades over its last 32px, a line's height and more, and
stands whole once it is read to its end or has nothing to scroll: cut there by half a row, it
read as a fault of the drawing.

On the folded rail the spaces open as a menu beside it and the conversations as a panel over the
page, so the rail stays folded and the panes keep their places. In the top bar «Conversations»
with the number under way opens the same panel, whose rows and menus are a finger tall.
The lists use the latest live frame. The shell opens its own stream at startup and closes it when a
visible board delivers the frame. A board gives up its stream while both it and its cards are
hidden.

The workspace keeps boards, reports, cards, conversations and linked documents in
tabs for the life of the window, a refresh included. Each group owns an ordered strip and
its selected tab. Selecting an open tab restores its contents. A refresh brings back the tabs,
their order and groups, with each panel's scroll position; the divider takes its middle again.
An address opened anew shows its own tab from the start, or where the address asks, and a kept
position comes back only at the address it was left at.
A tab nobody opens after a refresh reads nothing until it is opened. The list belongs to its
window: two windows keep two lists, and closing one ends its own. A section the server no
longer lists loses its tab. A card whose task is gone keeps its tab, which says so.

A space's board is a tab per space. Any other section is one tab: another space or project
chosen in its bar shows in the same tab and keeps the period and what else means the same
there, while a filter naming one space's labels, projects or tasks stays behind. «Needs my
answer» is such a section and has no scope bar: its own menu and chip narrow it.

Choosing a tab, opening one and closing the one on show are steps of the browser's history.
Back returns to the section, its tab, its filter and its place, from another section and
from a conversation alike, and opens a tab closed since again. Forward does the same.
Back over the opening of a tab gives the focus back to the row of the rail that opened it, unless
the reader has put it elsewhere outside the workspace.
Give the active tab the ground of its panel. When several groups are visible,
mark the selected tab of the current group with an accent along its top edge.
Keep keyboard focus on the same strip after a local reorder, even when another
group owns the address. A glyph distinguishes the kind of material. Let names
use the available width before clipping. Where names
start alike, keep enough of the beginning to recognise it and show the word
that tells them apart. A card's tab says its number and the beginning of its title.
The board the selected card stands on, or else the strip's first board, keeps its place in the
order and stays at the strip's start while the others scroll under it. A strip under
640px has no room for it beside the tab being read, so there it scrolls with the rest. Bring
the selected tab into view, clear of that board. Each close belongs
to its tab. Keep the last module open and put
only pane layout commands beside the strip. A reader in a tab keeps its actions
and return path. A separate dialog keeps its own title and close button.
A card keeps its draft across switches and asks before closing with unsaved edits. The question
offers to keep them, «Сохранить черновики и выйти», for as long as the window is open: the description, a comment with the condition it is about, a
reply, an answer and an outcome with the move it was written for all come back when the card opens
again, after a reload too, and are gone once sent. «Вернуться к правке» puts the caret back in the
field last written in, not on the button that closes.
Escape closes the card when no popup or dialog has taken the key. A conversation
and its documents keep their paths and session identifiers out of the address and out of the
window's title, both of which the browser keeps in its history. The step such a tab
makes repeats the address under it and carries the tab's number in this window's list.

When a tab leaves both panes, hide its dialogs, release the keyboard and scrolling,
and dismiss open menus and option lists. Preserve the form and return focus to the
previous field if it is still usable. Closing that tab first brings its form back
for an explicit choice. A card can use its board's data while the board is hidden.
Only an explicit **New task** command in the finder brings the board's form
over that card. A confirmed creation on a hidden board reports the new reference
without moving the reader. Refresh the destination board when it returns.

Open a new task in the group of the link, or in the active group for an
external address. If the task is already open, select its existing tab and
keep the draft. A task read on from another, by the arrows of its place in the
view or by a triage decision, takes over that task's tab instead of opening one:
ten cards in a row leave one tab. Back and Forward walk them there, unless a
draft in the tab would be lost. Only an explicit move or split puts a new task beside its
board. When both are visible, give that card the
selected surface tone and keep the text identifying it as open beside the board.
When the board narrows to make room, keep the chosen tile in sight. Once
open, leave horizontal scrolling to the reader, even after a refresh or resize.
Use the surface and type for the current tab too. Keep outlines for keyboard
focus and the forced palette. Restore the source when the reader closes
the new tab in the same group. Keep a card's
conversation in a tab too. Open the full conversation from a question or
an author's name in the workspace. Keep a way back to the questions and
the draft answer. A conversation is read in a tab alone: a second reader in a dialog was one
more place for the same reading to differ. When the pane changes width,
keep the reader's place in the conversation. Follow the end only while
the reader is there.

Dragging along the tab strip changes its order. Once the drag starts, keep a
copy of the tab under the pointer at the original grab point, including its
icon, distinguishing words and unsaved change mark. It travels even between
drop targets and stays inside the window as the strip scrolls. Leave the
original in place. Show one preview at a time, at the prospective position
on the strip or over the area the pane will occupy. Keep other destinations
quiet. A drop in the centre of another group moves the tab there. A
drop along a strip chooses its position. The left, right, top and bottom
targets split the destination when there is room. Each group needs 360px
across before a side split and 240px vertically before stacking, plus the
12px divider between groups. Moving or closing the last tab of a group
gives its space back to its neighbour.
Apply the move on release. Cancelling a drag, including with Escape, leaves
keyboard focus on the selected tab even when another tab was dragged. Offer reordering
and splitting in the selected tab's layout menu. Alt+Shift+Left or Right moves a tab
along the strip. Show on the right places another tab beside the selected one. The divider takes a
drag or arrow keys. Swapping the panes keeps both reading positions. When there
is too little room for the layout, one strip gives access to all tabs.
Restore the groups, their selections and the divider positions when space
permits. Show one pane joins all groups and keeps the tabs open.

The rail's width is the reader's. Its right edge is a window splitter, the same edge a
drawer is resized by: dragged, or stepped 16px by the arrow keys, Home and End taking it to
its narrowest and widest. During a drag the rail and the panes follow the pointer live, one
reflow a frame, and only the panes in sight take part. Escape cancels the
drag. Folding and unfolding at the edge take effect immediately.
The expanded rail starts at 260px: 12 more would show the last letters of Russian's longest
states and take from the task list its «Project» column in a window of 1600px. It goes no narrower than
200px and no wider than 480px or than leaves the workspace 500px. Dragging
past the lower limit folds the rail to 64px. Enter on the splitter or the
button at the foot toggles that icon strip. Remember both the folded state
and the last expanded width across reloads, including the startup screen. A
name the rail still cuts short says itself whole over its own place, reading on past the
rail's edge from where it stands (Hints). At 760px and narrower the top bar
leaves the workspace its full width. With two panes, keep navigation on top
until both 360px panes, the 12px divider and the rail can fit together.
Allow 64px for the folded rail or the reader's chosen width for the open
rail. Dragging its edge stops where the pair needs the remaining width.
Return the rail when space permits or the reader joins the panes.
The top bar's labelled controls open the sections and the conversations in separate panels. The
answer count and its button stay in the top bar, reachable without opening either panel.
On the narrow Work bar the current view keeps its name. If the context and
the tools would crowd out the view in a short window, the main column
scrolls and the view keeps room for its heading and a card.

The connection's state shows in the foot only while the connection is lost. Connected, the
streams bring every change as it happens, so a green dot and a refresh nobody needed stood at
the foot of every page; connecting is the moment a page opens, and showing it would only
flash. Lost, the foot holds the state, the reason in its hint and the refresh above Settings,
with a rule over them; connected, it draws no rule. Beside Settings stand «?», which opens
«Keyboard shortcuts», and the rail's fold: a row of its own took the height of a space's name.
While diagnostics holds a remark the reader has not looked at, Settings carries a dot in the
warning colour, and so does the button that opens the sections where the rail is a bar; its
hint and its accessible description say how many remarks are new. Opening Diagnostics takes
the dot off, a remark that is new or got worse brings it back, and other figures in the same
remark do not. The page asks for a check by itself only while it is in sight, a minute after
it opened and then at most once in six hours for all windows of one browser or app, since a
check reads the whole store.

The shell owns one page scroll surface. Horizontal scrolling belongs only to a
data region that genuinely needs it, such as Kanban lanes or a wide table.

## Shared component grammar

- **Table in a text:** a table keeps each cell on one line while the table fits its text's
  column. Where it does not, a column gives way down to 32 characters, and beside other
  columns to 60% of the text's width, and past that the table scrolls inside its own frame.
  An identifier is never broken, and no word is.
- **Rows and tables:** repeated comparable records use aligned columns. The
  whole row is the disclosure target when it opens a detail surface. A row's
  action stands under the words that name the row, in the columns read first,
  never in a column of its own at the row's end: a table wider than its frame
  scrolls that column out of sight, and «Attach to a task» stood past the frame
  at 1280px and three frames' width away on a phone. Whether a table's columns
  fit its frame decides how it stands, never the window's width
  (`useTableFit`): it is laid out at each step in turn and stands at the first
  that keeps every column inside the frame. A table of figures has three: its
  headings on one line; the headings over figures on two; and every column at
  the least that breaks no word, the headings over figures as narrow as their
  longest word and the page's words, such as a goal's title, giving way to
  theirs. A table of records read as words rather than compared as figures, as
  Agent decisions' and the commits on no card, stands as one block a record as
  soon as its columns do not fit, at any width, its cells on lines one after
  another and its order one compact choice over them, as a phone's list has
  (`SectionTable`'s `stack`, `SortChoice`): the headings' sort buttons took two
  lines there. The work outside goals in Volumes, a table of figures, stacks the
  same way where even its least does not fit, each figure beside its
  category's name; scrolling, its last categories stood out of sight until the
  table's end. Sideways scroll is the last resort: only a table of figures whose
  least does not fit and that does not stack scrolls, at its second step, its
  names held at the frame's start while the widest value column also fits. When that space
  runs out the names scroll with the figures, so the end of each number remains reachable.
  A tree holds the measured widths of its value columns across folds. A new read, font or
  frame width lets them fit again. Keyboard navigation reserves the actual height of the
  sorting controls and the space for a total only where a total stands.
  When a panel scrolls past the top of a section table, its column headings stay at the
  visible top of the frame. They leave with the last row, clear of it and of any total.
  A stacked record already names its values, so its order's choice stays at the frame's own top.
  A long table begins with the first rows of its order, two to five screens of them, and after the
  last one «Show all N» (`useFirstRows`, `ShowAllRows`) draws the rest and puts the keys on the
  first that came, its words at the names' edge. N is the count the page already says of the list.
  A tree is cut only before a row of its top level, never between a goal and its stages. A table
  lays out every row it draws, in sight or not, at each step of a panel's edge: with two hundred
  the edge moved at twenty frames a second.
  In Analytics the headings over figures keep two lines. The
  Model section wraps words with counts before scrolling (`wrap`). The other sections also
  bring the figures closer and wrap the words a cell says in a figure's place (`close`). If the
  table still runs past its frame, it scrolls at `close`. For «Today» at $147,734 a day, the
  side panel of every value reached 137px past the frame under time at the second step and
  10px at `close`. A table whose page marks a core (`data-core`) fits when its core does.
  The columns after it can be reached by scrolling at every step. A scroll of less than 24px
  is given back first by the headings at their floor and then by the names' column. The
  context table in Russian at 1024 px scrolled 3 px before the names could give it back.
  The tables of one section stand at one step and on one set of columns. Their names' column
  takes the widest of their names' widths there, and
  the figures share the rest alike, so a column stands at one edge in each; laid out by its own
  words, each of the two tables of the work outside goals in Volumes stood its categories up to
  25px off the other's. Stacked by a phone's width alone, Agent decisions left «What
  was decided» past the frame at 1024 and 760; held to their widths, the goals
  of Volumes left «Left ≈» past it at 1280, under a scroll bar below the
  fold.
- **Status:** one semantic-state primitive owns label, dot/badge geometry, and
  palette across work items, executions, references, and Settings.
- **Choice controls:** one accessible custom control owns search, icons,
  keyboard behavior, and collision-aware portal positioning. Native selects or
  local popovers must not reappear in feature code. A choice that cannot be made now
  stays in the keys' reach and refuses, by the owner's decision: its button and an option
  it cannot take are `aria-disabled`, drawn as disabled, so Tab and the arrows stop on them
  and their hints show — a bare button's value, an option's reason — while a press, a key
  or a typed letter opens nothing and chooses nothing. Disabled outright, the button took
  no focus and the arrows passed the option by, and neither hint reached the keyboard.
- **Dialogs and drawers:** one overlay host owns focus, Escape, stacking, body
  lock, and restoration. A command dialog layers above an open drawer instead
  of unmounting it. In a window 620px wide or narrower a dialog takes the whole
  width as the drawer does, without corners, its head, body and foot sharing a
  16px inset in place of the floating dialog's 24px. A centred dialog is centred
  as it opens and, from the reader's first press, key or typed value in it, keeps
  the top it stood at then while what it holds grows or shrinks: it grows and
  shrinks at its foot, rises only as far as it must to stay in the window, and is
  centred again when the window changes size. Centred all along, it grew by half
  at each edge, so a line appearing under a field or a refusal at the end of the
  form moved its title and every field above them under the hand. What arrives
  before that first act, a picture decoded or a list read as it opens, is under
  nobody's hand, and the dialog stays centred on it. What a dialog says over its
  foot's buttons, a change's meaning or a refusal, stands over what scrolls under
  it, and no control the keyboard reaches stands under those words: the body keeps
  their height clear at its lower edge for a focused control and its ring, so a
  Tab scrolls it out from under them (WCAG 2.4.11), a text field's whole box and
  not only its caret, and a focus that stays is scrolled clear the same way as the
  words come, change or grow over it and as the body gets shorter. Without that a
  Tab stopped on remove buttons and fields hidden whole under a rename's words, and
  a refusal that came after a Shift+Tab back into the form stood over the whole of
  the focused tab. The ring stands whole at the body's top and lower edges too:
  scrolled flush with an edge, a control lost the side of its ring there. A text
  area taller than the room the words leave keeps the line its caret is on in
  sight rather than its lower end, which took that line over the body's top edge
  as a refusal came; where the field's own scroll has taken that line out of the
  field's view, the line the field shows nearest to it stands in sight instead,
  since kept in its place the line drew the field out of sight; the body itself, which the browser focuses while nothing in
  it can take focus, is never scrolled for being focused. A control a save or a
  create disables while it waits takes the focus back once the wait ends, unless
  the reader has put it somewhere since, and stays disabled meanwhile, so a
  second press starts nothing: dropped to the page, the focus of a refused save
  sent the next Tab to Cancel.
- **What is typed is not dropped by leaving its form.** A dialog whose words would go with it asks
  first, whichever way it is left: Escape, the cross, a press beside it or the foot's Cancel. The
  question stands in the foot's place with the focus on «Keep editing», so a second Escape goes
  back to the field, where the caret was; with nothing typed the same ways out close at once. The
  new task's dialog keeps its draft for the next opening, so only its Cancel, which throws the
  draft away, asks. A reason asked in place, for a cancel, a block or a move out, is short and
  asks nothing: closed unsent, it stands in the field when the same move of the same work is asked
  again, until it is sent or the window reloads. Escape over a retyped title or a paragraph of why
  a task is blocked took it without a word.
- **Inspectors:** persistent right-side detail uses the shared resizable
  inspector. A drawer overlays the workspace. Its width follows the window and its host's limits. The
  panel lives while any item is open and only its content changes with the item:
  a link and Back stay in the same panel, so the slide belongs to the first open
  and to the close, and focus moves to the new content's first control as it
  does on an open. A panel opened by no input, from an address or a reload, holds
  focus on what it is read with until a Tab, so that no control stands ringed for
  something nobody pressed and the keys that scroll work at once. That Tab goes on to
  the first control that can be pressed, on a card the first of the arrows to its neighbours,
  Back, «…» and Close its bar holds. A card an
  address opens does not wait for its space: its record names its parent with its kind and says
  its times, and the states it may move to and the labels it is offered come from a read of the
  space without its items, into places already held for them, the state as its menu. Where the
  page holds the card's board, the card takes them from it once the board has read the space.
  Read whole for the card alone, a space of thousands of tasks gave it its next state and the
  labels seconds late. A number of the card's own space is a link before the space is
  known, and its preview says when there is no such task. A task's card opened from
  any module opens in this inspector over that module, not by moving to the board:
  the module keeps its address and its view, and closing the card leaves them as
  they were. A task pressed in Analytics once opened its card on the Work board, so
  closing it left the reader a module away from the figure they had pressed.
- **Hints:** a hint is `vTooltip` and its one host, `TooltipHost`, never the
  `title` attribute, which the browser draws late, in its own font and colours, and
  never for text cut short. When it shows and goes is kept by one hint manager for every
  element: after half a second's rest of the pointer, at once while another hint is up or
  has just gone, at once on focus a key brought, never for a finger. After the rest it fades
  in, a cut text's whole words as well; at once it is already there, with no animation, as
  the reference's card is, and under a preference for reduced motion nothing fades. Enter,
  Space and Escape bring none: the focus the page moves in answer, into what they opened or back from what they
  closed, is the page's, and its hint would hold up the next Escape. It goes with a press, and
  what the page then puts under the pointer brings none until the pointer moves or the wheel
  turns: a question opened from a list had its cut title laid over it at once. It goes with
  a scroll, whose end asks again for what the pointer rests on, and the pointer leaving: a
  hint the pointer raised can be entered and stays while the pointer is on it, going a
  moment after the pointer leaves both. A chart's step keeps its hint, with the new figures,
  while the pointer rests and a live period reads itself again, though the chart moves from
  under it; the pointer's next move asks again. On its way from the element to such a hint the
  pointer keeps it over whatever it crosses, as a rail row's cut name and pin: what it
  crosses takes over once the pointer rests on it a moment or turns off the way, never as
  it passes. Escape closes the hint and nothing else, never the
  drawer or menu under it; with no hint up it reaches them as before. One surface speaks at a
  time: while a menu, a choice or combobox list or a help a press pinned open is up, no hint
  of an element outside it shows and one already up goes, while its own rows' hints still
  speak. A hint focus holds,
  and a chart period's, lets the pointer and a press through to what it covers. Where a hint
  stands follows what it is to its element, never a side its place writes: a detail stands
  below its element from the element's start, 6px off and at most 20rem wide, and above it only
  where the window has no room below; a name stands below its icon, centred. A hint above its
  element casts its shadow up, away from it: cast down, at 390px it dimmed the keyboard's ring
  round the timeline's stop under it. A cut text's
  hint stands nowhere beside it: its whole words are laid over the cut ones, the first letter
  on the cut text's first letter in the type and ink of the line it stands in and on the ground
  under that line, never in the look of a run the text starts with, as code, a link or emphasis
  (taken from the run, a title that starts with code was set whole in code's type), running
  on to the right up to 8px short of the window's edge. A row name beside figures wraps at
  its column's edge, with the same minimum readable width as a clamp. If the words would
  run into another record or its figures, show the full name outside the row in a hint
  pointing to it. Keep the row with keyboard focus clear when the pointer rests on its
  neighbour. A project and model laid across their amount left only the next row's amount
  in view. Wrapped over the next row, the full name read as that row's. Elsewhere the words wrap
  only where the whole text does not fit the window, so on one line it covers no other row.
  Over a text a clamp
  cuts to its lines, as a graph card's title, a board tile's, an outcome's preview, a title in
  the task finder and a name a chart's table keeps to two lines, it takes the clamp's whole column
  and the clamp's alignment and grows down past the clamp, reading as the clamp opened in place:
  its words wrap where the clamp's did, so its first line is the clamp's and its first letter the
  cut one, it breaks a word only where the clamp does, and it covers every line the clamp shows,
  so neither a line nor its ellipsis reads again beside it, and since its words were cut at that
  width they take more lines there, so no empty room stands under them. Run on to the window's
  edge instead, a board tile's title cut at its third line lay on one line across the next
  columns over 38px of empty frame; laid from the first letter, the whole words over a table's
  column heading, whose lines end at the column's end, stood inside the column, narrower than
  it, broke words in two and left the clamp's second line showing beside them. A column narrower
  than a readable line (16 characters of its type) lets the whole words grow to that width.
  The words keep the clamp's alignment and cover the adjacent column. Where the window
  has no room under it for all its lines,
  it stands higher, 8px short of the window's bottom edge. A label a narrow place
  hides whole, as the icon rail's and the board's sign-only action's, is hidden rather than cut:
  no letter of it is on screen to lay its words from, and a glyph beside it hidden from assistive
  technology, as a «+», is none of its words, so its hint names the control where a name stands.
  The whole words let the pointer and a press through to the element under it, which keeps its
  hover and does what it does,
  and the pointer anywhere on it holds it up. A width that leaves the text whole takes it down
  without a hover, and one that cuts it again lays it again; a zoom or a move of the graph's
  camera lays it again on the text, or takes it down where the text went out of sight. A cut
  text that is no control — nothing presses it, it holds no control and stands in none, as the
  scope's words beside an Analytics section's heading — is a Tab stop while it is cut, by one
  rule for every such text (`cutTextStops`), and focus a key brings there lays its whole words at
  once, as on a control; whole, it is none, and Tab passes it by. A name that is a control is
  reached as that control, one in a list, tree or table its keys walk as that row or cell, and one
  in what labels or describes a control as that control: focus a key brings onto a press, a row
  or a cell lays at once the whole words of the first cut text it holds as its own
  (`focusAnchorOf`), as a chain's row its title, and onto any control those of the first cut text
  in what labels or describes it — a `<label>` around it or for it, what its `aria-labelledby` or
  `aria-describedby` names — as a question's radio its option's cut excerpt and a space's radio
  its project's cut folder, unless it has a hint of its own; a text in a control inside it is that
  control's. A tree's row lays its title, and → to a cell that cuts its words lays those; a
  field's words are its label's alone, and a list and a landing hold none of their own. Before,
  focus on a row of a goal's contents stood on the row while its cut title lay in the row's cell,
  and focus on a question's radio while its option's cut excerpt lay in the label around it, and
  neither showed anything. A field that keeps focus over its list and names the highlighted row
  (`aria-activedescendant`), as the task finder's, the `@` list's and the Work filter's menu do,
  stands on that row and holds no words of its own while it names one: a key that moves the
  highlight lays at once the whole words of the cut text the row holds as its own, where and in
  the type the pointer's rest lays them, and takes the old row's down, and a row with a detail or
  a name of its own shows that hint as focus on the row itself would; a row whose words are
  whole and that has neither lays none, and Escape takes them down and goes
  no further. Before, the Work filter's choices said what each lets through to the pointer
  alone. Only the keys that move a
  highlight (the arrows, Home, End, Page Up and Page Down) lay a row's words, and only for the
  highlight the list puts in answer to that key. Focus arriving on the field lays nothing, and a
  highlight the pointer moves lays nothing and takes a key's words down, and so does one the page
  puts on rows that arrive, for a typed word or after a key that opened the list again, as a key
  that acts brings no hint: the pointer raises a row's cut words as before, and the list the page
  brought is its answer. Ctrl+K stood for a move, so the task finder reopened on its words laid
  its first row's, and the first Escape took them down instead of the finder. Before, the keys
  walked those rows with focus in the field, and no row's cut words ever showed. A control, or a
  highlighted row, that cuts several texts of its own lays them on one surface over it
  (`cutTogetherOf`): every one from the first it cuts to the last, a whole one between them
  too, in reading order and
  whole, from the first one's first letter and in its type, joined by what the control shows
  between them, as a side panel's link its «›»; where nothing stands there, a text that stands
  under the one before starts a line of its own, and one beside it follows a space. Joined by a
  space, a title and the excerpt under it read as one sentence. The
  cells of a row its keys walk lay theirs one by one, as above. The pointer still lays each over
  itself. For every text after the first this departs, by the owner's decision, from whole
  words lying over their own cut text in its place. Before, focus laid the first alone, and a
  link that cut its goal kept its cut title from the keys. A control, or a highlighted row,
  that holds details or names as its own, as a side panel row's link holds its state's, shows
  them all on focus a key brings, in reading order, on one surface (`focusDetailsOf`), by the
  owner's decision: where it cuts words of its own, their line is laid as above, in place, in
  its own type and with its «›», and the details stand directly under that line, on its ground
  and inside its rim, the two as wide as the wider; where it cuts none, they stand alone in a
  hint against the control, each under the one before. A control with a hint of its own shows
  that hint, a control inside it is a stop of its own, and a row shows the details of the cell
  it shows the words of. The pointer still raises one hint, that of the element under it.
  Before, focus showed none of them. The stops are settled as each Tab
  goes down, either way, and a press of the pointer ends the
  walk and takes them away before anything takes focus, so a press gives focus where it gave it
  before. Focus stays on such a text when a width leaves it whole, which takes its words down, and
  a width that cuts it again lays them again, unless Escape took them down there. A reader is told
  it by its own words, whole in the page, with no name or description added, so they are heard
  once. Before, Tab went from a section heading's «ⓘ» past a long space name cut at its second line
  to the section's choice, and a keyboard reader who sees never read the name. A list
  declares itself once on
  its container (`data-hint-list`), and its rows say nothing: in it every other hint stands
  aside of the list, level with its row's
  top, over no other row — the rail's past the rail's edge, a tile's past the Analytics rail,
  a row's past the list view's table — on the left where the right has no room, on the roomier
  side drawn narrower down to 12rem where neither holds it, and above its element where neither
  has even that, or where, drawn that narrow, it comes out taller than the window holds 8px
  short of its top and its foot: there it takes its whole width. A grid hint needs enough room
  for its figures and a readable line of names up to 16 characters wide. It stands over its
  mark when neither side has that room. A list of rows wide enough to
  hold a hint (`data-hint-list="wide-rows"`), as the settings sheet and a card's checklist are,
  keeps it inside its element's own row instead: beside the element on the side of the row with
  more room, level with the row's top, over the row's own label and no other row, and drawn as
  wide as that room, up to 40rem, so a long one takes as few lines as the row's height allows.
  A hint of a chart's mark — a period's stack, a small chart's column and its name, a ranked
  row's bar, a reading of a step line, a sector of a ring — stands at that mark, by one rule,
  whatever the chart: the mark declares itself (`data-hint-mark`, a point `data-hint-point`),
  and the hint's start stands 6px past
  the mark's right edge, level with its top; at a point, and at a column of nothing on its floor,
  at its top right, 6px past it and over it. Where the chart's frame (`data-hint-frame`, else
  the window) has no room on the right it stands mirrored on the left, where the window has no
  room over a point under it, and where neither side has room, as in a phone's narrow chart,
  over the mark, centred. If that box would cover the chart's own heading and the hint fits
  below the mark, keep the same centre below the mark. Every mark asks for the room of the widest hint, not of its own, so
  along a chart the side changes once and never jumps between neighbours; a frame with that
  room on neither side gives the roomier side of the window. A point asks by its own hint's
  width; a column of nothing asks as its neighbours do. A mark's hint lets the pointer through to what it covers, which may be the next mark
  or a neighbouring small chart, and covers no part of its own mark save where the window holds
  it neither over nor under the mark (below). A legend entry names a
  series rather than standing for a value: its hint stands under the whole legend at the entry's
  start, clear of every entry, and lets the pointer through to the plot it covers.
  A hint keeps 8px from the window's edge. A hint over or under its element that is taller
  than the room the window leaves on either side stands on the roomier side moved along its
  element until it stands 8px inside the window, over the part of the element it must cover,
  and lets the pointer and a press through to it; taller than the window, its head stands 8px
  under the window's top. Kept to its side, a day's hint of five long names on a phone ran
  76px past the window's foot with the plot scrolled up as far as it goes, its hour price
  under it, and a day of the longest list stood with its name up to 252px over the window's top,
  out of reach while it showed. Its own element half covered by a hint that names every part
  of it is the lesser loss on a narrow window, which is to stay whole rather than be laid out
  anew. `check:ui-system` refuses a side written at a
  call site, save an exception its register names with the reason. Every hint states its kind, and the kind says when it shows: `name` is
  the words of an element that shows only a glyph, shown whenever it is pointed at;
  `clipped` is the whole of words its element shows cut, shown only while they are cut;
  `detail` says what the element does not show, and stands in `check:ui-system`'s
  register with the reason the place needs it. A hint never repeats words that already
  fit. A board tile has two distinct targets inside the same opening action. Pointing
  at a clipped title reveals the full title over its lines. Pointing at the event age
  reveals the exact date. Both remain available when the keyboard reaches the tile.
  Keep the title and age above the stretched hit area so neither hides the other.
  Where an element's box extends past its words, `data-tooltip-words` can limit the
  pointer target to those words while keeping the hint available on keyboard focus.
  A hint may carry a note, a second line in the quiet ink, for a
  state that qualifies the action: the button that opens a session
  in its client hints where it opens and that a setting chose the place. A detail on
  an element whose own words can be cut (a one-line name, a path, a value) is given those
  words too: while they are cut the hint says them whole on a first line, over the
  detail, since a cut word is not on screen; while they are whole it is the detail alone,
  and with no detail to add it is the `clipped` hint of its words. For
  assistive technology a hint is what `title` was: the name of an element nothing else
  names, else its description when it says more than the name; the hint shown is a tooltip
  that holds its words once, and one drawn as a grid reads as its text. A reference's preview
  card follows the same manager and these rules, as one more surface of it: on a reference it
  wins over a hint, and the card and a hint take over from each other at once, never both up
  and with no frame without one, but for the moment a card that reads waits for its answer.
  What the card adds, controls to press and text to select, is
  its own (A reference's card). A hint is words; anything with a control in it is `InfoTip`. `InfoTip` draws the one «i» of the
  interface, a 16px glyph in a 28px box with no ground of its own: a resting pointer opens it and a
  press keeps it open, whether it holds words alone or a control as well. Focus goes into one with a
  control on the press, never for the pointer; opened by a press alone, the terms of put-off work
  looked like an «i» that did nothing beside signs that answered at once. Its box takes the glyph's room in the line alone, so the row's own gap is what is
  seen, 8px from the words it explains and from the button it stands before; at the end of a row the box keeps its inset, or the row would reach past its edge. A page that needs an explanation takes this sign rather than a line of text.
  A chart's mark says in its hint what it does not print (Charts). A caveat that
  qualifies a whole section is no element's hint: it is said once, by an «ⓘ» at the
  section's heading that opens on a press as well, as `InfoTip` does, since a hint
  never shows for a finger. `check:ui-system` refuses a `title` an element or a component's root would get, a hint
  that states no kind and a `detail` its register does not hold.
- **Charts:** three primitives answer "how much, and of what". `RankedBars` breaks one
  measure down by one dimension, largest first: a name on one line (cut with an ellipsis, whole
  in its hint), the value as it reads and a bar as long as its share of the longest category.
  Values named by free text — tasks and sessions by their titles, which run to a sentence — are
  a list of their own (`freeText`): each name on lines of its own at every width, two at most and
  then an ellipsis, whole in the row's hint, so the reference a task's name starts with,
  «VAL-1228 …», is never cut; the bar and the value under it, every value ending at one edge; a
  pair a line a part, each cut at its own end. It lists the first ten values; the folded tail,
  «no task» and «unknown» close it under a rule, unranked, each with a bar in its neutral on one
  scale with the values, which the longest row of all sets, so a large «no task» still reads as
  large. Wherever the rows split a whole, each row's figure says its share of it after the
  amount, «4 дн. 1 ч · 78 %», in the figure's own ink and never in the row's hue, the rows the list
  leaves out counted in that whole; the table twin says the same figure. No strip of the whole
  stands over rows that draw their own bars: as thin as the bars and with no words of its own,
  it read as one more row. Parts are compared by ranked bars on one base; a thin segmented strip
  belongs only over rows that print a name and a number and draw nothing, as a rail tile's
  `MiniShareBar` does. A row whose figure is less than the least its unit shows — «меньше
  минуты», a cost under a cent, no token — says nothing of how much and is in no view of a chart,
  under any name, judged from its amount against that unit and never from its words: not the
  ranked bars, the ring's sectors and legend, the small charts, the day chart's series, nor the
  table twin of any of them, which all take their lines from one rule (`drawnLines`). «Unknown» of
  a unit or more stays, since it shows a gap in what is placed. The section's total and every
  share still count such a row — a ring that leaves one out stays open by its share rather than
  stretching the rest over it — the section's own table, which holds every value in every
  measure, lists it, and a chart whose every row is one draws them all. The same holds for an
  entry of a breakdown, one value in one day, hour or minute or one figure of the section's
  table (`unnamedEntries`, `entrySpent`): it is absent there as a value that did not spend there
  is — the period's hint does not list it, it draws nothing, and its table cell, a small chart's
  hint and the section table's cell read «0 мин» — while the period's total, the value's figure
  over the span and the section's total count it. A total under the unit, the running minute or
  a whole day under a minute, uses the same short unit as the card, inspector and Volumes
  (`<1 min` in English and `<1 мин` in Russian). When the card compares two distinct
  durations that would both read «<1 min», it gives both in seconds. The all-time
  agent total in the detail panel keeps that same precision.
  `PeriodColumns` stands a column per day or hour, stacked by a few series. `SmallMultiples`
  draws one small chart of the span per leading value, all on one scale whose top is written
  once over them, each with its name and figure. In Spending the values for
  unassigned and unknown work rank with their peers. The folded tail follows on the same scale. The
  ranked rows, the small charts and a legend's entries are each one Tab stop, a mark that acts
  and one that only shows alike, walked with the arrows, Home and End and stopping at the ends
  (`useMarkWalk`), as a ring's sectors are walked round: → and ← go from mark to mark in reading
  order, and among small charts along a chart's name and then its periods, where the periods are
  named, while ↓ and ↑ go to the same place of the next chart and the one before; a legend's key
  held unseen is not walked to. Tab stopped on every row that opened something and on none that
  only showed, so a keyboard reader never read the hint of a row, a small chart's period or a
  legend entry that did not act. The legend's entry for the rest of a stack, «Other, 7 more»,
  names in its hint what the rest holds, the first eight values and how many past them: the
  table was the only place that said it. Each
  has a table twin (`RankedBarsTable`, `PeriodColumnsTable`, `SmallMultiplesTable`) that holds
  every number its chart draws and opens what the chart opens; a page shows it beside the
  chart or instead of it, and a twin wider than its column scrolls sideways in its own frame
  (`ChartTable`, `keyScroll`) rather than widening the page. A twin only a few pixels wider
  than its frame, less than the least target, takes them first from the heading and name
  floors, then from cell padding. Once the cells reach dense spacing, only the outer edges
  can narrow further. Leave the space between the name and figure intact. A section at 1024px scrolled by 5 to
  18px, which brought nothing into reach and left its note's last letters under the edge. A
  twin's name, a row's or a series'
  over its figures, takes two lines at most, then an ellipsis, whole in its hint, as the side
  panel's narrow names do (`.two-lines`), and a detail a line of its own under it: unbounded, a
  task's name in the ranked twin at 390 stood on fourteen lines and its row 234 px tall, and the
  days' twin by task stood its heading row 336 px tall over seventeen lines of a name. A chart
  opens on the drawing it opens on at 1440 at every width, a phone's too, and its table is a
  press away: in a panel of 294 px at 390 the ring, the ranked bars (each name on its own line
  over its bar), the days
  (scrolling in their frame, a day 24 px at least) and the quota's windows each stand whole, with
  no word cut but by a designed ellipsis. A panel under 560 px once opened every chart as its
  table, though none needed it. They are boxes of HTML on the tokens, not a chart library, which the
  product removed for its weight. A value axis starts at zero and names a few round steps; a
  time axis names what it has room for, counted back from the last period.
  The palette offers six hues. For a fixed name domain, `seriesSlots()`
  assigns slots by code-point order. Spending shares the first five category
  colours across views by unfiltered rank for the period and measure. A
  change of measure can change those colours. The folded tail uses
  `--color-series-other`. Unassigned and unknown work use the lighter
  `--color-series-apart`. These two neutral parts can be adjacent and
  are often a period's two largest parts, so they differ in lightness for every reader, and the
  legend names them in the stack's order. The folded tail takes the darker grey because it is
  often most of a period and says least; no grey can sit darker still, since a middle grey is
  what several hues become under deuteranopia and protanopia and a darker one falls below 3:1 on
  the sheet a chart can lie on. In ranked spending bars, unassigned and
  unknown values take their positions by amount and contribute to the scale.
  The folded tail stays outside that ranking. In the small charts it shares
  the scale. In a summary card, separate rows without bars give the amounts.
  Hatching means one thing on every chart: a figure that is not final yet — a period still
  running, the forecast to a window's reset, the minutes no record has reached yet. Where a
  chart hatches, its legend or its words name what the hatch is. The hatch is one drawing
  (`hatch.css`): a mask over the mark's own paint in 135° stripes of the whole paint and two
  fifths of it, which adds no colour, so it keeps the hue of what it continues, reads in
  grayscale, and under a forced palette draws its stripes in the mark's ink. A final figure is
  never hatched: a reading that is no longer fresh is drawn solid and says its age in words, and a
  part with no value or no recorded owner is the neutral under its name. The hatch once marked
  work on no task and an organization nobody recorded as well, so one texture said two things
  and a reader could not tell from it which one was meant.
  A hue
  never speaks alone: a chart of two series or more carries a legend, and every hint and every
  accessible name say each series by name. The legend's lines step 24px with no gap between
  them, every line one height, and every key fills its line: one that acts, a link, a button
  or a layer's toggle alike, is the 24px target WCAG 2.5.8 asks and reaches no key of the next
  line. A read-only series takes arrow focus for its hint, with no press action or hand
  cursor. Skip unseen keys and the static hatch label. A series' key
  acts where its series does; a mark's key acts only where the mark is a layer. The marks a chart
  draws beside its data are its layers — the tick of the period compared with, the line of an
  account change, and on a step line the pace and the forecast — and a layer's key is a toggle:
  a press, by the pointer or by Enter or Space, turns that layer off on every chart that draws
  it, and the next turns it on again, one choice per layer kept on this computer, which a
  reload keeps until it is turned on again (`chartLayersStore`). A layer turned off is not
  drawn, and no hint, name, place or step of the scale counts it, so a period before that was
  taller no longer holds the scale up. Its key stays, pressed while its layer shows
  (`aria-pressed`) and, while it is off, its swatch faint and its name in the tertiary ink struck
  through, a state said by more than a tone, and there to turn it back on; nothing else on the
  chart says a layer is off, no banner and no note. A layer a chart lacks because its read is
  still under way or failed, the period before's steps or the accounts of a new view, keeps its
  key's room in the legend, unseen and out of reach, from the chart's first drawing until a read
  brings it: dropped, the legend stood a line shorter, and the read that landed after the chart,
  or the retry that read them, moved what stands under the chart 24px down. A read that lands
  with nothing to key, no step of the period before above zero in the measure or no change of the
  accounts, drops the key, and the legend may stand a line shorter then. A chart's table keeps
  every figure. A layer
  obeys its toggle only where the chart carries its key, so a layer turned off can always be
  found and turned on again: a window's bar has no legend, on its rail tile too, and keeps its
  pace tick and its forecast tail. The owner asked for «previous period» and the other added marks to be switches that turn their
  display off and on, and drew the line: the data itself — the stacked series, a step line's
  readings — always shows, so a column's sum never disagrees with the figures beside it; the
  hatch of a period still running is how unfinished data is drawn, and a step line's now and
  the level of its top orient the plot, so none of them is a layer and their keys do not act.
  A legend's name takes one line, as
  wide as the legend at most, and ends in an ellipsis from its end, so a task's reference stays,
  and a pair's first part gives way before its end, the model, does; the entry's hint says it
  whole. Broken wherever a letter fell, a task's name took two lines an
  entry and 164 of the day chart's 435 pixels, and a session's four, «Valkama: проектирова / ние
  системы агентов». In a ring's legend, whose lines end in a figure, a name too long to stand
  beside its figure takes its line alone and the figure the line under it, at the end where the
  others end, as a ranked row's name takes a line over its bar in a narrow chart: beside their
  figures at 1440px the two cache writes of the tokens by kind were cut to «Зап…» and «Запи…».
  Every mark of a chart — a period, a segment of one, a small chart's name, a legend entry, a
  ranked row — keeps one contract. Pointing at it, or focusing it from the keyboard, shows its
  hint at the mark through the one hint host, a segment's being its period's: the mark's series, its value, its share and the
  period before, leaving out what the mark already prints, as every hint does. Every such hint
  is a grid, and a mark of one series — a sector, a ranked row, a small chart, a legend entry, a
  reading — names it in the grid's head beside the legend's swatch of its hue, so the hint says
  which colour it speaks for; a ring's rest lists its five largest parts and one line for the
  others. A period, which
  the keyboard walks, says its sum against the period before, what is said of it and its series
  largest first, each with its share of the period. A segment has no hint of its own: the period
  is one place for the pointer, its whole height and its half of the gap to each neighbour, its
  segments and the ground between them included, and focus on a segment shows the period's hint
  too. The period's hint is a grid rather than lines of words: its name and sum in semibold, the
  period before in the quiet ink, a row per series with the legend's swatch, its figure and its
  bare share, figures and shares each in a right-aligned column of tabular figures that never
  wraps, and what is said of it under the rows, first a figure the chart does not draw, such as
  the hour price below, each a line across the hint, so it never widens the figures' column of a
  hint narrowed beside its column. Such a figure stays on one line with the two words before it,
  «agent time: $4.6K/h», and stands as far from the note under it as from the rows over it;
  its words stay what assistive technology reads.
  The row of the segment the pointer or the keyboard stands on is marked by a band and a
  semibold name, and the mark follows it without the hint opening again or moving. A press or
  Escape closes the hint; resting on what was pressed brings none back, and another part of the
  same period asks for it again. Crossing a period keeps its one hint, its words and its place; the next period's stands
  beside its own column at the same height, so moving along the plot moves the hint sideways
  only. Keep the period clear except for the narrow-window fallback under Hints.
  The ground between two segments can take up to 2px from the upper segment, and only from
  the part of its height above 2px. A smaller share takes its full height on the common scale.
  A share smaller than a screen pixel may have no pixel of its own. Its series action remains
  available from its figure in the period table and through the chart's arrow keys.
  Segments still lift under the pointer and
  act when pressed. Every series mark lifts one way under the pointer or the keyboard — a ring's
  sector, a ranked row's bar, a small chart's column, a period's stack and a segment of it: its
  hue a fixed step of lightness higher (`--series-lifted`, `seriesFill.css`), the forced
  palette's highlight there. Only the paint changes, never the mark's size or what the pointer
  meets, and where a larger box takes the pointer, a ranked row or a period, its marks lift with
  it. A ring's legend entry pointed at or focused lifts its sector. The hint lies over the page, so pointing and leaving move nothing. Pressing a mark does what its entity
  does, the same as its row of the table: a task opens its card, any other value narrows the
  view to itself and a period narrows it to that period. The folded tail, unknown work and a
  period that only shows lead nowhere: their marks show a hint and do nothing when pressed.
  On a touch screen, **Chart summary** opens the figures for a selected period in a period
  chart or a small-multiples chart, or for a selected moment on a quota line. A quota line is
  polled every few minutes, so its summary lists only the moments where the share changed by a
  whole percent, each with its share beside the time (`tellingReadings`). A tap on a mark
  still performs its usual action.
  A frame dragged along a time axis, or stretched from the
  focused period with Shift and an arrow, becomes the page's own period, bounded by the moments
  it covers and not only by whole days, and every chart and table of the page follows it; it is
  a step of the history, so Back returns the period before. No line stands over the plot. A
  readout held to one line stood there: it cut a period of several series to an ellipsis, named
  no segment under the pointer, and a press acted for the period rather than the part pressed. A
  period still running is hatched (a mask, which adds no colour), so it does not read as a drop,
  and its hint says it is under way; no word stands under its name, since «so far» came out in
  Russian as «пока», which reads as «bye». While such a period is on the plot the legend names
  the hatch, «in progress» beside a hatched swatch, and drops the key once none is. A change
  at a period's start, such as the account the work ran under, is a line up the plot in the gap
  before its column, a shape and not a hue. While the plot marks one the legend names the line,
  «account change» beside a short upright line, and drops the key once none is, so the line is
  read without a hint. The period's hint, its table row and its name say what changed — a period
  that acts names its action and then the change — by the accounts that came, «+», and those that
  left, «−»: «Account change: +b» where b joined a, «Account change: −c» where c left a, never
  «a → a, b», which made the reader find the difference. Each account is named as the page names
  one, an account and not its organization, and work no reading places on an account is left
  out: the chart keeps no row for
  changes, over the plot or under it, so they cost the plot none of its height. The periods are one Tab stop and the arrows walk
  them; nothing in a chart moves on its own but a live span's frame keeping up with its running
  period, as below, which never meant that nothing may stand over it: a hint lies in the hint
  layer and shifts nothing. A period that acts when pressed is never
  narrower than the 24px target WCAG 2.5.8 asks (`--period-reach`), and a span whose periods
  all fit the chart at that width never scrolls: an inline action's 28px scrolled four weeks
  beside the rail by a few pixels. A span that scrolls does so by a column at least, never by a
  sliver: one short of its room by less than that fits instead, each period narrowed by half its
  gap and still the 24px target with its half of the gap on either side, and one shorter than
  that scrolls by a column or more; the hours of «Today» beside the rail scrolled by 1 to 22px in
  frames of 636 to 657px. A span that takes more room than the chart scrolls sideways
  inside the plot and never moves the page. A past span — a week, days chosen, an earlier
  day — opens on its first periods. A live one, «Now» or «Today», opens on its running period,
  scrolled on only as far as that period needs to stand at the frame's end — one period in from
  it where later ones follow, so the fade toward those falls on the next and not on it — and
  the minute or hour running and the minutes with no data yet are in view beside the ones
  leading to them; while the reader leaves the frame there, it keeps the running period at its
  end as the span moves on with the clock, and once they scroll it, a new minute or the bar's
  refresh keeps the period they read where it stood until they scroll back to the running one.
  The plot fades out toward an edge past which periods are hidden, at the axis on a live span
  opened on its end (a mask, which paints no colour and drops while the keyboard stands in the
  plot), keeps the value axis in view over the plot's start, and brings a period the keyboard
  reaches clear of that axis with its focus ring whole. Periods that only show
  keep sharing the chart's width, however narrow that makes them. A period compared with the
  one shown stands on the same scale as a tick at its height across each column, an edge and
  not a hue, so a period before that was larger never outweighs the columns shown: the legend
  names it beside the same short line, a period's hint says its figure beside the sum, and the
  table gives it a column after the sum. The tick reaches 4px past each side of its column, in
  the text's main ink and ringed in the ground's colour. A segment's border never leaves its
  column, so the overhang is what tells the tick from a gap between two segments, in grey and in
  coloured segments alike and under a forced palette, which drops the ring. Drawn as wide as its
  column in the quiet ink, it vanished into the grey of «no task» and left only its dark ring,
  two stripes that read as two more gaps. Where a period's room leaves less than 4px beside its
  column, the tick reaches what it can and stays 1px inside that room, so it never touches a
  neighbour's column or tick: four weeks at 1440px leave it a little over 1px past each side,
  and on a phone, where their columns of 24px stand 2px apart, it is as wide as its column and
  told by its ink and its ring alone. The time axis names each period under the middle
  of its column, the first and the last too, moved in only as far as a name would hang past the
  plot, and no two names come within 8px of each other, measured in the axis's font: a period
  still running keeps its name, and a neighbour that would touch it gives way. A day is named by
  its weekday, and the first name the axis prints and the first it prints of each later month by
  the date with the month, «Oct 27», «Nov 1» (`stepName` in the page's words, so every chart of
  days has it), so a span across months says which; the table names every day in full. The plot's frame is as tall as the plot with its names, so it never scrolls up and down. A single day stands by the hour
  and «Now» by the minute, and pressing an hour or a minute narrows the view to it as pressing a
  day does: the page's own period runs between its moments, and Back returns the view before. An
  hour used to only show, which left «Today» the one period whose parts led nowhere. Where a ranked chart shares a row with others, as a card of first values
  does, it is `dense`: the name and the value on one line and a thin bar under them, each value
  as wide as its own figure and its name taking the rest of the row.
  Two small charts stand beside a figure rather than in a section of their own, as the
  Analytics rail's tiles and the page's three figures use them: `MiniTrend`, a column per period on a hairline floor with no
  scale and no names, and `MiniShareBar`, one thin bar of a whole split into its first parts,
  largest first, with what they leave out last in the neutral. Each is one image whose words say
  what it draws — the highest and the last period, every part with its share — so neither is read
  by its shape or its hue alone: columns and parts stand apart by a gap of ground, a period still
  running is hatched and the trend's words, which are its hint too, say «running» after its
  figure, work on no task is the plain neutral that its name in the words says, and a forced
  palette draws the marks in its ink and the floor, the rest and an empty track in its quiet ink.
  Neither acts or moves under the pointer, and each keeps its height with nothing to draw, so the tile around it never moves when its figures arrive.
  Two forms draw one window of a limit, a share of it spent and never a sum of two:
  `WindowBar`, the share as a fill on a track of the series hue's own tint, a tick across the
  bar where steady use from the window's start would stand now, and the share and the state in
  words beside it where no line over it says them; and `StepLine`, the window's readings as
  steps from its start, flat until the next reading and never a slope between two, with steady
  use as a thin diagonal in the text ink. The share spent is a reading, final however old, so
  its fill is solid whether the window is fresh or silent, and a silent one says how long in
  words. The thin rail tile shows only the measured share. In a detailed chart both forms
  draw the forecast apart from the share spent, in the hue of that share, the bar as a hatched
  tail, the line as a dashed line. On the bar it is one tail inside the
  track from the share spent to the forecast's share at the reset, 2px of ground past the fill
  and none inside the tail: a week's range to its high end, the faster pace's, its low end said
  in the words under the bar and not drawn on it, since a second gap inside the tail read as a
  break in the forecast; five hours that last to the
  share their answer says they spend by the reset, and five hours that run out to the track's
  end; from the track's start at 0 %; and no tail where the forecast names no share past the
  share spent — a pace that spends nothing more, a window too new for a forecast, one spent or
  read past 100 %, whose fill stops at the track's end. A reading draws no dot at rest, the line alone, and no
  end marker either: a fresh window's line holds to now past its last reading, a source writing
  one only when a value changes, so a dot there stood hours before the line's end. A window silent
  by now, or by its reset where that has passed, measured nothing after its last reading, and its
  line ends there, so the line's visible end is a reading, which the pointer finds at its end.
  The reading pointed at or focused draws its dot and says its moment, its share and its source
  in its hint, as every mark does; the one a key stands on keeps its dot whatever the pointer
  does, and Tab lands on the latest. Past the readings the line has two places of its own, each
  with its hint and painted only while pointed at or focused: «now» where the line ends, a round
  dot drawn as the forecast's end is, its share, when the latest reading was and how long the
  window has been silent, which takes the pointer from the line's end on and leaves the latest
  reading its own dot farther than a mark's reach from it, the latest found as «now» within it; a
  ring there, which a restart keeps, read as a second kind of point on the one line; and,
  while the window stands and its forecast has a share to draw to, the end of the forecast's line,
  its share at the reset, what that leaves out and when the reset is. The forecast is a line,
  not a band: 2px like the readings' line, in their hue, dashed, the conventional cue for a
  projection, from where the readings' line ends at now. For a week's
  range it follows the high end, the faster pace, the one that decides a run-out, as the bar's
  tail does; the range down to the low end is a quiet solid fill of the hue at low opacity under
  that line, with no hatch and no outline, and none where the range is under about three pixels,
  where it would read as a second edge of the line. Where the forecast runs out before the reset
  the line ends at the run-out, on the 100 % level, and nothing is drawn after it: the run-out is
  the fact the card's words say, «runs out … before the reset», and a stretch flat along 100 % to
  the reset only thickened the level. Where it does not run out it ends at the reset at its share;
  a window spent already ran out at now, so no line runs on from there. Its end is a round dot, a
  reading's dot across and as tall as it is wide, in the line's hue ringed in the ground, the place
  the pointer and the keyboard find, with its hint; never a dash. A forced palette draws the line,
  the fill and the dot in its ink and the ring in its ground. The forecast was a hatched corridor
  to the reset, a band between the two paces for a week and for five hours a ribbon to 100 % at
  the run-out that lay along the level to the reset as a thick hatched bar, its end's mark at
  100 % a flat dash; the owner found the band thick and the dot on hover flat. The legend names
  the line «Forecast» beside a short dashed line, a key that turns the layer off and on as the
  pace's does. Where the window's count restarted inside it, its reset unchanged, the line falls
  at a reading, and the restart is a place on the line at that moment with its hint, painted only
  while pointed at or focused as the others are: a round ring on the middle of the fall, «Counter
  zeroed» with its moment and that the window's reset time did not change, the fact alone, since
  the readings cannot tell what zeroed it. Every place's mark, a restart's ring or the dot of «now» and of the forecast, is a
  true circle at every width, at rest and pointed at, the line's own fall saying how far it fell:
  a restart's ring once stretched over the fall, a capsule up to 89px tall, and an oval 12×8 at a
  fall from 0 % to 0 %. On a window past its reset and on the windows before the current one the
  marks take the neutral ink their readings are drawn in; they once stood blue on a grey line.
  Within a mark's reach of the pointer a place — a restart, a reset between two windows, «now»,
  the forecast's end — is found before any reading: on a period of weeks the readings stand on
  every pixel, a continuum the pointer cannot single out, and a reset on the pixel of the reading
  before it was never found; the place's own hint says the share at its moment. Of two places
  within that reach of each other the pointer finds the nearer, and its hint says the other's
  words after its own, so no place's facts are out of the pointer's reach; each keeps its own name
  for the keyboard. A place's box, which the keyboard's ring is drawn on, has its middle where the
  pointer finds it: the least width of a box around a restart's ring or «now»'s dot, and the
  forecast's from past «now»'s along its line to half that width past its dot; a box that started
  at «now» put its middle 12px past its mark, where the forecast's line took the pointer.
  The arrows walk the readings, each restart before the
  reading at its moment, then «now», then the forecast. A step line shows its whole window, from
  its start to its reset, running or past its reset alike, and its axis names its two ends for
  what they are: «start 11:30» and «resets 16:30», or «reset at 16:30» once that has passed, each
  dated where it is not the page's day, and the moment alone where the window named none.
  Opened on its start to now and a third past it, a running line ended on a bare time, and a
  finished one on its reset said as bare, and either read as now. A line may hold the windows
  before its current one, each whole from its start to its reset, one after another, the count
  falling to nothing at each reset, a place on the line with its hint, «Window reset» and the
  share the window ended at; those windows' line and dots are drawn in the neutral ink of marks at
  rest, which the legend names «Earlier windows», and the pace runs over the current window alone.
  The axis then names the first window's start and the current reset. Lines that share a scale
  longer than what one holds stand inside it, empty where they hold no window, the axis's words
  under the moments they name, moved out toward the empty part whole where the two would not fit
  beside each other. While the window runs, its
  line marks now: a hairline up the plot in the quiet ink, upright where the pace runs across,
  which the legend names «Now» beside a hair of it, and no word stands over the plot. The top of its scale, «100%» or the
  highest reading past it, is written once beside the plot, centred on a hairline in the rule's
  ink at its level, so a line at 100 % meets the line its figure names: written over the plot
  with nothing at its level, a line at 100 % read as stopping under the mark. A frame dragged
  along the plot, or stretched with Shift and an arrow, narrows that line alone to the moments
  it covers, its axis then naming them alone, and «Whole span», a compact button at the head's
  start while the frame holds, takes it back to every window the line holds, the keyboard's place
  kept; where the frame ends before the forecast's end the line runs to the plot's edge, its dot
  there, and the forecast's hint says the reset stands past it. A window past its reset by the
  page's clock, even one read before it, draws
  neither the forecast nor the places past its readings nor now, its line held to the moment it
  was read or to its reset where it was fresh then, and ended at its last reading where it was
  silent by then, its restarts still marked on it; its readings, their marks and their key in
  the legend are drawn in the neutral ink of marks at rest, as its bar is, which a forced palette
  draws in its inactive ink: in the series' hue beside a muted bar, the last window's line read as
  the share spent now. A 0 % has no fill,
  and a window with no figure draws the track alone; the fill stands apart from the ground and
  the track by lightness, so both read in grayscale and under a forced palette in its inks,
  where the hatch, the forecast's line and fill and the marks take its ink too. Their table twins
  are `WindowBarTable` and `StepLineTable`, each holding the forecast as well, and the second each
  restart and each reset between the windows it holds as a row before the reading at its moment.
  A value keeps one hue in every chart of a panel — its bar, its small chart and its share of a
  day — and its name beside it.
  A table that is the subject of its panel, as a dimension's breakdown, is held to about the
  window's height, so it and its heading line stand in the window together, and scrolls both
  ways inside its own frame: its heading row stays at the frame's visible top, its total at its
  bottom and its names at its start, each a sticky cell of the frame. A shorter table stands at
  its own height. Held at the edges of the panel's scroll instead, moved there by a
  scroll-driven animation, the heading row lagged a frame behind the rows and shook as the page
  scrolled. A table of records whose first rows are few and which always stands in its frame's
  width, as the waits by work, has no frame to scroll: the page scrolls its rows, and the browser
  keeps its heading row, or the order's choice over its blocks, at the top of the page's scroll. Each heading sorts by its column, and a line over the table says how many rows it
  shows of how many, how they are sorted, and downloads what it shows in that order.
  A row of such a table is one line: its figures take what they need and its name the rest,
  cut with an ellipsis and whole in its hint. The side panel's table of every value leaves its
  names a narrow column, and there a value named by free text, a task or a session, takes two
  lines at most as in a ranked list, then an ellipsis, whole in its hint, so the reference and
  the start of the title stand together: cut to one line in a column of eight ems, a task's name
  showed its reference alone. A pair there takes a line a part, a session's detail a line of
  its own under its name, and the row's figures stand on the name's first line. Any other name
  there, and every name of the section's own table, keeps to one line.
  `DonutChart` is a ring of how one whole splits into parts, one of the two drawings of every
  such chart beside its ranked bars: a sector a part, largest first from the top, five at most
  with the smaller past them folded into one rest in the folded tail's neutral; each part in the
  hue its value has on the page, and a legend beside it naming the parts in the ring's order,
  each with its figure and bare share, «6 h · 47%», at the end of its line in the quiet ink, the
  figures of the lines ending where the others end. The share is the legend's to say, once: a
  ring given figures that already carried it read «90 M · 60 % · 60 %». No words stand on a
  sector: the near-black written there read badly on the darker hues, and the legend holds
  every number. A sector's one hint gives its figure and share, and the rest's each part it
  holds; it stands at the point of the sector's band by the pointer, on the band's middle where
  the pointer stands round the ring, and at the middle of the sector under the keyboard: a
  sector three quarters round the ring once had its hint at its middle, 70px from the pointer.
  Each sector takes the pointer over its half of the gap to the next, and a sector too thin to
  show past its gap still takes it there. The sectors are one Tab stop walked round with the
  arrows. Rows that are no part of
  the whole close it by name and figure under the legend, their figures ending with the
  legend's. A part the measure has no figure for, as a model with no price has no cost, can take
  no sector and no share, so it is named there too with what is known of it,
  «claude-opus-5-6 · 27.1M tokens without a price», the most tokens first, five at most and a
  count of the others: a ring that left it out read as a whole split between the priced models.
  A ring whose every part is so draws those names alone, and one whose every part has a figure
  has no such line. Its table twin is `RankedBarsTable`.
- **Timeline tracks:** `TimelineTracks` draws where the time of a session and of its subagents
  went, state by state along one time axis that zooms and moves: a tree of rows (`treeRows`),
  each a name and a lane (`TimelineLane`) drawn as bands of one SVG, the main track open with its
  calls under it and a subagent folded under the track that started it. A look says first by its
  height what it is, which needs no colour and holds on a mark a pixel wide: work — the model, a
  tool, a hook, compaction — fills the lane's band; time observed outside work — a person, the
  model service, another agent, a run's own background command — stands as the band's lower
  half; time nothing observed is bare, an outline round the whole band in its hue's dim tone with
  the ground showing through, the least mark of a lane; under the pointer or the keys its outline
  lifts and the ground stays inside it. So work, a wait and no observation read
  apart in grey too. Two looks of one height may stand side by side, so each such pair stays as
  far apart as the palette's neighbours in a stack, the gap measured by the outline it draws:
  work is solid, three states in a hue and compaction in the light neutral; outside work a wait
  for another agent is the darker neutral and one for the model service the sixth hue, both
  solid, and a wait for a person and the background command the soft tone of their hues, a
  quarter toward the ground, the background's blue being too near the sixth hue solid. Every
  filled look stands at 3:1 or more on the ground, as a chart's mark does, so a wait is quiet by
  its height, not by a faint colour. Within a height a look is told apart by its colour, its
  hint and the legend, which stands over the rows, since a long tree puts anything under it out of
  sight, and keeps its line while the first read is on. It names each look the lanes draw beside a swatch in its tone and its
  shape — whole, the lower half, an outline: every wait for a person is one look, and every wait
  for another agent, a subagent or the main session, is another, the hint saying which. A pixel of
  a track's lane that a state thinner than a pixel stands in shows one look: the one that took the
  most of the pixel's time, a part wider than a pixel counting by its share of it, at that look's
  height, and on a tie the look met first; a gap can win it, drawn as the line its outline makes.
  A short interval can disappear or occupy more than its duration suggests.
  The pixel takes the pointer and its hint lists the exact stretches in it. The keys still
  stop on each, its ring drawn round it over every mark and pixel of the lane, a stop's at the
  field's ends a ring's room inside them, whole, since the lane clips what it draws there (a
  choice that can be reversed), and in a forced palette in its colour of a selection. A part wider than a pixel draws as before; the calls and
  a card's strip draw each part as it is. Hours when no track works, half an hour or more, fold into a mark 56px wide
  that names its length on the axis in its largest unit, «⋯ 7 h ⋯», whole in its hint; a
  stretch the fold holds whole draws nothing, and the keys pass it. The axis writes each of its
  words only where it keeps a space from every other and stands inside the axis: a fold's length
  first, then each day's first moment, midnight by its date alone, then the other moments, and a fold with no room for its
  length its bare «⋯». A track's width is spent on the time work was done: a fold takes one mark
  of it, so a quiet night does not leave the hours around it in coarse blocks. A part zoomed
  into is read again in its own detail once the zoom has stood still for a moment, and the
  marks already drawn stay until it arrives; when that read fails a line over the tracks says so,
  with «Retry». At the same moment the rows come down to the tracks that worked in the part, each
  with the ones it stands under, the chosen one and the one that holds the focus, and a line under them counts the agents
  that did not: a day of thirty agents kept thirty rows for any hour of it, and the few at work stood
  screens apart. Back at the whole scope every row is there at once. The overview above the axis compares activity with the
  busiest interval. Drag to select a range in the full overview, or Shift-drag
  to select a new range at any zoom. Drag either edge to resize it. Drag the
  frame or the time ruler to pan, or double-click the overview to reset. While
  the overview slider has focus, A and D pan left and right, W zooms in and S
  zooms out. Its frame has a line of ink between two of the ground, at 3:1 or
  more on the bare ground and on a column, and ringed inside that edge when the keys hold it;
  it says the part shown by the clock, with each end's day where that part crosses midnight.
  The overview and the axis stay at the very top of the panel while the rows scroll under them:
  the panel's padding over them showed the rows again above the head they had just passed under
  (`--size-stuck-top`). A lane is drawn as its row comes within a third of a window of what the
  reader sees (`useNearRows`), so fifty tracks open and zoom at the cost of a windowful; the row
  itself, its name and its place stand from the start, and the row the keys hold is always drawn. A
  stretch still running reaches now and is hatched, the one sign of a figure not final yet, and a
  pixel it stands in is hatched with it, whichever look won the pixel — a choice that can be
  reversed, for one hatching only the pixel a running stretch wins; one
  whose card may still move is underlined in the ink; one on another card is muted and its hint
  names that card; the legend names the hatch and the underline while they stand. Each stretch
  is a picture named by its whole sentence and hinted with its state, its two ends, each with its
  day where they fall on two, its length and its card, a call with how long it held its agent
  and how long it ran. A card's strip stands over the tracks, its claim, its state, its
  questions and its stretches with no work, each span drawn whole through the folds and ending a gap short of the next, its words inside
  it where they fit, a state marked along its top in its category's tone; no work is a part
  without a value, filled in the lighter neutral's quiet tone under its row's own name, never
  the gap's outline, since no work was observed where a gap observed nothing. The words are in
  the ground's ink, and every row's fill stands at 4.5:1 or more to them, lifted or not, and at
  3:1 or more on the ground: the claim, the state and no work in that quiet neutral, a question
  in the hue of a wait for a person, whole; a forced palette writes them in its ground. The names stand
  beside the lanes while the tracks are 580px wide or more and over them below; a name cut short
  shows whole in its hint under the pointer and while the keys are on its row. Buttons over
  the tracks zoom out, in and back to the whole scope at every width. The rows walk as a tree's
  do; → goes into a lane, ← and → walk its stretches, Home and End go to its ends, + and − zoom
  about the stretch, and ← from the first goes back to the row; Ctrl with the wheel zooms about
  the pointer and the wheel sideways moves along. A read in progress holds the places of the
  overview, the axis and three rows of empty lanes where the read draws them, which breathe as
  every wait does; a scope with no work says so (`DataEmptyState`), and a reread under
  way says over the tracks how much of it is done.
- **Details walked from the keyboard:** a text that is no control and whose hint is a detail —
  a whole id or date where the line prints its start, an exact figure, how a figure is counted —
  is a Tab stop always, by the rule a cut text follows while it is cut (`cutTextStops`), so focus
  shows its detail as the pointer does: the Analytics bar's freshness, a quota window's bar, the
  spending table's summary, a holder's name in the card. Such texts that repeat a row each are
  one stop for the list that holds them, which declares itself a walk (`data-hint-walk`): the
  arrows, Home and End walk its texts in reading order and stop at its ends, and Tab comes back to
  the text last walked to. A walk inside one is a part of it, so the card's agents, with their
  dates, ids and figures of usage, are one stop, and so are a goal's participants, its watchers,
  the usage lines and the commits under the Volumes numbers. A walk's list may hold controls
  between its texts, as a discussion holds a Reply on every comment: Tab still stops at each
  control where it stands and at the walk's one text where that stands, so the sessions of a
  discussion or of the activity, the holders of a checklist's steps and the bars of the quota's
  windows cost one stop each list, not one a row. A text in a table's row no walk holds
  is the row's and no stop of its own. Before, an agent's dates and id were out of the keyboard's
  reach, and a stop each would have been forty on a task of ten agents. At rest nothing changes:
  a stop shows only by its focus ring.
  In a work item's inspector the clock and the short age of the last event are visible
  together. Pointer hover, keyboard focus and a tap each give the exact local date and
  time. A goal's last event is the newest of everything under it, as its row in Volumes counts
  it, and the reading names the task it was in: by its own history alone a goal shows a label taken
  off long ago on the day its tasks closed. On the board, arrow keys move between tiles.
  Only the current tile in a
  column and the current list row offer a Tab stop for their time control.
  Pressing the age opens a selectable reading without opening the task.
- **Empty and error states:** one shared state component (`DataEmptyState`)
  explains what is absent, why it matters, and the next valid action when one
  exists. It stands in the middle of the space the data would fill when a whole
  panel, tab or column is empty, smaller (`compact`) where that space is small,
  and as one quiet line at the start of a section (`inline`) when the absence
  sits among other content, as a section of a card does. A section does not
  write its own muted paragraph for it. Two absences stay rows of their own
  list: a popup's «no matches» line, because a list of choices may hold only
  choices and a status there is refused, and the rail's «nobody is working»,
  one of the rail's captions in the rail's ink and row height.
- **Icons and badges:** application glyphs come from the central icon owner;
  local SVGs and per-screen badge shapes are prohibited. A glyph is the size it is drawn
  at: `VIcon` (and `ControlIcon` through it) takes the size as `size` and keeps it in a
  row short of room — no flex shrink, no `max-width` from the page — so no consumer
  writes `flex: none` for it or a width over it. Measured on every surface at a desktop
  width, a phone's and the navigation's narrowest (`production-icon-size.spec.ts`).
- **One-line labels:** a label that keeps to one line carries the shared `one-line`
  class (no wrap, an ellipsis where it ends) and a `clipped` hint with its whole words,
  on itself or on the control around it, so a cut label is whole on hover. No component
  writes the three lines again: `check:ui-system` refuses an ellipsis, or one line clipped
  without one, in any other rule (a file's rules for one selector read as one), and a
  trimmed word that its component holds to one line without the class; and
  `production-icon-size.spec.ts` finds labels by how they are drawn rather than by the class. A word trimmed to its capitals (`trimmed-word`)
  takes both classes and keeps the trim's cut, sideways only, so its accents stay whole. What
  a host draws in a choice's option is held to the row, so its own one-line word gives way,
  and the row's hint says the option's words; what it draws for the chosen value is held to
  the trigger the same way, and the trigger's value box says it. A field found by typing that holds
  one value draws it so while nobody types there, its hint on the field (`SearchCombobox`), on
  the line the field draws its own text on, so the first key pressed there moves no word. A menu's
  entry is not such a label: it wraps, and every word of it stays on screen.
- **The mark:** one drawing — a spark: a long stroke, a triangle under its short
  arm and a four-pointed star — in two tones, owned by `BrandMark`. Inside the
  shell it is a single ink taking its color from the carrier. Where it stands
  alone on a ground this palette does not own — a browser tab, the tray, the
  taskbar, an installer, a notification — it is two flat colours on its own dark
  rounded tile: the stroke in `brand-body`, the triangle and the star in
  `brand-accent`. No version of the mark uses a gradient.
- **What waits, on the window itself:** the number of questions waiting for an answer
  stands before the window's title and in a badge on its icon, both from the one count the
  navigation shows. The icon holds two signs, so past nine it says `9+` and the title keeps
  the number; a count not read is `?` in both, and with nothing waiting both are bare. An
  answer in one window leaves every other at once. The number is drawn on the page's icon
  and not set as the installed app's badge, which would stay after the last window closed.
- **Buttons:** `VButton` owns the five weights the product uses — primary
  (light on dark, one per surface), secondary, ghost, text, danger. A ghost with a
  label rests on the control fill and steps one further on hover, so a text action
  reads as a control; an icon-only ghost stays bare at rest. `text` is an offer that
  repeats down a surface, such as the rest of a group: it rests bare, because a fill
  per cell stood level with the tiles it offered, and fills only under the pointer.
  A screen does not restyle a
  bare `<button>` for an ordinary action. A weight is a set of values, not a set
  of rules: each variant declares its fill and label at rest, hovered and
  disabled, and one rule per state reads them, so no state rule can outrank a
  variant — the base hover once painted a hovered primary dark under its dark
  label, which is how a disabled button looks. Hover is the same weight one step
  further from the ground; disabled is one look for every weight, a step toward
  the ground with a quieter label that still reads at 4.5:1.
- **Actions as icons:** an obvious action is its icon alone — refresh, close, copy,
  edit, remove, add, open in another window, fold and unfold: a ghost `VButton` with
  `icon`, its words as the hint and the `aria-label`, and under a finger or at phone
  width a press target of `--size-control-target` (`icon` reaches by itself; an
  `inline` one is given `reach`). An action keeps its words when it commits or sends
  something, confirms a destruction, is the one primary action of a form or a surface,
  is the way out of a failure or an empty state, or has an icon that would need a
  legend. A panel opened by a finger keeps its words too: a finger gets no hint.
- **Actions that come up:** a row of a long list may keep its actions out of sight until
  they are wanted, and then all of them by one rule, `reveal.css`: the row is `reveal-row`,
  the action or its group `reveal`. Where a pointer can hover, the action is see-through at
  rest and keeps its place, so nothing in the row moves when it comes up; it comes up under
  the pointer anywhere on the row, with the keyboard anywhere in it, while a popup it
  opened is open and while a press on it is carried out, and Tab reaches it from either
  side. A press with the pointer does not leave it up. Where nothing can hover it stands.
  It serves a checklist step's discussion, a link's remove, a rail row's actions and a lane
  heading's card and chain. A rail row's group is `reveal-over` as well: it lies over the end of the line under the
  title instead of keeping a place beside it, so the row's words have the whole width. `check:ui-system` refuses a
  copy of the rule elsewhere.
- **Segmented choice:** `SegmentedControl` owns "pick one of a few visible
  alternatives" — view switches, chart encodings, ledger filters, a card's
  sections. Picking a value — the board's view, the graph's filter, a chain's
  scope, the threads to show — is a radio group: Tab reaches it once, on the
  chosen segment, and the arrows, Home and End move focus and the choice
  together. Switching what a panel shows — a card's sections, Settings' sections,
  an editor's Write and Preview — is tabs over that panel (WAI-ARIA APG): the
  same row given tab ids from `useTabIds`, and `TabPanel` around what it shows,
  naming the tab back. Only Left, Right, Home and End walk a row of tabs; the
  arrows show a panel as they reach its tab where it shows at once, and only
  move focus where showing it starts slow work, as Settings' diagnostics do. An
  option whose panel holds something new carries a dot in its own padding, so no
  tab moves as it comes and goes, and says it in its hint and description. An option
  that opens something of its own (`opens`), as the reader's own period opens its days, ends in a
  chevron, and every press on it, not an arrow's walk, is told to the host. A
  row of `aria-pressed` buttons, `radio` or `tab` roles styled locally is the
  same control built again, and `check:ui-system` rejects one. A row that
  scrolls sideways where its room is narrower than it — a card's sections, the
  tabs of «Needs my answer» — scrolls in a `ChoiceStrip`, which
  fades the end a choice is cut at and keeps the chosen one, and the one the
  keyboard reaches, clear of that fade: the strip of its own faded nothing and
  kept the chosen by the browser's nearest edge. A row of open tabs also tells
  each tab where the row's start cuts it (`cut`): one with room left for the start
  of its name moves its content there, and one with less shows nothing, because the
  end of a name alone, with its close button gone, names no tab. While a row scrolls it keeps
  room for the button back outside it, so on a phone, whose inset is 12px, a
  card's sections start 12px in from its text. A segment not
  pressed takes the hovered ground and the main ink under the pointer, a step
  under the pressed one's ground; the ink alone was a step of grey a reader
  pointing at a two-segment row did not see. Settings rows in one group share a
  single control edge. Participation gives the whole group enough room for its
  longer choices. When a narrow panel puts the choices below their labels,
  all rows move together. Wrapped, a row of
  segments (`SegmentedControl`'s `wrap`) stands in columns of one width on the
  fewest lines the room allows, and in the fewest columns that keep to that many
  lines (`segmentColumns`): every line but the last is full, and the last, short
  only where no number of columns divides the segments, keeps its segments under
  the columns above. Four stand two over two, never three over one; five in room
  for three or four stand three over two, and in room for two, two, two and one;
  where not even two columns fit, one column. Held to the half, Participation's
  set wrapped onto a second line at 1280px; reaching toward the name instead, the
  choices of one column started at three edges at 1024px. Each wrapped line
  sharing its own room, the set broke a phone's two lines 17px apart and stood
  three over one at 430px. Held to columns that fill every line, the five
  periods of Analytics would have had none but one, five lines tall in a bar that
  stays on the screen. In a section's heading row a wrapped choice keeps a line of its
  own (`data-wrapped`): its columns are narrower than its one line, so it fitted beside
  the heading again, took the room left there for all it had and stood three waits one
  under the next.
- **Menus:** `VMenu` owns a menu behind a button — a card's «…», a view's settings — as
  the WAI-ARIA APG menu button. The trigger is a ghost `VButton`, its sign alone with the
  menu's name as its hint, or its sign and words; Enter, Space and ArrowDown open it on its
  first entry; the arrows walk the entries and wrap, Home and End go to the ends, a letter
  goes to the entry it starts; Escape, a choice or a press outside close it and focus goes
  back to the trigger. Tab closes it too and goes on from the trigger, to what stands after it,
  as it does from a searchable choice list and from a panel an `InfoTip` pins open
  (`leaveByTab`). An entry that opens a dialog, «Save view…», opens it from there in the
  same moment, and the dialog gives focus back to the trigger as it closes. It holds actions, settings that show a check while on, and a choice of
  a few values under a caption, which a menu of that choice alone leaves to its button, each a row of the control height, and floats over a card or a
  dialog as a choice list does. A stray press reaches neither the trigger nor an entry. A
  menu does things to what it stands beside; picking the value a field holds is
  `ChoiceSelect`'s. A menu asked for at a place, by the right button, has no trigger: it
  opens at the pointer, or under the card the keyboard stands on, holds still what it is
  about and gives that the focus back. An entry may open a list of actions beside it, and
  groups are set apart by a rule. A finger held still asks for this menu too, so under one each
  of its rows is a finger's target tall.
- **Facet filter:** `FacetFilter` owns a filter's field and its menu, and
  `FacetFilterChips` the values it holds as chips; the Work views and the Analytics bar
  filter through them, each saying what its filter is over: the values no facet holds, the
  facets, and each facet's values. The field is the way into the menu, with no button of
  its own: a press in it, `/`, ↓ or a letter typed opens it, and Tab or focus coming back by
  itself does not, since Tab passes through to what the menu would cover. Escape closes the
  menu, then clears the text, then leaves the field, one step a press. The menu takes two
  steps, as Linear's does: it opens on the facets, each row marked with a chevron, and a
  facet's row steps into that facet's values; a condition that holds values of its own, as
  «Closed in a period» does, is a row among the conditions that steps into them the same way.
  The values' step heads its list with the
  facet's name as the way back; ← or Backspace from the start of the text goes back too,
  and the highlight lands on the facet it left. Typing in the facets' step still finds a
  value of any facet, the fast path for a reader who knows the word, and a pick made that
  way lands in its facet's step with the value highlighted; inside a facet the text narrows
  its values. A facet's values are asked for only while they show — the facet stepped into,
  or every facet while text searches them all — so a host that reads them reads none for a
  closed menu; what is not there is said under them, in the muted detail words and no row:
  a read that failed, nothing found; values still being read stand as their outline. Every row keeps to one line
  by the one-line labels' rule, its words cut with an ellipsis where the menu is too narrow
  and said whole in its hint. The menu is as wide as the field, up to 24rem, or as wide as
  its host asks, and never past the window's end; it stands as tall as the window lets it,
  down to 8px over its foot. While it shows it is the page's open popup, and the hints of
  what lies under it keep quiet. A chip is a press that takes its value out; once the chips
  without it are drawn, the focus goes to the chip before it, the next one when it was the
  first, and the field when none is left, so it never falls to the page. ← from the start
  of the text reaches the last chip, and Backspace there takes it out. The field stands in
  the bar's row and takes the room the row leaves. A report's chips stand in a line of
  their own under the row, the way to take every filter out at that line's end: they say
  what its figures count. Work draws none: the board shows what the filter let through,
  and the panel's button says how many filters are on. There Backspace takes out no filter,
  since none is in sight. The menu there hangs from the row of controls and not from the line
  under it, which comes and goes as values are picked, so the next press finds the same value
  where it was. Choosing «Days of my own» opens the panel, which holds the dates.
  The Analytics page once had a list of its own, a field for each dimension under a button: an
  unplaced account's «<id> · аккаунт не определён» wrapped to two lines there, 52px beside
  rows of 40px.
- **Disclosure.** Earlier replies, additional rows and long text use the bare
  `text` weight. The whole disclosure button accepts a press, including the
  space between a label and a trailing chevron.
- **Tree rows:** `treeRows` lays out records as a tree of rows: each row's depth,
  its place among its siblings, whether it is open or folded, and, under a
  filter, the path rows kept above what matched, each with how many matched
  under it. It is the one file that writes the tree grid's role and a row's
  level, set size and position; a component binds them whole, as
  `v-bind="treeRowAttrs(row)"` and `treeGridAttrs`. `TreeRowLead` draws a row's
  start: an indent of 24px a level, 16px on a narrow list, that stops at the
  fifth level, the second on a narrow list, and the arrow that folds or opens the
  row. The arrow stays out of the Tab order, because ← and → do the same. Under a
  finger it answers across 44px, up to the row's number beside it.
  `useFoldChoices` keeps a reader's fold or opening against a rule, per space,
  and forgets a choice once it agrees with the rule. The board's lanes, the
  graph's frames and the list's tree each keep their own choices under their
  own rules.
- **Fields:** `VField` owns the frame around a labelled control — label,
  control, optional hint — and `VTextInput` owns the control itself for one
  line or several. A button beside a field lines up with its control, so that
  field's hint stands under the row and is named by `describedby`; inside the
  frame it put the button level with the hint, under what the button acts on. A
  date keeps the platform picker inside that field, because
  the native control is already localized and keyboard-complete. A title's field (`wraps`)
  grows over the rows its one line of text needs and stays one line: Enter sends the form, and
  line breaks in what is pasted become spaces. In a box one row tall a long title opened for
  renaming showed its end alone. A label passes
  the pointer to its control, so its box reaches down to the control and the
  pointer crossing from one to the other never leaves them: across a gap the
  control's hover went out and came back. A field whose words under it change as
  it is typed in names every hint and reason it can come to say, and holds the
  room of the tallest from the start, so a reason appearing, or one taking a
  hint's place on more lines, moves nothing under the field. A host's detail on
  a field (`detail`) stands on the control, where focus and the pointer are:
  written on the field's frame, which focus never reaches, Tab into an account's
  name showed nothing of where the name is kept. Six screens
  had written their own text field and no two agreed on the fill, the hairline
  or the radius; `check:ui-system` rejects a new `<input>` or `<textarea>`
  outside the primitive, and lets a checkbox, a radio and the search box
  through as the different controls they are.
- **Long titles** break at a space, after a hyphen and after each `/`, and inside a
  word only when that one word is wider than its line. A model id is the exception:
  it is one name and stays whole, never broken at its hyphen, and goes to the next
  line whole instead (`vWholeWords`): an environment's heading in «Pauses and lost cache» and a
  model's side panel are drawn so. In the Model section's tables, the main one, its
  splits by task and by session and the panel of every value, an id is never cut
  either: the name column keeps the room of the longest id its rows name, held
  unseen in its heading (`SpendingTable`, through `SectionTable`'s `heading`). Alone
  in its row, the id's column is that wide and no wider, the figures taking the rest
  (`rest`); in a pair it
  keeps room for the start of the other value too, which follows the id on its
  line, cut at its own end (`PairName`'s `whole`). The figures' words, the remark
  under a cost and a cost with no price at all, «201.3K tokens without a price»,
  stand on one line while the table holds them so in its frame, and wrap under
  their figures only where it would not (`SectionTable`'s `wrap`); a label, «No tokens»,
  keeps its line. Taking the rest, the column stood at 303 px for ids of 125, and
  the words, wrapped always, took three and four lines at 1440. Cut at their end, «claude-fable-5-1» and «claude-fable-5-2» both read
  «claude-fa…»; broken at its hyphen, «claude-» stood above «opus-5-5» in the
  Pauses headings on a phone. A browser offers no break
  after a `/`, so `loading/empty/error/unavailable` was one word to it, wider than a
  phone's line, and `overflow-wrap: anywhere` broke it where the line ran out:
  «un» above «available». The `v-slash-breaks` directive (`slashBreaks.ts`) draws
  each piece that ends in a `/` as a `.slash-break` span, whose `::after` is a
  zero-width space with empty alternative text (`content: '\200B' / ''`). The break
  is not text: the title's text, a selection's copy and the accessible name Chromium
  computes are the title as written, character for character. A `<wbr>` is not used:
  Chromium names an element with a space at each one («loading/ empty/ error»). A
  title that wraps is drawn through the directive, and a word wider than its line
  breaks inside rather than running past the box (`overflow-wrap: anywhere`). A title
  held to one line ends in an ellipsis instead and breaks nowhere: a chain's row, an
  editor's suggestion, the card's pinned title. `check:ui-system` holds this rather
  than a list of surfaces, which is what the next surface skipped: a template that
  writes `{{ … title }}` as text is refused unless `title-breaks.mjs` registers why it
  need not break. A title that reaches a template under another name is drawn
  through the directive by the control that draws it: every option of
  `SearchCombobox`, the runs of the card's head, a path in free text.
  `production-title-surfaces.spec.ts` measures each surface. It is a directive because
  a component instance in every tile and row is a cost the board's budget refuses.
- **Code in a title:** a work item's title may hold code between backticks, «Raise
  `` `STORE_SCHEMA_VERSION` `` to 18», and every surface that draws a title draws it as
  code: in the monospace face (`--font-family-mono`), without the backticks. One parse
  cuts a title (`titleRuns.ts`): backticks pair from the left, a pair with something
  between them is code, an empty pair or a backtick left alone stays text, and a
  reference inside code is code. One primitive draws the runs (`textRuns.ts`):
  `v-work-item-title` on a surface that knows it holds a title, and `v-text-runs` with the
  runs its host hands it on a control that draws any text — `CommandList`,
  `SearchCombobox`, an editor's suggestion, a dialog's context line — which never cuts a
  string of its own. Code breaks at a space and after a `/` as the rest of the title does,
  and never after a hyphen, which is held to the character after it; a word of it wider
  than its line breaks inside and stays in its box. Its lines are the title's own lines, so
  a surface that ends a title in an ellipsis or a clamp still does: drawn as a box of its
  own, one long word of code was one line to the board's clamp and its tile grew to six.
  A cut title's whole words are laid in the same runs, in the title's type, its code as
  code, even where the title starts with it. Everything that is text rather than
  drawing holds the title as written, backticks included: a name or a hint attribute, a
  description, a download, and a copy — a selection inside a drawn title puts each piece
  of code it holds whole on the clipboard between its backticks. The list's find reads a
  title as it is drawn, without them. `production-title-code.spec.ts` measures the
  surfaces. Analytics names a task by its reference and title, «MAIN-12 Raise
  `` `X` ``», and hands that name with its runs (`valueRuns`, `lineRuns` in
  `useSpendingWords`) to every place that draws it: a list's and a card's rows, a legend,
  a small chart's name, the table twins, a hint's rows, a filter's choice and chip, a
  tile of the rail, the overview's changes and the side panel's heading. A chart's name is
  drawn by `PairName`, which cuts a pair's runs where its end starts; where nothing says a
  name holds a title it is drawn as the text it is. The page draws no title as SVG text.
  Its names as text — an accessible name, a hint's copy, a download, a sort, a table's
  search — keep the backticks. `production-analytics-title-code.spec.ts` measures it. The
  guard refuses a template that draws a title through `v-slash-breaks` too, unless
  `title-breaks.mjs` registers why it is no work item's title: that directive draws code
  as the backticks it was written with.
- **Free text:** `RichText` owns every text an agent or a person wrote — a
  description, a comment, a report section, a question, an attempt's result, a
  ref's label. It reads markdown (paragraphs, lists, code, links, emphasis,
  quotes, tables) into a tree that carries no markup: raw HTML is shown as the
  text it was, an image is a link to it, and a link with an `http`, `https` or
  `mailto` address opens outside the app. The one image drawn as a picture is one
  this server keeps for an item, written `/api/images/<sha256>` in a card's own text
  outside a link, as a paste writes it (`RichImage`): on a line of its own, on the
  ground of a block of code, no wider than the text or 32rem and no taller than
  six lines, so a comment `CollapsibleText` holds at eight still shows it whole. It
  is a button named «Open the picture full size», which opens the product's dialog
  with the picture at its own pixels, the dialog no wider than the picture and its name, and
  scrolled when larger; Escape closes the picture
  and leaves the card. Not a new tab: the server hands a picture only to this page,
  and the desktop app opens new windows in the system browser. A picture that no
  longer loads is the words written for it; inside a link or a press, and in a
  document, an image stays what it was. A link with no scheme names a file or
  folder of the project, as a path written in the text or in a code span does,
  and a link of any other scheme keeps its words and loses its address. Nothing
  reaches `v-html`. A single line break stays one, because these texts were `pre-wrap`
  before and agents write one fact per line. A heading is as large as the text round it and
  heavier: 600 for the first ranks, then 500, then 500 in the muted ink. In a card it is an
  emphasised paragraph, since the section the text stands in owns the outline; a document
  the viewer shows keeps its headings as headings of that rank. Code, hashes and ids are
  set in the metadata font.
  One text looks the same in a card, a conversation, a question and a file. The room
  between its blocks is four tokens: 12px between blocks (`--space-text-block`), 20 before
  a heading and 8 after it (`--space-text-heading`, `--space-text-headed`), 4 between the
  items of a list (`--space-text-item`). A paragraph bold from end to end with text after it
  is a heading written without its mark, so it has a heading's room and stays a paragraph. A conversation once kept words whole in its tables
  and a card did not, a file had headings of three sizes, and a recommendation, a closing
  report and an unsent answer stood as raw paragraphs with their asterisks showing. So a
  text is drawn by `RichText` or, held to some lines, by `CollapsibleText` over it, with no
  option for how it looks, and `check:ui-system` refuses a file that keeps line breaks as
  written unless it is registered with what it shows that is not prose: a command's output,
  a patch, a file's lines (`raw-text.mjs`).
- **References in free text** link only where they resolve, and each owner of
  that knowledge answers for its own: the open space for its items, the card for
  its own space (through its draft guard and Back) and for the commits and
  memory ids it carries as refs, the shell for another known space and for
  session ids the server knows, which read as their conversation's name, or as the id where
  the text writes one as code, and the documents layer for paths, which the
  server resolves from the space's root or from the document they stand in.
  Whatever no layer claims — `SHA-256`, a number missing from the space — is the
  text it was. A path that is surely one but opens nothing copies itself instead,
  with a dotted underline that tells it from a link without colour; one that only
  looks like a path (`client/server`) stays text until the server confirms it. A
  modal dialog that could only open a card behind itself — the new task's preview
  — claims every reference as text.
  A reference is inline, as a link in prose is, never a box of its own: a box moved to
  the next line whole, left the line before a long path half empty and could leave the
  comma after it alone on a line. So it breaks with the words, a path also after each
  `/`, which a browser does not offer by itself, and what is written against it stays
  on its last line. A work item's number is the exception: one word of a few letters, it
  breaks around itself and never at its hyphen, as in a title, linked or not, since a
  question's head on a phone ended one line on «MAIN-» and began the next on «314».
  Padding that takes no room in the line gives its words a pointer target as tall as
  their line, 24px in reading text, without reaching the words above. One
  that leads to a card or a document is a link to that address (`/open/<number>`, the
  document's page): a plain press opens it in place through its owner, and a press with
  a modifier or the middle button is the browser's, as on any link. The desktop app has
  no tabs and hands such an address to the system browser, so there every press opens
  in place. One that acts — copies, opens a file in the editor, shows a record or a
  session — is a button, with Enter and Space.
- **A project's document** opens read-only in a workspace tab. A link from a card
  pairs it with the editor when there is no other split. With room for two 360 px
  panes and a 12 px divider, a new document group opens on the right. When the
  card already stands beside its board, the card stays in place. The document
  opens in the board's group, and closing it reveals the board. With less room the
  document takes the selected tab and the card waits in the other one. Widening
  shows both. The card keeps its draft. F6 and Shift+F6 move between the two,
  returning to the last focused control without scrolling the other pane. Tab
  can leave either pane. Escape closes only the tab being read, restoring focus
  to the opening link when it is still visible. Closing the card leaves the
  document accessible.
  A document named in «Needs my answer» pairs with that section the same way, on
  the side it does not stand on, and one opened after it takes its place: the
  section keeps the question on show and the typed answer. Below the width of two
  panes the document takes the selected tab and Escape returns to its link in the
  question. A document opened where no tab can hold it stands in a drawer over
  the page, whose edge sets its width, kept under `valkama-document-pane-width`.
  The document takes focus from where it stands only on an
  opening or a step inside it that the person began, until they move focus themselves, and
  never on a read the window's return began; a landing with focus on nothing takes it from
  nobody, whoever began the read. At `/doc?project=…&path=…#…` the
  document is the whole window with nothing of the shell: the address follows the reader, a
  work item's number is text, and there is nothing to close. There the head and the text stand
  in the reading column, 688px, in the middle of the window, and a table
  or a block of code wider than that grows by the same on both sides, as far as the page's
  own column, 1296px, and never past the window; a pane or a drawer keeps the text at
  its start. The head names the project and
  the path, which copies itself, and offers Back to the document before, a refresh, a remark
  on the section in view, the file in the owner's editor and, outside `/doc`, another window, which closes the document here.
  The editor opens at the line a link named while its block is in view, else at the first
  line of the top block in view, and also takes a file too large or not text for the viewer;
  a refused plan copies the path and the shell's notice says why. The actions are one group,
  4 px apart, and under 560 px of head they take a row of their own under the way out, so
  the title and the path keep the row beside a card. A `#…` or `:42`
  brings that block to the top and marks it in the gutter, with room for its ring above and
  at both sides; an anchor the file no longer has is said in the head's status line. That line
  also says what a press here did: what was done goes after five seconds, why something was not
  done stays until the next press or another file. A link
  to another Markdown file opens in the same place, and a file read again when the window
  returns keeps the reader's place by the heading above it.
- **A passage as an address:** a passage selected in a document, a description or a comment
  has one, written the way a browser writes a link to text: the section or the text it stands
  in, then `:~:text=`, its words and the few letters before and after them; a long passage by
  its two ends. It lives in the text that carries the link and nowhere else, so nothing is
  stored beside it. Followed inside the product, such a link opens the document or the card,
  brings held-back lines and replies out, scrolls to the passage and marks its words with
  `--color-find-match`; a mark is never the only word of it, since what is not as it was is
  said. Words changed between the same neighbours are marked where they stand now and the text
  says the passage has changed; a passage that is gone leaves the reader at its section, and
  the text says so. A document's own window opened from outside comes to the section alone,
  since a browser keeps that part of an address from the page.
- **Doing something with a passage:** `SelectionActions` owns the one small bar that comes up
  under a selection once it rests, inside its own pane and in the top layer, so no panel cuts
  it. Its first action is its host's, then Create a task, and its last copies the link. Tab
  goes from the selected words to the bar, the arrows, Home and End along it, Escape puts the
  bar away and leaves the words selected and the card open, a scroll takes it away, it stays
  away while a dialog stands over the text, and by touch its buttons are 44 px. On a phone the
  three stand on two lines where one does not hold them. In a card the first action quotes the
  passage with its link into the next comment, or into the reply to the comment it is from,
  after whatever is written there already. It is sent by the field's own button.
- **A task from a passage:** Create a task opens the ordinary new-task dialog filled in, and
  nothing is written before its own Create. The title is the passage's first paragraph, or the
  first sentence of a long one, cut at a word past 100 characters. The description quotes the
  passage, its paragraphs kept and the first 4000 characters of a longer one, over the link to
  it. The task stands in the space and the project of what the passage is from and is linked to
  it as discovered from it, which the dialog says beside the destination. A plan's passage is
  from the task a remark on it would go to; where nobody works on the section the dialog says
  so, and the task goes to a space of the document's project with no link and names the section
  as its source. Each passage keeps a draft of its own until its task is made or Cancel throws it away; the
  board's New task keeps its own. The reader stays by the text, and the notice that names the
  new task opens it.
- **A remark on a document** is a comment on a task, never a change to the file: the head's
  «Leave a remark» takes the section at the top of the view, and the bar takes the passage.
  The dialog shows the passage, the remark's field and the task that gets it. A task whose
  source names the section comes first, the nearest section before the ones round it, one at
  work before one waiting and a goal last. With several, one is chosen, the others are told of
  the comment and the dialog names them: a copy in each would split one conversation. With
  none, the dialog says nobody works on the section and the person chooses any open task; no
  task is made for it, since a new one has nobody to hear the remark.
- **A reference's card:** `ReferencePreview` owns the one card per window shown
  for a work item's number in free text. When it shows and goes is the hint manager's (Hints):
  half a second after the pointer rests on it, at once while a hint or a card is up or has just
  gone, at once on Tab. Each line answers one question: the number and, at its other end, the
  state; the title; what the item is, a kind and a priority that are news and what it waits on; who
  holds it and how far its steps are; and under a rule the space it comes from and when it last
  changed. In one run the marks fell where the width put them, and no two cards read alike. Its number copies itself and the icon beside it copies the item's address, as in a
  card's head and with the head's note; Alt+↓ goes from the reference into the card, whose two
  controls Tab then walks and leaves from the reference, and Tab on the reference passes the card
  by: with the two as stops of every number, they took two of each three presses on the way through
  a text full of numbers. Its text can be selected: focus goes back to where it stood when the
  press ends with nothing selected and otherwise at the next Tab, and a selection holds the
  card up until a press elsewhere, Escape or a scroll. The pointer on the card keeps it
  whatever reference lies under it. A press on the reference still
  opens the item, and Escape closes the card and nothing under it. A card from the
  pointer closes when what holds the reference scrolls, and the scroll's end asks again for
  the reference the resting pointer is on, as for a hint. A card from Tab stays,
  because the browser's own scroll to the focused number would close it, and is
  hidden only while the number is out of the window. Focus handed back by a closing
  surface does not bring it up; a pointer resting on the number that surface uncovers asks
  again after its rest, as after a scroll's end. A number the open space holds is drawn from memory
  with no request; any other reads that item's brief record once.
- **Writing free text:** `MarkdownEditor` owns the field, and draws it as one
  object: a slim toolbar, the text and a foot inside one hairline and one radius,
  told apart by tone; while the text has focus the hairline itself takes the focus
  colour, with no ring around it. The toolbar mentions a task, a conversation or a file and marks the text up
  (bold, italic, code, a link, a list; Ctrl+B and Ctrl+I by the key's place, so a
  Russian layout has them too) and switches between writing and a preview drawn
  by `RichText`, which lies over the text so that switching moves nothing. Its
  buttons go through the browser's own editing, so Ctrl+Z takes them back like
  typing. The field starts
  at the lines its host asks for with `rows`, grows with its text to
  `--size-text-area-max-height`, and then scrolls inside. An `@` that starts a word
  opens the list of what can be mentioned, whether it was typed or written by the
  button; a `#` opens nothing, since at a line's start it is a Markdown heading. The
  list holds the space's tasks and, once something is typed, the conversations of this
  computer, found by a word of their name or folder, and the Markdown files of the
  project the space is bound to, found by the server's document search; each kind is a
  group under its name, tasks first, sharing the list's eight rows evenly, and the keys
  walk the rows straight across the groups. A task is written as its number, with no
  `@`, and a comment sent from the card's comment field tells that task in `mentions`,
  as long as the number still stands in the text: a number typed by hand stays a link
  and tells nobody. A reply, an outcome and a description tell the same way. A
  conversation's row says its folder, its name and when it began; it is written as its id,
  which the text shows as the name it has now, so a name changed later is never wrong. A
  file is written as a Markdown link from the project's root named by its file name,
  `[plan.md](docs/plan.md)`, which opens through the same resolver as a link typed by
  hand. What else the list offers is one more source in `mentionSuggest`'s list, with
  its kind's name; nothing else changes. The field stays a
  multi-line text box naming that list, and the list floats beside the field
  rather than at the caret: under it where the window has room, over it where it
  does not, never taller than the room it got and scrolled to the active row. It
  stood in the flow under the field, so a comment field at the foot of a card
  showed two of its eight rows, or none. Every multi-line field whose text
  `RichText` will draw is one — a card's description, a comment, an outcome, a new
  task's description, a text answer to a question. Its host says three things: its
  own action for the text, in the foot's end, or nothing where that action stands
  elsewhere and no foot is drawn; whether its label shows, which it does not where
  a heading already names the field; and where `@` searches, the space the text
  belongs to, or nowhere when the host cannot name that space in the store the
  search reads. Hosts with several fields that are one answer bind them to one
  view. A launch prompt is not one: it goes to the agent's command line as typed
  and nothing here draws it. Inside a card's Overview each field also takes a picture
  pasted or dropped into it (`useEditorImages`, provided by the card): a PNG, JPEG,
  WebP or GIF up to 10 MB, told by its first bytes, is sent to the item and written
  at the original insertion point as `![name](</api/images/<sha256>>)` on a line of its own; anything
  else is refused in the field's foot before it is sent, and a clipboard that also
  carries words pastes the words. Further pastes join the queue, and edits before
  each insertion move its reserved position. Typing stays available; the form's
  submit button and Ctrl+Enter wait for all its editors to finish uploading. A nested
  reply waits only for its own editor. The foot names the upload while it is pending.
  Finishing an upload keeps the current focus and selection. Leaving that editor or
  changing cards cancels its queue and ignores late replies. An upload failure leaves
  typed text and successfully inserted pictures intact; an image that cannot fit the
  text limit produces an error rather than an announcement of success.
  A field outside a card, such as a new task's,
  pastes as it always did. A long text held by `CollapsibleText` ends on its
  last whole line, and a link below the cut that takes focus opens the text.

A screen that needs a style no primitive provides has found a gap in this
inventory, not a licence to write it locally. The remedy is a variant on the
owning primitive, or a new primitive with an owner — never a utility framework,
which is a second styling system wearing the costume of a shortcut and makes
the one-off cheaper than the shared thing.

## Motion

Motion says where something came from or where it went, after what the reader did. A place
where nobody would ask that stands still. The tokens are `--duration-quick` for a part of the
screen, `--duration-surface` for what covers the page or crosses it, and one curve, `--ease-out`;
a script reads the same three (`motionOf`).

- **It never makes the reader wait.** A part takes a press and the focus from its first frame,
  and a second press goes on from what is on the screen. Only opacity and a transform move, so
  nothing around is laid out again. The board's column is the one width that eases.
- **A key brings a part at once.** A reader on the keys opens the same menu over and over; a
  press of the pointer brings it in by the motion (`useArrival`). What covers the page, a drawer
  or a dialog, comes by its motion either way: without it the page is another page.
- **It comes slower than it goes.** An overlay arrives in the surface time and leaves in the
  quick one. A menu, a hint and what a disclosure held go at once.
- **What a read brings never moves**, nor what the reader does many times an hour and awaits at
  once: a tab, a section, letters, arrows down a list, a fold in a tree.
- **Under a preference for less motion** every part stands where it ends in the frame that first
  draws it, and a wait's sign stands still.

No component writes how it comes in or moves over. What opens carries `data-arrive`, whose value
says which way it comes (`motion.css`); what stands in another place than the reader last saw it
is carried there by `useGlide`. A value that changes in every frame of a motion is not inherited
past what reads it: the folding column's width once styled every tile of the board again.

| Where | Motion |
| --- | --- |
| Menu, submenu, choice list | Fades in one step of 4px off the control it hangs from |
| Reference's card, hint, a cut text's whole words, an `InfoTip`'s panel | Fades in, the card off its reference, the others where they lie |
| What a disclosure opens (`VDisclosure`) | Fades in from under its line; the room for it is given at once |
| The shell's notice | Fades in from the window's foot |
| Drawer, dialog | From its edge, or from just below; the page dims with it |
| Pane beside a dialog or a drawer | The surface moves over by the room the pane takes |
| Dropped tile | Carried from where it was let go to its place in the column, and on to the place the order of work gives it |
| Folded column | Its width eases, on a press alone |
| Switch, a choice's chevron, a row's actions, a figure read anew | Its own colour, turn or opacity, in the quick time |
| Work going on: a dot along a line, a session's sign, a wait's outline | A slow rhythm of its own, still under less motion |

These stay without motion, each for its reason:

| Where | Why nothing is added |
| --- | --- |
| A section, a tab, a card opened in a tab | Dozens of times an hour, and the strip of tabs already says where the reader is. A view transition would also take the presses made while it runs: the browser leaves what it moves out of hit testing |
| A menu that opens as letters are typed: filters, mentions, a searched choice | It would lag behind the letters |
| Lanes, frames, tree rows, sections of the rail | Folded one after another, and many of them by ← and → |
| The rest of a long text or list | It goes on where the reader stopped; nothing came from elsewhere |
| A tile or a row a read adds, takes or reorders | The reader did nothing, and may be reading it |
| A tile whose move was refused | It never left; the notice says why |
| An answered question, a ticked step | It changes in place, and nothing under the reader's eyes may move |
| The rail folding to its icons | The whole page would be laid out on every frame |
| The graph's camera | It jumps, so the reader never loses the line they follow |

## Module composition

### Work

Work presents board, list, and graph views from the same Planning read model.
The first row reads from the view to what is made: the view, the search, «Filters», then
grouping, sorting and «Saved views», and at the far end «New task», all at compact height.
Controls of one group stand 12px apart and groups 20px, and the view of the work starts 20px
under the row. The search takes the room the rest leaves. The view's
switch is named for the current view, lists «Kanban», «List» and «Graph» and marks the current
one. Keep the name visible even on a phone. Keep «Saved views» available in all three views;
grouping and sorting stand on a board and a list alone. Where space runs short, the view, the
search and the primary action keep the first line in that order, and the filters with the view's
other controls take the next one: the view stood under the search on a phone and before it
everywhere else. Keep an
ordinary reference readable beside the clear button. A long query scrolls to the caret during
editing.

The line under the row says what narrows the work beyond the filters — a chain, one project — the
way back, and how much a filter let through where the view says no counts itself. A board has its
counts in its columns and a graph on its own bar, so there the line takes no height and is only
read out, and going from one to the other moves nothing. Where all of the work is in triage, the line names both numbers a
reader meets there: every card in triage, and the new ones, which no triage review has marked:
«324 in triage, 117 of them new». Narrowed to the new ones, the line says «117 new of 324 in
triage».

The board groups by goal, stage or project. The list groups by goal or
project. Both offer «No grouping». The graph uses frames for grouping.

«Sort» opens a menu of two groups, the orders and what comes first, as the grouping beside it is a
menu: a choice takes effect at once and closes it, and no button confirms it. An order starts at its
own usual direction.
The orders include «Queue order», «Time in state», «Updated»,
«Created» and «Priority». «Updated» counts from what last happened on the item, or on the work
under a goal, a comment or a commit among it (`movedAt`), as its card and its tile do. The last edit
of the fields alone put a list's date weeks behind the tile of the same task. The default follows the
take-next queue. «Time in state»
starts with the longest wait since a task entered its current state. Reversing the
direction puts the shortest wait first. Tasks with no recorded entry time come last
in both directions. «Direction» names what comes first for the selected order.
Sorting the list from a column header also selects that column in the menu. The
address records the order in `sort` and `desc`, omitting both for the default.
A clock and the elapsed time mark the last activity on a tile. The icon
has a text alternative. Press the time for details including the time spent
in the current state where recorded. Keep the text selectable. Escape
returns focus to the time. The task header offers the event details once
and distinguishes a different update time. A list sorted by «Time in state»
shows that duration beside the task, falling back to the activity age for an
item without an entry time.

«New task» starts a task in the selected scope. The form title follows
the chosen type.

«Keyboard shortcuts» in navigation describes actions for the current view, then those of
the panel and the tabs under a heading of their own. It lists only the keys that work as the
page stands: closing a tab where one can be closed, moving between panes where two are open.
A focused task also opens the guide with the question mark key, for the view's keys alone.
On opening a board, reveal the first populated open column when work
would otherwise be out of view. Respect subsequent manual scrolling.
«Save view…» keeps the address's state —
the view, its grouping, its order and the filter — under a name, per space, in the interface's
own settings. Choosing a view restores its state. Keep the chosen name when two
views share that state. Deletion must target the named view the person selected. A
space never lists another space's views.

The filter panel holds the period, «Quick filters» and the facets together, every value as a
chip that wraps, one look for all of them. A facet of twelve values or fewer stands open; a
longer one opens on request, shows twelve and «Show more», and starts with a framed field that
says what it looks for, «Name of the project». A closed facet says how many of its values are
chosen. A press takes a value's chip from neither to chosen, the next to shut out, the next back;
chosen draws an outline, shut out a line through its words as well, and the hint of a chosen chip
says what the next press does. «With all the labels» and «With any of the labels» stand under the
labels once two are chosen, since one label combines with nothing. A kind, a state and a priority
are drawn with their glyph in its colour and their word in the chip's own ink: eight states in
five colours and one of them bold read as a warning. Every facet has its place from the start:
while the space is still read, the states every workflow begins with stand for its own and a facet
filled from the work waits folded, so nothing moves under a press as the work arrives. «Reset filters» stands at the
foot's start, apart from «Cancel» and «Apply» but in one row with them, on a phone too, and changes
the draft alone. No line in the panel explains how filters work: a control that needs one is
redrawn instead. The panel is as tall as the window, as every drawer is, and beside another group
of tabs it takes the box of its own group, tabs and all (`FilterDrawer`): under the tabs alone, with
the scrim over them, its top read as cut off.
The button that opens the panel is one everywhere: the funnel, «Filters» where the bar has room for
the word, the number of filters on, and a cross beside it that takes them all out and leaves the
text. Nothing else on the page repeats the filters in force.
A view with no match says «No tasks match these filters» and offers «Reset filters», with neither
the number hidden nor an explanation.
«Waiting for my answer» selects tasks where an open question prevents a claim.
«Awaiting triage» selects unreviewed work on this space's triage stack. Triage is read card by card
from any board or list, with no screen of its own. The order is the view's, under its filter, as it
stood when the card was opened. Every decision goes on to the next card still in triage: «Keep in
Triage», which a card left by an earlier review offers again, and any write that takes the card out
of triage, from a move to Ready to putting it off or cancelling it. A form closed without
an answer, a refusal and an edit that leaves the card in triage stay on the card, and so does an
unsaved draft until the reader answers for it. Focus lands on the next card's «Keep in Triage».
A decided card keeps its count in the place («3 of 10») and is one step back. After the last one the
tab closes, a notice says triage is done, and the view stands at the reader's place: on the last
card, or on the words that say nothing matches, not on the page.
A decision made on a card stands on the board as soon as the store confirms it: the tile goes to its
new state or leaves the filter then, not when the space has been read again. A refused one leaves
the tile where it is, with the reason on the card.
«Has an outcome» selects open tasks nobody holds whose outcome is already written.
«From another space» includes cards held elsewhere. Shut it out to exclude them.
«Workable» and «Has an assignee» can both be selected.

Use the reader's calendar for the selected event, creation or closure.
«Today», «This week» and
«Past 4 weeks» run through today. «Days of my own» includes both dates
entered. Count completion and cancellation at the same instant as Volumes.
Combine the period with a state to distinguish Done from Cancelled.
The panel shows the dates with the period. Apply commits the draft.
The address stores `period` and, for custom dates, `from` and `to`.
The server decides which tasks are workable using the same rules as
the claim queue. Manual assignment can leave that queue empty.

Use «Search by reference or title» where it fits and «Search» in a
narrow field. The shared facet filter offers state, kind, priority, holder, project,
goal or stage, and label
under the conditions. «Project» offers the projects the work names, by name, and «No
project»; «Goal or stage» offers each container as «MAIN-12 · title» with its path of
references after it, «MAIN-1 › MAIN-12», and keeps the container's whole subtree, the
container included. «Holder» offers each client once, whichever of its agents signed the claim:
an agent signs with an id of its own, which a reader has nowhere to learn and no reason to pick by.
In the panel the period is named as the facets under it are, so «All time» stands under a word that
says what it is. Every value of every facet at once was a list a real space's labels made
thousands of rows long. Text always ends the
menu with «Search for "…" in all projects», which hands it to the finder; with no
value left that row is all the menu holds, one row tall, and Escape takes it away, as Enter does
where no row is highlighted: the text already filters the page, and the menu stood over the count of
what it left.
A view whose text finds nothing offers the same press under its words, since the filter reads
numbers and titles alone and the finder reads the texts too. The finder puts first the task whose
title holds more of the words, among equals an open one before a closed one, and what brings more of
them stands after the last row, where a reader who has read them is. A task the finder lists has its title
beside its number, over the whole row's width, and its state and project in a line under the title:
beside the title they left it a third of the row, and most titles were cut. An action there, whose
place is a word or two, stays one line.
A group's head stays in sight while its values scroll, and
the label group's head says how the labels picked combine, «all» or «any», where the
space has two to combine. Where typed text offers that group beside others it stands last, as the
longest list, and until the list reaches it its head waits at the menu's lower edge, so the
choice is in sight as the menu opens, on a short window too. The menu once
stood 420px tall with the head 37px under it, and the spec passed on a fixture of few entries.
The arrows reach that choice as they reach a value, because
a list has one focus and it stays in the field. The menu marks a value shut out with a
cross in its check's place, and a press there takes it out whichever way it was in; work nobody
holds is not held by the holder named. In the
address a negated value rides its facet's own key behind `%-`, which no older link holds.
The counts of a filter stand over a view only where the view says none itself, and only while a
filter lets a part of the work through; a screen reader hears them always. Identify the population behind
each count. Distinguish matches from displayed rows and from work available to take.
If closed matches are hidden, account for them even when open items also match.
A date filter counts matches for its chosen event, including zero. Creation
includes tasks that have since closed. Keep matches from other spaces separate.
A filter brings its first card into view on the board, and never takes a reader's own scroll back.
While none of the found cards is in sight, scrolled past or under a fold, «К найденному · Готово к
работе» («To the match · Ready») stands over the board's foot: it opens the fold, brings the first
one in and focuses it. Offered always, it took a line under the filters for a card the board was
already showing. Keep empty lanes within reach.
Opening a task from current work keeps the project on the board behind it,
even for a task outside the project. Changing spaces clears the project.
The board's count follows its tiles in the selected grouping. Say nothing unasked of what the
columns leave out, goals, stages and another space's cards in a state of their own: the list and
the graph draw them. What a filter finds among them stands above the board, another space's card
named with that space and state. Count it there only. It neither creates
an empty lane nor adds to a project's lane total. Open it in its own space in the same
store and preserve the source tab's filter. A column's head says its state and its total alone;
the tiles say which of them agents are working on. A column of work under way stands in two parts,
because a claim says who answers for a task and not that anybody works on it, and one session may
answer for thirty. Its total and its first tiles are the tasks the server says are worked on
(`work.working`); under them stands «Ждут · 49», a line that folds, and in it the rest, each with
what it waits for in the quiet line under its title. The line counts apart what waits for the
reader's own answer. It starts folded and keeps the reader's choice per space, stands open where
nobody works in the column, after «Сейчас никто не работает», and is open under a filter, so a
search shows what it finds. Without such a task it takes no row, and an answer that says nothing
of the work leaves the column whole. Agents at work on a task nothing names are counted on the
head's one line after the total, «ещё 2 без задачи»: they are in no column, and on a line of
their own they moved every tile as they came and went. Over lanes each lane folds its own and the
row of state names says «ждут 49» beside the total. No surface reads work going on from a claim or
from the state (`taskWork.ts`): the list and a hover card say «Ждёт» in the state's place, a graph
card says why in the holder's, and a frame counts «2 в работе» and «49 ждут». Where a task stands
is one answer on every surface that names it (`standingOf`, `useStandingName`): a found task, a
link's other end, a row of the plan and a goal's counts ask the server for the same `work`. The
finder and the plan once said «В работе» of a task whose own card said «Ждёт». A column's tiles
stand 12px apart, as far as from the column's edge, and a lane's 8px, by the same rule: closer to each
other than to the edge, they read as one block. A column is never under 268px, which keeps
four of them beside the rail at 1440px. A tile keeps 4px from the scrollbar's thumb, and the press
that folds the column ends where its tiles do, so its sign stands over what they say at their own
end. Over the scrollbar's strip, 7px from the column's edge, it read as nailed to that edge.
A goal's progress, lane state, and active work share the same semantic palette.
Aggregate activity under a goal belongs to its lane's head, including its compact state,
and to its frame on the graph, where it is the one sign of work moving
inside a folded frame; bundle headers on the board do not repeat a “working” label.
A frame says that sign in words, «5 working», and never as a sign or a number alone.
Zoomed out, where its band has no room for the words, it shortens to the count beside the
working session's sign, «◌ 5», and the reference is cut before the mark goes; it never gives way
whole, since then nothing on the field says work is running. The header's hover text says
it whole, as a zoomed-out card's does, and so does its button's name: over the work under no
parent, whose one button is the fold, the fold's.
Wherever the list folds the state and the priority, its folded orders are one
choice in the title's heading, in the heading's font, and an order's name is never cut. So the
head folds before it wraps: as a run of buttons after the title's sort they took three
lines of a phone's head, and a second line of the head at 1024px once «Steps» became
«Conditions». The two that fold first, «Goal and stage» and «Project», stay a run. A heading
holds one line. Where even the narrowest fit's does not, the list stands that fit once more
with the choice bare: its chevron alone, the words it shows otherwise still the value
assistive technology reads and its hint's name. A tree's lead and an urgent glyph widened the
reference column of a phone's list until the title kept 136px, and «Порядок» beside the
title's sort needed 158, so the choice took a second line of the head. Only a title too narrow
even for the bare choice lets its heading wrap, since that level gives way to none.
Cards do not reserve empty tag or source regions.
A board tile prints exceptions, not defaults. Its first line is a kind glyph
when the item is not a plain task, the reference, the priority's glyph, and at its end only what to know before taking the work — the open
blocker it waits on, drawn as its glyph and its reference («⛔ MAIN-12», named
«Ждёт MAIN-12»); the line never wraps, and an exception short of room keeps
its glyph and says its words on hover. A tile that stands ready and that the take-next
queue would still not give is muted: its title takes the finished tile's muted ink, and
its first line ends with the blocker, or, with none open, a sign and a word for the queue's
first reason — «ждёт ответа», «ждёт условия», «вручную», «отложено выше», «ждёт вашего слова», «другое
пространство» — whose
whole sentence, «Агент не возьмёт её из очереди: она ждёт вашего ответа», is its name and its
hover text. Tone alone means nothing and a hint is not seen, so the word is on the tile; a
line short of room keeps the sign. Elsewhere the column says why: work in triage, put off or
at work is not ready, and a ready tile the queue gives is the norm and says nothing.
An open task nobody holds whose outcome is already written says «⚑ Есть итог» at the end
of that line, before a blocker or the queue's reason, in the quiet ink and with the sign the
card gives an outcome: it stood among untouched work, and was done a second time. Its name
and hover text say it was done or cancelled before and send the reader to the outcome on the card,
which is headed «Итог, записанный раньше» while the work is open: under «Итог задачи» a task
returned from cancelled read as cancelled still.
Short of room beside such a mark, it folds to its sign first, so what stops the work keeps its
word. It mutes nothing and adds no line, since the queue still gives the task. The list row says
the same words under the title, beside an open blocker. Work under way or in review with an
outcome is the ordinary course and says nothing; the server decides which tasks these are.
Use the kind glyph and the priority's with a name hint and an accessible name, including
when there is room for the word: a low priority alone in words beside a high one that is a
glyph read as the louder of the two. The four priorities are one row of marks: two chevrons up, one
up, the two bars «=» of medium, one down. An arrow for low among chevrons read as a sign of
something else, and medium with no mark read as a priority nobody had set, so every tile carries
one, medium's in the quiet ink. A word of the priority takes that ink for low too: brighter than
«Средний», «Низкий» read as the more pressing of the two.
The title follows, at most three lines,
its whole words laid over them while they cut it (Hints), while the pointer rests
on its lines rather than anywhere on the sheet, and on the focus a key brings it.
Under the title of a blocked task stands why (`BlockedReason`): the words written as it was
blocked, after the sign of a wait, at most two lines in the quiet ink. A column of blocked tasks
said only that they are, and each had to be opened to learn whom it waits for. A list row says it
on one line under its title, after the goal and the project, and a graph card in the holder's
place, for what the work waits for is acted on before who had it. A task at work with nobody on it
says there what it waits for (`useWaitWords`), its sign without the tone of a hindrance: an answer
or a merge is the way of work. A ready task its last holder left waiting for a condition says
that condition there in the same words, «Ждёт условия: по сигналу key-came». A ready task whose wait ended while nobody took it, a watch or its being put off, says there what
it brought (`useOutcomeWords`): after a check, «Условие наступило: пришёл сигнал key-came»; after the
sign of a wait, when the condition did not come, «Ожидание окончено: срок вышел, а условие не наступило». Then the labels on one
line — as many whole ones as it holds, up to three, then a button naming the remaining labels («2 more labels»). It reveals the complete
set in place, even for one label too long for the line. The last line holds three facts at
once: the time of the last activity at its start, and at its end the holder and the steps, each
when present, so the steps of a lane's tiles stand under each other. None of them is left out
for room. The time gives way first: «назад» goes whole, then its words end in an ellipsis, with
the whole of it in its hint and in its name; the holder's sign and the steps keep their size. A
time, a holder and steps each on a line of their own made a tile 156 or 176px tall, often with
«2/3» alone on the last, and a lane at 1600×1000 showed three or four whole ones; a tile that
says all it can is 140px, and five stand whole. Only open items show steps. The holder is
its executor: the glyph of the client whose session holds the item — Claude's,
Codex's, a client's for any other — and after it what that session is doing, as the
session's sign (`SessionSign`) the side panel draws, at the client glyph's 14px and on its
middle. Use the same meanings as in the side panel. Only detected work on
this item gets the turning ring. The paused ring means held, the question
means a request and the check means waiting. A silent session draws no sign
here after a day. A stale claim keeps
its client in the warning tone and draws no session. A claim no session proved, with
no session at work on the item, draws nothing: a person's glyph there said only
that a claim existed, on items nobody was working. The client is the holder's name,
the channel the server says the session proved itself on, and the session's doing
is the read model's `live_work`, so the tile reads nothing the board does not
already carry. Hover text and accessible names give the holder, the detected
state and any known request or stale claim. Waiting alone neither confirms a
finished turn nor asks a person to act.
Printed as a name and a «Захват устарел» beside it, the holder was the loudest line
of a tile after the title and stood it 28px taller. Only the title takes the full ink and the name weight; a finished
item's takes the muted ink, so a column of a thousand closed items does not stand
level with the work still open. Labels on a tile or list row have a quiet face
with an inset at each end. Their 28px targets reach into the air around the
line. A label filters, and its face brightens on hover and while selected.
The title opens the tile. The time control opens its details separately.
Each list or stack keeps one current row or tile in the Tab order, along
with its time control when shown. Tab also reaches the labels once focus
enters that row or tile.
An arrow to a column past the board's edge brings the whole column in. A swipe rests at a column's
start only where about one column fits the board: on a wider one that rest took the board back from
where the arrow had brought it, and the focused tile stood cut.
Expanding with the keyboard focuses the first newly shown label. Escape
collapses the set and returns focus to the disclosure.
The priority and kind glyphs on a tile are read, not pressed, as on a
graph node: each spends its 14px and no 28px pointer box, keeps the line's own
small gap from the reference, and the list, the card and the filter's menu filter by
them. The reference is set in the line's own figures, not tabular ones: no
column of digits lines up on a tile. So urgent, an improvement, a four-digit
reference and «⛔» with another hold whole in a desktop column when the space's
key is three letters; a longer key folds as any exception short of room does.
A goal or a stage stands as a tile only while it is not accepted, in «Triage» or «Deferred»;
accepted or closed, it stands in no column: an accepted one derives its state from the work under
it, and the board shows it as a lane where it groups by goal or stage.
The board grouped by goal gives a lane to each goal, the root of a line of work, and
one to the work under none, «No goal» («Без цели»). A goal's lane holds all the work
under it, through its stages at any depth; a stage heads no lane and is work of its
goal's lane, a tile there while it stands in a column, so no item is drawn twice. A tile
filed under a stage names that stage on its second line, «Stage MAIN-12 · title», in the
quiet tone, since the lane names only the goal. The lanes name the goal, as the card
does. Grouped by stage, every goal and stage heads a lane named by its path, «Goal ›
Stage», stands as no tile, and work stands in the lane of its nearest container. Each part
of the path is a press that opens that part's card, and the chevron alone folds the lane.
A lane's counts are «closed N of M» («закрыто N из M»): its work closed out of all of it,
one population, as the list's group rows count. A card
of another space, which has no parent here, stands by goal and by stage in a lane of
its space, «Space ALPHA · name», after this space's lanes. Grouped by project, a lane is
each project of the space, in the space's order and kept while empty, then «Several
projects» for a card naming more than one, drawn once there so its drag, its focus and
the counts stay whole, then «No project»; an accepted open goal or stage stands in no
column and so in no lane.
On the board grouped by goal a cell with no tile drawn takes no ground until a
tile of its lane is dragged and could land there, and a finished cell's offer of
its tiles is a line of text. A goal's row is one line: its reference, its title
and what it holds, and where it stands only once its work has moved, since one not
started is the norm of a board that holds a hundred of them and the word goes on
being read out. Its card and its chain are two icons with their words in
`title` and `aria-label`, as an entry's actions are, at the end of the line;
where the row wraps, at the end of its last line. A row that may wrap keeps its
title's words: what it holds goes to the next line once it and the whole title
no longer fit one, rather than the title giving way to keep it beside. Where the
last line is full they stand beside the title only if it stays whole there;
otherwise they take the line's last part down with them onto a line of their
own, since a title cut to half its words reads worse than a line more. The
state goes up beside the whole title on its own, apart from the counts, wherever
it fits there and that saves the row a line: a short title then keeps its state
beside it and its counts and actions on the line below, where the state and the
counts together left the actions a line alone. Only where nothing can come down
with them, a phone's row whose counts would leave its state alone where the
state does not fit beside the whole title, stand alone or not fit a line beside
them, do they end the row on their own. Where they stand and where the state
stands follow from the row's width alone, worked out from its parts' widths as
the lines lay them, and are worked out again once the interface font has come
in, so a window widened to a width, one narrowed to it and one opened before its
font draw the row alike. A wrapped line starts under the reference, not under
the arrow: a line from the row's edge stood 4px left of the arrow. The indent,
28px (the arrow's 4px inset, its 16px and their 8px gap), shortens every
wrapped line, so the row takes a line more across at most the 28px of width
above each width where lines from the edge would first fit it in one line
fewer. That happens up to 890px in Russian under a finger (849px with a mouse;
in English 802px under a finger, 782px with a mouse), in lanes with a goal and
without: three lines for two, or four for three where a long title also names
work out of sight.
They come up as a row's actions do (**Actions that come up**), in a place kept
for them, so nothing shifts or is covered; where nothing can hover they stay, a
finger's reach apart. The keyboard moving along a row held at the top leaves the
board where it is: the room the board keeps there for that row does not push its own
buttons out of view. Their rings stand whole wherever the row does: it keeps the
ring's reach above its arrow, and the board keeps it at its edges. A tile the board brings into
view under the row's heading, by the keyboard or by opening it, stands below
the heading at the gap the lane keeps under it, however many lines the heading
takes.
The «Deferred» column («Отложено») starts folded to a strip as narrow as a control, its name
running down it over its count, so work put off holds no column's width; a press on the strip
opens it, the same press on its open head folds it, and a reader's choice against that rule is
kept per space and forgotten once it agrees with it. Under a filter a column nobody folded opens
when it holds a match, so a search never hides what it found; folded, its count still says it.
Grouped, the row of state names holds the strip as its chevron and count, the name its hover
text, and in the narrow track every lane says how many of its tasks the column folds away: with
nothing there, a lane whose open work was all put off stood as a heading over a blank gap. Focus follows the press to
the control that undoes it.

Folding a column preserves the width of every other open column. Both the board and its
grouped view size the tracks from the full set of states. On a narrow board a card leaves
room for a folded strip and the gap beside it.
An explicit press eases that track alone through `--duration-surface` and `--ease-out`.
The grouped header and lanes share the changing width. The control already has focus
while the track moves, and the column comes into view by its nearest edge. Another press
can reverse it at the width on screen. Under reduced motion or during a drag, the track
settles immediately. Reads and filters draw their resulting widths directly.

The Done column, and a lane's Done cell, stand newest closed first, by when the
item last entered its finished state; nothing there is planned, so the order of work
the other columns stand in does not apply. No tile is placed by hand in any
column, so a held tile is offered no place among the others: it stays faint where it
stands, and the whole column or cell under the pointer is outlined, a folded one too
(`useTileDrop`). A gap that opened between two tiles promised a place the next read took
back. A drop within its own column changes nothing. A drop in another
valid column moves the tile to that state, where it stands over the tile it was let go on
until the board reads the space again, except on Done, where it closes and stands on top.
Escape, system cancellation or releasing outside a valid target leaves
the card in its original state.
Once the board has read the space the tile is carried to its own place, and the column scrolls
no further than it takes to show it there (`useTileLanding`), so a long column never swallows
what was just dropped. A reader who has scrolled away from it is not brought back.
Graph nodes allocate separate rows for status, title, and relationship
metadata so labels cannot collide.
A list of fewer than 300 rows paints what fills its height first and draws every
other row right after, with its columns already as wide as all the rows need, and
keeps every row in the page. From 300 rows a list keeps in the page only the rows
in and about its scrolled window, and gaps hidden from a reader hold the height
of the rest, so the scroll bar is as long as the whole list. Its columns are as
wide as all the rows need wherever it scrolls; a sort and a filter act on every
row and stand the list at the first one, whatever it was scrolled to before, since what a
search found once began above the head; ↑/↓, Home/End and Page Up/Page Down move by a row's place in the whole list
and bring the row into view. Tab reaches the current row and its time control
when shown. The head's sorts
and its choice of orders are none of their own, since Tab came to the rows only after a
stop at every sort, seven for a reader before the first row: ↑ from the first row goes to
the heading above the cell focus was in, ← and →, Home and End walk the head, and ↓ goes
back to the rows; nothing in the list or around it listens for a press but its controls,
since a browser names a listening element clickable to a reader, and the list's box was
read as «clickable» before its table; the Tab stop and the row focus is in stay in the
page wherever the list scrolls; the table tells a reader how many rows it has
and each row where it stands; a printed list prints every row; and Ctrl+F finds
in every row, as the next rule says. The cost, for now: on a list that long, a
screen reader's browse mode reaches only the rows in the page.
After its title a list row's «Goal and stage» («Цель и этап») names the goal and the
stages it stands under, goal first, «Launch › Beta», read from the whole space, so a
filter that leaves the goal out of the rows still names it. Work under no goal says a
dash; a card of another space says nothing there, since this space's read does not name
that card's goal. The column sorts by the path. It gives way first: beside every other
column a list of 900px left the title 20 characters and pushed the table past its edge.
Folded, the path leads what the row prints under its title, on one line cut at the row's
edge and whole on hover: a line of its own above an open blocker and the labels while the
state and the priority stand, and the first fact of the line of facts once they
fold with it. The list by goal draws
no such column, since a row's place there is its goal; the list by project does.
After it «Project» («Проект») names what a row changes, drawn by the rule of a tile's
project mark: the space has several projects and «All projects» is chosen. It says the one
project of this space the row names, «Several projects» for one naming more, as the board's
lane by project does, and a dash for work naming none; a card of another space is named by
this space's projects alone. It sorts by the project's name, work naming none first and
work naming several last. The list by project draws no such column, since a row's group
names it. It folds with «Goal and stage» and follows the path wherever that leads, a name
saying nothing for work naming none. Each of the two is at most 10rem wide, and the goal's
grows from there to 26rem with the window once the titles have their room.
The list stands the widest of its four fits — every column; all but those two; the
reference, the title, the conditions and the date; the reference and the title — whose table
its own box holds. A fit's table is as wide as its columns need: each as wide as its widest
row and its heading, the first column of a tree with its lead, the arrow and the indent of
its deepest row, and the title 36 characters with its heading on one line. A fit that needs
more pushes the table past the list and gives way to the next within the frame, so a reader
sees only the one that holds. The narrowest keeps the title 16 characters and what the
reference leaves, and gives way only to itself with its choice of order bare, as the head
says above. Fixed widths decided before, 1100 and 1270 for
every column, 920 for all but two and 560 for more than the reference and the title, set
where a typical title kept its 36 characters beside a flat list's first column: a
migrated store's longer states, holders and dates left a flat list of a 1280px window its
title 172px and its head two lines, and a list by goal three levels deep at 1280px, measured
on the width alone, left its title 131px with words broken inside and ran 24px past its
frame. A narrow list's cells take half the inset, 8px, as its head's sorts do,
so a heading's word starts where its column's words do: at 12px a tree five levels deep at
390px left its title 16 characters, broke «Переосмысление» inside, and stood «Название» 4px
left of the titles under it. The priority's glyph that follows a reference where its column
has folded is counted in the first column's width, and a narrow list's indent stops at the
second level, a row deeper naming its parent under its title: counted as nothing, an urgent
row five levels deep at 390px stood its glyph 6px past its cell over the title's inset, and
counted with the indent at the third level, the table ran 9px past its frame. A group's row wraps between words and keeps each count whole, its
wrapped lines starting under its name: held to one line, a project's long name stood the
table 574px wide in a list of 302 on a phone.
Grouped «By goal», the list is a tree grid. A goal stands at the top, with its
stages and tasks under it by depth, and rows that share a parent stand in the
list's sort order. Grouped «By project», it is a tree of one level: a row per group, as
the board's lanes by project are, its name and counts across the columns, and the cards
under it in the list's order. A group's row opens nothing: Enter, a press on its arrow, ←
and → fold and open it. A card of another space, which has no parent here, stands by goal
in a group of its space, «Space ALPHA · name», one a space, after this space's rows, as the
board's lane and the graph's frame of that space do: a group's row, its cards under it as a
list with no tree inside, so another space's goal opens nothing here. A card there with a
parent names it under its title, «in ALPHA-4», as a row below the indent's last level
names its own: the read names that parent, which lies in the card's space and among none
of this space's rows. «From another space»
negated keeps those cards out and their groups with them. Both the list and the board
offer «By goal» under «Grouping». A goal or stage with more than 20 open items, or with none open,
starts folded. A reader's choice against that rule is kept per space and is
forgotten once it agrees with the rule. A filter lays out the whole scope and
shows what it let through with the path to it: a path row is quiet, a reader is
told it is a path, and it says how many rows matched under it. Under a filter
the rule folds nothing. Below the indent's last level a row names its parent,
«in MAIN-12», under its title. Focus is on the row. ↑/↓, Home/End and Page
Up/Page Down move by place in the whole tree. → opens a folded row and
otherwise goes to the row's first cell. ← folds an open row and otherwise goes
to its parent. In a cell, ← and → go to the cell beside it, and ← from the
first cell returns to the row. Enter opens the card. A press on a row's arrow takes no
focus: it moves focus to the row and then folds or opens it, as the keys do, so a reader
hears the row and then its change; on the arrow the row took focus from inside itself and
a reader heard neither. Folding a row that holds
the focused row moves focus to the folded row. The tree draws its window from
300 rows it could show, folded rows included, not from the rows it shows. Its
first column is as wide as the deepest reference needs after its indent, so
neither a fold nor a scroll moves a column.
A goal's or a stage's row says under its title what it spent, in the time and tokens its row on
the Volumes page says; the cost stands there and on the card. «Spent» excludes cancelled work, and
its hint says the total with them where the time, the token count or the measurement's coverage
reads differently, in the list as in the Volumes table: a second figure took the row to three
lines. It shows agent time and the tokens processed anew, «—» with its hint where usage was not
counted, never 0.
On the card, show each total once. Keep elapsed time and cost for the whole tree
together. If cancellation changes the totals or their coverage, group the two amounts
under «Agent time and tokens», explicitly excluding and including cancelled work.
Keep the primary figures and explain the gap while the two reads disagree on agent
seconds or newly processed tokens. Compare the underlying amounts before rounding.
The list reads
those rows in one read for the goals and stages it draws, a list that draws more as it scrolls
asking for the new ones. A row without its figures yet keeps the line they will stand on, out of sight, so
no row moves as they come, and one whose read failed has none: the list never waits on them. A space of an attached store, which that read does not answer
for, draws none.
The list has a find of its own, because the browser's reached only the rows in
the page. While the list is what the page shows, with no card, dialog or finder
over it and no menu, choice list or other popup open, Ctrl+F (⌘F) opens the
list's bar in place of the browser's; over any of those and on every other screen
Ctrl+F stays the browser's. Ctrl+F is the key that types F, wherever the layout
puts it, so on Dvorak the key in QWERTY's F place is Ctrl+U and stays the
browser's; only where that key types no Latin letter, as «а» on a Russian layout,
is it read by its place. The bar floats over the list's top end corner under the
sticky head and clear of the scroll bar, so the sorts stay in reach and opening
it moves nothing; where the row it found lies there, it steps 8px under that row,
whose state and date it would cover, and no scroll clears the first rows of a list.
It is a named search landmark,
and its count, «3 of 12» or «No matches», is a polite status that describes the
field and is as wide as its widest form, so a step moves no button. The find
reads the words each row prints, at the list's width and in its language, and
nothing a reader does not see: a priority folded to its glyph is not found by its
word. Case does not count, nor white space beyond one space; «ё» is «е», a Latin
letter is itself without its marks and a stress over a Cyrillic vowel does not
count, but a letter a mark makes stays itself, «й» apart from «и»; no match spans
two cells. Enter and Shift+Enter, F3 and Shift+F3 walk the matches in the list's
order, round past either end, and a match out of sight comes to the middle of the
room under the head, not to its edge: the match itself, on its own line of a row,
whether the list draws its window or every row, unless the list's end stops the
scroll first. The drawn matches are marked through the CSS Custom Highlight API:
every match keeps its ink on a quarter of the find's yellow,
the current one is the whole yellow with dark ink, and a forced palette draws them
in Mark and Highlight. They are marks of the screen: a printed list carries neither
them nor the bar. The count and the current match follow the stream, a filter
and an order: the current match stays on its row while the row still matches, and
only the reader's own step moves the list. Escape closes the bar and gives focus
back to where it was, without scrolling the list back to it, or to the list's Tab
stop when that element has gone. While the bar is open the find reads every row's
words once for its term, and again only when the rows, the language or a width
that changes what a row prints change; a key typed into the term only matches.
A list row, a graph node and a search result print a work item's facets only
through the facet registry, and print the exception, not the default. A list
row leads its reference with the kind (but a task) in one fixed glyph slot, so
references align whether or not a row has a glyph, and the reference's heading
starts where the slot does; the priority column says every priority as its word
alone, in its tone, and medium quietly, and only where that column has folded away
for want of room does the priority follow the reference as its
glyph, because a blank cell in a sortable column
reads as unknown. No column names the holder: most rows had nobody, and the column drew a line of
dashes. The state is followed by the glyph of the client whose session is on the work, as on a
tile, and by nothing where nobody is. Every column starts where its heading does, the conditions
too, and the heading over the titles is «Task». The labels sit under the title, in one line with
the goal and the project folded there,
while the state and the priority stand; an open blocker is named, «Waiting on MAIN-12», wherever it
lives. A graph node leads with the kind, says its state as a dot and a name
in the hue of its chain edge, says workable quietly in the state's place and
never in heavier ink, and reads high or urgent after its reference; its glyphs are read,
not pressed, since the card is one button. A search result leads with the
same glyphs, then its state's dot and name and its project; results share
their columns so every reference and title start at one edge.
«Связи» answers first where the item stands in the plan, «Место в плане»: the goal and stages
over it, each on a row, and under the last of them the work beside it in the order it goes
(below), the item's own row marked (`aria-current`). Two neighbours show on each side of it, and
«Показать все 14» lists the rest. What was finished before it, and what goes on after it, read
off that one list. An item under no goal has no such section. The work beside it is the parent's own
contents, read once Relations is opened; where that read failed, the parents stay and the section
offers another try.
After its place «Связи» names each other item once: the item's related work, then what its chain
holds past those links, then its evidence. A neighbour the item depends on stands in both, since the
two say different things of it. A goal or a stage is read for what it holds, so its contents come
before its links. A relation map once stood over the same links, and the chain's groups over both, so one
finding was read three times on a tab. How it all hangs together is the board's graph to draw:
«Показать на графе» stands in the heading's row, as text beside the «+» that adds a link, and what
moves the item under another goal is in the card's «…» with what else changes its place. A group of related work longer than
five rows opens folded to its heading, which counts its rows by state — «Привело к 14 ·
11 выполнено · 2 не разобрано · 1 отменено» — and a shorter group opens; what the reader opened
or folded holds while the card is open and comes back with it by Back. A goal's fourteen
rows of «Привело к» put everything under them a long scroll away. A link's row says the
other end's state in one place whatever the length of its title: in a column every group
of the list shares, on the title's first line with every dot on one edge, and under the
title, at its edge, where the list is a phone's. The state followed its title in a row that
wrapped, so down a list it jumped between the end of a short title's line and a line of its
own under a long one, and groups that sized their own columns put it at another edge in each.
The evidence is grouped by kind, each named once over its rows: the plan anchor, «Ссылки»,
«Сессии» and the commits. A row is the name of the thing, which opens it, and under it who
attached it and when. The memory records attached to the item stand in Memory alone, read the
same way: named by their labels, with the id in the window the name opens. Listed in both tabs,
with a line for the kind, the name, the id and the author each, two records were read as four.
Agents attach it all, so an item with nothing attached has no such section.
The evidence ends with the item's commits, «Коммиты», newest first: each reads by its subject,
which opens it, and under it stand its repository and the start of its hash, «valkama · a3cc0de4»,
the pair that finds it, when it was committed and, for a commit attached by hand,
«прикреплён вручную». The server attaches a commit itself when a session makes it, which is
the norm and says nothing. The subject opens what git says of it in a dialog, asked by that
repository and hash (`GET /api/commit`) in the repository's registered root alone; a
commit of no known repository says git has nowhere to be asked. A hash written in the
card's text opens the same dialog where it names one commit the card carries, and is text
where it names none or could name two. A commit is not a ref: the refs are sessions, memory
records and links.

Opening a memory reference reads the attached record in place. Keep its label and identifier
visible while loading. A record's text is drawn as Markdown, as every other text is; mark a
shortened record.
Distinguish a missing record from an unavailable service and offer a retry where it helps.
The Memory tab searches project documents separately. A search with no matches says what
was searched and keeps the query available for correction.

An executor question names its recipient before sending. If the executor changes, keep the
draft and let the reader choose the new recipient explicitly. Show the pending question,
answer or reason it ended under the same item. An accepted write alone confirms receipt by
Valkama. Only a reply counts as an answer.
A card's chain is a section of «Связи», under a heading with its count. On a task it is «Дальше по
цепочке»: the work its links led to in turn, those links left out, by where it stands, with no map,
count or forecast of its own, and with nothing past the links it is not there. On a goal or a stage
it is «Состав», what it holds, and where the work found from it differs the heading is «Цепочка»
over a «Состав | С находками» switch. Back from the graph opens the card on this tab. The contents of a goal or a stage are read with the
card whichever scope is shown, since the line under its title speaks of them. The switch stands only
where the two answer differently, by the counts the chain read gives for both scopes: where
the work grew nothing past the root's children the two are one list, and a task with no
children has no contents to read. A goal or a stage with no children keeps it, since it
opens on its empty contents and the switch is its one way to its chain. The reader's choice
holds while the card is open and comes back with it by Back. While a different scope is
loading or has failed, the switch stays visible and the previous scope's data and graph
action are hidden. A failed refresh of the current scope keeps its last successful answer.
An item of an attached store
has the tab only where it has children, and there it says that its chain is read in the
primary store.
«Состав» says first how much of the work under the root stands in each state: «Задачи» by their
state's category, then, on a line of their own, the goals and stages under it by the state they
derive, or by their own once finished, since «В работе» is said by both. A goal's progress is its
tasks' wherever it is counted: this line, the answer under the title, its row in Volumes, a lane
and a frame of the graph. A closed stage counted among them makes the card say one more than
Volumes. Then «По проектам», its tasks by the project each
changes, the most first and «без проекта» last. A task of two projects counts in both, so
that line adds up to more than the tasks; a project the registry does not name shows its
id. One project says nothing the card does not, so that line needs two. Under the counts the work is the list's tree of
rows: the root's stages and tasks at the top, each stage opening down to its tasks, in the
order the work goes: what is finished by the day it closed, then review and what is under way,
then what is ahead in the queue's order, an item always after the open work it waits for. That
order can be said of every goal, since few of the tasks in one block each other. A row says its
reference, its title on one line, its state and the client at work on it, as the list's row does,
and a closed one its day at the row's end; an item that waits says for what in the state's place.
On a phone the state and the day stand on a line of their own under the title. A contents no row of
which opens onto others keeps no room for the folds, a finding under its task included, and where
rows open, a row's arrow stands under the first letter of its parent's reference. The pace, the
forecast and the chart under the rows count the tasks too, as Volumes counts them. A stage with open work
opens and one with none starts folded, as in the list, and a fold the reader chose is kept
with the list's, so a stage folded in one is folded in the other. Where work is left, a run of more
than eight finished rows at the head shows its last three, and «Показать выполненное раньше · 32»
over the rows brings back the rest: what is next is what an open goal is opened for. A finished goal
shows it all. One Tab stop, ↑ ↓, → and ←
walk the rows as in the list, and Enter or a press opens a row's card. A root with nothing
under it says «Внутри пока нет задач.» and draws no tree.
«С находками» is the same tree with what was found on the way in it: work the plan has a place for
stands there, and work filed under none of the chain's goals stands under the item it was found in,
marked «находка», at any depth. A task folds nothing, so what was found in it always shows. The
graph calls the same work the same: its band is «Находки» and its dashed line «находка или связь».
A branch map stood over this list, a lane per parent with a place to fork from. It drew findings,
which are filed under no parent, as one lane «без родителя» forking off a single task, and lanes ran
by order of closing while they looked like time, so a reader took the drawing for the order of work
and it was not. A finding under its source says where it came from without a drawing.
Chain views colour with the
board's hues — finished green, in progress blue, review amber, ahead grey,
blocked red — because a hue means one thing on every surface: Dev is the same
blue on a column head, in a list row and on the graph. A chain view's legend names only the states its drawing
holds, so no key — least of all the emphatic «Blocked» — stands for nothing. Chain
views name a single state as the board's
column does and a group of states by the group's own word, never by a
workflow key. The graph's key opens from the «i» after the camera's controls («Обозначения на
графе»): a reader who knows the marks sees the field alone, and one who does not gets each mark drawn as the
field draws it beside its word. Two rows of it over the field had stood there for good. It names
only what the field draws now, and says last when the counts take in items of other spaces. The
bar over the field holds what the field shows and how much of it, «Open» and «All» with their
counts, and no other number: how much of it can start now stood there too, which each such card
says itself and the filter finds. The
strip below groups «Zoom in», «Zoom out», «Fit whole graph» and the key on one line
at the same height, and at its end says that the graph is being laid out, that it could not be,
or which links were not read, so nothing said there moves the field. The strip sits outside the flow, so no framing and no pan
puts a node under it, and the field is as
tall as the room the strip leaves it. It keeps a floor — one row of cards at the size
the field opens to be read, with the air a framing keeps round it — and its row grows to
that floor, so the floor never runs the field over the strip below. A window too short for
that — a phone held on its side — scrolls the graph's view instead, so the strip below is
reached whole, never covered or cut. There the floor gives way to the view's own height:
the field stays a finger's target shorter than the view, so wherever the view is scrolled
the bar and the strips beside the field show that target between them, the larger at
least half of it. The view's own scrollbar then takes its room from the page's inset, so the
bar and the field still end on the edge of the workspace's head. A finger on the field moves the camera, not the view; on the bar or a
strip it scrolls the view. A view under one target tall leaves the field no floor. In a
phone-wide workspace the camera controls and the key's «i»
keep one row, so the field keeps most of the screen and no camera control falls
outside it. The field opens with its drawing in view: whole where it reads at
reading size, else from its first node at the top-left at reading size; a chain
opens on its root and an open card on its item, and no opening frame leaves
empty ground beside work it cuts. Over the whole space the first screen holds open
work: when the field's beginning shows none, the camera begins at its first open
work as it is read instead (see the frames below). The camera is the operator's. A data refresh
keeps the camera in place. Switching between «Open» and «All» keeps the last visible header or
card the operator pointed at or focused in the same position if it survives. If it disappears,
the camera follows a nearby target that was visible and survives. A pan or zoom made while the
layout is changing takes precedence. The camera also moves when a different scope opens — another project, another chain, a branch
from a card's «Show on graph» — by the opening frame above, on the explicit
«Fit whole graph», when the operator folds or opens a frame (`toggled`, below),
and when after a narrowing not one drawn node is left in
sight, and then only across, at the operator's zoom: onto the whole of what is
drawn where that fits, else onto its first node as it is read. A resize or a return to the
same scope keeps that position while it still shows some of the drawing. A camera at
«Fit whole graph» fits the new field size in both cases. The camera
goes no further out than the zoom «Fit whole graph» gives for what is drawn now in
the size the field has now: past it a header is a pixel or two and the map a smudge.
The button, the wheel and a pinch stop there and the button says so, and a narrowing,
a fold or a resize that leaves the camera further out brings it up to that zoom; a
frame whose fold did so gives the zoom back as it opens again (below); a
refresh still moves nothing. The fit is worked out from the drawing and the field and
never reads that limit, or a field that grew could not be fitted. In a phone-wide
workspace the camera also goes no further out than the zoom at which a card's smallest
text stands at the scale's floor: 12px over that text's 13, both read from the tokens
(`graphZoomFloor.ts`). At 390px the whole space fitted only where a card's words were specks.
The floor is not the 13px reading floor, the card's own size: a card and the air the keyboard
keeps clear round it would then be wider than a 390px window's field, and every step into the
field would move the camera the operator had placed. Where fitting the whole graph
would require going below the reading limit, show its beginning at that limit.
The rest is a pan
away. Zoom out, the wheel and pinch stop at the limit. The framing action stays
available and is named for where it goes: «Go to graph start» («К началу графа»), which
brings the camera back to that beginning, at that zoom, after any pan. Where the drawing
fits, it stays «Fit whole graph» («Весь граф»): on a phone that name promised a whole graph
the press never showed, so the press seemed to do nothing. No sentence beside it
explains the zoom: the action's name says where it goes. A drawing that fits at that zoom is fitted whole, as anywhere, and a
wider workspace offers the whole graph whenever it fits at 0.01 or above.
If even that scale would cut off part of the drawing, offer the start at 0.75. The
2.1.0 rule that framed the field afresh on every new queue or search was
withdrawn by the owner after use: each narrowing cost the operator their place
and their zoom.

When an existing view gives way to a chain graph, offer one return in the
workspace bar. Name the source view and say when the action restores an
earlier filter. Keep that return reachable with no matches and during the
chain read. It restores the saved filter, grouping and order in the same tab.
Retain the original board or list while hidden and inert so its scroll
positions and expanded groups survive, including a fresh read of the
original chain scope. A temporary chain uses its own camera even when opened
from a list or board. Restore focus to the original control if it remains,
otherwise to the filter, unless the operator moved elsewhere during the
read. The chain chip still widens the current view. A direct link, reload
or different space has no local return.

The keys to the chain list its groups finished first, while a task's list of what lies further runs
as work is taken, what is under way first. «Show on graph» opens the chain on its open part, and
where everything filed under the root has closed, with the closed work drawn: its open part is then
only what was found on the way, and the goal stood as one folded frame. An address that names a
branch of the chain, as links kept from earlier releases do, opens
framed on that branch — the whole of its work where that reads, else its
beginning at reading size — with its members edged in the selection accent and a
chip naming the branch that lets it go. Focus
goes to the graph, never to the page, and to what was asked for: the branch's first
card, or the header of the frame folded over it, else the card's own item or the
header of its frame, not what the camera stood on before it moved there. Focus the
card gives back to the field, to the header that opened it, goes there too, and a
branch that reaches the field only after focus has takes focus with it, unless the
operator has moved focus since. The field is one Tab stop: the arrows
walk to the nearest node their way, Home and End to the first and last as the
field is read, and the camera follows. The card in hand — the one the keyboard stands on,
else the one open in the side panel — lights what it is linked to, and through the blocks that
hold now all that holds it up and all it holds up, however far, so it answers what the task
waits for and what waits for it. The rest of the field recedes. Blocks are followed up from
the card and down from it, never back: the other work a blocker holds is not the card's. A
finished blocker holds nothing, so it lights only beside the card itself. A discovery or a
relation says where work came from and lights its own end alone: followed on, those links join
nearly all of a space, and a card in hand once lit 480 of 487 lines. Labels at the field's edge
show where the card's lines run out of sight (below); a pointer over a node lights nothing and
dims nothing — the node takes its hover ground and every other node and line stays as
it was, since a field that dimmed under a passing pointer only got in the way.
Zoomed out past reading, the graph draws each node as a block of its
state's colour with its reference, and the sign of the live work on it, so the whole
of a long chain reads as an overview. The heading counts the work under the root and the card's
own line says how much of it is open and can be taken, so no line under it says either again.
Whether and when the open part closes, from the last seven days, stands after the work itself,
as a range when those days disagree, and is absent where the pace can say nothing.
What those days added and closed, and the chart of
the chain's history stand one action away there, and the action's state comes back with
the card's other reading on Back. The scope stands under the heading.

A card has a menu on the graph, and so has a goal by its header and, far out, by the ground
that opens it: the right button opens it at the pointer at any zoom, Shift+F10 and the menu
key under the card, a finger held still at the finger, and near enough to read a «…» stands
at the corner of the card a mouse is over or the keyboard stands on, and of a goal's
header under a mouse. The empty field keeps
the browser's own menu. It names the item as the card's own head does, by its kind's sign, its
number and its state's mark and word, with its title under them, since a far card cuts its number;
number and state joined by a dot into one line of text read as a code nobody uses elsewhere. Then
it opens it, shows a
chain it is in — its own, those of the goals and stages over it, and those of the tasks it
was found in — links it, pins it, folds a goal, and copies its number and link. All of it stands in the
card too; what does nothing here is left out, and a change of state is among the left out, since
it can ask for words the card has room for. While it is open the field holds still and the card's
lines stay lit. A chain chosen there narrows the field, frames what stands beside the card in it
and gives the card the focus.

A link is made by pointing: the menu says how the task is linked, a bar over the field repeats
it and asks for the other task, and the next card or goal pressed is that task. What cannot
be it recedes and says why when pressed; Escape and the bar leave; the other task can be found by
its title in the card's own window. The link is said where it was made, with Undo beside it.

Over the whole space the graph stands in frames. A goal or a stage is drawn as a
frame round its work, at any depth, a stage five levels down as a frame inside four, and the
work filed under no goal has a frame of its own, «Без цели» (`none`), as the board's lane
and the list's group of that work are named, so every open item stands somewhere on
the field. Another space's work the read holds — its cards that name this space's project,
and the far end of each link between the spaces — stands in a frame of that space, one a
space, after this space's frames, the spaces by key, named as the list's group of that
space is, «Пространство ALPHA · Alpha» (`space:<key>`). Such a card has a parent, only in
its own space, so «Без цели» would say the wrong thing about it, and another space's goal
is a card there rather than a frame, since it holds nothing in this space. That frame's
header is the work under no goal's: a fold and the name, with nothing to open, and it folds
by the same rule. The counts line says another space's cards apart, after this space's
work: «8 открытых из 9 и 2 из других пространств», since they are in the read and drawn on
the field but are not this space's work; under a filter it says what the filter let through
of them, and «≠ Из другого пространства» leaves none, nor any of their frames or the links
to them. The far end of a link is counted nowhere above the field, in that part or any
other: the read holds it only to end the link. The census behind the line is the one
every view reads (`usePlanningCensus`). A frame is told by tone and draws no line: it is
ground a step above the field and its cards a step above it, and a frame inside a frame is a well cut a
step below the one it stands in. Without a filter the field draws every frame with
open work and every open goal, and in «All» every goal; under a filter, as on the
board, only a frame the filter found something in. So every item is on the field,
as a card or as the frame it heads, and the open-or-all switch counts the items the
counts line above it counts. A frame has three readings.
Open, it is its header over its cards. Folded, it is the header alone, a little
wider than a card so its counts fit. A header is as tall as its title, one to three
lines, with the counts right under it, and the layout leaves it the room that same
header takes when drawn; the chevron leads its reference line, and everything in the
header starts at one left edge, the one its cards start at. Zoomed out past reading, the header is the
goal's reference grown with the field, as a zoomed-out card's is, with the count of
work moving under it at the far end and a thicker edge beneath; the work under no goal
keeps its name instead, as another space's frame does. The header is two buttons with one action each, as a card
is one: the chevron folds or opens the frame, and the rest opens the goal's card;
over the work under no goal and another space's work the rest is plain text, with no goal
to open. At the scale
the field opens at, the chevron is a 28px target under a fine pointer and 44px under a
finger or at a phone's width, reaching up and back into the header's padding and the air
round the frame and never onto the goal's words, so the header is drawn no taller; each
button's focus ring goes round its own drawing with air and no further, and the fold's face
under the pointer covers its chevron alone, zoomed out too, where its target is the whole band
of the work under no goal: never that band's words or its edge. Zoomed out, the chevron is as
tall as the band's first row and grows with it, and the ring round any of the band's buttons
keeps the share of its words it has at reading size, so the focus reads as they do. The field
opens with as much air above its first row as between two frames, so no edge cuts a fold's
target. Below a
quarter of full size a header is a few pixels and the frame round it is what the hand
finds, so the ground of an open frame with a goal opens that goal too and the pointer
says so. It is the pointer's shortcut: the keyboard has the header's button and no new
stop, a card on the ground and a frame inside a frame answer for themselves, and a drag
from the ground moves the field. A card in
a frame does not name its goal, since the frame does.

A chain grown from a goal or a stage stands in frames too, drawn from its own items
alone: the root is the outermost frame, drawn whatever its work, and it and the stages
inside it are open at first however much they hold, since a chain folded into headers
shows nothing of what it grew into; the band below folds by the rule below. A member
whose parent is not of the chain — work found on the way, filed under another goal or
under none, and a goal found on the way with all it holds — stands in a band of its own
after the root, «Находки» (`found`), and not under «Без цели», since some of
it has a goal; its cards keep the chip that names that goal. The root's header carries the mark its card had,
«корень», and its accessible name says «корень цепочки». The closed switch counts
the members it adds, including closed stages with no open work. It excludes the
root and any frame already visible around open work. A chain reads no other space,
so its key never says a link was not read. Beside the groups its cards are marked by,
a framed chain's key names the parts the frames' edges draw of what is finished, under
review, under way or blocked; a frame's «ahead» is ready, untriaged and deferred work
together, which no one word of the chain's key names, so only the cards drawn name
those. A branch the card chose is edged in the selection accent here too, its cards
and the frame of its goal, that frame's edge standing just outside it, where neither
its header's ground nor its progress line covers it. The camera frames that frame from
its header, whole where it reads, as a branch's work is framed; the keyboard enters on
the branch's first card, or by the frame's header where the frame is folded over the
branch's work. Work of
the branch filed under no goal of the chain stands in the band of found work, which
stands for the branch so only while none of its cards is drawn, since the band holds
other work as well. A chain grown from a task holds no work to frame and keeps its flat drawing,
its root a card among the rest. Before, a chain had no frames at all, and a goal's
chain drew the goal, its stages and its tasks as cards side by side, with nothing
to say which held which.

A frame starts folded by its structure alone — how much open work it holds — and
never by who is working on it, or every agent's turn would lay the field out again.
A frame holding more than 20 open items starts folded and shows its progress in its
header instead, and so does a goal with nothing open; the frame of the work under
no goal with nothing open folds only past 20 drawn cards, so «All» on a space with
a few finished items draws them. Every frame between those starts open, so the
links of its work are seen at once. What the operator chooses for a frame, folded or
open, outranks that default and is kept per space in this browser (`localStorage`,
`valkama-graph-frames`), apart from the board's folded lanes, which start from other
defaults, and apart from the choices made in a chain (`valkama-graph-chain-frames`),
so a goal folded on the whole space still opens as a chain's root; outside a filter a choice that matches the frame's default is forgotten,
so a frame left alone follows its work again. Folding or opening a frame lays the
field out again, and the camera follows across, at the operator's zoom, so the
frame's header stays where it stood on the screen and what was pressed does not
move from under the hand (`toggled`) — save along a side the drawing fits the field
at that zoom, where the camera moves only as far as brings the whole drawing into the
field: held where it stood, the header of a fold that shrank the drawing would leave a
frame beside it cut at the field's edge, its header above the field. A fold that leaves
the camera further out than the folded drawing's whole view brings it up to that view,
and the frame gives the operator's zoom back as it opens again, its header held as
above, while the camera stands where that fold left it (`zoomGivenBack`): folded and
opened again, a goal comes back to the zoom it was folded from rather than staying
zoomed in on a drawing that has grown. A trip to the board or the list and back keeps
that memory with the camera it holds: the memory goes wherever the held camera goes. A
pan or a zoom of the operator's in between, any other fold or opening and the field
drawn in another scope end it, and the frame then opens at the zoom the camera has. The arrows reach a header's two buttons as
they reach cards, the fold on its left (`frame:<id>:fold`) and the goal across the
rest (`frame:<id>`); the work under no goal has only the first. Right from the fold
is the goal's button beside it and Left from that button is the fold, however wide
the header, since measured from centres a wide header's second button stands further
off than the first card under the fold. Once a fold hides
the target the keyboard stood on, the field's Tab stop is the fold button of the
innermost frame round it that is still drawn. Zoomed out past reading the fold is
hidden and is no target, except over the work under no goal, whose header has no
other button and keeps it (`foldIsTarget`): the arrows, the Tab stop and the way in read one
list of the targets the field draws at its zoom, so Tab never rests on a button
that takes no focus and the field stays one stop at any zoom. Focus on a fold the zoom
hides moves to the goal's button beside it before the fold goes, whatever changed
the zoom, and the camera stays; at reading size the stop is the fold again.

Open work comes first as the field is read, finished frames after it. The field's
pieces are the frames no drawn line joins, each alone, and the frames lines join,
together; `box` packs them, a piece holding open work at a higher priority. Where
the space has five or more lone frames with open work, they stand on a shelf of
their own, then the linked open work on a second, then the finished frames on a
third, and each shelf stacks its small frames to fill its rows (`GROUP_MIXED`).
Five or more pieces with no open work also get a finished shelf when there are
too few lone open frames to need their own. The open pieces keep their place
at the start of the field. Beside a shelf of many finished pieces, the frames
in a piece with open work and routed lines use closer gaps between nodes
and between lines and nodes. Keep separate ports. Use linear segments for
ordinary groups. Spread siblings across ranks with Coffman–Graham above
120 children inside a frame or 48 frames in a connected group. For those
large groups of frames use ELK's simple placement and leave four units
between lines crossing ranks. This keeps tall branches within the overview.
Without shelves a row is as wide as the widest piece
and as tall as its tallest, so
a dozen small goals beside one linked piece thousands of pixels wide made one thin
strip with empty field under it, and the first screen at 1500 px was 83 % empty;
`box` ignores priorities in its grouping modes, which is why the priority stands on
the shelves and the grouping within them. A first open piece can still begin with a
finished frame linked into it, so the camera does not count on the order: when the
field's beginning shows no open card and no header of a frame with open work, it
begins at the first open work instead, and a field whose beginning shows some opens
on its beginning. The keyboard enters where the camera looks: once the field is
placed, Tab from outside lands on the open card's item or the chosen branch's work
when it is in sight, else on the first header button or card in sight as the field
is read, and only with nothing in sight on that card or the field's first target,
which the press then brings into view; the camera does not move for a target
already in sight. Each side is its own: along a side the target is in sight the
camera stays, and along one it is not the target is centred, except along a side it
is longer than the field, a wide header on a phone, where its start stands at the
field's edge, as it is read. Such a target is in sight along that side while its start
stands in the field's first half, so the next press, or focus coming back to it, leaves
it there. A goal's button is brought into sight from its header's start, the fold
beside it with it, since the button is drawn across the whole header.

A header says how its work stands in words, a number beside each word and never
rounded to «99+»: «Задачи: 8 из 21 выполнено», then how many are in review, in progress, taken and
waiting with nobody on them, and blocked, each only when it is not zero, and how many are being worked on now. The
goal's standing is said once its work has moved, and quietly on a closed goal that still
holds open work. Its reference line is as wide as a folded frame lets it, and a folded frame
is wide enough for the longest standing a goal or stage derives, «Ждёт подтверждения», to
stand whole beside a reference with a five-digit number: a state waiting for its owner is
read at once, not when a pointer finds its hint. Only the title gives way when the row is short; the counts are
never cut, and take a row under the name before they would be. Under the row a 3px
edge draws the same counts in the order work goes: finished, review, under way,
blocked, then what is ahead (ready, untriaged and deferred work, work that waits with nobody on
it, and a nested goal or stage still open, together), each part as long as its
share, in the board's hues, and a part too short to see still a dot. The progress
counts tasks under the frame, including those in nested stages, open and closed,
whatever is drawn or a filter lets through. A frame for another space counts its
cards, including goals, and labels that population as «Карточки» instead.
With a filter, show «По фильтру: N» separately for matching tasks and containers,
including closed matches, even when everything matches. The expand button counts only what it would reveal
under the current filter and closed-work switch. Over the whole
space the key names the parts the frames' edges draw, «Впереди» for all that is
ahead together, and finished work by the board's word, «Выполнено», which the
header's count says too.

A link is drawn between the drawn ends it reaches: a card, a goal's frame, or the
outermost folded frame the card stands in. So a link to a goal ends on its frame
rather than being dropped, and a line to work folded away ends on the frame that
holds it. Frames lie under the lines and cards over them, so a line runs across a
frame and into the card it ends on. A link between an item and a frame it stands in
is not drawn, since the frame already says it, nor one whose end is hidden finished
work. A link with another space is drawn as any other, to the card in that space's frame or
to the frame folded round it. A link whose far end the read holds neither as a card nor as
an end lies in a space the read could not read: it is not drawn, and the strip under the field says so,
«Связи с GAMMA не прочитаны» by the key the link names its source with, or «Связи с другим
пространством не прочитаны» where nothing names it: a fact about the field, which no one would look
for behind its key. A line runs the way the work went, and the layout
ranks its start before its arrow, over the whole space as in a chain: a block from the
blocker to the work it holds, and a discovery from the work it was found in to the work
that grew out of it, so a chain's root stands before what was discovered from it and the
arrow lands on the new work. That is against the order the link is stored in, «A was
discovered from B», which the card's links, the history and every other word for the
link keep. Drawn as stored, the new task stood before its goal with the arrow on the
goal, and the dashed line read as that task done into it. All the links from one drawn
end to another are one line, its arrow keeping that direction: solid when any of them
blocks, since a block is the one hard dependency, and dashed as context otherwise.
A dash and the gap after it are 4 of the field's units, so they grow and shrink with
the field, and the dash carries on round a bend. Zoomed out past an eighth of the field's
own size, that dash and its gap together are under a pixel, too fine to draw as they are,
and the dash grows instead: four times as long at each quartering of the zoom, it stays 2
to 8 pixels on the screen, and a context line reads as dashed however far out. Drawn at 4
units so far out, the thousands of dashes on each line were drawn at every frame the camera
moved, out of sight too, and a large space's field fell to a few frames a second. Each step
of the dash restyles every context line in the frame it comes in, a frame of its own on a
large space, so it grows by fours rather than doubling at each halving: half as many steps
in a zoom.

A click on a line takes the camera to the line's other end, as yFiles' Smart Click
Navigation does: of its two ends, the one farther from the middle of the view, a card or a
frame's header, is brought into sight the way the keyboard brings a target, at the
operator's zoom. A click whose far end is already in sight would move nothing, so it is the
ground's, as if no line were there. The line is found within 6px of its route on each side
under a fine pointer and 22px under a finger, half the chevron's 44px target, at every zoom, so
a click beside its thin stroke finds it, and the nearest line wins where two are that close. A
fine pointer gets less than half its 28px: round a busy card the lines run so close that a
reach that wide took the clicks meant for the ground between them. Nothing is drawn for that reach and
nothing changes under a passing pointer: a line takes no pointer, since a field that
hit-tested its hundreds of lines on every move of the pointer paid for it on every move, and
the click is matched to a line by its route once it is let go. Only a click on ground that
means nothing else finds a line, the field's or a frame's nearer in: a card and a header are
drawn over the lines and keep their click, and so does the ground of a frame far out, which
opens its goal, since there the reach covers a long way of the field where the lines run
close, and a line's far end is mostly in sight already. A press that slips further than a
press may is a pan wherever it starts, on a line too. The
camera jumps, as all its moves do, so reduced motion changes nothing here. A line takes no
focus: the keyboard walks the cards and headers, and follows a line only by its label at the
field's edge.

While a card is in hand — the keyboard stands on it, or it is open in the side panel — each
task it is linked to by a drawn line whose far end lies wholly out of sight gets a label at the
field's edge, as Frisch and Dachselt's off-screen proxies do: where that line leaves the sight
for the last time on its way to the task, against the edge it crosses, 4px in from it and kept
whole inside the field. A label is the task's number beside an arrow that points off the edge,
on the fill of a line of content's action, 28px tall, its figures of one width; the task's
title is its hint, with a note that the task stands folded in its frame when it does. A line
whose far end shows, even in part, or that never crosses the sight gets none, and a pointer
over a card brings none: the labels come and go with the card in hand. A line to a folded frame
stands for every link it carries, so each task folded there is labelled on that one line, and
the camera goes to the frame's header. Labels nearer each other than 16px, along an edge or
round a corner, merge into one «+N», which stands where the middle one of those it holds would:
a finger's 44px target round a 28px label reaches 8px past it, so no target covers another.

A press on a label brings its task into sight as a click on its line does, at the operator's
zoom, and leaves the focus on the card in hand, whose labels follow the camera. Enter or Space
does the same and takes the focus to the task as an arrow would — to its card, or to the header
of its frame, the fold button of a folded one — so the keyboard follows the link and the task it
reaches shows its own labels. «+N» opens the list of the tasks it holds, by number and title;
a choice there brings that task into sight and takes the focus to it, since the list held the
focus. The labels come after the field's one stop in the order Tab takes, clockwise round the
edge from the top left corner. The card stays in hand while the focus is on its labels, and they
go when the focus leaves both. A drag on the field's ground pans it and leaves the focus where it
was, so the card in hand keeps its lit lineage and its labels through a pan; a press there let go
no further than a press may slip takes the focus off the card, as it always did. A label is
named «Go to MAIN-12», a merged one «+3 out of sight:» and the numbers it holds.

The labels stand over the field, outside the drawing the camera moves, so a move of the camera
restyles these few and nothing else on the field; the camera is read once a frame at most, and
only while the card in hand has a drawn line. Nothing moves at rest: a label appears, moves and
goes at once. A label the focus or an open list is on stays where it stood when the camera or a
merge would take it away, until the operator leaves it; where the window shrinks the field under
it, it moves along its edge only as far as keeps it inside the field and clear of the other
labels, its list staying in the window, and it goes back where it stood when the field grows
again. A wheel over a label zooms the field under it. In forced colours a label takes the palette's colour for a link, apart from a card's
text and a live line's highlight, with an edge in it.

Opening a task from the graph keeps the graph in its own tab. In a split
workspace its labels stay within the visible graph pane. A reader can pan
and follow labels there while the other pane keeps the task. When the graph
is hidden its labels are hidden with it. Closing the task returns to the
last visited tab, restoring focus to the originating link when available.

Live work is what the read model's `live_work` says an agent's session is doing on
an item now. A card says it at its foot as the session's sign (`SessionSign`), the one
the side panel and a tile draw, in one 14px box for every state, and a word: «работает»
(`working`), «спрашивает» (an explicit request),
«ждёт» (`waiting`, no current work detected), «у сессии» (`held`) or «молчит с <date>» (`quiet`).
The sign and the word stand as one line of text, the sign on the middle of the word's
capitals. The word is the one mark of the state that is not a colour, so it never
gives way: the holder's name beside it is cut first, and the card's accessible name
says that name whole. Beside live work the foot drops «Закреплено за», which the
word already implies, so the word, the name and a priority share the line and some
of the name always stays. «молчит с» names the day alone: a session is called
silent only after a day without a sign. Only `working` marks current work.
Use the server's item-level signal. A claim, the latest write or a running
client alone cannot establish that the session is working on this item.
A held item can have no work attributed to it. A waiting session can be
between turns or silent within one. A frame counts the items with detected
work under it, even when folded. A link touching an active item keeps its
solid or dashed stroke, drawn wider in the active colour with a matching
arrowhead. Include the line in the key only when such a link is represented.
Work outside the visible chain or filter contributes no mark.

An active column on the board counts all matching cards at that stage, including
those beyond the first page. Beside that total it shows how many carry a current
`working` signal. Keep the state and total on one line. When the activity label
would crowd the state or spill into the next column, move it below the total.
The same count spans the lanes on a grouped board. One session
can hold several cards. One card can have several contributors. No signal means
there is no current evidence of work. Only an explicit request calls for an answer.

A card being worked on is ringed besides in the hue of work under way, 2px off its edge
and 2px wide, close up and zoomed out past reading alike: as a block, held work is already
that hue, so the ring is what tells work going on from a session's hold there. Zoomed out
past reading, a block draws the sign its card draws, on a disc of the sheet's ground 18px
across, its centre on the block's bottom edge and its end edge on the block's end, so it
stands under the reference and takes none of its room. The ring and the disc keep their
size on the screen as the camera goes out, following the zoom in quarters of a halving, so
it strays under 10% either way, until they reach their most in the field's units: the ring
16 units past the card, its 4px at a quarter, and the disc 56 across, at about a third;
farther out each shrinks with the field. The ring keeps one size rather than the air the
layout leaves round a card, 8 units between a frame header and the card under it, 16 to
the frame's sides and 36 to the next card: zoomed out past a half it crosses the header's
last row over its card, its progress strip, and is drawn over it, never over the header's
words; past about a third the disc's lower half, 28 below its block,
stands on the ring of the card under it, each by 8 units at most. Two cards side by side
never meet, and no mark reaches past its frame's side or into another frame.
Out past an eighth the reference is under 5px, the ring under 2px and the disc under 7px,
so none of them tells work going on from a hold any more, and outside a chain the block's
fill tells it: a block being worked on is filled in the hue of work under way whatever its
state, and a held block with no work going on goes muted, that hue at under half its
strength over the card's ground, its reference in the text's light ink, as the dark one
would not read on it. Nearer in the state's colour stands, so a held block's reference
keeps its contrast where it is still read. A chain's colours are places in the chain, not
holds, and stay. The key names the muted fill, «взята, работа не идёт», while a block on
the field draws it. A forced palette clears every block to its ground, so
there a block with work going on is filled in the colour it keeps for what is picked out,
as a live line is drawn, and the key names no muted fill. Only a card with live work on it follows the zoom's
scale for its marks, and of the rest only a held block, and the key, read the one zoom
where the fill changes, so the camera moving changes no other card. The ring and the sign are the card's own, not its
lines', so a task with no links is marked as one with links is.
The key explains each session's sign a card on the field shows, and only those, with the
card's own glyph at the card's size. Explain work on this item, a request,
waiting without detected work, a held item and prolonged silence separately.
A sign is a stroke, so a forced palette draws it in its host's
ink. A wait's bars keep their fill in the palette's text colour: a palette clears every fill to
its ground, and the bars would vanish with it. A forced palette clears the hues and does not reach a
drawing's stroke, which kept the theme's on the palette's ground, a block's as faint as
2.2:1 on a light one; so every line takes a colour of the palette's own, lit or not: a block
the text's (`CanvasText`), solid; a context line the colour kept for what is quieter
(`GrayText`), dashed, so the two differ by stroke and, where the palette has both colours, by
colour; a live line the colour for what is picked out (`Highlight`) and a wider stroke; and
each arrowhead, and each sample of a line in the key, its line's colour. A working card's
ring takes `Highlight` too, told from the card's own edge. A frame, its ground cleared, is
outlined; and its edge fills what is finished, dashes what
has begun (review and work under way) and leaves the rest an empty outlined track.

Dots identify lines touching an item with detected work. They move from source
to target in the direction of the relationship. Neither endpoint has to be
working on the other, and the motion implies no transfer of work.
A dot is 6px across, in the hue of work under way
ringed in the field's ground so it reads apart from the live line under it, and it keeps
that size, a speed of 40px a second and a spacing of 80px or more on the screen as the
camera goes out, following the zoom in quarters of a halving as the ring does: a speed set
in the field's units crept a few pixels a second far out, which is why the comets that once
ran along lines were taken off. Out past an eighth of the field's own size, where a block's
fill tells work going on, no line carries a dot, nor a chevron, from the moment the camera
crosses it on its way out, a wheel still turning: a line there is too short to read, and a
dot on it reads as one more card at work. Coming back in, they come once the camera rests, even when a wheel turns back in before it
does: until then they would stand at the last rest's size and place. A line's dots stand on a lattice laid along it
from its source, a cell every 80px on the screen: each cell's dot runs its cell and starts
over as the dot behind it reaches the cell's start, so the line's dots, run together, flow on
without a seam, the first fading in from the source and the last out at the target. Each line
starts its run at a phase of its own, so the dots of the lines meeting at one card do not
leave it together. Only the cells a stretch of the line in sight crosses carry a dot, and one
beside each run of them, so a dot comes into sight running and leaves it so: a line's dots
spread over all of it left a line thousands of pixels long with a dot in sight now and then.
Past 48 dots in sight together, every line's dots run a whole number of cells apart, the
fewest that keep them within 48. A line under 16px on the screen carries none. Only what is
in sight when the camera last came to rest carries dots; while the camera moves every dot
stands where it is and moves with the field, and once the camera has stood still for 0.2s
the dots run on: a dot whose cell stays in sight runs on where it stood, and one a pan brings
in starts in step with its line's. Each dot is
a layer of its own the browser composes at every frame the camera moves, so a dot out of
sight, or running through a pan, cost the page's frames: the whole space's six hundred ran
a pan's frames late. A dot moves by its transform and its opacity alone, which the browser
runs off the page's thread, in one layer over every card and line: a moving thing among the
field's drawings makes the browser re-layer everything painted after it on every frame.
Nothing else on the field moves: no sign turns. The working sign stands still on a card and
a block, in a frame's count and in the key, as every other sign does, and so does the ring
round work going on; shape and word tell working, asking, waiting, held and silent apart.
Elsewhere the working sign turns, as on a tile and in the rail, where it stands alone. A
frame of the stream changes a line's look or a sign at once, with nothing easing in or out:
a background refresh is never animated. The layout and the camera do not move for live
work: it is laid on the placed field by id and takes no part in what decides the layout,
and a refresh never moves the camera. Work going on is a claim about this minute, so with
the stream lost for 5s the board, the list and the graph take every live mark off together
(`useLiveNow`), and the field says «Нет свежих данных» in its status line, as the rail's list
does; states, titles and links stay, and the marks come back with the stream. A browser opens a
dropped stream again after 3s, so an ordinary break takes nothing off. Under a preference for reduced motion no dot moves:
each stands in the middle of its cell, so the line still says that work goes on along it. That preference is the one way to still the dots: the field offers no switch
of its own for them.

Every line, live or not, says which way it runs without moving: a chevron stands on it every
200px on the screen, the first 100px from its source, its point toward its target and its
arms reaching 5px back and 5px across, drawn 1.5px wide in the line's own stroke, solid on a
dashed line too. The arrow stands only at a line's end, and a long line between frames far
apart is mostly seen in part, its arrow out of sight. A line shorter than one spacing carries
none: its arrow is never far. The chevrons keep their size and spacing on the screen at the
zoom's step, as the dots do, set again once the camera rests, and each stands where the
spacing from the line's source puts it, so a pan shows the same chevrons; only those in sight
or a view's width or height away are drawn, since a long line holds one for every spacing
along all of it. Where another line runs within 10px on the screen of the place a chevron
would stand, as in a bundle of lines side by side, none stands there: its arms reach 5px
across, and their ends stay 5px clear of the next line, so a line says its way where it
runs alone. Two lines a little farther apart may still set chevrons side by side, arms all
but touching: where the arms of two lines' chevrons would come within 5px, the chevron of the
line later in the lines' fixed order gives way. It gives way only to a chevron that stands: in
a bundle the second line gives way to the first and the third stands, so every other line says
its way. Which stand is worked out as if no card were in hand, over the whole field in the
lines' order, so a pan never changes it. A line drawn to or from the chosen card, the one in
hand, keeps every chevron, and another line's chevron gives way to them whatever the order,
and no other changes: a card taken in hand gives no chevron back to the lines beyond those
beside its own. The rest of what it lights keeps to both rules, since a long chain of blocks can run
through many bundles and would fill each with chevrons again. The key names
both marks, each with a sample. The dots identify a link to an active item.
The chevron gives the direction of the relationship and follows the
lines while lines are drawn. Out past the eighth the field draws neither, and the key names neither.

A card is a bar that never moves and one scroller under it, and no layout in it
depends on where that scroller stands. Its head waits for the record: going from a
card to a card, one read before or read ahead stands at once from that answer while it is read
again (`lastReads.ts`), and the card after this one in the list it was opened from is read ahead
once this one stands; so the next card takes this one's place in one frame and nothing beside it
moves. For any other card, what is shown until the read answers is Back, «…» with nothing to
choose yet, Close and the waiting
mark, and on Back the scroller stays hidden until the card stands where it was left,
for about as long as a normal read and no more: a chain that answers later moves the
card once to its place, unless the reader has moved on. Back returns focus to the
link that opened the card. The same task can appear in the blocking reason and in
Relations. Remember the area and the occurrence within it before a draft warning
takes focus. The bar has one height: on
its left the item
in one tertiary line — the kind (its glyph in its own colour and its word), the reference (it copies itself),
where the item has one, its plan anchor as an icon, whose
whole path stands in Relations with the item's other references, both opening the
document at the anchor, and at the line's end how long ago it last changed, the moment itself in
its hint — and on its right
the arrows to its neighbours in the board or the list it was opened from, with its place between
them, what changed in that list meanwhile said before them, so an arrow stays under the pointer,
Back, «…» and Close. «…» holds what a person does with the item that is no fact of it: first
what changes what the item is part of, only where its place allows it (see «Dividing work from
its card»), then the pin that keeps it in the side panel's «Работа», a setting checked while it
is on. The pin
stood in the identity line between the link and the date, read as one more fact there. The
link to copy stays beside the reference: it is the reference's twin, in the head as on the
hover card, and what it did is said at the end of that line. The scroller holds the rest and moves it 1:1: the title, the facts, the
tabs, the content. On a goal or a stage one line stands between the title and the facts and
answers how much is left and what is in the way: «Открыто 8 из 19 · начать можно 7 · ждёт
MAIN-12 · мешает MAIN-9: держит 1 задачу». Its figures are the contents' own in «Связи», off the
same read, and what waits is what «Первая задача с препятствием» there is read from. An item that only waits
is never called an obstacle: that word goes to an open item others are blocked by, with how
many it holds. One item that waits is named and several are a number; of several
obstacles the one that holds the most is named and the rest are «ещё 2 препятствия». Work put off,
stopped by an outside cause or waiting for the owner's word waits too, and so do a task at work
that nobody works on, which the board and the contents call «Ждёт», and a stage whose
finished work is to be confirmed. With nothing waiting the line ends in «ничего не мешает»; with
all of it closed it says «Закрыто 19 из 19» and whose word the close waits for: «подтверждают агенты, не
позже чем через сутки спросят вас», «ждёт вашего подтверждения» once the question stands in the inbox,
«подтвердит следующая сессия» after it was left to one; an empty goal says «Внутри пока нет задач.». The first part opens the contents in
«Связи», and a named item opens as a number in text does. The line keeps its height before its
answer comes and shows no figure until then: a slow read stands as an outline, a failed one says that
the contents could not be read, with «Повторить», and a failed refresh keeps the last answer and says so.
It stands on every tab, so choosing one moves nothing. An item of an attached store has no such line.
**Reading line.** A card, a conversation and a question are read in one column,
`--size-reading-column`, and everything in it is as wide as the column: the text, the comments, the
editor, the tables, the rules between them. Its line holds about 80 characters. The text alone once
stopped at 605px while the editor and the comments under it ran on to the edge of a 1600px tab.
**Properties under the title.** At every width of the card its properties stand under the title,
one under another, and scroll with the text: the names in a column as wide as the longest, the
values on one edge beside them. Beside the text, in a column of their own at a wide card's end,
they stood far from the name they describe and moved between two places as the card's width
changed.
The facts stand row to row: a row is as tall as a control and its chip shorter, which is air
enough, and under a finger the rows stand apart by what its target needs. A fine rule with 8px on
each side stands between the properties and the people working on the item. On a blocked item,
keep the state, reason and person responsible together before the other properties. Put-off work
keeps the ordinary order, its reason behind the «i» after its state: with its state moved ahead too,
the same rows stood in another order from card to card and nothing said why. A blocked item with no
reason on record says so in one phrase, «Заблокировано, причина не записана».
What its waits brought stands with them, a line an outcome after the same signs, until the task is taken.
What a program noted beside it stands behind an «i» after the line: it is written for whoever takes
the task, and its hashes and paths filled six lines over the card's facts. An «i» among the facts
opens downward, off the title that names the card (`side`). And under it, on a task that outcome put back in the queue, why it was blocked: «До этого была
заблокирована: …». Whoever takes the task decides by the two together.
Each fact starts with its name in the quiet ink, in the column on one edge,
«Приоритет», «Состояние», «Метки», «Исполнитель», «Подписаны»
and «Родитель», with the value on the name's baseline. Who holds or held the work is
«Исполнитель» in every state and on every surface, since the state beside it says whether the work
still goes on: «Ответственный» on blocked work, «Ранее отвечал» on finished work and «Закреплено
за» on the graph read as four roles; a run of chips with no names read as
one heap of state, priority, holder and tags. When a phone's identity line has no room for the
date, the date ends the properties, its words on the card's edge. Between two participants the
comma follows the name and the copy button follows the comma. The card starts at
`--size-page-inset`, where every section does. The rows stand in the registry's order
(`FACET_ORDER`), the order the new-task dialog asks in and every surface reads an item's
facets in; the template only draws each row, and the parent once stood before the labels
because the template put it there. The state is its own transition menu, said
once, so a move the server refuses leaves the chip naming where the item is. A move that closes
work or puts it off asks first rather than going as it is chosen: putting off opens «Отложить»,
cancelling a task asks its reason under the state's row, as any other move's words are asked, and
cancelling a goal or a stage at
work opens the window of what closes with it (**Closing work from its card**). Then, while a
question waits, «Ответить» with the question's sign: a verb that goes to the question on
Overview, in the state chip's word and on its baseline. It was drawn as the status «Ждёт ответа», a state that acted when pressed, and
that the agent waits the state's dot already says. The priority is a menu as well, urgent to low, each
choice saying what it means. A priority or labels just changed are put back by «Вернуть» right
after them in their own row, until the item changes again: a line for it over the title moved
every row down 52px under the pointer that had pressed one. On an item the client cannot change both are plain marks.
The parent is named «Родитель», since a goal and a stage both hold others, and drawn by
its own kind's sign in that kind's ink, as a tile of it draws it: the container's sign for a
goal or a stage, a bug's for a bug, a task's for a task. Every
parent was once called by the one container word under its sign, a task holding others too. Its reference is
an item link, the same link a number in text is: a press opens the parent through the card's
departure, its draft guard and Back, and resting on it shows its hover card; its number is
trimmed to its letters as every value of the facts is, so it stands on its name's baseline.
Every value of the facts reads in one ink and one weight, the menus', the labels' and «Не назначен»
alike, and the names before them in the quieter one; only the state's dot and the priority's glyph
have a tone. Values in two greys and two weights read as some of them being off.
The new-task dialog's field is «Родитель» as well, offering «Без цели» first. A ↳ and a
bare number there led nowhere. Every item a fact names is such a link. The holder is bare words, shortened to its name and the start
of its session with the whole value and its lease in a tooltip — on a holder that is a
session's button, in what a screen reader hears after its name, since its hover says what a
press does — and a warning dot once nobody is behind it; a plate there read as one more chip. «Подписаны» names the other
sessions that follow the item, each as its claim's holder would print, a name moving to
the next line whole and one wider than the line wrapping between its own words, read whole
with no ellipsis, since plain words offer no hover to a keyboard or a finger; with nobody
following there is no such row. A goal or a stage is held by nobody, its work being its tasks: its
state row says the state it derives from them, «Не начато», «В работе» or «Ждёт
подтверждения», and its menu offers only what can be done to it, «Подтвердить закрытие» while it
awaits that, «Отложить…» and «Отменить…», each where the workflow has a state it leads to;
«Подтвердить закрытие» stands beside «Ждёт подтверждения» as a button too. Where the read of the item names sessions
holding work or following it the holder's row is «Участники: N», those sessions printed as the followers
are, each with the tasks it holds in its tooltip, and no «Взять». A task with no assignee says «Не назначен» («Unassigned»).
The person at the window is «you» wherever the interface names whoever holds, wrote or decided
something: «Вы» as the holder of a card, a tile's glyph with «Держите вы», «вы» in a sentence of the
history. Three names for one reader, «user», «Вы» and «владелец», read as three people.
Accepted work ends the rows with «Принято»: who decided it is to be done, «вы», «по
поручению», «как часть цели», «по правилу метки», «решение агента» or «принято до 3.0», and
when; work nobody accepted has no such row. On Overview a step its former holder marked says
«отмечено прежним исполнителем» on a line of its own under the one who marked it: that holder's
lease lapsed, and the mark waits for a fresh one before review or a close, the mark in the amber
of a decision waiting. «Подтвердить» under the mark is that fresh tick, the reader's own, on a
card the client can change. Neither stands in the holder's line, which never wraps: there they
left a phone's holder a letter a line. A label chip only filters, its words in its middle with
the same room at either end, at rest and under the pointer alike. The labels are changed
in one place, the picker the new-task dialog asks with: the «+» that ends the row, or a
press on the row beside the chips, opens it in the row's place over the space's labels,
the most used first, with a check on each the item carries. Choosing an unchecked one
attaches it, choosing a checked one takes it off, and typed words add a new one; Escape,
or focus leaving it, gives the chips back, Escape with focus on the «+». A × kept at each
chip's end was a second way to take a label off, and the room held for it left every
chip's words off its middle. A read-only item with no labels has no such row. The labels
stay under the title, not above it: the title is what the card is found by, and editing
controls over it would push it down by however many labels wrap. Every value stands at
one height, the state chip's, so a wrap adds a row of that height and never a half step.
Offer «Взять на себя» in the «Не назначен» menu when the task can be claimed.
Keep «Отпустить» beside the current holder, wrapping it where space runs short. The overflow menu holds «Забрать себе».
Taking work from an active holder requires confirmation. Where the facts argue against taking it the reason stands there instead —
«Ждёт MAIN-12», the number a link, while an open blocker remains, «Цель — возьмите задачу из неё» on a
goal and «Этап — возьмите задачу из него» on a stage.
The tabs keep one order: Overview, Memory, Relations, History, then
Analytics and Agents with its count. Usage and agents can be read after the strip is drawn, so the
two they decide stand last and a late one moves no other.
Reading down, the tabs stick to the top of the scroller, on one row that scrolls inside
itself where it has to, the one shown and the one focused brought into it, and whatever
is scrolled into view comes to rest under them. Once the big title has passed under
the bar, the identity fades out and the title fades in where it stood. Each uses half
of one surface transition. No two lines show through each other. Under reduced motion
the change is immediate. The action fades in beside Close as the scroller starts to
clip its place among the facts. Each has its
room from the start, so its arrival cuts no word and shifts no neighbour; a reason goes
with the facts and leaves the title its room. A control the keyboard holds in the bar stays until the keyboard moves on, and
one a press went down on until the press ends; what has begun to fade takes no press, and
what is fading in takes one once it is half there, turned back before it had gone too.
Pinned, the bar and the tabs are no taller than the title and tabs of 2.1.0, and they say
which item this is and keep the action and every section in reach: keeping the facts, a
full-width action and two rows of tabs, an earlier head held 279px of a phone. A section
pressed read far down starts at its own top with the tabs where they were; a section too
short to scroll that far lets the head back in, with no blank to scroll into.
When the full head and tabs occupy more than half of the reading area, switching
sections brings the tabs to the top so records fit below the filters. Preserve a
partially scrolled head while the reader moves between sections.
What has to be answered or read wherever the reader is — a refusal, each of its
reasons in the reader's language with the step that answers it, a failed write, the question before a takeover or before a draft is lost — stands in a
band between the bar and the scroller, at full width, however far down the write was made.
Its height follows what it says and never the scroller. Overview names each
open blocker, for example «Ждёт MAIN-12». A wait belongs to the state: its
reasons stand right under the state's row, with 8px before the next fact, including
in a split pane and when a reason wraps. Deferred work shows the return condition
and the whole reason for the wait beside the state, with nothing to press to read it.
An accepted goal or stage whose start is left to the
person's word says there since when it waits, «Ждёт вашего слова с 22 декабря. Агенты не берут
работу внутри.», with «Начать» beside the state, and its state's menu offers «Начать по моему
слову» while it does not wait. The wait is no question among those to answer: nothing is asked,
and the discussion shows it only once the work was started, as the record of who said so. Work
under such a goal that nobody holds says so in its card where it says what blocks it, and on its
board tile. When a state change and a single
comment were recorded in the same call on this item, the comment also shows
the change and its reason. Expand the numbered event there to read the original
record, then collapse it to continue reading. All changes remain in History.
**A card's history.** A day is read down its lines, one for each event: what it is called, what
it was about, when. Who did it stands once over everything they did in a row, by the name of the
conversation, which opens it; what an event is called and its time are drawn only where they
differ from the line above, and a screen reader hears both on every line. Ten conditions ticked in
one write are then ten conditions, where they were ten names of the same event with ten
signatures and ten times, three lines each. In a card too narrow for two columns of words the
name stands over the words. A line the service writes for itself is said in words: whose claim
ended and why, how many conditions a list holds and which were reworded, a commit by its subject,
the checks a write was carried past, who asked for a move; one of a shape nobody knows is shown
as recorded, and the search reads both. An event the service named in its own English, «released»,
«claim idle», «lease expired», stands as a sentence of the reader's language. An agent is signed by
its conversation's name wherever a record names it: the line, a holder in the words, a hindrance, an
attached reference, a list's answer; what Valkama did by itself is signed «Valkama». The controls that
narrow the history are one line with no captions, each saying itself: the search, then the kind of
record and the author where there are two to tell apart. The authors are listed and searched by those
same names: a subagent by what it was started for, those of one conversation that nobody named as
one author. An event's number is drawn while it is what the search asks by, which is how a
change shown in the discussion leads to its line.
**A refusal in the reader's language.** Wherever a write or a read is refused, the place says why
in the reader's language, by the guard, the code or the phrase the server gives (`writeFailure`).
A refusal the interface has no words for is said generally, «Сервис отклонил действие», and where
the reason stands on the page the server's own English sentence is closed under it, «Ответ
сервиса» (`FailureAnswer`); a notice at the window's corner says the general sentence alone. The
English sentence never stands in the reason itself: it did at a dozen places, in the middle of a
Russian screen. `check:ui-system` refuses a file that reads an error's own words. A tile a refused
move sent back is named with the state it was to go to, since the notice stands away from it and
the tile is in its old column by then: «MAIN-12: перевод в «В работе» не выполнен.», then the
reason, which says what to do («возьмите её на себя, или её возьмёт агент»), with «Взять работу»
beside it: the press takes the work and makes the move, so the reader need not find the tile, open
its card and drag it again.
**What one press takes away comes back at one press.** A saved view, an order set by hand, the
colours chosen, a label's rule, a link or a draft goes at the press, and the notice at the
window's corner says what went with «Отменить» beside it (`useUndoNotice`), as a mail client does
with a letter. Ctrl+Z takes it too, outside a field of text, since the notice stands dozens of Tabs
from the press. Two such presses in a row each keep their way back: the older notice waits under
the newer, and under any other word of the corner, and stands again when that one has gone; put
away, the newer takes the older with it. A label's own rule in a space goes the same way as the
shared one, and its way back writes to the space it was taken from, whichever stands on show by then. A question before each such press would be answered unread, and a slip is seen only
once it is done. It is said only when it has happened, so a refused removal says why and nothing
else. What cannot be put back as it was, work that closes, a watch, a price or a space, asks first
instead (`ConfirmStrip`).
**Closing work from its card.** Each write that closes work or puts it off asks before it goes,
and a refusal keeps what was chosen with the reason under it. A reason stands in the reader's
language on a card, in its windows and after a move on the board, as every refusal does (**A refusal in the reader's language**). Completing a task asks
next to its state which card will close and in which state. With a condition still open it asks
nothing: the refusal stands at once, says «Есть невыполненные условия.» and leads to them. An override is for the revision and
the refusal shown when it was asked. «Отложить» asks when the
work comes back and why it waits, which the server takes nothing without. The card then says both
behind an «i» after the state, whose name says until when: a line of them under the state stood
between the facts for as long as the work waited. It comes back on a
day, «До даты»; after a count of new comments, «Новых комментариев», from 1 to 999, every
comment and reply written on the card after it is put off counting; on both together, whichever
comes first; or on the close of a card, «До закрытия карточки», found by its number or title among
the space's open cards. A card stands alone: choosing one clears the day and the count, and a day
or a count clears the card. With a day and a count both chosen, a line says «Вернётся в этот день
или после этих комментариев — что наступит раньше.» It stands 8px under the day and the count it
qualifies, before the card wherever the card is not beside them, as in this window, where each
field stands across it; where the card is beside them, it ends the fields, so the card does not
move as it appears. Under the card it read as a word about the card.
«Когда наступит» under them says what is done then, in two segments: «Вернуть
в работу», which stands chosen, or «Спросить меня». Where the server says the card would go
elsewhere, the first reads «Вернуть в разбор», or, where the reader is asked either way, only
«Спросить меня» stands there. «Почему ждёт» stands last, so a refusal
stands right under it. A put-off card says the same behind the «i» after its state: «Отложено до
18 ноября · затем в работу», the reason under it, by where the server says it will go, not by what
was chosen. Once it came and the question stands on the card, the «i» leaves that out. Work that
waits for a condition says there what it waits for, what stands there now, when that was read or
since when and why it cannot be, and the latest day; «Снять условие» stands under the reason and asks
first. «Отложить» is unavailable,
the reason under the fields, until both are said, for a day already gone and for a count that is
no whole number from 1 to 999. The reason holds the room of every reason it can come to say, so
the value that makes the press available moves nothing: given room only while it stood, it took
that room with it, and the press moved. A refused write keeps all that was chosen, and its reason
stands in that room in the danger's ink, right under why it waits: at the end of the form it
stood across the room's empty height. The window keeps its top as the line or a refusal comes
(**Dialogs and drawers**), so neither moves the fields. A chosen card's number and title too long
for its field end in an ellipsis, whole in the field's hint (**One-line labels**). A
task's cancel asks its reason under the state's row, the caret in the field, then «Отменить
MAIN-12? Карточка закроется как «Отменено».» with «Отменить задачу»; the reason is the move's and
the summary's why, since a close needs a summary. A goal's or a stage's cancel at work opens
«Отменить цель»: what closes with it, each row its number, its title, where it stands, in the
board's words («Ждёт» on a task at work that nobody works on), and its holder,
then the cards outside it that wait on one of it, then the reason every card it closes keeps,
and «Отменить N карточек». The list is the server's, read as the window opens and confirmed by
its token; work that changed in between is refused again with the new list, which the window
shows with «Список изменился…» above it and the new and changed rows marked, the press naming the
new count, so nothing closes that was not seen. A goal or a stage with nothing open under it is
cancelled in place, as a task is, and one the server answers with a list goes on in the window,
its reason kept. «Подтвердить закрытие» shows the conditions of the whole as boxes, those done
ticked, or «Условий нет: проверяется по описанию» and the description, then what was cancelled
or moved out from under it with each reason; «Подтвердить» waits for every box, ticks the open
ones and the marked ones as the reader's, writes the owner's summary where there is none, and
completes it in one write. Work that opened under it while the window was open makes the server
refuse that write: the window then says «Цель снова в работе, под ней открыта работа: MAIN-12.
Подтверждать нечего.», naming what the refusal names, with «Закрыть» alone, and closing it any way
reads the card again. No press says «Вернуть в работу»: the state is what the work under it
derives, and no write answers to such a press.
**A card that is writing.** What a card offers stands while the card writes: the pencil by the
description, «Ответить» under a comment, the comment field and «Добавить условие» keep their places
and stay pressable. Taken away until the write came back, a tick lifted all of them off the card and
set them back a moment later. A write a section is asked for meanwhile goes after the one under way,
on the revision that one leaves, so neither is refused over the other, and the press that asked for
it shows it is under way. A change that leaves the description's text as it was, a tick or a state,
asks no one writing in it to compare versions.
**Dividing work from its card.** «…» offers a task outside review «Отделить часть» while a
condition is still open and «Превратить в этап» under a goal or a stage or «Превратить в цель» at
the top level, the word its place gives; a goal or a stage «Вернуть в задачу» once the card's read
finds nothing under it, closed work included; and work under a goal or a stage «Вынести из
цели». Nothing is offered that the server refuses for what the card already knows, and closed
work is offered none. «Отделить часть» is a window: the new card's title, empty, and the task's
open conditions as boxes, none ticked; «Создать» is unavailable, the reason under the fields,
until the part is named and takes one. The part stands under the same parent, accepted as the
task is, so the window asks neither; a done condition stays with the task. The other three ask
in the band under the bar, since the «…» menu there starts them: «Превратить MAIN-12 в этап?» says what stays,
and that a held task's claims end and their work becomes a task inside it, or that a task nobody
holds drops its projects; «Вернуть этап MAIN-12 в задачу?» says nothing is inside it; «Вынести
MAIN-12 из MAIN-3?» names the triage state it lands in at the top level and asks its reason in a
field first, the caret in it, since the goal keeps that reason. On a task somebody else holds each
of the four, and «Отложить», names the holder and what they lose, «Исполнитель — …: задача
освободится, исполнитель об этом узнает», and the press sends that the reader knows: the server
refuses the write otherwise, and with no such words every one of them failed on held work. After
each the card reads its item again. A task that conditions left says where they went in «Связи», under «Условия ушли в»: each
card that took some, by its number, with how many, a press opening it.

The same menu moves an item directly to another open goal or stage in its
space. The chooser searches the name, reference and path, leaving out the
current parent, the item and descendants. It writes the new parent at the
revision the dialog read. A refusal keeps the chosen destination, and a
newer revision requires reopening the dialog before a second move.

While a task waits for its review, Overview opens with that question. The task's outcome stands
next on any card that has one, over the description: a finished task is opened for it, and a review
is answered by it. Closed, it shows its first paragraph with no caption, the heading's chevron
saying there is more: run on into the next one, a finished sentence ended in dots. The answers
are not pinned to the window's edge: a press always in reach invites accepting without reading.
A condition is its mark and its words, and under them one quiet line: who holds it or did it, and
the check behind it where one is recorded. Under a done one the name stands where it changes, down
the list from whoever the card names as holding the task, now or last: one conversation ticks most
lists, and ten conditions under one name were ten copies of it. A done condition is in the muted ink with no line
through it: it is still read, by whoever answers a review most of all. A recorded check is a word,
«Проверено запуском» («Checked by a run»), «Проверка не прошла», «Проверка устарела» or «Итог
проверки неизвестен», and the word opens its command, when it ran, on which revision and how it
ended; a condition with a reason instead of a check says it, «Основание: …» («Basis: …»): called
«no check», a reason that names a passed test contradicted itself. A tick
with no check says nothing of it, since that is the ordinary one. The heading says how many are
done and nothing of the checks: «Проверено запуском 0 из 3» stood beside «3/3 готово» as a second
count of the same three, and what stands behind a condition is asked at the condition.
Under them stand the recent runs, where there are any, and the changed files the outcome does not name, a number, their list
behind it, and only once an outcome is written: before that there is nothing to miss them from,
and two hundred paths pushed the conditions out of sight. The description is held to
twelve lines, over conditions as well.
Otherwise Overview opens with the next condition, when there is one: a quiet line, «Следующее условие
· 3 из 9», whose number is the condition's place in the list and not how many are done, then
its words as a description reads, with no heading over one sentence. The only condition has no
number. The conditions stand under the description, and the line offers no press of its own.
A task an agent estimated shows «Agent’s estimate» under the usage figures of its Analytics tab: the
plan, the agent time since the first estimate and what the newest one leaves, «the estimate is used
up» with the excess rather than a figure under zero. An open task says beside them how long similar
tasks took to close, 85% of its project and kind, or of its kind where those are fewer than twenty.
That is history: a term is never worked out of the estimate. A closed task says how long it took
itself. Every estimate stands in a list folded under them, the new ones and those of conditions too, with
who named it. A task nobody estimated shows none of it.
A section of a card that holds nothing and offers nothing is absent, rather than a
heading and a sentence saying so on the first screen: the «Agents» tab and «Conditions»
stand only while they have something in them, and a step arriving with the live stream's next
frame brings its section back with no reload.
Show time spent, estimated cost and newly processed tokens at the top of
the card's Analytics tab. Align the first label with the first link.
Two links stand under them, «Usage» («Расход») and «Timeline» («Хронология»), named the same on a
task, a goal and a stage. The first opens the breakdown by task filtered to the item over the
days its work spans, the second its timeline over the same days, and for a goal or a stage both
take in everything under it, as the card's figures do. Keep each label with its figure and wrap complete pairs. Use two
columns until the figures have room for four. Put any count of unpriced tokens
directly under the cost it qualifies. Withhold an hourly rate for an
incompletely priced period and a comparison when either price is incomplete.
Say that the unpriced count includes cache reads,
which the new token count excludes. Offer a retry on a failed read and mark
any figures still shown as previous readings. Time spent
counts overlapping intervals once. Show Agent time separately when parallel
work makes the sum read differently. A duration has one form wherever it stands, its two largest
units, and so has a count of tokens: a difference too small for that form is in the hint, not in
seconds and digits beside a neighbour that has none. A column whose heading names a unit does not
repeat it in its rows. How long ago something was is its largest unit alone, «13 дн. назад», with
the moment in its hint.
A moment is its day and its time, «24 дек., 05:17», with the year only where it is another
one (`useMoment`).
A goal or stage covers its tree. Its card
adds a line under it with the same distinct figures and token units as the list. The card
reads its row alone from the Volumes page data, so a
goal reads the same on its card, in the list and on the page. The summary adds the
sessions that worked on the item, its why saying they count every session that spent on it or
wrote to it and can be more than the card lists, and, under the organizations, «Weekly quota»:
one line per account and week, the latest first, the account by the starts of its ids, the day
its week resets and the item's part of that week, «≈ 10% of the week», whose hint says the share
of the account's cost that week and how much of the week is spent. A week without a reading of
it, or whose account's work cost nothing, says so in place of a figure. Lines of different
weeks are never added up. A line under them says the figure assumes a quota is spent in
proportion to the API price and leans high, and another how much of the cost is on no account
that can be shown, when any is.
A step's discussion stands at the end of its first line and comes up as a row's actions do
(**Actions that come up**): standing on every step at rest, it repeated one icon down the list.
«Добавить условие» stands under the conditions of an open item, and in their place while it has
none. It opens a field in which each line is a condition, as in the form of a new item; Escape
asks before it drops what was written, and the field closes once the card shows what was added.
A question has no section of its own: it stands in the discussion and reads as a
comment does, its author, its time and its prompt as markdown, with its fields under
them. One still waiting stands right under the comment form, however old it is, and a
question that has ended takes its place among the comments by time; one answered while
the card is open stays where it stood until the card is opened again, rather than moving
from under the person who has just answered it. The discussion takes the questions as a
list of entries and does not know where they are stored. They are read at their own
half-minute, whenever the window comes back and whenever the card's record is read again,
and a read that failed or could not reach every source is said over the thread with the
way to read again, because not knowing is not the same as there being none. A card with more
questions than one read brings reads those still waiting on their own, and says that the
newest and those waiting are shown and older ones left out.
Whatever answers a comment, a report or a question stands under it as a thread, a reply set
off from its root by one rule, and the whole thread is one `article` named by its root's
meta line. The first sentence of a long comment, up to a colon where it runs long, stands in
bold as the comment's heading (`richLead.ts`): reports on one subject stood one under another as
paragraphs of one weight, and telling a repeat from a new result took reading each of them
through. A comment that opens with a heading or bold words of its own is drawn as written, and a
short one is read at a glance. An agent signs an entry by its conversation (**A session** below). A date that does
not fit beside the name wraps below it.
A line that says who in a phrase,
«Answered by agent worker-b» over an answer, is one unit the same way.
Entry actions stand at the end of that line (`EntryHead`, `EntryAction`). They
include Reply, Make task outcome and Change answer. The icons stay visible in
muted ink even on a phone, where there is no pointer to reveal them. They rise to
full ink under the pointer and the keys, and carry their
words in `title` and `aria-label`. An icon is a 28px target with a fine pointer and 44px under
a finger or on a screen a phone's width, drawn bare either way, so the difference is room
around the glyph. The words of the line wrap in a column of their own, so no name reaches the
icons. A comment that asks and still waits for its reply says «· пока без ответа» after the
time, as plain words of that line and the last of them, not a status chip. They stay beside the time only where the author keeps the lines it has
without them, and otherwise start the next line without the dot; the time never moves for them.
They go once another session or a person replies in the thread. An earlier decision
that ended the wait stays in History and keeps that prompt off the card. Only what
shows more of what an entry says keeps its words, because those say how much
is left. Every entry has the one Reply, because threads are one level deep and an answer to a
reply joins the same root: it opens the one field under the thread's last reply, focus goes
into the field, and leaving it brings focus back to the icon pressed. Threads open by their
latest activity and then hold still: a reply arriving says «New reply» on its thread and moves nothing until the card is opened again, while a new
thread takes the top. Four replies or more show their last two under a button that opens
the rest in place. One reply field stands open at a time. What was written in
another thread stays there as a draft the card asks about before leaving. The
heading counts the entries at the top of the list as a bare number. Replies belong
to their entries. A reply whose question could not be read stands on its own, says so and
still takes a reply. All threads remain available, including those with decisions in History.
Where another item's comment, reply, report, outcome or description named this one, its
discussion shows the record as a quiet line among the threads, by its time and in the order
the threads take; it is not a thread, so it has no sheet, no Reply, is not counted
and stands only in the whole view. It says where and from which item, «Упомянута в
комментарии MAIN-12», the number the item's link, as a number in any text is, which opens that
item on the very comment; under that, who wrote it and when, as a
comment's head says it; and under that the words' first line in the tertiary ink after the rule a
quote has, on one line with the whole of it in its hint. Where and who on one line, a dot between,
made one run too wide for a phone and broke the number at its hyphen. A record whose item is deleted reads
«Упомянута в удалённой задаче», with no link and no words. When the item has more records than
the read brings, one line under the list says how many older ones are not shown. The history's
«Упомянуто в другой задаче» row names the same item, «В комментарии MAIN-12», while the record of
that comment is among those the read brings; a mention in a description, recorded by its item's
id, keeps the bare title.
One form answers every kind of field, here and in «Needs my answer», which adds whose
task it is and the way there. There a request is a block of questions under a head, the
project, the task's number, which is the way to the task, and the title, that stays at the top of
the question's pane while the block scrolls, over the block's own ground to its edges; what else
sticks there, a review's count, stands under it, and focus never
stays under either. On a saved answer, and wherever the head would take more than two fifths of
the pane, let the title scroll past the number so a long title
leaves room to read the question with its answer. In the head, leave 8px between the task number, title and author.
Let long titles wrap. Leave 12px between the head, prompt, fields and actions. The comment
control beside a field label reaches into the gap without pushing the label away from the prompt.

Refresh stands at the end of the row of tabs, before the menu. Its hint names the data it reads,
that of the tab on show: Answer, Accept and Triage share a read, and New reads the unread replies and
the changes of the primary store. In an attached store New explains the restriction and offers no
refresh. A retry in one of the lists of New reads that list alone.

When several blocks wait, the way from question to question stands in the row of tabs, before
Refresh. A section too narrow for the list and the question gives it a row of its own over the
question, with the count at the start and both arrows together at the end.
The count reads «Question N of M», where M counts the blocks still waiting and N is the place of
the one on show, and two steps, to the question before and the one after. A step puts that
question on show and leaves focus on itself, so that pressing it again goes on. The
arrows do the same from any of the three and Home and End go to the first and the last; the count
itself takes focus to where its block is answered, the first field. Over a question that no longer
waits the count says only how many still do, and the steps go on from its place. Under a
finger or on a phone's width each of the three answers across 44px (`reach.css`). A rail of a bar
per question stood in the start inset before, and needed decoding: it counted answered questions
too, and had more bars than the list said were waiting.

An answered question goes under «Answered in the last day», after those waiting, at a later
read than the one its own answer started, and only once it holds no typed or chosen words, no open
change and no focus, and neither the pointer nor focus stands in it, or on its row or after it in
the list, which its leaving would move from under them. That fold also holds what the owner
answered elsewhere within the last day, the newest answer first, each in the tab its question stood
in; choosing one there puts it on show, so a slip can be read and corrected without looking for the
card. An agent's own answers are not among them: they are read
in Agent decisions. The day is read when the fold is opened, and only then does the fold say how
many it holds; before that, a number with a plus counts those answered here. Opening it checks the
answers in view.
Refresh and changes announced by another window check them again. While the check
is pending or has failed, the last confirmed answer stays visible and cannot be
changed. Refresh retries a failed check.

**Decided.** The last tab, without a number since nothing waits there, holds what the owner has
answered at any time, the newest answer first, and a search over it: by words of the question,
the answer, its comments or the task, in any order, each by its first letters. A decision is read
as an answered question is, under the space, the number and the title of its task, which is its
scope and the way to it. The answer in force stands in full, with who gave it and when. Those it
replaced stand behind «Previous answers», each with the moment another took its place, and
open while there are words, since an old answer may be what was found. A question the owner
answered and an agent changed since stays, and names the agent; one only an agent answered is
read in Agent decisions. Narrowing the section narrows the search. A decision is read here and
never applied to another question. What was found stays while the next words are searched, and
«Show more» brings twenty more with focus on the first of them.

In ordinary choice forms selecting an option
changes the draft. Send submits it. Accepting a recommendation is an explicit
choice in one review block or across outstanding choice blocks. It fills
only what the person has not chosen and sends nothing by itself. In «Needs my answer»,
«Review recommendations» appears in the question actions menu only when
several questions wait in the current tab and a recommendation can answer at least one of them.
What an agent proposes to a question answered by buttons is such a recommendation.
Stepping between questions keeps each block's answers, including
unticked options and its own date. The preview of the group action splits the answers by what comes of
them, each part headed by its deed and how many go: «Don't do: 2», «Put off: 2», «Take it on: 22»,
any other change an agent proposes, and last the choices of an option. What is refused and what
waits stand first, since four such rows among twenty-six went unread. A list of choices alone has
no headings. A row of a proposal names the task and the question and says what approving does in
its button's words, with the findings' count and the day. What comes of it stands under the
heading once where it is the same for the whole part, on each row otherwise. A change of
conditions shows the change itself. For a choice the row names the
recipient too. It distinguishes suggestions from choices
already made and lists the selected options' writes, including changes to other
cards. Show text answers, own options and comments with the field or block that
receives them. Omit hidden fields. Count the blocks whose recommendation cannot
answer them, and apart from them the questions to decide on their own. Those are never listed: a
result to accept, a goal to close, an answer that cancels work and so asks first, a proposal whose
day has come, and a question given a day of the person's own. «Don't do» on a group whose findings
all still wait in triage, held by nobody, is listed: the list is its first press and «Send
answers: N» the second. Each row has a box, ticked at first. Unticking one leaves its question
unanswered, moves no row, and holds when the list is opened again. The boxes are one Tab stop, walked by the arrows, Home
and End, with the press that sends one Tab after them, and that press sticks to the panel's lower
edge while the list scrolls.
Only «Send answers: N» sends the ticked answers, N being how many are. A pending image insertion
holds that confirmation and the question's own Send. A question that changes or closes while the
list stands open does not go: its row says so, its box empty and out of use. One asked meanwhile
does not join until the list is opened again, and once no row still stands the list closes and asks
to be opened again. Each block is written by its own question, one write each, so a block refused
does not hold the others back: one that went folds and leaves the list, and one that did not stays
in it with its reason, and in its foot with what was filled in its form. «Send answers: N» then
sends only what is left. A question whose write was not confirmed is read first, or as soon as it
waits no more: the same answer already recorded counts as sent and is not written twice, and a
changed question is not answered. «Don't do» refused with a list of other work to cancel is confirmed in its question
alone. The line over the list says how many went of how many and takes focus. A read of the list that crosses an answer
leaves every block once: one read while its answer is out keeps what was filled, and a read begun
before an answer landed says nothing over it. Every choice is a full-width row
whatever their number: its label, a quiet word on the recommended one, and as much of
its description as leaves the labels scannable, so that the first screen still says what
is asked and what the choices are. A description of one line stands whole under its
label; a longer one shows its first words on one quiet line, and past six described
options even that goes; either opens on the row's own chevron, selects nothing by opening,
and can stand open beside another. Nothing in a row's label can be pressed, because a press
there selects: a reference in it reads as text, and a line holding a link opens on its chevron
like one that runs on, so the link works where it opened. What is chosen is never left folded: it stands whole
under the options and above Send, because only what was shown in full may be sent as the
person's answer, and an agent can put a condition in what a row folds away. It keeps to its
rows' edges: on a question's ground with its words on the radios', and under a list's rows,
which have no ground, with none and its words on the boxes' edge. It stands
there rather than opening in the row so that choosing moves no row: a row closing above the
next press would take that one from under the pointer, and near the top of a card there
is no scroll to take that back. The arrows bring the chosen row into view by no more than
it takes, not to the middle of the view as a browser's own do. The radio is named by its
label alone and described only by a line, or a screen reader would read paragraphs on every
arrow press; a description standing under the options is named as its details and read by
going on to it. Tab reaches each chevron independently of the radio group, including before
a verdict enables the choices. Arrows on a radio still choose. A review's point is the one exception: closed, it names the way chosen under it
by its label in its quiet line, and the way's description shows when the point is opened, where
the rule above holds again, so that a review of a dozen accepted points reads as a list of
decisions rather than a dozen forms.
No row offers an option of the person's own: a field's comment stands for it. With nothing
chosen, its words are sent as the person's own option; with something chosen, as a note on what
was chosen. The line under the editor says which role the words have, and where one answer
of several is chosen offers «Clear the choice» beside it, which keeps the words.
A row «Your own option» that opened a field, and a comment beside it, were two places
to write one thing, and the person had to decide which their words belonged in while what was
chosen decided it anyway. A change of answer opens the comment on whichever of the two the answer
in force holds; an older answer holding both opens it on the own option, then the note after a
blank line, and saved beside a choice that goes as one note. Its field takes 2000 characters, a
note's limit, since its words may become either.
A question of a kind other than a choice of options keeps the same frame, its head, fold, history,
change of answer and unsent words, and puts its kind's content where the fields stand and its
kind's answers where Don't answer and Send do: a row of buttons, each writing at one press what it
says, through the same write as Send. Nobody declines such a question. What the
agent proposes is the row's main button and stands first, named by what it does: «Approve: put
off until February 1», «Approve: don't do (6)». The day goes as the agent's own; once it has
come, by the server's clock, the button is unavailable and the reason stands under the answers. The other answers are
ordinary buttons beside it, so deciding otherwise takes one press too. With «Do» first and the
main one whatever the agent had proposed, a press meant as agreement took on work it had asked to
drop. A question nobody proposes an answer to nowhere says «Approve». Where it is about finished
work, a result to accept or a goal Valkama asks to close, taking the work is its main button: two
equal buttons there made the owner read both to find the way on. Work whose time has come has no
main button, since none of its answers is the expected one. The row holds three buttons, and an answer past them stands in the menu after them («More answers»):
a fourth button went to a line of its own. Where the row wraps, the menu goes with the last
answer, never to a line alone. While the question is longer than the panel, the row keeps to the
panel's lower edge, so the answers are at hand wherever the reader is. What an answer opens over
the row, the choice of a day, the words of a return or the list of what a cancel takes, is read
with the question, so the foot then stands at the question's end: held at the edge of a phone, the
choice of a day covered the findings it was about. What comes of an answer its
button says in its hint, and one that waits for a finding says only why. No line over the buttons
and no «i» before them says it again: «Close the goal» and «Leave it open» already say what they
do, and a sign beside words that explain themselves asks to be read for nothing. A sign stands
only where what it says is not on the screen in any words.
While a day of the person's own is being chosen, the approved day is an ordinary button and Put
off under the fields the main one: with both answers lit, a press meant for the new day went with
the agent's. A question's own words leave out what its card shows in full under them, such as the
conditions an agent changes with its reason.
An answer that cancels work asks first, the approved one too, as Don't answer does. The count on a cancel takes in the work itself with what
its card lists. Asking, the answer's own box
says Back, the box beside it says the answer in the danger's ink, and the line over them names it
with what comes of it: «Confirm “Don't do”: the goal and the ticked findings are cancelled». The
other answers wait meanwhile, since «Approve» alive beside «Go ahead?» read as the way to go
ahead and gave the opposite answer. One from the menu asks in the two boxes before the
menu. Each button and the line hold the room of all they can come to say, so asking moves nothing.
An answer that takes a goal on lets agents take its work at once, and the line over the buttons
says so. Where it stands first, a box at the start of the buttons' line, «Start only on my word»,
accepts the goal and holds its work until the person says to start; marked, the line says that
agents wait, in the room it holds for both. Beside a proposal to put off or not to do, the box
would read as part of that answer, so there the goal's card holds the start once it is taken on.
An answer that takes nothing on never carries it. Where a goal over the work waits
already, every such line says that agents wait, marked or not. Once answered, the question says how it was decided in place of the answer's own
field:
«Approved: put off until February 1», or «You decided otherwise: do (7)» with «The agent proposed:
…» under it, and an answer that changed nothing, its work having changed first, says so there too. «Put off…» opens in
place the choice «Отложить» asks of when work comes back (**Closing work from its card**), with
the card searched among the open cards of the question's own space: «Until a day», «New comments»,
both, whichever comes first, or «Until a card closes». Its fields stand on a line, the card beside
the day and the count where the line holds all three and under them where it does not, and the
«whichever comes first» line stands as that passage says. Beside them the card's field has what the
day and the count leave, so a long card chosen there is cut by that passage's rule, and choosing
it moves nothing. «Put off» stands under the fields,
unavailable with the reason under it until a day still to come, a count from 1 to 999 or a card
is chosen. It stands there whether a reason does or not, and the reason holds the room of every
reason it can come to say, so a value becoming one the server takes moves nothing but what the
«whichever comes first» line takes. Beside the fields once its reason went, the press took their
width, and the card beside the day and the count went under them. What is chosen is part of the
draft. Where the listing names the question's space and project, the head's first line says them
around the task's number, the space before it and the project after. A question its task's
closing withdrew folds on «Question withdrawn: MAIN-12 was closed».
The kind follows the question's purpose: a review shows under what to check two lines of the
task's outcome, its report behind them, then the line of what stands behind its conditions, the
number of changed files the outcome does not name, and the description and the discussions behind
one press, and answers Accept the result or Return to work…. That the changes are no longer the
ones the person marked read, or are not all read, stands last, right over the answers: folded in
the outcome, it was missed by whoever accepted at one press. On its card what is still open stands
there too, only while there is any: «Not closed: 2», then each condition not met, ticked by a
former holder or failed by its check, and each other question without an answer, a line each that
leads to its place on the card; past five, the rest stand behind «More: 7». «Return to work…» opens in place the
field «What to fix», with the notes on lines under it, and the press there returns the work. The
press waits for a word or a note, since a return with neither leaves the agent to guess; the
server refuses such a return too. Every note shown goes with the return, and each can be taken off
before it. While the field is closed, a line over the answers counts the notes and says that only a
return carries them. While the field stands open, the answer that opened it says Back and closes it: with
the answer's own name it was a second button of that name under the first, and sent nothing. An
answer that opens the choice of a day does the same. While something is written in the field, Accept the
result and Back wait and say why, so what to fix is neither sent as praise nor lost. Moving the task
back to open work from the card's state or on the board asks the same «What to fix» in place, and
the server writes that move as the return: the question is answered with it. The notes on lines
stand under that field too and go with the move, whichever of the three ways returns the task. A group of findings shows the goal it proposes
with its conditions, its findings and why, and a goal its description, conditions and how much
open work stands under it, both answering Do, Put off… or Don't do…; an accepted goal or stage an
agent asks to put off answers Don't put off, Another date… or Cancel the goal… beside the approved
day; a task in a goal shows its description, its goal by number and title and the goal's
conditions, and answers Add to the goal, Put off…, Don't add or Cancel the task…, with Move into
the goal and Don't move for a task an agent moves in, which stands where it was until then, and
Move to the state it names and Take out of the goal for one it moves on; a condition shows what is
removed and what each rewritten step was and becomes, with the reason, and answers Approve the
change or Don't change the conditions; a cancel shows what closes, who holds it and what the
sessions at work answered, and answers Cancel, with how many it lists, or Don't cancel; a
confirmation answers Close the goal, or the stage, or Leave open; and a return, whose time has
come, answers Take it on, Put off again… or Don't do…. One word names one act on all of them:
«Approve» is only agreement with what an agent proposes, «Accept the result» only a review's, and
an answer that leaves things as they are says what stays, where «Keep» meant the conditions on one
question and the work on another. What Valkama itself asks says what an agent proposes or asks
for, never that it was done, and names no answers, since the buttons do; its card's form offers
them in the buttons' words. It stands under a head that already names its card by number and
title, so it calls that card «this» and says neither again: repeated, the title filled the lines
a phone shows before «Show all». What is proposed comes first, before the agent's reason and what
the sessions answered, which may run long. A
question of any
other purpose, or without the field its kind answers in, stays a choice of options. What the
question does not carry, as a card's outcome or description, is read from its card when the
question is first on show, so a list of a hundred reads one. Until it is there the usual wait
stands for the content and the answers under it: drawn first, they moved away from the hand as it
arrived. A task's goal is read after that card, by the reference the card
names it by beside its `parent_id` (`parent`), with the exact read of one item, since that read
takes a reference and no id; where the read fails, or the task stands in no goal now, one line in
the goal's place says so, and the question is answered all the same.
A group's findings are rows with a box each, a question's rows, all ticked at first and none with
the recommended word, since the server recommends every one. Ticking only ticks. A finding left
unticked leaves the group and goes back to triage whatever the answer, so every answer sends what
is ticked, and the approved Do or Don't do names how many go, «Approve: do (7)», as every answer
does once any is unticked. The server takes Do and
Put off only with a finding ticked, so with none ticked both wait for one: they are unavailable,
and the reason stands under the answers, in a room held for it while the question waits, as it
stands under an unavailable «Put off», so a tick taken away or given back moves nothing under the
answers. A choice of a day already open keeps its «Put off» unavailable for the same reason, said
under that press alone, while the line under the answers keeps only its room: said in both
places, it read twice on one screen. «Don't do» stays, and drops the whole group.
«Put off…» puts the goal off with the findings ticked, to a day, to new comments, to whichever of
the two comes first, or until a card closes. «Don't do»
asks first, as every answer that cancels does. Where open work stands under the goal that the
question did not ask about, the server refuses it with the list of that work; the list stands
over the answers, what closes with who holds it and what waits on it, the reference it waits on
never split at its hyphen, focus goes to its first
line, which says the answer cancels that work too, and the asking stands again, its buttons
brought back into view. A list taller than the room the panel leaves over the answers, under the
block's head, is held to that room and scrolls inside itself, stopping at its ends, so its first
line and the answers both stay in view and scrolling it moves no answer; the keys scroll it from
that line, and while it scrolls it is a stop of the keyboard. A scroll of the panel the reader
makes still moves the answers and ends the asking. If a long title would hide the warning or
the first affected task's number, the title scrolls behind the block's reference. The reference
row scrolls away only if keeping it would still hide them. A screen too low for the two and the
answers even then, as 320×480 is in Russian, keeps the answers in view and the warning a scroll of
the panel away. Scrolling back reveals the whole head.
Confirmation sends the token of the list just shown. The original question's token covers only
the findings it listed. If the work has changed again, the server sends back the new list for
another reading.
«Needs my answer» holds everything that waits for the owner and everything new, over all spaces,
under one row of tabs, each with its number: Answer, the questions and decisions and the sessions
stopped in their client; Accept, the results in review; Start, the goals that wait for the owner's
word, a tab only while there are any; Triage, the findings due for it; New, the
agents' replies not read yet and the changes in the spaces. A reply is read once its conversation
is opened, from here or anywhere, or once it is marked; one of a conversation whose next turn is
under way is no answer yet, and one older than seven days is no news. It opens on Answer, or on Accept when
nothing waits for an answer and a result does; from then on the tab is the reader's. It is a
section like the others, one tab of the workspace, and nothing on the screen is darkened or held
back while it is open. The rail's row with its count, a notification, the desktop app, a space's
card and Volumes all lead to that one tab. Its address names the narrowing, the tab and the
question on show, never what is typed: Back, Forward, a refresh and a copied address return to the
same question. A choice made by the reader is a step of the history. The section putting the next
question on show, or the first one, replaces the address. A number that is not the whole carries a
plus, a tab whose read failed a question mark, and one not read yet no number. The rail counts
Answer and Accept together, never Start, Triage or New, since nobody waits for those: a goal
under Start was put off by the owner, and is no question left unanswered. The server adds
that number up in one place (`awaiting.py`), so the rail, the section, a space's card and «Waiting
for me» on Volumes say one number of one scope. The number of Triage counts only findings nobody
has looked at yet, fewer than the whole stack holds, so its hint and its description say «New
findings no review has marked yet: 43».

The list of questions and the question on show stand side by side as one block in the middle of the
section, under a head as wide as the two, each scrolling by itself. The list is as wide as a row
needs, on a ground of its own, and the question keeps the width its words read at: in a wide
window the list once kept the far edge and the question ran across all the rest. A row of the list names the space and the task's number, the title and the start of the
question, and says when the question holds a draft or has been answered. The first question that
waits is on show from the start. The question stands
alone: its task's outcome and conditions once stood beside it and were read as part of what was
asked. They are on the card, a press on the number away. A review shows what its asker wrote to
check and, to a reader who marked files as read, that some changed since. A question's words
stand whole, with no fold. In a section under 752px wide, a phone's or a pane's, the list and the question stand in
turn: the list first, since there nobody chooses for the reader, and over a question the way back
«To the list» in the tabs' place. It takes focus to the question's row, or, where the list has
none for it, to the row at the list's Tab stop.

Once an answer is in, the next question that waits comes on show with focus on it. The answered
one stays instead where how it ended is to be read: a changed answer, one that carried nothing out
or lost a part, one whose status was asked for, and the last. A reader
who has gone elsewhere stays there. A question answered in another window stays on show and says so,
with what was typed in it kept; an address of one that no longer waits brings it from its own read.
One that still waits and is on show from outside the narrowing, by its address, stands in the list
and counts in the tab's number and in «Question N of M» alike.
Drafts live as long as those of a card: across another question, tab, section, a closed tab and a
refresh. The section's tab carries the mark of unsent words, and a refresh asks before them. So
unsent words are always somewhere to be read: a question answered elsewhere that holds some stands
among those that wait, not under the fold of the day's answers, and says how it ended; one that is
gone with its task leaves its words over the list, under «The question is gone, but your draft is
still here:», with «Delete draft», the only thing that removes them. While its question cannot be
read, a draft is kept and the question is asked for again at the next read of the list.

Between the workspace's tabs and the first question stands the section's own row of tabs alone.
Everything that changes how the questions are shown is in the one menu at its end: the kind,
«Review recommendations», the space, and with a space chosen only that space's own cards. An entry
stands there only while it has something to choose. A narrowing in force is said on a chip under
the tabs, which removes it; without one there is no such row. The count of what waits is not
repeated over the list: only a screen reader hears it change.
A row of a waiting session stands over the list of questions, the longest wait first; where only
sessions wait, they take the whole section. It names the session
as the panel does, says why it waits, «awaiting an answer» or «awaiting permission», and for
how long, opens the session and links the task it works on. The answer itself is given in the
client, and the row leaves as soon as the live stream says so. A session is of one space: that of
the open task it works on, the one changed last where there are several, else of its folder's
project. When the sessions could not be read, a line says so and the number carries a plus.
Opened from a place narrowed to a space, the section is narrowed to it too, until the chip is
removed or the rail, which speaks of every space, opens it. From Volumes it keeps
the board, project, kind and label filters. Findings cover a space's whole stack even then, and a
line over them says that the filters do not apply. What is new keeps the task filters within the
primary store. For an attached space, say that it is unavailable.
A result is called by its conversation, and so are the session that asked a
question and the tab of a conversation, whatever opened it. Beside the name stand the time and a
check that marks the result seen; from two results on, one press over the list marks them all.
Under it stand two lines of the agent's last message, as words alone: it is quoted, so nothing in
it can be pressed or loaded. The task the turn worked on comes last.
If any source failed, name it and offer another read alongside available
questions and findings. Qualify counts as lower bounds. When none could be
read, report a failed read and an unknown count: before any answer in the panel every page fails
with, which a poll that fails again leaves standing, and over the questions already read in a line
with its retry.
The arrow keys switch tabs. Drafts, the question on show and the selected
kind of question survive a switch. Only Answer and Accept offer answer navigation.
Where Answer holds questions of more than one kind, the menu offers All and each kind it holds
with its count. The list then shows only that kind's questions, the answered ones
put aside among them, and «Question N of M» counts what it shows. When the kind shown empties, as
its last question is answered elsewhere, the list falls back to All.
There is one view, the list with the question beside it: a second one, a question at a time without
the list, did the same once the section showed both, and every change had to hold in the two. With
fewer than two waiting, show no steps and no bulk action. Keep the outcome readable and dismissible
beside any remaining question.
Triage counts cards due for review. It shows a reminder for each space whose
stack has grown past the owner's thresholds. «Main · ждут разбора 120, старшая — 3 дн. 4 ч»
gives the count of unmarked cards and the age of the oldest. For one card it gives
the wait directly, «Alpha · 1 карточка ждёт разбора 2 ч 5 мин». Time runs from entry
into the stack, using the local clock because the server sends no clock. The line takes no answer, contributes
nothing to the question count and receives no focus after an answer. A space
whose triage reminder is off has no line, since the server leaves it out. The whole line is one
link with a chevron at its end: it opens that space's board filtered by «Awaiting triage», the
cards the line counts. A button at its end was a second way to say so and took a row of its own
on a phone. The space is the line's own, in the store the read found it in, whatever scope the section was opened over, «All spaces» included.

Start lists the goals and stages that wait for the owner's word, the longest wait first. Each row
names the card and opens it, says whether it is a goal or a stage, how many open tasks stand
under it at any depth and since what day it waits: «Цель · открытых задач: 12 · ждёт с 23
декабря». One under another that waits too names that one, since starting it alone lets agents
take nothing. «Начать» («Start») at the row's end, on a phone too, is one press and one write,
the same as beside the state on the goal's own card. «Начать все: 20» («Start all: 20»), there
from two rows on, asks once more in place, with how many start and how many open tasks agents may
then take, those under two that wait counted once. What was asked about is what starts: a goal
held since does not join. Each goal is written by itself. One that started leaves; one that did
not stays with its reason under it and can be sent again. While several are being started the
line over the rows says so, «Начинаем: 19…»; after, it says how many started of how many, and
which one after a single press. Focus goes to the row that takes the started one's place, the row
itself and not its «Start», since a key held down or pressed twice started the next goal too; after
the last and after all it goes to that line. A row taken away by a read, started in another window,
leaves the keyboard at its place. Rows move under a resting pointer, by a start as by a read, so a
press on another row than the pointer last moved over starts nothing. The tab goes once nothing waits, but not from under a reader: when the
last goal starts while they are in it, it stays with that line until they leave it, and an
address of it opens on Answer when nothing waits. The rows follow the section's narrowing as the
questions do, so a filter of kinds or labels, which keeps tasks alone, leaves none. An attached
store's rows have no «Start»: it is only read.

New opens with one line of what changed in the spaces since the reader last marked it read,
how many questions, answers and commits, so the digest of every space is two presses away; opened,
the line lists each change with the way to its card. Before the first mark it starts a day back.
Only the press moves the mark, and it is kept for each scope apart. Under it stand the turns not
opened yet. An empty list of questions says nothing about the other tabs.
While the section is on show, a timer, focus or a return to the page can refresh
the results. Concurrent background triggers share the pending read. A failed
refresh keeps the previous results and offers the reason
and retry in the panel; the tab keeps what the other list found, with a plus. Only a successful session opening starts saving a
receipt for that turn. A failed save can be retried without opening it again.

A review's point is one row: a chevron and the point's label, which are one press that opens the
point, the three words of the verdict at the row's end and the comment's glyph after them; under
the label, from its edge to the row's end, one quiet line of what the point comes to. Accepted
with a way, the line names the way and what is chosen there, with «recommended» where that is the
agent's choice, or how many steps of how many are ticked; a way still to choose is said there in
the warning's ink. Undecided, or decided otherwise than the agent recommends, it says what the
agent recommends, with its why on a press, and while undecided the start of the description after
it; otherwise it is the start of the description. A written comment adds a line of its first
words. The verdict shares the label's line where the point's own width is 30rem or more, as in a
card's drawer, and otherwise takes a line of its own across the row between the label and the
quiet line, so that opening the point moves it no more than the label. Opening moves nothing
already read: the description starts where the quiet line stood, and what the agent recommends
and why follow it in words. Under them hang the fields the verdict opens and the comment's field,
set in behind the thread's rule (`--color-rule-strong`) that runs from under the point to the end
of the last of them; the points of a list stand apart by a divider. A field hangs there before
the verdict holds its option, read only: a dot stands where each radio or tick will, in its box,
and its label says it is chosen after «Accept», in a box as tall as the plain label, so that
Accept turns the dots into controls and moves nothing. Accept fills the way with the agent's
choice as it always did, which a closed point shows in its line. A send refused at a field that
hangs from a point opens the point and takes focus to the field.
In a choice form an untouched answer cannot be submitted by an accidental
press. Direct answers and irreversible actions follow their own rules above.
Controls can rise under a pointer at rest, as when an agent answers the question
above or asks a new one, and no watch on the pointer catches every way that happens, so the
form is built for it. Don't answer alone could write at one press and cannot be taken back,
so it takes two steps. The first writes nothing. Back takes the place of Don't answer and
Don't answer takes the place of Send in the danger color, each button
holding room for its other word, so that nothing moves and pressing again without moving only
goes back. Focus stands on the way back, and with focus inside the question Escape answers the
same without closing the card or the list. Choosing or writing anything takes the step back too,
so that Send is Send again by the time it is pressed. The step lasts only while attention is on
its question: a press or focus landing outside it ends it, so a page holds one step at most, and
so does its buttons moving for any reason, a question folding above or a scroll, since what the
person pressed no longer stands where they left it. Buttons held at the panel's edge stand where
they were through a scroll, and the step with them. What moved them before the step began is the
screen's, not the person's: the list a refused answer brings stands over its buttons as the
asking stands again, and on a phone it pushed them past the fold, so the scroll to them ended the
step meant to confirm it. The step therefore brings its buttons into view, by no more than it
takes, before it takes their place, and a scroll the person makes after that ends it as any
other. The two labels are enough to confirm a refusal. Leave no line for a warning.
When a decision cancels related work, keep its explanation in the space shared with
Check status. It stands beside the answers where it fits, above them on a phone.
During a write, keep the buttons in place and disabled. Center one spinner over
their group, with the waiting message available to assistive technology. Show a still
indicator when reduced motion is requested. Keep a failed check and its retry visible.
The way to the task is the number in the head of
the block, not a button here. In the row under a list an agent put under its comment, the
comment's press stands on the buttons' line
where it fits beside the two answers, and only in a row narrower than the press, the gap and the
wider language's two answers, 286.4px, as a card's at 320 and 340px, first on the place's line,
which takes the rest of that line, what it holds wrapping inside it. Kept on the buttons' line in
such a row it took a line alone between the place and the buttons. Kept beside the controls as a
room of its own, the asking sent the two answers to the
next line where everything else fitted. What stands before the answers keeps the row's start
at every width. A row nothing can be declined from, the one under a list an agent put under its
comment, is the same row and keeps no place for an asking it never shows: each of its lines holds
a control, and its way on holds room for no word but its own. The comment's press at the start of
that row keeps its drawn box and, under a finger or on a phone's width, reaches 44px past it
(`reach.css`), so its ground, its ring and a forced palette's frame stay on the sheet it stands on;
on the line of a field's label and in an entry's head it grows its box instead, since rows stand
right under it.
Send with nothing chosen or written writes nothing on any question, required
fields or not, and says at the first field what it wants; a question always has a field.
A list under a comment is not held to that: its marks go with one send, and a send with
nothing ticked goes too, which tells the agent the list is not decided.
A press following another can still do harm where something is held: folding lifts the next
question, and its options or a Send over its choice can arrive under the second press of a
double click. So a press at the point of the one before, with no move between, on anything
but what that one landed on, reaches nothing inside a question or in the thread around it,
however long after it comes. Neither the time nor the browser's click count can tell: a slow
write lets the newcomer arrive a second later, and that press counts as a first. It holds until
the pointer has moved more than 3 px or the wheel has turned, however often the press is
repeated, because pressing on while a write hangs must not get through in the end. The keyboard
is never held back, a press repeated on the same control works as it always did, and the layout
does not stay empty to prevent it. A second press on a tile while the task opens leaves the
card and its reading keys available, including while its content is loading.
A field that must be answered carries a star after its name, whose hint and accessible name say
so. A comment is one quiet press away. The press is a glyph with no line of its own: for a field
with options, at the end of the line naming it, its field opening under the options, «Comment or
an answer of your own» while nothing is chosen and «Comment» after, heard with the field's name; for the whole block of questions, at the end of the first line of the
block's head, its field opening at the block's end above the buttons, «Comment on the block of
questions», heard with the block's title, which explains the answer and stands in for none. Among
the buttons it read as one more of them and said nothing of which block it was on. A block of one
question with options offers only the field's comment, since for the person both would say the
same; a block of several, or of one question answered in words, keeps the block's, and one an
older answer wrote stays to be read and changed. Once written the glyph is filled and says so in
its words, and the comment closes only empty. Opening
anything moves nothing already read: an option's description goes on from where its excerpt
stood, and each pane of «Needs my answer» keeps its scrollbar's room, so
that what opens in it only grows downward. Declining is as quiet. A
selection or a comment held is a draft the guard asks about. A send that fails keeps all of it with the reason in
the foot, and does not look sent; while a write is out, the buttons read as busy and keep
focus. Answered, the question folds to its prompt with the reply under it, its author and its
time. Each field shows the chosen rows with a check and the word «selected» for screen readers;
the check stands at the end of the answer's first line, however long the answer is. A separate button reveals the other options for reading. A forced palette
keeps the mark and an outline. A group keeps its original title with the saved answer, the
decision above the findings it covers and the remaining findings behind a separate button.
An own option stands as a chosen row with its words, a
comment as a quote under its field and the one on the question last. They are a list, not disabled
radios, which a screen reader cannot walk; only the first line of the reply is a live region, or
every option would be read out when an answer arrives. Declined or closed, the question folds to
its prompt and a quiet line. It says "you" only when the server says the call that closed it came
through this interface, because a name is only what the caller signed. An option's label stays
the text it was in the form, while words written in a field or a note are markdown.
An answer can be changed while its task is open, from an icon on the question's first line, which
keeps its room while the form stands so the time beside it does not move. The same form opens on
the answer in force. Its current version, decision and notes stay above the draft.
Save stays off until the form says something else. Cancel closes at once if nothing changed and otherwise asks first, with
focus on going on, and Escape from inside is that same Cancel. The change is written against the
revision the form opened on. If another window changes that answer, keep the draft,
show the conflict and hold Save until «Check status» reads the latest decision.
Only a separate Save can replace it. The line of the reply then says it was changed and
when, and «Previous answers» opens what it replaced, newest first, as plain words with who said
them. A closed task says to return it to work instead of offering the icon. An answer Valkama
carried out, such as an accepted review, never changes, so nothing is said of a way to. An
answer arriving from elsewhere folds it the same way. Keep any local words missing
from the answer in view, marked as unsent. Show a person's confirmed choice once.
If an agent picked the same option, the person's choice remains unsent.
While checking a change announced by another window or reopening a cached
queue, hold submission until the latest answer is available. A pending write stays
with its question across views, leaving the other questions available. Restore the
spinner on the same question when the list opens again. A slow check shows the same sign.
A failed check explains how to
retry, including under a list of marks in a comment.
While a question waits, the card's
facts carry a mark that brings it into view under the tabs from any section.
A question notification opens the question it names, even when a newer one waits
on the same card. It closes what stands over the card, a dialog or a menu, and where the read of
the questions fails it asks again after one, three and six seconds before it gives up. The discussion offers the same decisions as the queue. If the work
that would close has changed, show that list and ask for confirmation again.
The form sends the current list token without asking the person to enter it.
A card's agents have a tab of their own, right after «Overview», which names and counts
them across the item and its subtasks («Agents 44») and which the card offers only while it has some; a card that stops
offering it steps to Overview on the read that says so, a card opened from it opens on
Overview as any other does, and Back returns to it if it is still offered. On the first
screen a parent's dozens of rows stood between the next step and the description. The Agents tab keeps transcripts and roles separate from costs. Show additional
agents on subtasks together under their own disclosure. In Analytics distinguish
whole sessions, agent shares on the item alone and shares including subtasks.
In Agents, a recorded main run identifies the session link. Subagents
follow under their parent session. Analytics lists runs with measured
work first, by time spent, then the remaining agents newest first.
A row is one record held together by air: what the agent was
started for (or, for an agent named before that was recorded, its type or its short
id), the step it holds, its times, then its type, id and how it is known to be here.
It says what the record shows and never that an agent is working, because a session
row does not prove a process is alive: the last sign of activity, «ended» only with
a recorded end, and «no sign of it since» for an agent that gave none since its
start, instead of a span of no length. It offers no estimate of what remains, which
Valkama does not know. An agent started while its coordinator held several items
stands on each of them and its row says how many; the interface does not pick one.
An open card reads
the list again on the stream's own `agents` event, which leaves the board and the
graph as they are. A wrapped line of facts starts without a dot, because the dot
stands in the room each fact's margin takes from the line, which the line clips.
**A session.** A conversation is drawn one way wherever one is named (`SessionLink`): in a card's
people, steps and agents, over a comment and a question, in the reports and in the results. It is
its name, which opens the conversation in Valkama, and before it, where somebody is at work, the
sign of what it does. The name is the title its client gave it; with none, its folder and when it
began, «orchard · 23 дек., 18:40»; a subagent goes by what it was started for wherever a record
names it, a comment's author, a holder and a line of the history alike, and by «Субагент» and its
conversation's name with no such words: signed in each by a word of its own, one agent read as
three. The names of all a
screen shows come in one read of the server. Until it answers, the words the record was signed with
hold the name's place and are kept from sight, and after half a second the wait's outline is drawn
over them (`AwaitedName`); a failed read leaves those words. Everything else is on the card a resting pointer or the keyboard's focus brings up:
the state and the last signal, the client, the folder and the start, the id with its copy button,
and the way to open it in its own client. An id told nobody which conversation it was, and eleven
places printed its start beside signs of their own, so it stands on the card alone, in the head of
the conversation itself and in the panel a session is looked up in; `check:ui-system` refuses
another place that is not registered with its reason (`session-ids.mjs`).
On the timeline of the reports a track's name opens its conversation as well, and Tab stops there
only in the row that is walked to. A chart and a filter of the reports draw the same name as words. There two sessions
of one name take the tail of the id before it, and a session the server has no record of goes by
its client and the start of its id, since nothing else tells it from its neighbour.
Explain any setting overriding the opening destination. A place with no glyph stays a word.
After the words of a turn that runs, the session's card says when it last wrote to its
journal and with which tool, «последний сигнал 2 мин назад · Bash», in the same quiet ink.
For an item a subagent holds the
time is that subagent's, with no words for its parent's turn. The time moves once a minute
and the journal is asked again every ten seconds while the holder is in sight. A silence too
long for work, fifteen minutes for a session and two hours for a subagent, is said
before the time, «нет признаков работы · последний сигнал 20 мин назад ·
Bash», and with no other mark. A session that waits for an answer or finished its turn
shows no signal: its own words already say what it does.
A name too long for the line ends in an ellipsis at twelve characters or takes a line of
its own, and an action's own words are never cut. What the button says is the server's
plan, read before any press and run by none, once for all the buttons of one session,
since only the plan knows what a row older than the place record comes to, what is
installed here and whether the client still keeps the session; the card's own read paints
first, so nothing waits and a failed read leaves that standing. A session nothing can open
is no button: the card says why in a sentence of the quiet ink, and a conversation's head, with
room for two words of it, keeps the sentence a press of a small mark away so that
neither a finger nor the keyboard is left without it. One press opens. In a browser a plan
of two steps, and on either surface one that must explain itself first, opens a panel: focus
stands on the first action, the next is offered once the one before it has run and takes
focus then, and Escape goes back to the button, or to the name whose card held it, since the card
has closed by then. The panel goes with what it was opened from: Back to another page leaves none
standing over it. A button keeps focus while it works, marked
busy and taking no second press. What came of a press is said in the shell's notice, which
names what it is about as the button does. What was done goes after five seconds of being
seen: the time stands while the pointer or the focus is on it and while another window is in
front, as it is the moment a session opens. A refusal stays until it is put away.
A session in a terminal that has said
nothing for more than a day, and whose process nobody saw alive, may have crashed with its
row still registered. Show when it was last observed. Leave current activity
unknown. Warn about two processes on one transcript and offer to resume apart from
the actions, with no focus and on no press but its own. The graph reads any session silent
for more than a day the same way: its items draw the dashed ring, stand still and say
«молчит с <date>», the day of its last sign of life, and no frame counts them as worked on. The graph does
not call the session ended; it only stops moving its work.

Keep links to
work, sessions and evidence together. Native session opening stays
inside work-item context. Memory is a typed reference there. A card starts no
agent: it prepares the text to hand over and opens the session. Keep the count on Agents local to the
card. Show the other sessions counted by the whole tree in their own group.

Open a conversation at the newest entries. When it ends with the answer that
finished a turn and that answer starts above the view, open at the answer's
first line, and Go to latest leads to its end. A turn still going and an answer
that fits open at the end. A page of a conversation can be a few lines of folded calls, so it is
shown once its log fills the room, or after 1.2 seconds with what there is: page after page
arriving over the first one pushed the text down in front of the reader. Keep following the end through layout changes until
the reader scrolls away. Offer Go to latest even on a finished transcript. A
refresh returns to the place read, the end included.

A conversation's agents stand in a pane beside it, opened by a button of its head that holds
their number and turns while one of them works. Those at work come first, each with its last
call, then the finished ones, the latest first, and each row has its age. A press on one, there
or on its line in the journal, opens its conversation in the same pane; the arrow goes back to
the agent that launched it or to the list, onto the row it was opened from. The pane takes about
a third of the width from 1040px of room and covers the conversation below that. Agents the
client runs for itself, a suggested reply or a title, are not listed: more than half of what the
store knows is such, and none of it was launched by the conversation. An agent's report, which
its client records as a call, is shown as the answer it is.
Show the last tool and its description for visible direct children of an active session when
previews are enabled. Once either session ends, keep only what the row already showed.
Clear those details when previews are disabled. Keep arguments and results behind a deliberate
action.
Code has colours of its own wherever it stands (`CodeText`): a block in a text whose fence names its
language, a command, a patch and JSON a tool gave back. A name of a field or an option has one, a
string another, and a keyword, a number and an operator the third; a comment is quiet, and an added
or a removed line has the colour it has in a commit. A language it does not know stands in one
colour. JSON written in one line is laid out a member to a line, and copied as it was given. A
command's result has a separate status.

Opening an item, document or commit from the conversation opens a tab of the workspace, and the
conversation stays mounted in its own at the place it was read to.

A tab is as wide as its label. A strip short of room narrows a long label's tab first, to 14rem
at the least, and it ends in an ellipsis with the whole words in its hint. Held at 14rem from
the start, «Analytics · AW» stood beside 90px of nothing.
The board tab identifies its space in both single and split views. Keep one space
and project button beside the filter. Its dialog offers the usual selectors, actions
on the selected space and a separate way to create a space. A page without board tools keeps
that button in its own bar.

### Analytics

Analytics is a monitor of what agent work spent, and it fills the window: a bar over a rail
and a panel. Nothing in it moves under the pointer or when an answer arrives; a hint lies over
the page and shifts nothing, and a part that has nothing to say yet keeps the room it will need.

Usage figures follow the scope selected at the start of the bar. In a space they include
work on items the board holds, its own and items of other spaces that name its projects,
and the work on no item whose session stands in one of its projects; a project chosen there
narrows it as it narrows the board, and «All spaces» reads every space of the store this
service writes, the one store usage is counted in. The quota belongs to each
account and follows no space or project filter.

Analytics and Agent decisions check the store and space together before either report
reads data. With attached stores, the global choice reads «Spaces in the main store».
Choosing an attached space or following a link to it explains this limit and asks for a
space in the main store. A matching key there never substitutes for the space in the link.

In the environment report pair the recorded client with its environment, including in
the legend, table, time series, selection and drill-down. Two clients using the same
environment remain separate. A missing client stays unknown. The environment alone
cannot identify a product. Legacy environment filters still cover all matching clients.

The skill watch distinguishes a listing, a load and requests observed during use.
Their costs can overlap. Pins are a reading aid. The project skill profile describes
current local settings and labels uncertain availability. Its preview leaves the client
configuration unchanged. Changing the report period affects observations alone.

Show the scope of each section beside its results when it differs from the
page selection. Timeline uses the period, space, project and what the reader chose,
including for sessions. Spending filters narrow Waits and leave Timeline unchanged.

Timeline and Waits choose whose time they show by name (`TimelineScopeSelect`): «Conversation» or
«Tasks and goals», and Waits «All work» too, then the names in a field that finds them, the
values that worked in the period, most time first. A choice is taken as it is made, with no button
to press after it. Timeline opens on the conversation that worked most, so the section never
stands empty over a form. A goal chosen reads everything under it. The two sections once asked for
the kind of an id and then the id itself, a thing no reader knows, and drew nothing until both
were typed. The address holds up to 100 distinct references of up to 64 characters each and is
held to the module's byte limit, which the choice shares with the period and the filters: one that
does not fit is not taken, and the field says so. Keep the 240-character limit for individual
address values outside this list.

A section that reads an answer of its own, the timeline, the waits, the pauses and MCP
activity, reads it before the figures of the rail and the bar (`useReadTurns`): the server
computes one report at a time, and what the reader opened the page for came last, after some
fifteen reads beside it. The rest goes once that answer is drawn or refused, and within four
seconds whatever happens, so a slow answer does not keep the rail empty.

On a narrow screen, «Show results» makes room for a custom period's report by
hiding the controls. Keep the date range visible, move focus into the report and
let «Show controls» restore the same dates. Pause the live usage and quota timers
while a workspace tab or the document is hidden. Catch up once on return if a
read was due.

Anonymous MCP reads belong only to the unfiltered global view.
The Timeline draws recorded state and call tracks for sessions, work items and
goals. Subagents keep their own tracks. The work-item strip shows workflow states
and time held without activity by the holder. A short coverage summary says when
some runs have no stored timeline. The session id has a separate copy action.
The Waits section opens on the waits by task and session, what waited for a person first: a row
names its task, a link to its card, over its session, a link to its conversation, and says apart how long the session stood
until a person answered it, until a person wrote after its turn, and on anything else. The order
is by whole minutes of the first, then by the second, then by all of it, and the heading over the
rows names it: «Which sessions waited longest for your answer». One sentence over the rows adds
them up, «Together the sessions waited for you 2 d 12 h: 9 h on questions, 2 d 2 h after their
turns», since how long the work stood waiting for the reader is what they came to ask, and the
rows alone left it to be added by hand. «Longest wait for you» is the longest
of a row's two waits for a person: how long it was, a link to its exact moment on the Timeline
within the current Analytics view, and under it, each on its line, what it was for, a question, a
permission or the end of a turn, and from when to when it stood, «12 Nov, 14:05–14:28». Beside the
span its beginning alone read as the moment of the answer. A row that waited for no person has a dash there.
On a phone each row stands as a block, the task and its session over the times it has, each behind
its column's words, and the longest wait on a line of its own: scrolled sideways, that column was
the last to be reached. It once put any answer before every message, and a row that waited 14 min
for a message said its longest wait was 1 min. A span under a minute has two figures, «1.3 s»: a
choice between that and whole seconds stood in the head and changed no answer. A wait already on
when the period began says «began before the period» and when it ended in the place of its moments, the first
of which was the period's own edge and read as one. Under a second is no wait and reads as a dash. Beside the report's rail on a
laptop the headings of two words take two lines and the count of waits gives its column up, which
the other groupings say. The states are named by nouns and by the reader they waited for, «Wait for
your answer to a question», since the report holds only waits that ended and its table speaks of
the same waits as «Waited for you». A line under the table says how many runs were measured only
where not every one was. The table opens on twenty rows and «Show all N» opens the rest. A
notice that comes while the only open call is a question to the person is that question, not a
permission. The other groupings, by state, tool, command, program and hook, keep holding time and
running time in columns of their own. The «ⓘ» says that a wait is in the report once it has ended:
what waits now stands in the queue. Ranked by state alone, the section said how long work waited
and never which.

Each column has one scroll: the rail scrolls, the panel scrolls, and inside the panel only a
dimension's table scrolls up and down, in its own frame about the window's height. Only a row
of periods or a table wider than its column scrolls sideways, in a frame of its own.
Constraining the section to the window once gave the panel, charts and table each a vertical
scroll. In one 44-row list, the table frame reached into the eighth row. Only six rows were
fully visible between the sticky heading and total. Giving the table its full height let its
heading move with the panel and shake behind the rows.

Analytics, Agent decisions and Volumes share a short-pane layout. A pane can
run out of room when filters wrap or when the workspace splits vertically.
If the space below the filters cannot hold the headings, a readable row and
the totals, scroll from the filters through the results in one
column. Sorting and totals then travel with the rows. Wide tables still
scroll sideways. Keep the focused item in view as the pane changes height
and leave the neighbouring pane in place.

The bar, the rail and the panel share the page's outer grid. The edge of the rail's entry
boxes and the bar's first control share one left line. Entry names sit
inside their boxes. Within the bar, the filters follow the period controls when they share a
row. The bar and the panel end on one right edge. Each part
kept an inset of its own, which put four left edges within 20px — the chosen entry's box, the
heading, the entry's words and the bar's period switch — and the one entry drawn as a box
stood out past the bar over it. The rail is as wide as its entries need, within a range rather
than at a constant, and keeps its scrollbar's room whether it scrolls or not: at a constant
240px an entry's words had 182px, and «Способ запуска» was cut to «Способ запу…». The panel
keeps its scrollbar's room too, out of its end inset, so what it holds ends on the bar's edge
whether it scrolls or not; with the room taken only while it scrolled, a section ended 10px
short of the bar.

The bar is the only one over the page, in Analytics, Agent decisions and Volumes alike. It
holds the space and optional project, the period, filters, data freshness and the
refresh icon. The space stood in a bar of its own over this one, under the section's name said a
third time, and the figures started 60px lower. Its button says the scope, «MAIN · Alpha», cut
at 18rem with the whole in its hint; a bar up to 70rem wide says one name alone, what the page is
narrowed to: the project, «Alpha», or the space's key, «MAIN», or «All» at the top. The key alone
over the figures of one project left only the tab to say so. Only the bar's width decides that, not the fitting of the line, so the periods stand
where they stood when one of them is chosen. In a bar up to 44rem wide the button has the row
over the periods to itself and says the scope whole again. The bar keeps the button's room before it comes, and neither choosing a
space nor a refresh moves the page under the bar. Each section
retains its scope for screen readers. Section help explains provisional figures for
running sessions. Quotas belong to the account regardless of the project filter.

A period is «Now», «Today», this week, the past four weeks or a span of the reader's
own: days chosen in the bar, or the moments a frame on a time axis bounds (Charts). The
reader's own is said on its segment in place of «Custom», «9–11 Nov» or «Nov 11, 10:00 – 13:00»,
cut past 14rem with the whole in its hint. A press on it, chosen or not, opens its first and last
day in a panel under the segment, over the page, so choosing one's own days moves nothing: the
segment's chevron says so, and a reader hears it in its description. The arrows, which choose as
they walk, open nothing; Enter or Space then does. The days begin as those of the period shown
before. What is typed reaches the page once it is two whole days in their order: until then the
page keeps its period and the panel says what is wrong, where a half-typed day used to empty the
figures. The panel stands in the page after the periods, so Tab goes through its fields and on to
the filters; Escape and Enter close it and give focus back, a press elsewhere only closes it. On a
phone the period's list opens the same panel as «Custom» is chosen, and its last row, «Change the
days…», opens it again. «Now» is
the last hour by the minute and «Today» the day so far by the hour, against the same hours of
yesterday; both read again every 30 seconds while the tab is visible, a hidden tab asks
nothing, and a refresh shows its answer whole or not at all, so the scroll, the section, the
sort and the place under the pointer stay. Freshness is one element of constant width: a live
mark and the newest record's age in tabular figures, «● 15 s ago», with the whole sentence in
its hint — the record's time and, for a live period, how often it reads again. The mark says a
live period only while its reads stand: after a read that failed it is not drawn, its room kept,
since a green mark with no age beside a panel saying the read failed claimed a liveness the page
did not have. Said twice, as
«every 30 s» and «Last record 14:17 · 15 s ago», it held 21em of the bar, and the air after
the first part still changed as the record aged. A line short of room gives up first, in a
period that is not live, the live mark's room, kept wherever the line fits with it; then the
filter's long placeholder, then the air between its parts, then the word around the age, «● 15 s», in the room of
the widest span, then a failed refresh's retry's own word, the failure's words then being the
retry, and then the end of the name of the reader's own period, whole in its hint, and never a
failure's words. The last thing a line gives up is itself: one that still runs past its end
becomes the two rows below, with its words back, and a bar with room for one line keeps one line.
The line is fitted as if a refresh had failed, so a failure said takes only room the filter's
field has past its words: the field's end comes back, and the failure moves neither the bar's
height nor the place of any other control. Fitted for the bar as it stood, a failure moved
«Add filter» 260px and the age as far, gave up the failure's own words at 1440px, and
turned a line of 1280px into two rows that moved the panel. The two days stood on the line
themselves: in Russian it then needed a 1420px window, a narrower one took two rows as such a span
was chosen, and a phone a row more, so the page moved down under the press.
Below a bar 58rem wide, a window under about 1230px beside the expanded navigation, the bar is
two rows of one height whatever period is chosen: the periods and the filters, then the
freshness with the refresh at the second row's end. At 44rem and under the space has no room
beside the periods, and the two rows are the space with the line's end and, under them, the periods
with the filters: with a row for each, a window 340px high gave half of itself to the bar. On a phone the space and the period are two
lists side by side on the first row, one trigger drawn as the other: the same height, inset, chevron
and gap. The second row holds the filter, a failure, the freshness and the refresh; with a filter
set, the chips' row stands right under it. Five periods as segments
took two or three lines of a phone, the space a line of its own over them, and the bar held 170 to
208px of a window's height before the first figure; as lists it holds 112px and says as much, since
one period is chosen at a time and the others are read once.
The period bar of Agent decisions and Volumes is the same bar. On the narrowest phone, a
bar under 19rem, a failed refresh stands in the freshness's place, since the row has no room for
both beside the filter: what failed matters more than how old the figures are, and its retry
brings the age back. A refresh
that fails keeps what is shown and says so in words before the age at every width, «Could not
refresh» with a retry: given up on a short line, its words had left a red disc with no hint. A
refresh whose period before could not be read, where what is shown has it, fails so too: shown,
it took every change and the table's columns of the period before away, and the words that said
so came in over the figures. So does a refresh whose accounts or overview steps of the period
before could not be read, and a new view whose accounts or steps could not be read shows its
answer without their marks and says the same words here: said in a note under the chart, the
failure moved what stands under it, and room held for the note stood empty under every chart at
rest. The retry is reached at every width too: where the line has no room for «· Retry», the words themselves
are the retry, named «Could not refresh · Retry» with «Retry» as their hint, and take no room the
words did not. Dropped there, a phone and a span of days in Russian offered no retry of its own,
only the refresh beside it. The failure's disc keeps its 8px whatever lines its words take:
beside the words on two lines of a phone it was squeezed to an oval 4 to 8px wide. The words
that are the retry keep the narrow gap at their ends, so the whole disc still leaves them two
lines in the phone's row. The retry's
focus ring is drawn inside the retry, as a period's is in its track: round it, the ring
touched the disc at every width and stood 1.6px past the row of the words on two lines.
Reading another space, period or filter dims what is shown until its
answer comes, after a moment so that a quick answer does not flicker;
a refresh of the same view dims nothing. Records reach the store in batches, so the age is in
seconds and the minutes after the newest record are hatched, as every figure not final yet is,
and say «no data yet» in their hint rather than being drawn as a drop.

The bar's filter is the shared facet filter (Shared component grammar), the one the Work views
filter through, and placed as the Work bar places it. Its field, «Add a filter», stands on the
bar's line after the period and takes the room the line leaves, as the Work filter takes what its
row leaves; the chips it set stand in a row of their own under the line, with «Clear filters» at
their end, as the Work bar ends the line under its row with the way out of its filter. Its facets
are the page's dimensions in the rail's order, the project left out inside a project, and a
dimension's values are its «none» as the read admits it — «No task» for work on no item, «The
session itself» for a session's own run, «Unknown» for a value nobody can place, and none for a
role, which every stretch has — then the values that spent anything in the period, each named as
the page names it, and among the tasks each goal and stage over them that spent nothing of its
own, in its place by the time of the work under it: offered by its own row alone, such a goal
could be chosen from nowhere, though its filter shows its subtasks; a value a link names that
the period did not spend still stands, chosen, under its id. A dimension's values are read when it is stepped into and again for a new period,
and a filter set has its dimension's read to name its chip; the page used to read all ten at
once to open its list. Several values of one dimension admit any of them, and the dimensions'
filters all apply. «Add to filter» in a value's panel adds to the same filter, and an old link
reads as it did. A goal or a stage admits the work on everything under it now, cancelled items
too, by the one tree its card and the hint of its spend in Volumes add up, so the three give one sum over
one period; a stretch of work is on one item, so a session that worked on two of them counts to
each what it spent there. The menu says «With subtasks, including cancelled» under such a value,
in the word Volumes and the card say, and its chip says it in place of the dimension, «Goal MAIN-1
with subtasks, including cancelled: Launch» («Цель MAIN-1 с подзадачами, с отменёнными:
Launch»), named by the page's answer where the goal spent nothing itself in the period; with no
room whole it drops the word «Goal» and the end of its title first. A row of the breakdown and the side panel
opened from it stay the item's own work, and the panel gives the tree's figures of all time
under a heading of their own. A chip says its dimension and its value, «Model: model-a»; every chip set is
shown, and more than one row holds wrap onto the next. Until the first read of its dimension
names a task, a project or a session, its chip says its dimension and «…» in the room of the
widest chip, never the value's id, which said «Task: 00000000-0…»; any other value is named
from its id alone, «Role: Main agent». Read again for another period, a chip keeps the name
it had, where it said the id until the answer and put «Clear filters» on a line of its own.
Above 50rem of room, a single resolved chip may use up to three quarters of the bar.
The pending placeholder and multiple chips keep their compact width. On a phone a chip
that stands alone yields its room to «Clear filters» rather than wrap: the
two keep one line whatever name comes, a name the line has no room for is cut at its end with
its hint saying it whole, as every one-line label is (Shared component grammar), and a name
that fits has no hint; the widest chip's room, held until the first answer, is held only as far
as the line leaves it. Wrapped beside that room, «Clear filters» stood on a line of its own
until a short name came and brought it back, and the bar shrank by 32px on the page's first
answer at 380 to 401px in Russian and 340 to 370px in English; a narrower room only moved that
jump to 320 to 370px. That one height costs a name its dimension's words in Russian, at 320 to
370px for «Задача: MAIN-1 One» and to 384px for «Исполнитель: Review»: a name with no room whole
shows its value's start without them, «MAIN-1 One», the dimension staying in its hint and in the
name assistive technology reads, and at 320px the task's value keeps 68px of the 74px it needs.
At 320px «Задача:», «Проект:» and «Исполнитель:» had taken all of the chip's room and the value
showed as its ellipsis alone. The whole name's width against the chip's room decides, never what
is cut at the moment, so the words stand or go the same before and after another period's
answer; the chip before the first answer keeps its dimension and «…». «Clear filters» stands
against the bar's end, so the name coming moves it not at all: after the chip, it moved by up to
63px at 430px. Two chips or more keep their words and wrap, and their row may still change its
height as their names come.
The field is never narrower than its words need, 176px, or on a short bar and on a phone its
short «Filter», 62px with less air at
its ends: the line gives up its other parts only once the field has given up the room past
that, so the line's give-ups and its two rows come where they came before. The row of chips
comes with the first filter set and goes with the last, and it is the one thing the filters
change in the bar's height: a row of 28px and the bar's 8px gap, 36px at 1440 and at 1024px,
and on a phone, where a chip grows to a finger's reach, 52px for one row and 180px for five
chips over three rows with «Clear filters» under them. On phones the chips
follow the field.
At 1440px the field is 487px wide beside a week and the Work field 673px beside its views. It
used to be as wide as its words, 176px, with the chips beside it on the line in the room left
and those without room counted in «Filters: N», whose list held every chip and «Clear filters»:
the field stood narrow beside an empty line, and a filter set stood behind a press.

An item's work has two times, and each has one name wherever it stands. «Time spent»
(«Затраченное время») is the time that passed while agents worked, which agents working side by
side share; «Agent time» («Время агентов») adds up each agent's own, the time Analytics counts.
A card's line says the first and, where agents worked side by side and the two differ, the
second beside it. The card's Analytics tab names them alike, and a task's side panel in Analytics
says the second of all time. Under one name, «Work», a card's 7 h 38 min beside the 11 h 14 min
Analytics gave the same task read as two answers to one question.

In the Analytics tab the breakdown groups roles, organizations, quota and context. A role with
no launch class needs no qualifier unless several rows share its name. The organizations' figures
stand in the roles' columns, and a refresh that failed is said inside the summary it is about. A
session's «No task» row is always there and says «none» where all of its work is on items,
so nothing under it moves when the read answers. The organization strip
keeps every boundary. Where two numbers would overlap, the history under the strip still lists
each change and its time. The quota hint explains the estimate. Any unattributed share stays
visible. Context bars share one scale, with percentages and costs available as text.

On the Analytics page a bar beside a percentage draws that share of the whole, including
work outside the visible ranking. This holds for the overview, token kinds, context classes,
quota spend and dimension reports. An ordered pause bin's bar is the share of its own requests
that lost the cache, on one scale across groups.
Pointing to or focusing a period legend entry outlines that series across the plot, so a
reader can follow the same value even when neighbouring colours are close.

The answer leads the conversation and the calls are its log. The answer that ended a turn
stands whole, by the client's own record of the turn's end and never by its place in the
list, so an answer arriving opens once and nothing that follows it folds it. A record that
does not say so, as older ones do not, folds like any long message, at 16 lines. Messages
are set at 15/24 (`--font-reading`), as a card's description and a question are.

Who speaks is told by the place: the person's message stands in a bubble at the line's end,
and what the agent says runs down the column, with no caption; a screen reader is told in words.
The bubble holds its time, after the last word where the line has room for it. What the agent said has
no frame to hold a time, and a line of its own under some messages alone broke the step between
them, so its time comes up with the pointer in the room under it. A message has what the person wrote and nothing the
client put into it, and a message sent in the middle of a turn stands where it was sent.
Between two turns there are 32px, between what the agent said and what it did 24, and between
two lines of the log 8.

A call and its result are one line, at the call's place, even when other calls stand between
them. It says what was done in the agent's own words, else what the call was about: a file, the
words looked for, or how a command begins, past the folder it goes to, in one line of code. With the
shell's name alone in it, a log of two hundred commands was one word over and over. A run of adjacent calls folds into one phrase that counts what they did, what
changed something first: «3 правки, 5 команд, ещё 6». Failures fold with the rest, and how many
there were stands on the line with a red dot, in the ink of the line: an agent's command fails
in every other run, and red words on every run said that nothing could be trusted. A call going
on now, a launch whose agent can be opened and a message are never folded. Expanding a run reads no input or
output. Hold an opened or focused line in place as results arrive.
A call's line has four columns: the kind of tool by its glyph, the words, the time it was made and
the chevron. Set one after another, the words, the tool's name and the time ran together as one
phrase. How it ended stands before the time where that is out of the ordinary. The name is written
only for a tool of a server, which has no glyph of its own; the frame of an open call names any, and
says how long the call took once that is a second or more.
A call opens to what was run and what it printed in one frame, a line between them, each with
its own copy button. A shell's command stands behind a `$` that is not copied. Output longer
than 16 lines or 38% of the window's height scrolls inside the frame. A call the journal keeps
nothing more about is a line that does not open.

What is before the loaded entries loads by itself while less than 700px of them stands above. A
line at the head of the column is kept for it as long as there is anything before, so neither
the sign of a read that lasts nor the button lies over a message or moves one; who has not
scrolled up to the first entry never sees it. The button to load more stands there only after
300 pages have filled less than that room; a failed read offers to repeat itself at the foot.
Down the left side of the column stands a mark for each message of the person's in the whole
conversation, loaded or not, from the second on, lit while its turn is on screen. Pointing at a
mark or walking to it with the arrows shows how the message begins and how the answer to it
does, and a press goes there. A panel with less than 48px beside the column has no marks.

**The find of a conversation.** The browser's find reached only the loaded part, so a word said an
hour earlier was «0 of 0». Ctrl+F (⌘F) in a conversation, or the glass in its head, opens a bar of
its own over the top end corner, the same bar as the list's (`FindBar`), with the same keys, count,
marks and rules of comparing letters. The server looks through every message of the person and the
agent, loaded or not, in the words the page prints; what tools ran and printed is left out, since a
word of the talk drowned in it. The count is of messages. A conversation is read from its end, so the
first match is the nearest above what is on screen and Enter goes up, Shift+Enter down, round past
either end. A match the page does not hold opens the conversation at that message; one inside a
folded message opens it, and it stays open. A failed search says so in the bar and a step asks again.

Only a unique call and result with the same full pair id across the loaded
pages can supply each other's information. A missing or ambiguous match leaves
the outcome unknown. While the session is live and its end is loaded, a call made after the
last message waits for its result. A result can arrive without a known success or failure.
A call that asks the person is named as a question to you rather than by the client's name for the
tool, waits for your answer, and the line of state under the conversation says so from the call
on, before the client's own notice of it comes.
Show the request and filenames for a recognised attachment list. Keep the original
message available and show unfamiliar formats in full. An activity indicator follows
the last entry in a short conversation and stays in view while a long one scrolls. Its line keeps its
height with nothing on it, and Go to latest floats over the middle of the log just above it, so the
log does not move as either comes and goes.
It uses the live flag when the turn state is unknown, and says what is being done now only
once the line of that call is out of sight. A record with pictures in it is read without them,
however long they make it. How many records could not be read stands at the end of the line of
state, in quiet ink. A failed refresh has its own recovery action. The session heading offers a
copy button for the full id.

How long a run waited for its own background work after its turn ended is «Background» («Фон»):
not work, so no figure of work, total or share counts it, and it stands beside work under that
word wherever a session's work is said whole. A session's row in the card's Analytics tab
has it on a row of its own right under the session's, its figure in the column of the session's
time and what it is in the figure's hint; a session's side panel in Analytics says it between
the session's agent time of all time and its cost, with what it is in that block's «ⓘ», and «No
background» where there was none, so the block keeps its rows. The all-time figure adds a
session's runs. The period's report by session reads the timeline's background states at the chosen
period. The time tile names their sum and the table places each session's background beside
its agent time. A filter whose dimension those states cannot supply leaves the background
cells without a figure and the tile says why. Work, cost and share retain their own measures.

Words are said once, where they belong. A value carries a short label, never a sentence. A
caveat common to a section is said once, in an «ⓘ» at the section's heading, never per block:
that the time of agents working at once adds up, two agents for an hour each making two hours,
so a period's agent time may be longer than the period; that a cost is an estimate at API prices
and not a bill, that a minute's figures share each
stretch of work out by its time in each minute, that the period reaches the quota's step lines
alone. A block does
not say again what the bar or its section says, and detail — an id, a source, how old a
reading is, how a figure was reached — is in the hints of the marks and values it belongs to.
Each block used to say its caveats whole: the quota opened on two sentences of what does not
apply to it, each of its windows said two lines more over its spend, and the words outweighed
the figures they qualified. So every section is headed by its name, the «ⓘ» ends that heading's
line, and on a narrow screen the way back over the section names nothing a second time.
`production-analytics-words.spec.ts` holds it in both languages: with data, no block shows a
sentence longer than 90 characters, and each caveat stands in its section's «ⓘ» alone.

The rail includes the overview, token kinds, «Five-hour quota», «Weekly quota», «Pauses and lost cache»,
Timeline, Waits, MCP activity, «Context composition» and
one tile for each dimension of the read: account, organization, project, task, session, role, launch class, model, effort and
environment. Known effort levels have localized names. Unknown levels keep their
identifiers. The session names a desktop client or editor only when the recorded
client and host support that identification. A generic app or editor stays generic.
The handle appears on hover or focus and stays visible on touch devices.
Drag it to reposition a section, or activate it to move one place up or down
or restore the default order. The order persists on the device. A section hidden in one scope keeps
its slot when the reader moves other sections there. Names may wrap. The number of values a section
has stands beside its name in the quiet ink, «Project 12», and keeps its room before it is read, so
no name wraps when it arrives. In words of its own, «12 values», it took a line of every tile; the
words are its hint and the first of what a screen reader hears of the tile.

«Pauses and lost cache» starts with what its name asks: of the requests after a pause of each
length, how many lost the cache, as a bar of their share with «3 of 4 · 75 %» beside it and the
sum by each environment's heading. By their counts alone the requests drew one long bar, of the
shortest pause. The table view adds how much of the prompt cache those requests read and what they
cost, with the requests left without a price on a line of their own under the cost. Each client, role, model and sign-in
has its own table with a row for each bucket its requests fell in. The tables are stacked, and every one has the same seven columns at the same
widths (`ChartTable`'s `layout`), so a column stands at the same edges down the section and fits
the panel beside the rail; under that width a table scrolls in its own frame. A column's share is
what its heading's longest word and its widest figure ask, so no heading runs past its figures;
a heading that wraps stands on the foot of the head row, by the figures it heads, and an
environment's heading stands nearer its own table than the table before it. Its read goes back
to the transcripts — gigabytes over four weeks, parsed over several processes — so its entry says
what the section shows instead of a figure, and the section asks its read only while it is on
show: when it opens, when the period, the space or the project changes and on the bar's refresh;
the filters and the measure do not reach it. In a space's or a project's scope it counts the runs
with work there, each run whole, as the usage read places work, and says the scope beside its
heading as the other sections do. A read of another space, project or period dims the tables
before until its answer comes, as a new view does elsewhere. A refresh that fails keeps the tables
and says so over them; a read of another space, project or period that fails shows none of the
tables before, which would
stand under the new scope's name. Its heading is its name on the rail and stands, with the choice of what
the pause waited on — the machine, a person or the cache being warmed, the machine first — from the
first moment of the read. A first read can outlast the browser's wait, so the server answers how
many runs it has parsed and the page asks again, saying how far it got in the wait's one panel,
on a line the panel holds from the wait's first moment (`PlatformStatePanel`'s `waitDetail`): a
line of its own over the panel pushed it 41 px down and was a second sign of the one wait.
«Context composition» shows what the period's requests held in their context: the period read
grouped by source with the skill listing's shares (`useContextRead`), with the page's filters and
scope, asked whatever section is on show, since its tile says the class with the most tokens, its
share, how many classes there were and a bar of their shares, as the token kinds' tile does. Its
section opens with ranked bars. The ring and table show the same period
tokens, including «Not attributed» and counting reasoning within output.
Count repeated reads in the period total. Show additions separately.
Under the ring's subtotal for the remaining classes, list each class with
its full count and share of the whole period. Keep these values readable
without pointing at a slice. The tree below lists classes and sources.
Keep each source's class with its name while scrolling. Let long identifiers
wrap in the fixed column and put the count before the bar. The skill listing expands to the
first five skills and «Other N». Each row includes a token count, the share of
all period tokens and a bar in the class colour. The table keeps six columns —
the name, the cost, what the
source added, the cache reads, the cache writes and the input — sorted by cost first; what the
model answered and how many calls brought a source stand on a line under its name, as the owner
chose. No column is hidden at any width: a table wider than its frame scrolls in it, the names
held at its start, and every row asks the names' column the width of the third level and the
frame keeps its scrollbar's room, so opening a row moves no figure: the scrollbar coming moved
each 10px. Sorted by its names, each level of the tree stands in the order of its names.
«Not attributed» is the last row whatever the sort, its reasons in its
hint, and a row's hint says how much of it is measured. A skill's window — what requests cost
while it ran — is a line of its own under the skill's name, after the row's own line and saying
it is the window's, in no sum and no bar; that windows overlap is
said in the «ⓘ» with the split's other caveats. While runs wait to be read again a note over the
figures says how far reading has come, and the rows a turn still running wrote say «running»
under a note that the session is open. A first read that fails says so with a retry; a read again
that fails keeps the figures, and the bar says so as it does for the page's own read. A source is
no filter of the page, so its rows add none to the filter. Each opening
of the section is counted (`context_open`).
«Account» is the subscription account the work was spent on (`seat`), «Organization» the
organization it was billed to; an old link's `account` filter still filters by organization.
«Session» lists the sessions of agents that did the work, each with the subagents it started, and
its section's «ⓘ» says so before the caveats every dimension's «ⓘ» says. The read, the address and
the saved filters call the dimension `executor`. On the screen that word is kept for whoever holds
a task, a person or an agent: under one name for both, a reader of Analytics looked for people.
Three weeks are never called the same: «This week» is the calendar week from Monday, chosen in the
bar with its days beside it, «Weekly quota» the account's own seven days, on the rail, over the
section and on its windows, and an account with no name goes by its «weekly reset».
An account uses the owner's name first, including a name saved against an
earlier weekly reset. In the quota panel a current poll can supply a temporary
email and plan for an unshared account whose UUID and organization both match
the profile. The email can name the account if there is no saved name. A weekly
reset or organization by itself cannot identify the account for this purpose.
With no name, the organization name or id prefix and the account UUID prefix
or local weekly reset identify it. When both UUID and reset are known the
reset follows the prefix, as in «1a2b3c4d · resets Thu 12:00». An account has one tile though
its weekly reset moved within the period: two readings of one known account are never two
accounts.
An organization's work no reading places
on an account is «Lab · account not known», and an account two accounts' readings may run
under says «may be two accounts» after its name. A tile is a summary of its own — the leading value, its share, how many values
have a figure in the chosen measure and one bar of the split — so every breakdown is in view
before any is opened, and choosing a tile opens its section in the panel. Opening a section,
from its tile or a card's heading, is a step of the history, so Back returns to where it was,
and so is a split chosen in its heading, so Back returns the split before; a period chosen in
the bar or a measure replaces the step. The rail and
the panel stand side by side only while the panel keeps 640 pixels; narrower, a section takes
the rail's place and a way back stands over it. A plain address opens the overview.
When a breakdown has only unknown values no number stands beside its name, since a bare zero over a
share would read as nothing worked; a screen reader hears «0 known values». Only a quota's tile has a
line of words under its name, the state of its window. The hint of the first value's share names the
measure it is a share of. A task name has two lines
even in the narrow list. Keyboard focus and hover show the whole name when it is cut.

The rail's entries, ranked rows and table rows keep the same bounds at rest,
on hover and on focus. The current rail entry has a brighter background
and `aria-current="page"`. A forced palette adds a line inside
its edge. A row with several controls, as a day of
the day chart's table with the day and each value's figure, takes the row's grounds from the
model and puts the focus ring on the control, within its cell. One stylesheet owns the model,
`rowStates.css`, which each list and table reads as its own scoped style;
`production-analytics-row-states.spec.ts` holds the rail to it in both languages, and
`production-analytics-day-table-states.spec.ts` the day table.

The page's levels are the four of the spacing rule: a section of the panel, a group in it such
as an account of the quota, a block such as a chart or a window, and the block's lines, with
the headings the type scale gives each level (System rules); the quota's section and the
account in it once stood at one size and one weight. A heading's element follows how the levels
nest, not its size: under the module's name, the page's `h1`, a section's heading is an `h2` and
each heading one rank under the heading of the level around it. A section's heading and its
charts' and table's all stood at `h2`, and a screen reader's list of headings read them as peers.

The overview compares three separate cells, 12px apart on the page ground.
Agent time, tokens and the cost estimate at API prices each show their change against the period
before and, beside its figure, its own measure as a small trend over the steps of the
period chart (`MiniTrend`, words as the rail's tile says them), and the chosen cell sets the
measure of the spending views. The cost's cell is named «Cost at API prices», since a reader on a
subscription pays no such sum and took «Cost» for a bill. A cell says how much, how it moved and what an hour took, and no
more: the kinds of the tokens have a section of their own, and listed in the cell they made the row
two lines taller over every breakdown. Under its change the tokens cell and the cost cell say
what an hour of agent time took of them beside the period before's, «$17.9 an agent hour, was $8.1»; a
period with no agent time has no such line
and a period before with none gives no «was», the line's place kept either way, and the chart
draws no second axis for it. Under the same two measures a step's hint says its own hour price
under its rows, in the words that name the cell's line: «An estimate at API prices of an hour of
agent time: $23.6/h», with no «was», since the step compared with stands beside the sum. Drawn
as a row of figures, «1,4 млн/ч» widened the figures' column, and in a hint narrowed beside its
column on a phone «понедельник» broke mid-word. It is a ratio, so an hour or a minute of a single
day has one as a day does, and the step still running has the price of the time it has worked; a
step with no agent time, or no figure in the measure, has none, and so has every step under the
agent time.

Right under the cells «Changes» says what their change is made of, so the first screen names the
project behind a growth whatever height the chart takes. Its heading says the whole change in the
chosen measure's units, «Changes +6 h 11 min». Under it stand three columns: projects, models and
tasks, in that order, since a project says where a growth went and a task only one piece of it; a
project's scope has no column of projects. A column names up to three values, the ones that moved
most by the amount and not by share, at least one of them moving the way the whole did, and then
«The rest» with what is left, so its lines always add up to the whole; a remainder of nothing has
no line. A line is a name, cut at the column's edge and whole on hover or keyboard focus, and its
amount, and opens the value's side panel. Where some work lacks comparable measurements, a cost
with tokens left out or an account not known before, the block says so and gives neither a whole
nor a rest, and a column with no line says «No comparable data», never that nothing moved. A dimension whose days before could not be read says so in its column, and a period
before that could not be read at all is said once with a retry. The columns stand side by side
from 40rem of the panel and one under another below it, and hold the height of their lines while
they are read, so nothing under them moves. As a list of tasks under the chart, each with
«Nothing before», the block explained a third of a week's growth and named no project.

Across the panel under it stands the period chart, stacked
by project, with the period before as a short line at its height; at a project's scope it is that
project's one series of plain columns, which no legend names. The period before's steps and the
accounts that mark its changes are read after the chart is drawn, and the legend keeps the room of
their keys while they are read, so the read that lands moves nothing; one that brings nothing to
key drops its key, and the chart then stands a legend line higher. When either could not be read
the chart draws no such mark and the bar says the read failed, so nothing under the chart moves
and nothing stands empty there. While the chart itself is read its place is kept, so the cards
under it do not jump off the first screen as it lands. The cards below the plot rank tasks, models and projects, side by
side where the panel keeps each its width, the tasks' the widest, and stacked where it does not.
Their headings open the corresponding sections. Open Roles from
the rail for the full breakdown. A cell not chosen takes the
hovered ground under the pointer, and nothing moves. The overview may scroll: the chart's
drawing field, where its columns stand without the scale and the steps' names, is never lower
than 200 pixels, however many account changes it marks; where the panel lacks the room the
panel scrolls rather than the chart shrinking, and a tall window's room under the cards goes
to the chart.

Name recorded environments by client and surface wherever known. Distinguish
clients sharing a surface, an unknown client and a missing surface in the rail,
chart, table, filter and details. A raw surface code alone cannot identify the
client. Preserve an unknown value instead of inferring it from a neighbouring row.

The chart, ranked bars, ring and table choices use icons in a segmented radio
group. Each has a name in its hint and for a screen reader. The same convention
applies to «Pauses and lost cache», context composition and quota breakdowns. Text still names
choices such as the source of a pause or the dimension to compare.

A dimension's section uses the same cells and breaks down the selected measure. The
form follows how the values are named (`splitView.ts`). Named by identifiers — accounts,
organizations, projects, roles, models, efforts, environments, launch classes — they split one
whole, drawn as
a ring or as ranked bars and switched with the table as «Ring | Bars | Table», the same numbers
in each, opening on the ring: the ranked bars list the first twelve, and under them «All N»
opens every value of the period in the side panel. N counts the values as their tile and that
table's heading row do, the values with a figure in the measure, so work with no value there
is a row of the table and no part of N: counted with it, «All 31» stood beside the tile's
«30 values». The ring (`DonutChart`) names its first
parts and folds the smaller into one rest. Split by a second dimension it draws bars alone, since a ring of pairs would tell one
value's pairs apart by hue alone. Named by free text — tasks and sessions, by their own or on
either side of a pair — they are a list only, switched with the table as «Chart | Table»: the
ranked list of free text, with no ring and no small charts, across the whole width of the
charts. Their names run to a sentence, 90 characters at a week's median and 209 at its longest
for tasks, 36 and 67 for sessions, where an identifier is 17 at most: a ring's legend broke
them inside words, four lines an entry, and beside the small charts the list had 415 of 846
pixels. And tasks are as many as the work done, hundreds a week, which a ring of five named
parts folds into one rest no reader can take apart. Which dimensions are free text is one set
in code, `FREE_TEXT_DIMENSIONS`. The small charts draw each leading value's
days on one scale. A screen reader hears that once for the group. The table
lists every value with the figures
of the period and of the period before. An account that spent in the period, whose
organization's work no reading placed on an account («account not known») came to more in the
period before than the account's own figure there, has «not known before» as its change and no
percent, and with the page narrowed to accounts so has any figure of theirs beside the same work of
their organizations the filter leaves out — the overview's tiles and the rail's tile of the
overview, the table's lines and its total, the tokens by kind — none of them ever among what
changed most: which account that work ran under is not known, so a percent read the readings
starting to place the work as growth, a rise of thousands of percent on an account that had
worked all along. The rail's tile says it in words of its own, «Not known before», where the
cards say «Account not known before»: beside the tile's total the whole phrase cut «6 h» into an
ellipsis by 9px at 1440px. The table says it in a figure's width, «Unknown before» and «Был
неизвестен», where the Russian cards say «Ранее неизвестен» and the rail «Раньше не определён».
Work with no value in the dimension, or of a value
nobody can place — an unknown model — is ranked where its figure puts it, in the neutral colour;
a list of free text sets it apart after its values instead, with its bar on their scale. A value
keeps one colour on the whole page: in its tile, its bar, its small chart and its share of
a day. That colour is its place in the period's ranking without the page's filters, so a
filter that takes values away repaints none of those it leaves; another measure ranks again
and may. The values past the hues fold in the day chart into one rest, which says how many it
holds; a rest of one says that value's name in the same neutral, since «1 more» hides what it
could as well say. Ranked over what the filter left, every survivor moved up a hue. The day chart is a
part of the section of its own, under the ranked chart and the small charts and 24px under the
lower of them, as the table stands under it, whichever view either shows. The section runs in the panel's one scroll: the cells and the charts at their own height,
and the table under them, held to about the window's height so it and its heading line stand
in the window together — a table taller than that by less than a row stands at its own height
instead of scrolling by the sliver — scrolling inside its frame with its heading row and total row at the
frame's edges, so what focus brings into view stands clear of them. «To the table» at the
end of the section's heading row brings the table into view with the focus on it. The table sorts by any column and downloads what it shows. A line under its heading row counts the
values of the period that have a figure in the measure, as their tile does, and says apart
those that spent in the period only in another measure — the adviser has tokens and no agent
time — and those that spent only before it. The line is a row of its own, kept while it has
nothing to say, so its words are whole whatever the measure adds to them and choosing a measure
moves nothing under it; where even that row is too narrow it breaks between its parts, never
inside one. A chart whose title names the measure keeps the room of its title under every
measure, so the switch beside it wraps alike whichever measure stands and choosing one moves
nothing under the chart either. Under the measure «tokens» each value's tokens by kind follow
its change: the name,
the three measures, the period before and the change stand in the table's width as it opens,
at 1024px and wider and under every measure, in the section and in the side panel of every
value, their headings taking a second line rather than that width; only figures so wide that no
step brings the table in leave its change past the frame, at `close`, as the wide tables above
say. The kinds are reached by
the table's own sideways scroll. A change cell that
says why it has no figure says it in a figure's width, in every language: «Ранее без цены»,
«Без токенов», «Оба без цены», «No price before»; the heading over it names the period it is
compared with, and the section's tiles say the whole sentence. In whole sentences, «Нет цены ни
в одном периоде» made the change's column 215px wide and stood the change 76px past the frame
at 1280px. With the rail widened by the context composition's entry, the change's column has
136px at 1280px in Russian under the tokens: «Account not known before», 186px, and «Ранее без
токенов», 142px, stood the change past the frame, and the table says «Unknown before», «Был
неизвестен» and «Токенов не было», none of them over 131px. The English column has 162px there:
«No tokens in either», 139px, and «No price in either», 129px, keep their meaning, where «in
both» read as perhaps in one.

The second dimension is the section's, not the table's: «Split by» in the section's heading
chooses it, and the ranked bars, the small charts, the period columns and the table all read
its pairs, «claude-opus-5-5 · high», each pair a value with its own colour and the tail folded
into «other» as any series is. Chosen over the table alone, it left the charts beside a crossed
table answering the first dimension only. A refresh whose pairs could not be read again keeps
them in every one of those parts, in the section and in the side panel of all its values, and the
bar says «Could not refresh · Retry» as it says the page's own reads failed; the side panel, which
stands over the bar, says the same words beside its field, in room the field's row keeps for them
while the section is split, as a value's panel says its own beside its actions. Dropped, the pairs
left the charts and the table gave its place to one line of words; held beside the table's download
the words' room took a line of its own under the heading of a split section on a phone with nothing
failed; said only in the bar, they stood under the side panel, unseen. A pair's name short of
room on its line cuts its first part and keeps the separator and the second whole,
«claude-opus-5-… · medium», because the second is what tells one value's pairs apart: cut from its end, «claude-opus-5-5 · …» stood twice in one
chart. In the ranked bars a pair's name takes a line of its own over its bar at every width, as any
name does in a narrow chart: the second part is a whole value's name, as wide as a model's, and
the one-line name column, two-fifths of the row, held «claude-opus-5-5» with 13 pixels of the task
before it and cut the model as well. A pair acts as its first value does, and a bar, a small
chart or a legend entry that acts is named by that action, «Details of claude-opus-5-5», so
each is described by its whole pair before its figures: described by its figures alone, the high
and the medium row of one model sounded alike to a screen reader.

In the spending cells, a down arrow marks input, an up arrow output and a
database icon cache writes. Each icon has a hint and each count has a spoken
description. Cache reads stand apart from the tokens processed anew.
The token kinds are a section of the same shape, a kind for a value: the kinds the tokens
figure counts add up to it and are the sectors of its ring, or its ranked bars, opening on the
ring; cache reads close the chart under its legend or its bars, no part of any share, and
reasoning is part of output.

The quota's two sections read where each account's quota stands now, which no space or filter
changes,
and read it again on the live interval whatever the period. The period reaches each window's step
line alone: the read asks from the period's start (`from`), and the answer gives each window the
windows before it that the period overlaps (`earlier`), so a line over «4 weeks» holds four weeks;
the figures, the bars, the forecast and the tiles stay on the current window. That the filters do
not reach it, that the period reaches only the lines, that it is the whole account's whatever
space and project are chosen, and that its shares do not add up, the section's «ⓘ» says once. With the
period set to «4 weeks» the owner asked why the charts still showed one week: the lines stood on
no period, each its current window alone.
The accounts read within the last day stand first, then those with a window nobody has worked
under since, then those with none in the section, each in the answer's order: an account that only
said it had none stood over the figures, and one last used two days before over the account at work.
Each tile names the tightest window of its kind across accounts — of those whose reset is still
ahead, one read within the last day before one that was not, and of these the one nearest its limit
by its forecast: first one that runs out before its reset, the
earliest run-out first; then the one whose forecast ends highest at the reset; then the one most
spent, and a window with no forecast by its share after those with one; at the same share a fresh
one before a silent one. The share alone once chose, and named an account at 72% whose week
would end at 81% over one at 6% that ran out before its reset. The forecast alone chose next, and
named a week spent to 98% two days before over the account work ran on that morning. The icon by the
clock keeps the same order. The tile names it by its account's
name on one line, whole in its hint where it is cut, with its share, beside the section's name when it runs out where it does — a week by its
day alone, «runs out ~Nov 24», since the rail is as wide as its entries need and the part of the
day widened it by a fifth, which the bar's words add — and its state in words where it does not,
and a thin `WindowBar` showing the measured share alone. Its hint and the full panel explain
the pace and forecast. A tile with no window to name says why: no source read the work, the account in use
has no five-hour window, the windows reset since they were read, or no reading.
Under the bar the week's tile says what no window on it covers: «1 more account without data, 99%
of the time» («ещё 1 аккаунт без данных, 99 % времени»), the accounts no source read in the seven
days and their part of all agents' time in the same seven days, whatever period and filters the
page has. One account's share, «up to date», read as the state of the quota while nearly all the
work ran on an account nothing reads. A part that is not known is left unsaid, never «0%»; beside no
named account the line drops «more». With every account read there is no line and no room for one.
The five hours' tile does not repeat it. While the quota is first read, or could not be, the tile
keeps the room of the words it said last, unseen, so their coming moves no entry under it.
A source sends a
five-hour window only for a plan that has one, so where no account's five hours stand and the
account of the newest reading, of any window, has week readings in its current week and no
five-hour reading since that week began, the five hours' tile names that account with «no
window» beside the section's name, its hint saying the current account has no five-hour window,
and the five hours' section says that over its accounts; «Reset since read» there read as a
failure of the read, and the whole sentence on the tile's line was cut by a third. Where that account's own
five hours reset inside its week, the tile says they reset and the window says it in its words. The panel has a group per account on a surface of its
own, with the account menu beside its name. The heading includes the email
when it differs from the name, the plan when known and a warning when several
accounts may share the same reset. The group shows its
windows side by side where the width allows, 32px apart with a hairline in the rule's ink midway
between two neighbours: 16px apart with nothing between, the moment ending one window's axis and
the one starting the next stood a few pixels apart and read as one axis. Every window, the five hours, the week and a
model's week, has its name on one line with «Breakdown», a compact button at the row's end that
opens what used it in the side panel, the name cut short before the button wraps under it; then
the same two parts 12px apart: what stands now and the `StepLine` of its readings. Windows side
by side line their parts up row by row — the name's row, what stands now, the line's head, its
plot and the line of the window before — each row as tall as the tallest of the pair's, so their
plots start at one height whatever each holds, a past window open in a card's place too: laid
out each on its own, a window past its reset, led by two lines, started its plot 41px under its
running neighbour's.
The menu beside an account's name, named «Account actions: Work», holds three entries at most.
«Rename» puts a field in the name's place that saves through the same names and rules as
Settings, by the account's key, and on the group of an organization no source read by the
organization's: Enter or leaving it saves, Escape leaves the name as it was, either gives the
focus back to the menu's button, and a save that fails keeps the field with the reason under it.
«Add to filter» adds the account to the page's filter by account beside the accounts already
there, as the
value panel's button does, and the section stays where it is; once the filter holds it, the entry
is disabled and reads «Already in filter», and where no filter can take it the entry is absent.
«Copy ID» copies the account's whole id with the copy's usual note. No hint says that id.
«Rename» stays in the menu whether or not a name has been saved. Its field
takes the place of the heading and shrinks to fit beside the menu.
The section's name stands once, over its accounts. A window among several of one account is headed
by what tells it from them, «All models» or the model of a model's week; an account's only window
of the section is headed by its lead, the share and its state. The windows take a column each, as
many as there are windows and no more, so two fill the width a third would leave empty.
What stands now leads with one line, the share as the window's figure and its state beside it,
«41% used · up to date», «13% used · reading 5 h ago», over its bar, its share solid and its forecast a
hatched tail; then, right under that tail, its forecast in the text's ink after «Forecast ·», the
name the step line's legend gives its dashed line, its words starting where the lines under it do and
nothing of it in the card's inset — the five hours a point, lasting to the reset with the share spent by
then, or running out at a time; a week a range, said as a range and never past 100 %, which a quota cannot pass: a low
end there says the week runs out before its reset and about when its slower pace spends it, a
high end there that it may, and ends said alike one value — and when it resets in absolute and
relative time, quieter, each line 4px from the next. A run-out is said one way wherever the
quota says it, in the window, its bar's and its line's words and the tile: five hours by the clock
time, «Limit runs out at 14:05», and a week by its day and the part of the day it falls in at the
page's offset — night to 06:00, morning to 12:00, day to 18:00, evening to midnight — «by the
evening of Nov 24», never to the minute: a week's forecast moves by hours from one reading to the
next, and its minute claimed what it could not know. The bar's tail, the tile's and the step
line's forecast are drawn from one mapping of the forecast (`forecastCourses`), so none of them
and none of their words disagree; a window past its reset by the page's clock forecasts nothing
more, so none of them is drawn and its words say when it reset where they said its forecast.
Such a window, with no reading since its reset, leads with that, «Reset at 21:20, no new
readings», the share it ended at a quieter line under it, «90% by the reset», as a past window
says it, with «the limit ran out before it» where a reading reached 100 % — never «before the
reset: 90%», which read as what is left until a reset still to come — over its
bar drawn in the neutral ink of marks at rest with no pace tick, which a forced palette draws in
its inactive ink: led by its share over a bar in the series' hue, the last window's figure read as
the share spent now. As a table its row says the same where the share stood, the reset's words
and under them the share it ended at, with a dash for its pace and its forecast, and its window
says no reset under the row. A reading after the reset starts a window that stands, which none
of this touches.
A window nothing reads now is no account gone quiet. A model's week and the usage credits come
from the quota poll alone — the client gives the status line and the mod neither — and the
answer says whether the poll is on and which kinds only it reads (`poll`). With the poll off and
no reading of the poll in the window's current span, the card says so in place of its share,
«Only the quota poll reads this window, and the poll is off», with the way to the switch,
«Quota settings», and draws no bar, no facts, no readings and no «Breakdown»; an imported
reading of an earlier window, drawn, read as «Reset at …, no new readings» of an account that
went silent. Such a window is never the rail's tightest and its card forecasts nothing; the
alerts, which take only a reading fresher than `fresh_for_seconds`, warn of nothing from its
history.
A window of money says the same on its line, and as a table the row says it where the share
stood, a dash for the rest. With the poll on, every window is read as before.
Its state is judged by the same clock: a reading older than the answer's `fresh_for_seconds`
reads silent, on the tile and in the panel, though the answer called it fresh.
Where steady use from the window's start would stand now is drawn — the bar's tick, the line's
diagonal — and said in their hints, the bar's naming its tick, «Pace tick · steady use since the
window started would be at 57% now», with how old the latest reading is and who read it, which its
words for a screen reader say too, with the forecast. As a table, where no hint shows, the account's table
holds each window's forecast, the readings' table ends with it, and the window says its latest
reading in words under its reset, and that it has no pace where it has none. A window's step
line covers the page's period, never less than the current window: every window of its kind and
account the period overlaps, each whole from its start to its reset, one after another, the count
falling to nothing at each reset, the earlier ones in the neutral ink and the current one at the
right end (Charts). How far back from now the period starts decides, not the period's own
length: where it starts no further back than the window lasts — «Now», «Today» and «This week»
for a week, «Now» for five hours — the line is that one window whole across the plot, as it always
was, and the line under the card names the window before; where it starts further back, the line
holds the period, so a custom day three weeks ago is reached. «This week» once drew two weeks
where the week reset mid-week, the one before muted in the left half, since the answer holds every
window that resets after the period's start, and the section's scale doubled with it. A period of the reader's own that ends before now changes
nothing of that: the line still ends at the current window, the one the figures over it say, and
only reaches further back. The two windows of one account always stand on one time axis, the
owner's decision, even where that leaves a card's plot empty until its readings come: an
account's weekly windows reset together. Over the period every line of an account ends at one
moment, the latest reset among its windows in the section, each window at its real time, and a
window with nothing read since its last reset stops there, the line empty from it to that end and
its axis's last word «no readings since …» at the end. At a period no longer than a window, a
card whose window reset with nothing read since, beside a live window of its account, shows the
account's current window: the live one's span and moments, now marked where the live one marks
it, its plot empty and saying what the card's lead says, «Reset at …, no new readings», and the
line under it naming its last window, which opens as before. A model's week the source no longer
reads once ended its line at its own last reset, a week before its neighbour's, the same reset
85 px apart at 1440 pixels. An account none of whose windows in the section has a reading since
its reset keeps its last window whole, muted, as before. Every line of a section runs over as long
a time as the longest of them, the same time to a pixel in every card, so the two windows of an
account side by side stand moment for moment as they stand row for row, and a line that holds less
is empty before its first window. Accounts whose resets differ stand apart by that
difference, as their windows always did: a scale from the earliest start to the latest reset
would align those too, but it would also have shrunk every line inside its plot at a period no
longer than a window. Its axis names the start of the first window it holds and the current
window's reset, under the moments they stand at; it marks now while the window runs, points at
«now» and at its forecast past its readings, and a frame dragged along it narrows that line alone,
«Whole span» taking it back. Its words for a screen reader end with the windows before it, «Before
it: Oct 10, 14:30 – Oct 17, 14:30, 27%; …», and its table holds their readings and a row for each
reset between them. An account no source read says so, names the sources there
are for Claude and for Codex, and draws no window. The status line, the mod and the poll read
Claude accounts; a Codex account is read from Codex's own log, needs nothing set up, and stands as
«Codex · 1a2b3c4d» until it is named; a silent window is as solid as a fresh one, says how old its
latest reading is and, in its bar's hint, since when it has not changed; a fresh 0 % draws an
empty track and says «0% used · up to date». A window of money past a limit is a line of its name and
its state, its age and its source in the line's hint as a window of a share keeps them in its
bar's and in words as a table, with no figure. No share is added to another, of two windows or
two accounts, and no dollar stands beside one.

In the heading row of each window that names its start stands «Breakdown», a button that opens
the side panel on that window of that account, titled «Five-hour quota · Work»: the work Valkama
recorded on the account from the window's start to the answer's moment, held to the last five
minutes, as ranked bars — the first five items by the API price estimate, each with its share
of the account's estimate, and one line for the rest — or as a ring of every item that folds its
own rest, chosen with «Ring | Bars» beside the breakdowns, or as the bars' table, which the
panel's own «Chart | Table» under its title chooses and which hides «Ring | Bars»; it opens
drawn at every width, as a page's charts do. It opens by task and offers projects and models; the
choice of breakdown holds for that window when the panel turns to its table or opens again. By
project or model it opens on the ring, as every split named by identifiers does, and a person's
choice of drawing holds until the page is left; by task it is the list of free text alone, with
no switch, the rest and the work on no task apart after the five under their rule. Its heading
names the stretch it covers and what its lines add up to, said as a line's estimate is, «Window
breakdown: 05:00 – 13:20 · ≈ $151.90»: the lines added up and nothing said their sum. With no
lines it names no sum, and work its organization recorded with no account known, said apart, is
not in it. It keeps the room of the headings a newer answer can give it, with no sum and with a
sum of five figures before the point, so the breakdowns beside it and the lines under it stay
where they stand when one does: a newer answer once made it a line longer, and the lines moved
25px down under it. It keeps as well the room of its moments as a later day says them, each dated,
since past midnight its start is a moment of another day. That it is the API price estimate and not quota points, and that
work in claude.ai and the desktop app, which the window's share counts, is not in it, the
section's «ⓘ» says once for every window and the panel's own «ⓘ» beside its «Chart | Table»
says for this one, never as a line of the panel. It is read by account, the account's and its
organization's work on no known account, when its panel opens, never for a window nobody
opened, so another account's work
is never in it; work its organization recorded with no account known is a quiet line of its
own, never counted to the account. No work, only such work, a wait and a read that failed, with
its retry, each say so in the panel, and the quota's own figures stand meanwhile. A read again
that fails, a newer step of the window, keeps the lines and says «Could not refresh; data as of
13:20 may be out of date. Retry» under them, in room the block keeps for those words while any
answer stands, so nothing moves when it is said or when the next answer replaces it: said in room
of its own it took 36px under the lines and gave them back, and a panel scrolled to its end moved
by as much. It stands
apart from the window's bar and readings, on no axis of theirs: under the window it was a block
as tall as the window again, and every window of every account read what used it whether or not
anyone asked.

Under every window of a share stands one quiet line of how the window before it ended, as the
answer's `previous` says: «Previous window: until Nov 7, 14:30 — 9%», the moment it reset and its
last share, with «ran out» where it did; or «Previous window: no readings» where
the store keeps none, which is words and no control, as tall as a line with a window on one row and
its words level with that button's in a window beside it. Where the step line over it holds that window
already, as it does over a period longer than the window, no such line stands: it named a window
drawn right above it. The line is one row, never wrapped or cut,
at 1440 and 1024 pixels; a phone-wide window narrower than the line gives it a second row from
the same start, where on one row it stood past the window and scrolled the panel sideways. The
line with a window is a button that shows that window in the card,
read when asked (`GET /api/analytics/quota/window`) and never for a window nobody opened. While a
past window is open, nothing of the current window stands in the card — its share, its bar, its
facts, its forecast, its readings and «Breakdown» are hidden, not mixed with the past window's —
and the card says plainly which window it shows: «Past window: Oct 31, 14:30 – Nov 7, 14:30» as
its heading and the open view's accessible name, its share by the reset, with that the limit ran
out before it where it did, and the `StepLine` of its readings drawn as an ended window, on an
axis of its own from its start to its reset, or its readings' table. «Earlier», named by the
window it steps to, shows the window before the one shown while the store keeps one, and «No
readings earlier» once it does not; «Current window» returns. The focus goes to «Current window»
on opening, stays on «Earlier» while it steps back, and returns to the line on closing. A wait, a
read that failed with its retry, and a window aged out of the store since the line was read each
say so in the view, and the window shown before stays meanwhile. Once a window reset, the page
used to say nothing of how it had ended.

A value pressed on the page — a bar, a sector, a segment of a day, a legend entry, a name in a
table, a line of the overview's cards — opens its side panel on the right, the shared resizable
inspector of the drawer layer, and the page stays as it was: pressing a value used to narrow
the page to it, which lost the view it was pressed in for a look at one value. The panel is a
part of the view's address, so opening it is a step of the history, Back closes it, and a reload
opens it again with no focus ring; the overlay host gives it the focus, Escape closes it, the
page under it is held, and the focus returns to what opened it. On a narrow window it takes the
whole width. It names the value in full, and for a task «Open the card» opens the card over the
page as any reference to the task does. Its figures are the time, the tokens, the cost and the
value's share of the whole in the page's measure, under a heading that names their period as the
page names one, «Figures · Nov 9 – 11»; under them a task has its figures of all time, «All
time», its agent time and its cost, «Agent time 11 h 14 min» and «Cost ≈ $120.00», read and said
as its card's line reads and says them and by its names: a task's own work, a goal's or a
stage's whole tree under «All time, with its contents», as its card says «with its contents».
Where its card reads nothing, an attached store's
item, the panel reads nothing and has no such block. Without either, a week's
cost in the panel beside the card's larger one read as two answers to one question. What
qualifies them — that the cost is an
estimate at API prices, what the tokens count and, read by the minute, that a minute's figures
are shared out — the section's «ⓘ» says under the panel, so the «ⓘ» «About the period's
figures» that ends the figures' heading says it for the value's own read, once and in that «ⓘ»
alone, never as a line of the panel; a session's «All time» has its own, «About the figures of
all time», so a reader hears which figures each speaks of. The names of both lists set one column
for both, so their figures start at one edge: each list sized by its own names, «Share of the
whole» set the period's figures 41.6px right of those of all time under them. Its days are the
page's period and step with the period before marked, one series in the value's colour, its steps read with the panel's
answers; when they could not be read the days draw no mark and the panel says so beside its actions,
as a read again that failed: said in a note under the days, it moved the lists under them 25px down;
under them dense ranked bars say the
models and the accounts it ran on, each in its colour on the page. Its reads are the page's with
the value's filter added. On a failed refresh, keep the last matching result
and identify it as stale. Keep Retry and actions that still apply to this
value reachable together. Wrap the row when needed. Never apply an action to
a different value from an earlier request. «Add to filter» adds the value to
its dimension's filter beside the values already there, as choosing it in the filter's menu
does, so A and B and then C is A, B and C: the page stays on its section and the panel closes, a
step of the history too. A value the filter holds already offers it disabled, «Already in
filter»; a filter the link cannot hold says why in the panel. A press with a modifier or the
middle button on a task still opens its card in a new tab, and a day, an hour or a minute still
narrows the page. «All N» opens the section's whole table in the panel, every value with the
period's figures and those of the period before, sorted as the table sorts and with a field that
finds a value by its name; a value pressed there opens its own panel in its place, a step of the
history. While the field finds some, the total under the rows is theirs, «Total of those found»,
and the period's own stands under it as a row of its own, «Total for the period»: the period's
total alone under one found row read as that row's. Both stay at the frame's bottom edge. A card opened from the panel stands over the page while the panel waits closed under
it, and the panel opens again when the card closes: two surfaces of one layer paint in the order
they were first drawn, and the panel stood over the card.

A cost is always an estimate at API prices and is written as one, with «≈», and the section's
«ⓘ» says once that it is not a bill; cached reads are counted apart from the tokens processed
anew and never summed into them. In a table, the tokens a cost leaves without a price stand in
the quieter ink under its amount, which keeps to the row's line, and wrap inside the width the
column's figures give them, between words and never inside a count: the row is taller and the
column as wide as its figures. Kept to one line of their own, they made the cost's column 192px
wide and stood the table 218px past its frame at 1280px. A cost with no price at all says only
those words in its figure's place, and they, as every cell's words in a figure's place, keep to
one line while the table has room and wrap the same way where it has not: on one line the cost's
column stood twice its figures' width, and the change past the frame at 1280 and 1024.

### Agent decisions

Agent decisions is where a person reads what agents decided on their own: each decision a
participation point let an agent take without asking, and the work it took up by assignment.
By default it stands beside Analytics in the rail's Understand group. A bar and one table
fill the window.

Its scope is chosen in its bar, as on every page that reads a space: a space, a project of it
or every space in the main store, where decisions are recorded. As in Analytics, an attached
space has no report. A decision links to the event on its card in the same store.
The shell draws that choice in the bar's first place, so it is one choice on every page.

Its own filters are the period, the group of decisions and their kind. The bar is the period strip
Analytics stands on: today, this week, the past four weeks or days of the reader's own, chosen in
the bar with the same fields and the same refusal of a last day before the first. Beside it stand
the groups, each with how many decisions it holds in the scope and the period, whatever is chosen.
A bar under 67rem has no room for the three and says them as one list, so the groups never take a
row of their own over the table:

- «To check», which the page opens on: every decision an agent made itself, such as a goal
  closed, other work cancelled, a condition changed or a goal put off;
- «Assigned»: work the owner gave, taken up by assignment or as a task of an accepted goal. Among
  every decision of a week these are many times the others and hid them;
- «All».

The numbers are the server's and add up. Their room is kept before they arrive, so no group moves.
At the bar's end «Kind of decision» narrows the table to one participation point of the group,
«All kinds» until one is chosen or another group is, and the refresh reads the view
again as of now. The period, the group, the kind and the days are the page's address, so a reload or
a link reads the same view. A link that names a kind and no group reads that kind's decisions. A
choice rewrites the address in place, so Back leaves
the page instead of stepping through its choices. Choosing a custom period starts with the
displayed first and last days, including the elapsed part of this week.

The table uses the same layout as Analytics. It fills the space under the bar and scrolls
inside its frame with a fixed heading. In a short pane the bar and table scroll together.
Its columns are when, the card — its reference over its title — the decision and its reason
under the name of its point, and the session that decided, newest first; each heading
sorts by its column, the moment newest first and words A to Z first. The point has no column: the
bar narrows by it, and a column of two words took the width the reason needs. It already says that
work was cancelled or a goal closed, so those rows say why: the reason the agent gave with the
move, or else what it wrote was done as the card closed, up to 300 characters. Where neither is on
record the row says «No reason was recorded», as a condition removed or rewritten without one does,
and never repeats the card's number in its place. A cancel that carries out the owner's answer says
so under its reason. The page reads decisions
in batches of 200. For a new view the first batch appears immediately. While
the rest arrive the refresh turns and the columns keep their
width. The table begins with the first thirty of its order and gives the rest on request (Rows and
tables). The group counts the view, so the table
says no count of its own while it holds all of it. For more than 5000
decisions it shows the newest 5000 and reports the total.
Where its columns do not fit the frame, at any width, a decision is a block of its own: when,
the card, the decision with its reason, then the session. The order's choice over the blocks has a
visible sorting label (Rows and tables). The table stands in the form that fits as it is first
drawn: its heading never grows after the first paint.

Keep the date on the row's hover and focus surface in both column and stacked
layouts. Connect events with dots in either chronological order. Sorting by
another column hides the line and its dots.

Its states are the shared panel's. The first read waits in it and, failing, is its error with
«Retry»; a view with no decision says «No decisions match these filters» and offers a longer period or another point, the bar above it being how it is left. A
choice of another view dims the last one until its first page lands. A refresh
keeps the previous table while reading. A failure after a successful batch
keeps the partial result with a warning. A refresh that fails before its first
batch keeps the last table for the same view.

A row links to the card's overview from its number and to the exact System event from its moment,
which names where it leads to a reader who hears it. Both open over the report. Back closes the card and returns to the same filters.
A modifier press or the middle button opens the linked address in a new tab.

In a card's history, an event an agent's own decision recorded carries a mark under its
words, the agent's sign and «Agent's own decision · Goal closed»: the point's kind, in the words
of the page's point filter and its table, so a decision read on the card is found on the page by
the same name, and the history's search finds the event by them. An event no decision marked
carries nothing, and the mark is the record's own: the event's point as the full record has it.

### Volumes

Volumes is where a person reads how much work stands in each state of a scope, what each goal
took and has left, the work outside goals, how work flowed in a period and the done work
estimates are judged by. Analytics stays the place of spend and quota: Volumes says what a goal
spent only as the sum its rows carry. By default it stands in the rail's Understand group
beside Analytics and Agent decisions. It fills the window with a fixed bar above a scrolling
panel of sections. In a short pane the bar scrolls with the sections as in Analytics.

Choose a space in the main store, one of its projects or all spaces at the start of the bar.
For a space in an attached store, explain where to see the combined counts before
requesting any data for that space. Every space at the top is every space that choice offers, those of
attached stores too: the eight categories and «Needs my answer» count them all. What only this service writes — what work spent, the
owner's decisions and the commits — is counted in its own store alone, so the goals, the work
outside goals, the flow, the estimates and «Commits with no task» are that store's, as Analytics
and Agent decisions read it. While a store attached beside it holds work, which the numbers count
and those sections do not, one line over the goals says so, nearer the goals than the numbers:
«Goals, work outside goals, the flow and the estimates count the main store's spaces only.»; with
no such store nothing is said. A store the numbers could not read is said over them as the
section «Needs my answer» says one it skipped, from the same list of sources and in the same words:
«Results are incomplete. Some sources are unavailable.» and, for each space not read, its name
and why («BETA: Store could not be opened»). A read with no work that left a source out shows its
zeros under those words rather than «No work matches these filters». The
period strip offers today, this week, the past four weeks or the reader's own
dates. The facet filter and its chips work as on Work. Its field finds a goal or a stage too, by
its number or a word of its title among those the table holds: the menu names them under «Goal»,
after the kinds and labels. A goal is no value of the filter, so a pick narrows nothing and sets
no chip. It clears the text, shows the goals section, lists all goals where the list on show leaves
it out, opens the folded rows over the goal and puts
the focus on its row, in sight; Enter there opens the card. The filter panel offers kinds and
labels alone. A task matches any
selected kind and must have every selected label. The filter offers labels of
counted tasks, even under a goal or stage, and labels from the estimates.
It keeps labels already seen for this scope and period and the labels in the
link, so narrowing the result leaves other choices available. Only matching tasks contribute to the numbers
and goal rows. A goal's count at acceptance covers the whole goal, so under
a filter it is not said. A choice updates the period, dates,
kinds, labels and section in the address. Older links with one kind or label still work.

Whether the work is kept up with is drawn, not told: at the end of the second line «In 7 days»
holds two bars of one scale over each other, how many tasks came and how many closed, each with its
figure (`VolumesPace`). The longer bar is the answer. A heading-size sentence of the same counts,
«214 open tasks. In 7 days +58, −41. The debt grows.», stood over the tiles as a title of nothing
and had to be read whole. The hint says what it did to the open ones, «17 more tasks open than
before», and a press shows the flow. It is the recent pace the flow section says, from the same
field of the same answer, so the two never differ: tasks, not goals or stages, and the last seven
days up to today, whatever period is chosen, under the chosen kinds and labels. It counts the main
store, and its hint says «Main store only» while an attached store holds work the numbers count.

At the top, «Сейчас · 214 открытых задач» («Now · 214 open tasks») groups the open categories in
the order work moves through them. The second group names its date range, the year only where it is not this one, and shows Done and
Cancelled. What asks for an action of its own, «Needs my answer», «Commits with no task» and
«Closed, code not merged», is no state of work and stands on a line under both, «Требует
внимания» («Needs attention»): eleven tiles in one row left a hundred pixels to each, and a name
of three lines made all of them tall. The figures align at the top of each row. An age below a category or question count is how long its oldest
card or question has stood, «до 27 дн.» («up to 27 d»), as the hint says in full. The figures wrap with their group on a narrow screen. A category's
number counts tasks, goals and stages, and one with a goal or a stage in it says under the figure
how many of each it holds, «задач 87, целей 5», naming none it has none of: the group's title and
the flow count tasks alone, and the two figures differ. Triage says beside its age
how many of its cards are new, and its hint what «new» means and why
the rest are not. A task filter counts the matching tasks alone.
The cells share a height across groups. Opening the commits list preserves the
position of the figures.
«Closed, code not merged» counts the cards closed in the last 30 days, a day after
the close, whose code is not on the main branch, and its list folds the ones closed earlier
under a count of their own.

A number opens the place that shows exactly what it counts. An open category's opens the board of
the same scope narrowed to the category, with the selected kinds and labels. Labels alone select the
three kinds of a task there, so no goal carrying it comes in. Done and Cancelled count what came to
a close in the period, so they open the Work list of the same scope, ungrouped, with the category,
the selected kinds and labels, and the filter's condition «Closed in a period» for the page's
period, which keeps exactly the cards they count and names the period on its chip. «Needs my answer»
counts questions, two questions on one card being two, and the sessions waiting in their client, so
it opens «Needs my answer», in a space and at the top alike, rather than the board, where two
questions on one card would be one row. The section lists exactly what the number counts, read
narrowed so by the server. The age beside the number is the oldest question's. Opened from a space,
those on the cards the space's board holds, its own and other spaces' cards that name one of its
projects; opened from a project, those of them on the cards that name the project. The section also
takes the selected kinds and labels and keeps the questions on the matching tasks alone, and the
sessions at work on them, by the one rule the number counts by, so a question on a goal or a stage
is never among them; at the top, where it otherwise lists every space's, the selected kinds and
labels narrow every space's questions the same way, an attached store's as the number counts them. A
line under its tabs says the scope and the filter («…, only on tasks of kind Bug with the label
ui»), and a chip before it names the space, the project after it by the name the scope choice gives
it, and then the kinds and labels («Main · Alpha app · Bug · ui», at the top «Bug · ui»). A project
that choice does not offer in the space is named by its id, as it names it. Removing the chip lists
every space's questions again, with no filter. At the top with no kind or label it lists every
space's, with no chip. The rail's count stays every space's while the list is narrowed, and the rail
opens it on every space's. At the top a category has no board of its own to open, the home standing
there: a press opens the spaces its cards lie in, each with how many, and one of them opens that
space's place; where they all lie in one space the press opens it at once. A number that opens
nothing is a figure, not a control. «Commits with no task» is «—» where their list cannot be read for
the scope.

«Commits with no task» opens a scrollable dialog over the report. Closing it returns to the same
report section and scroll position. A row is a commit, the newest first: its short hash at the start, its
subject, the repository, the session as its short form with the whole one in the hint, and when
it was committed. «Attach to a task» stands under the subject, and the repository's name wraps
between its words. Where its columns do not fit the frame, a commit is a block of its own (Rows
and tables): the hash and the subject on its first line, the action under the subject, then the
repository, and the session and the time on the last; as columns scrolling sideways, a phone's
frame cut the repository's name inside a word and kept the time three frames' width away. It
opens a line under the row where the card is found by its number or the words of
its title: the scope's space's cards, closed ones too, since a commit belongs to the card it was
made for, and every space's at the top. «Attach» is the person's attach, the module's own
action: the commit leaves the list, the attach is said aloud, and the page reads its numbers
again, so the number drops by the commit. An attach the server refuses keeps the row and its
line, the server's reason under the field. Past the most one read answers, the list shows the
newest and says how many there are; a list that could not be read says so with a retry, and the
number says «—» until it is read.

An address that names no section opens on the goals when the result includes any, and
otherwise shows all sections.
The section selector changes which parts of the current read are visible. It keeps the
filters, table order and open branches, and stays under the pointer that pressed it: a page scrolled
down to it keeps its place when the chosen section is shorter (`vHoldPlace`). Pressed within 280px of
the window's foot it would change nothing in sight, and only then the section comes up to the top.
A progress bar beside each count shows the share
closed. Daily bars compare new and closed tasks on one scale.
Decisions and commits each use their own scale.

The goals are a tree in the section table: each goal, its stages under it to any depth, on the
tree's rows, folded as every tree folds them. One Tab stop holds the table: ↑ and ↓ move through the
rows, → opens a folded row, ← folds an open one or goes to its parent, and Enter or a press opens
the card. The heading chooses which goals the tree lists, each choice with its count: the open ones,
which it opens on, those that came to a close in the period, or all. The rows that share a parent
stand by when work under them last moved, the newest first, so what is under way is in sight and,
sorted the other way, the first row is the goal nobody has touched for longest. Thirty rows stand
before the rest are asked for (Rows and tables). By number, a long
list began with goals long done and said nothing of either. A row says where the goal stands, how
long ago anything under it moved, the card that did in the hint, «closed N of M», under it how many
tasks stood there at acceptance, or at the start of work, only where the count has moved since, what
its work spent without the cancelled — agent time, the tokens processed anew and their estimated
cost at API prices, the server's sums of everything under it — and what its open tasks have left by
their estimates, rounded and marked «≈», with the done tasks the estimate is judged by under it. The
time and token count each carry their unit, in the estimate as in the actual figures. A cost is
marked as on the card: «≈», «(partial)» where some of its tokens have no price, whose count its hint
says, or some of the work began before usage was counted, and «no price» where nothing had one.
«Spent» leaves cancelled tasks out, while the goal's card and Analytics count them: the figure's
hint says that total where it differs, and the «i» beside the heading says once what the figures
count. A second column of the total repeated the first in most rows, and a column of counts at
acceptance was a dash in most. The bar of a goal's closed share is drawn in quiet ink: its length
says the share. A heading sorts the rows that share a parent by its column. A row past the fifth
level stands at the fifth indent and names its parent. A row's name is its reference over its title,
and what the row says of itself, the parent it names among it, stands under the title on the title's
edge; the words keep a width of their own whatever the indent takes while the table has room for
them, so a deep goal's title reads on lines as long as a shallow one's. Beside the reference, a goal
six levels down kept some 54px of a 276px column and broke into six lines, and its parent stood at
the cell's start, 182px left of its title. Where the table is too narrow for its headings on one
line, a spend stands on lines of its own, time over tokens over cost, and the column of names takes
the room that gives; where even that leaves a column past the frame, the words come down to their
longest word and the figures' words to theirs, so at 1280 every column stands in the frame (Rows and
tables). If the columns still need more space, each goal shows its name over labelled values. It
keeps its depth, the same keyboard controls and the order's choice over the tree. A long tree
scrolls in its frame under a fixed heading. In a short pane that choice scrolls with the tree to
leave room for the goal name and figures.

Under the goals, the work outside goals: the scope's tasks under no goal, by project and by
label, each row saying how many stand in each category, the count of them beside the heading.
Bars in both tables use the same maximum for comparison. A task may carry
several labels, so the label rows can overlap.
Where its columns do not fit the frame even at their least, a row is a block of its own (Rows and
tables): its name across it, then its figures above zero in columns alike in every block, each
beside its category's name. Zeros in a nonempty row appear as dots in columns, as the first
table's line says, and are read aloud in both layouts. The project rows count each task once and the label rows can overlap. The
labels begin with the twenty largest and show the rest on request (Rows and tables). A label filter names the label it
keeps.
The flow names the selected date range over its totals and counts the same events day by day.
The recent pace has its own rolling window through today, independent of the selected dates.
The estimates use historical completed tasks in scope across all dates: a row for each project and
kind, the most tasks first, ten of them until the reader asks for the rest. A row opens to its tasks
by label, which overlap, and stays open through a refresh. Of fewer tasks than an estimate needs no
median is given: a row says «too few to judge by», and labels that small are counted under the others.
Drawn whole, the table of three thousand tasks was twelve hundred rows, half of them of one task, and
the comparison under it was out of reach. On a phone its headings and names come down to their
longest words, and only a longer word than the frame has room for makes it scroll.
Under them stands how the estimates agents named went, «Agents’ estimates: plan and fact». What
goals have left never rests on them, and a line there says so. One sentence says how much of its
planned time a task usually takes; one table compares the closed tasks with a plan, all of them,
then by model and effort, then by project and kind, in the same columns: how many, the median fact
to plan, the share within two times, the typical miss, and the median and the 85% time to close. A
row of fewer than twenty tasks says «too little data» in place of its figures, and so does the
sentence. Tasks taken without an estimate and those estimated after the work are counted under the
table. The comparison is read on its own and takes no period: its failure leaves the page.

A figure the read has no data for is «—» with a hint saying why, never 0: spending of tasks begun before usage was first counted to a card; an estimate of open tasks none
of which has one. Work counted that spent nothing says «nothing spent». Its states are the
shared panel's: the first read waits in it and, failing, is its error with «Retry»; a scope with
no work says «There is no work in this scope»; a scope without goals says so in the goals'
place, its work outside goals counted below. A choice of another view dims the last one until
its answer lands; a refresh that fails keeps what is shown and says «Could not refresh».

### Settings

The Settings tabs stay in reach when the workspace scrolls: General, Notifications,
Accounts and quota, Model prices, Participation and Diagnostics. No value of theirs belongs to a
project, so nothing there names one: opened from a board narrowed to a project, Settings has the
space alone in its address, on its tab and on its scope button, and the board's own tab keeps the
project. Settings' tab names the space only in Participation, whose values are the space's; over
values of the whole installation it says «Настройки» alone. General holds the settings of
this browser or app; Notifications, Accounts and quota and Model prices hold those of this
Valkama installation, each on a tab of its own, so none is two screens down. An address from
when General held them opens the tab they moved to.
The build defines the available modules. Each group reads label left and control right where there is room. Interface versions
stay in the API. A choice is a row of its own, and one that only refines another stands under it, set
in: two choices in one row's control column, each under a caption, read as fields of another page.

Diagnostics is the sheet every tab is, under a line that says the verdict, when it was reached and
checks again. Its groups are Needs attention, Not enabled and then each level of passed checks, and
its rows are settings' rows: a check's subject stands where a setting's name does and its answer
where the control does, a dot and a word. Set as «subject — answer» lines in two columns on no
ground, under headings of three sizes, the page had no edge to read down.
Failed, warning and unknown checks go under
Needs attention, and only what has something to do: what mends itself, or a client's new
record field, stands among the passed checks with its detail. A disabled feature such as quota
polling belongs under Not enabled, with no mark by its name. A finding reads across: its title,
after its mark, says what is wrong in the
reader's words, the line under it what that costs, and beside them stands the one thing to do;
where there is no room the thing to do comes under them. That is a press to a setting or a
command, never both. A command stands on a line of its own under the words, with one button that
copies it, and breaks between its words only; the words never hold a command of their own.
A setting that mends a finding is one press away under those words: it opens the setting's tab
with the focus on its control, and a press there leads back and checks again once what was
changed has held.
Technical details open on request: on what needs attention, and on what is not enabled only where
the report alone says how to enable it. Reference facts close the sheet. The model price warning sends the
reader to update the prices, and says the token totals hold the work a price is missing for.

Opening sessions and files gives each client family a row for its opening rule and, set in under
it, a row for the fallback or for the owner's command, whichever the rule leaves to say. The
last-client rule tries the recorded client and uses the fallback when the
client is unknown or unavailable. A fixed client or a custom command explains what
it changes in that row's hint. The list omits unsupported and uninstalled clients.
A chosen client that becomes unavailable stays visible with the consequence in the hint.
The Windows notifications switch covers every selected event, including launch
failures and quota warnings. Turning it off keeps the selected events. Its row says that a
notification comes with the window closed too and what a click on it does: a hint of the switch
lay over the row's own name. The tab also
shows how much text a notification reveals, readiness and a trial that sends a real
notification. The quota switch names Anthropic as the recipient, the Claude Code
sign-in it uses and the usual request intervals before the reader turns it on.

Task type colors shows each kind's glyph and name in its current colour, beside the
platform's colour field. A custom colour shows its hex value and a reset. Reset all is
available when at least one colour is customized. A colour under 3:1 on the hover
card is said beside its field in a quiet line and stays
chosen. A goal and a stage share one row, «Цель и этап» («Goal and stage»), as they share
one sign and one colour; a colour stored for a kind this build does not have is not read,
so that row starts from the default.

The language of notifications follows the app's. Its row stands only when the server did not take
the change: it says which language notifications stayed in and offers to try again. A row that
said every day which language was last confirmed told a reader nothing to do.

Accounts, under the quota switch on their tab, holds a
row per organization the past year's work or the quota saw, the most agent time first, with
its share of that time, its work on no known account counted in, and under
it, set in, a row per account of it, the most time first. A row is headed by what the account goes
by: the owner's name, the profile's, or «Account» with when its week resets; the whole id stands
under it in the quiet ink, since thirty-six characters of an id in the place of a name told no two
rows apart. It says «May be two accounts under one weekly reset» where it may
be, and an account the quota read and the year's work did not show says so. Each row has a
name field, beside the names in one column and, where a row stacks, set in with the name it
stands under; an emptied field takes the name away, with no button beside it. An
organization or an account named before that neither saw keeps its row, so its name can still
be taken away. A name is saved when its field is left or
Enter is pressed. In the primary store, a local profile can supply the
display name for an exact account or organization identifier. The row says the name is the
profile's. Keep a manual name in preference to the profile.
Clearing it reveals the automatic name again.
The group reports reads and whether it is saving, saved or cleared.
A failed save keeps the draft, its reason and a retry beside the affected row. Analytics says an
account by that name, with no hint of its id, and a session by the title its client gave it,
with the id in the hint.

Model prices says what a million tokens of each model used in the last 30 days costs, and
where that price is from. Its models stand in groups by source, those without a price first,
as they are what an update is for: «Без цены, в стоимость не входят» («No price, left out of the
cost»), «Ваши цены, действуют вместо цен ниже» («Your own, over the ones below»), «Из списка LiteLLM»
(«From the LiteLLM list») and «Из выпуска Valkama» («From the Valkama release»). A price an update changed says under its model since when it applies and what
it was. Above the table, the switch for updates that run by themselves names whom Valkama asks,
that nothing about the reader is sent and that earlier requests keep their cost, before it is
turned on; turned on, it updates at once. «Обновить» («Update») stands beside the time of the
last update and says under itself which models it added and changed, or that none did. An update
that failed says when and why, and the prices stay as they were. On a phone the table scrolls
inside its own frame, the model's name staying beside its prices.

A price of the reader's own has a list and a dialog of its own on the tab. It is for one model
from a first day to an optional last one, both included, stands over the list's and the release's
on those days, and may give other prices to a long request. The dialog names the price that
applies now, asks for the kinds of token a cost cannot do without, and says before it is saved
what follows: a first day in the past recounts the requests made since, one ahead leaves earlier
requests as they are. Two prices of one model never claim the same day: the later start takes
over from a price with no end, and any other overlap is refused beside its field. The list says
whether a price is ahead, in force, given way to a later one or over, what the model would cost
without it, that its requests are being recounted, and how many runs keep their former cost
because their transcripts are gone.

Participation, the tab before Diagnostics, says at which points an agent's
decision waits for the owner. A line heads it and says whose values these are: shared by all
spaces, or of the space chosen at the top of the section, where a row not marked «своё» («own»)
follows the shared value. There is no second choice of scope on the page: «Общие значения |
Пространство MAIN» («Shared values | Space MAIN») was the choice at the top again under another
name. Under it stand the
set, then the groups «Кто решает» («Who decides»), a row per point with «Агент | Человек»
(«Agent | Person»), «Очередь и сроки» («Queue and periods»), the queue and triage switches and
four number fields, «Метки» («Labels») and, in a space, «Место запуска» («Launch place»). What
«Агент» and «Человек» mean is said once, under the group's name: said under each of the nine rows,
it was nine copies of two sentences between the names a reader compares. A number has its unit
beside its field and no sentence repeating it. The two conditions of the triage reminder stand set
in under its switch, and only while it is on. The set is four segments, and values that match none light a fifth, «Свой» («Your own»), which
is there only then; what a set would change, and
«Применить» («Apply»), the one filled button here, stand under it once another set is picked, and the applied set takes the
focus. When the rows match none, the hint also names the closest set and counts the rows that differ,
and each of those rows says in quiet ink the value that set gives it. In a space a row draws its
choice too, standing on the value in force, so what the space does is read down one column. A
row that inherits says nothing about it; changing its choice makes the value the space's own, its
name then carries a quiet «своё» («own») and beside the choice stands the way back with what it
returns to, «Вернуть общее: Человек» («Use shared: Person»), which leaves with the press, the
focus going to the choice. Behind an «Own value» switch on each row the page repeated those words
fifteen times and hid every choice. A set chosen in a space gives every row a value
of the space's own. Labels lists only those with a rule or a description — whether their
findings are ready at once, and a description field — and «Добавить правило метке» («Add a rule
to a label») finds one among the labels the scope's work carries, for a rule of all spaces those
of every one, or takes it typed whole. A
rule's two fields inherit one by one: changing one in a space leaves the other as the space's own
record has it, so a field the space never set keeps following the shared rule. In the shared
scope a rule has «Убрать правило» («Remove rule»); its row leaves with the server's answer, the
focus going to «Добавить правило метке», and a refused removal keeps the row with the reason
under it. A space gives its rule back as any other row, the button naming each field it takes:
«Вернуть общее: Сразу готовы, описание» («Use shared: Ready at once, description»). Every
change is written at once and nothing is disabled while it is out; a number is written when its
field is left or Enter is pressed. A newer change replaces only the waiting change of its own
row, so changing a second row never drops the first. A save that does not hold puts back the
value the server last confirmed and says why under its row, focus staying on the control. The
launch place, «Из пространства | Из проекта карточки» («From the space | From the card's
project»), is a field of the space's own record: it writes, takes back and refreshes on its own,
and a refused participation write never touches it. A first read that fails says «Не удалось
прочитать настройки участия» with a retry.

## Accessibility

The target is WCAG 2.1 AA: full keyboard reach, a visible focus ring, semantic
headings and controls, a text equivalent for every chart, honored
reduced-motion, and correct behavior when text is scaled. Color is always
doubled by text or shape and is never the only carrier of a state.

Under a preference for reduced motion nothing changes by a transition, and an animation
lasts an instant and runs once (`shell.css`): what is shown again stands in the frame that
shows it, so focus sent to a control coming back from `visibility: hidden` lands on it.
Transitions of an instant instead gave every property of every element one, begun at the
value being left: leaving an answer's change form dropped the focus on the page, a dialog
held where it stood sat at its room's top for a frame, and a measured width eased.

The focus ring is drawn on `:focus-visible` alone: where the keyboard put focus,
and where the interface moved it in answer to something — how a question ended,
the next question, why a send failed — when a key, and not a press, was the last input
before the move (`moveFocus`), so a keyboard user still sees where focus went. After a
press of a mouse, pen or finger the interface moves focus just the same, for a screen
reader and the next Tab, and draws no ring: the last press or key decides, and a pointer
passing over the page does not. Its distance from the control is a token, as its width is
(`check:ui-system` refuses a literal), and a page that scrolls keeps the ring's room at its edges
(`--size-focus-margin`), so the control Tab brings into sight shows its ring whole. The row a
list is on — a menu's entry, a choice's option, a filter's value, a result of the finder, a
suggestion of the editor — wears the same ring inside its edge after a key, whether it holds
focus or the field over it does and names it (`highlightedRow.css`), and only its ground under
the pointer: that ground is far under 3:1 from the list, and three of these lists had nothing
else. A forced palette, which draws no grounds, keeps the ring for both. Where a narrow pane lays a
bar's controls in other lines than the markup has them in, Tab walks the lines as they stand
(`reading-flow`): in the phone's bar over the board it went from the second line back up to the
new task. A landing at the end of
a round trip yields to the person: if
they moved focus themselves after the action began, into a field to type or to another control,
focus stays where they put it. A control that any wait disables, for a write or for a read, in a
dialog as in a card, a page's form or the rail, takes the focus back once the wait ends, brought
into sight in its scroller should what the wait showed above it have pushed it out, unless the
person has put it somewhere since, and stays disabled meanwhile, and after a write that went
through until what it changed has been read again, so a second press sends nothing: a refused
tick of a step's box, a link's remove, Stop, a report made the outcome, a reply sent from its
mark, a commit's Attach, a failed knowledge search, a chain's Retry, Check again in Diagnostics
and the connection's Refresh all left focus on the page, and so did a tick that went through. A
control that went with what it stood in, whatever took it — Retry with the failure it answers, a
row with its list, a way out with the link it led out of — hands the focus to the nearest part
still on screen around its place: its row, its section, its panel, by the part's own heading
where that is in sight. So focus never stands on the page itself, where a view's keys go unheard,
and one rule for the whole app keeps it (`keepFocus`): a view says where focus goes only where it
knows a better place. That place is given without a scroll and until a landing has a better one,
it is ringed as a landing is unless it is a whole view or runs past the window, and the browser
suite fails any test of the app in which focus was lost. Of the controls a wait takes away, one
the wait only hid, as the chain's
Retry is hidden while its read waits, takes it back once it stands again. A thread's form the
write closes as it answers, a reply's or the points made steps, takes its focus with it while
what opened it waits disabled on the read, so the thread holds the focus, the comment's sheet
or the question, until the card is read again, and the reply written or the icon that opened
the form takes it then. A press of the pointer
rings nothing it lands on, including an element only the interface focuses. The interface takes
focus to a whole and not to a line of words that only says something about it: how a question
ended, its passed deadline and its title in the list of everything waiting
describe or name the question, which takes the focus
and the ring. Words that stay where focus lands, because taking it to their whole would send
the next Tab to the start of a long form — why a write or a read did not go through, a reply
just written, a list's heading — carry `.focus-landing` from `base.css`: the ring stands 4px
clear of the words and turns at a control's corner, so one line never closes into a capsule.
Wherever the interface puts focus (`placeFocus`; lint refuses a bare `focus()` in the app), a
frame that scrolls sideways moves only as far as it must to show what takes focus and its ring,
by the nearest edge, and not at all when that is in sight; up and down it is shown as the
browser shows it. Opening the board's folded column at 390px once slid the board 441px to
centre the button that folds it again, and the tiles' links went off the screen; held where
it stood instead, the board left that column, the button and its ring past its end. So the
board brings a column it opens or folds in whole by its nearest edge before focus lands on
what undoes it, and a walk with the arrows takes a frame across as far as the place walked to
needs. A text field shows focus by turning its own
edge the focus colour, for a press as for Tab, and that colour holds 3:1 on every
ground and fill it stands against.

A forced palette clears every background, so a mark drawn as a fill — a status disc,
a switch's knob, a grip — names a system colour itself and stands out of the palette's
reach with `forced-color-adjust: none`: `CanvasText` for a mark that says a state,
`Highlight` for what is chosen. The palette has no colour for danger; a failure keeps
its disc and its edge in the palette's ink, and its words say the rest. What is told apart
by its ground alone — a tile, a column, a sheet, a chip or a toggle at rest — loses its
bounds with that ground, so it draws its edge in the palette's ink instead. A surface draws a
1px `CanvasText` border, because what is laid out inside it cannot cover a border: the
workspace panel's edge drawn as an outline inside it was lost under the board's own opaque
ground. A control draws a `ButtonText` outline inside itself, where it takes no room. The
keyboard's ring stands apart from such an edge, never on it, where in the same ink it only
thickened the line: a control's ring 2px outside it, and a tile's, which its column would
clip outside, 2px inside its edge in `Highlight`.

Russian and English are equal layout cases, not a base language and a
translation: a rule that only holds while the shorter string is on screen does
not hold.

## Recurrence prevention

Automated UI-system checks must discover new Vue files, not rely on a fixed file
list. They reject raw selects, local SVG ownership, ad-hoc dialog/listbox
semantics, obsolete palette aliases, gradients, direct overlay hosts outside
their narrow primitive owners, self-justifying negative disclaimers, and vague
product-quality claims. Component tests prove behavior; targeted
Playwright checks verify one representative production slice and important
breakpoints. Screenshots are evidence, not the acceptance oracle by themselves.

Only `shared/lib/treeRows.ts` writes the `treegrid` role, `aria-level`,
`aria-setsize` and `aria-posinset`. `check:ui-system` rejects those names in
any other file, whether in markup, in script or as DOM properties. A component
binds them whole from that file, and the inline-style guard reads that binding
as carrying no style. With a second writer, two parts of the screen could
disagree about where a row stands.

Three machines enforce this document and they do not overlap. stylelint owns
what a single declaration may say — the values a property is allowed to carry.
`check:ui-system` owns everything a per-declaration linter cannot see:
composition, which file may author which primitive, which tier a token belongs
to, the drawn-line ledger, and invariants that span files. `check:tokens`
compares generated output with tracked copies. `tokens:sync` writes updates.

When a rule is expressible as a value list it belongs to stylelint, so that a
violation has one owner and one message; the three-stop weight scale stays with
the guard because it is a numeric range with an `@font-face` exception that no
value list can state. `tests/styleRules.test.ts` asks the real linter with the
real config, because a configured rule that never runs reports the invariant as
held. What the tests keep is what none of the three can decide: whether two
zones are far enough apart to be two zones, whether a card still reads on its
lane and a lane on the panel, whether text and the meaning colours read on
every ground they stand on, whether a hue still means one thing, and whether
the drawing in three renderers is still one drawing.
