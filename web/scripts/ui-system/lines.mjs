/**
 * The line budget and the control-size band.
 *
 * A drawn line is a decision, so each file has a number of them it may spend; a
 * hairline used as a gap or a rule used as a ground is the same decision in
 * disguise. A control's height comes from the scale, not from a literal.
 */

import { uncommented } from './comments.mjs'
import { SEMANTIC_COLOR_NAMES } from './semantic-colors.mjs'

/**
 * The colours a drawn line may be, all under one namespace.
 *
 * The alternation used to carry `--border-subtle`, `--border-strong` and a
 * `--status-*` family as well: six names for tokens the palette does not
 * declare, kept alive here because a regex over names cannot notice that. The
 * shared `--color-` prefix is what makes the list short enough to read, and
 * `check:ui-system` already fails on a token used but never declared, so the
 * dead branches were guarding nothing. The meaning colours — a status edge —
 * come from the one family list, so a new one is a line colour the moment it
 * is a meaning colour.
 */
const LINE_TOKENS = new RegExp(
  String.raw`var\(\s*--color-(?:rule(?:-strong)?|tooltip-border|${SEMANTIC_COLOR_NAMES}|action-primary|navigation|graph-line(?:-muted)?)\b|currentcolor`,
  'i',
)

const LINE_DECLARATION =
  /(?:^|[{;])\s*border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?\s*:\s*([^;{}]+)/gi

export const LINE_BUDGET = new Map([
  // The shell. Its floating notice (overlay) is `AppNotice`; the skip link that
  // surfaces over content on focus (overlay) is in `base.css`. The rail's footer
  // divider is on the rail now: `shell.css` used to draw it from outside the
  // component it separates, and drew nothing else.
  ['app/components/AppNotice.vue', 1],
  ['app/styles/base.css', 1],
  // The workspace panel's edge in a forced palette (below).
  ['app/App.vue', 1],
  ['widgets/app-nav/components/AppNav.vue', 1],

  // Shared primitives. Fields keep their interactive edge; floating surfaces
  // keep the hairline that stops them melting into what they cover; internal
  // header and footer rules divide regions that share one ground. CountBadge's
  // ring is an optical cutout against the icon it overlaps, SemanticState's
  // dot draws itself in currentcolor, and PlatformStatePanel carries two status
  // edges (failure panel, degraded banner).
  ['shared/ui/VTextInput.vue', 1],
  // A choice's list, carried out of its trigger: the overlay's edge and its search field's.
  ['shared/ui/choiceList.css', 2],
  ['shared/ui/CommandList.vue', 1], // Search field edge; results use tone and a focus outline.
  ['shared/ui/OptionGroups.vue', 1], // Overlay edge of the list a field drives.
  ['shared/ui/MarkdownEditor.vue', 1], // The one field edge, around toolbar, text and foot.
  ['shared/ui/MarkdownSuggestions.vue', 1], // Overlay edge of the # list floating over the text.
  ['shared/ui/CountBadge.vue', 1],
  ['shared/ui/SmallMultiples.vue', 1], // The floor each small chart stands on, as a baseline.
  ['shared/ui/RankedBars.vue', 1], // The rule a list of free text sets its rows apart under.
  // The edge of the part the timeline's overview shows, which must stand at 3:1 over its ground.
  ['shared/ui/TimelineOverview.vue', 1],
  ['shared/ui/DialogFrame.vue', 2],
  ['shared/ui/DrawerFrame.vue', 1],
  ['shared/ui/PlatformStatePanel.vue', 2],
  ['shared/ui/InfoTip.vue', 1],
  ['shared/ui/OverlayHeader.vue', 1],
  // A drawer's overlay edge, on the side it opens towards: the end drawer's start, the
  // start drawer's end.
  ['shared/ui/overlayHost.css', 2],
  // The divider between two panes on one ground, and the edge of a pane beside a dialog,
  // which is a frame as the dialog is.
  ['shared/ui/OverlayPane.vue', 2],
  ['shared/ui/ReferencePreview.vue', 1], // Overlay edge of the card a reference shows on hover.
  ['shared/ui/searchCombobox.css', 2], // The field's edge, and the overlay edge of its list.
  ['shared/ui/SemanticState.vue', 1],
  // A chart's tick of the period it is compared with, and its key in the legend: an edge in the
  // text's ink told from the stack by its drawing, not a hue. The border is the drawing itself.
  ['shared/ui/periodPlot.css', 1],
  ['shared/ui/ChartLegend.vue', 1],
  ['shared/ui/TooltipHost.vue', 1], // Overlay edge of the window's one hint.
  ['shared/ui/WholeText.vue', 2], // Two sides of the hint's tip pointing at its table row.
  ['shared/ui/VMenu.vue', 1], // Overlay edge of a menu floating over what it acts on.
  // Markdown in free text: a quote's edge (the step quote's own), a thematic
  // break and a table's row dividers, which is what a reader expects of each;
  // and in a document, the start and end edges of a frame that scrolls, drawn
  // only on the side where more of it is hidden (status edges of the frame).
  ['shared/ui/RichBlocks.vue', 5],

  // Widgets and pages: row and section dividers, table header rules, sticky
  // edges, timeline spines — plus status edges where a state names itself.
  // GraphView keeps the pan viewport frame, the floating flow controls and a
  // legend glyph whose border is the drawing itself.
  ['features/input-requests/components/RequestFold.vue', 1], // A reply's rule, as a quote's.
  // The row dividers of what a close lists: the work a goal's cancel closes, and what closed
  // under a goal without being done, rows of a reference and its words that air alone ran together.
  ['features/work-item-closing/CancelGoalDialog.vue', 1],
  ['features/work-item-closing/ConfirmCloseDialog.vue', 1],
  // A checklist step's box, on the card and in the window that confirms a close against it.
  ['entities/work-item/components/StepMark.vue', 1],
  ['features/input-requests/components/RequestFieldAnswer.vue', 1], // A comment's rule, as a quote's.
  ['features/input-requests/components/RequestHistory.vue', 1], // A replaced answer's, the same.
  // The divider between a review's points, and the thread's rule their fields hang behind.
  ['features/input-requests/components/RequestVerdictRow.vue', 2],
  // Settings General uses one earned divider between its preference groups
  // and one row family; a tab's sheet keeps its edge in a forced palette.
  // Diagnostics uses section and row dividers, plus status edges for
  // initial-load and refresh failures.
  ['pages/settings/components/SettingsGeneral.vue', 1],
  ['pages/settings/components/SettingsSheet.vue', 1],
  ['pages/settings/components/SettingsRow.vue', 1],
  ['pages/settings/components/installation-health.css', 1],
  // The status edge of the note that the period before could not be read, as the degraded banner's.
  ['pages/analytics/components/SpendingUnread.vue', 1],
  // The divider between two quota windows of one account side by side: air alone left the moments
  // ending one window's axis and starting the next reading as one axis.
  ['pages/analytics/components/QuotaAccount.vue', 1],
  // Planning's own surfaces. Overview divides the facts from the record; the
  // list's sticky header stands on the rule that stops it melting into row one.
  ['widgets/work-item-inspector/components/InspectorFactRows.css', 1], // Separate the people and their status from editable properties.
  ['widgets/work-item-inspector/components/InspectorFacts.css', 1], // Separate usage totals from the item facts.
  ['widgets/work-item-inspector/components/InspectorDiscussion.vue', 1], // Frozen step quote.
  ['widgets/work-item-inspector/components/InspectorCommentThread.vue', 1], // A comment's frozen step quote.
  ['widgets/work-item-inspector/components/InspectorMentionLine.vue', 1], // The quote of another item's words.
  ['widgets/work-item-inspector/components/InspectorThreadReplies.vue', 1], // What ties replies to their root.
  ['widgets/work-item-inspector/components/InspectorSummary.vue', 1],
  ['widgets/work-item-inspector/components/InspectorExecution.vue', 1],
  // The block a link in a document landed on, marked by the selected tone and this edge.
  ['widgets/document-viewer/components/DocumentText.vue', 1],
  // The branch map's task readout floats over the lanes beside it (overlay).
  ['widgets/work-item-inspector/components/ChainBranchTip.vue', 1],
  ['widgets/work-item-views/components/WorkItemList.vue', 2],
  // The list's find bar floats over the rows it searches (overlay).
  ['widgets/work-item-views/components/WorkItemListFindBar.vue', 1],
  ['widgets/work-item-graph/components/GraphView.vue', 1],
  // Graph cards need a neutral boundary where dependency wires meet their edges. The ring
  // round a card an agent works on now (status edge) is a drawn stroke, not a border, so its
  // width keeps its fraction of a pixel at any zoom.
  ['widgets/work-item-graph/components/GraphNodeCard.vue', 1],
  ['widgets/work-item-graph/components/GraphControls.vue', 2],
  // The graph's key draws its line glyphs and the chevron that stands on a line; each border
  // is the drawing itself.
  ['widgets/work-item-graph/components/GraphLegend.vue', 2],
  // A frame's progress in a forced palette, where hues are gone: work begun is a
  // dashed run of the edge (status edge), told from the filled run of work done.
  ['widgets/work-item-graph/components/GraphFrameProgress.vue', 1],

  // A forced palette clears every ground, so a surface told apart by its ground
  // alone draws its edge in the palette's ink there and nowhere else: the panel
  // above, the settings sheet, and the list (beside its sticky rule), its columns,
  // a column folded to its strip, the cells of an epic's row and its tiles. A border,
  // because an outline drawn inside lay under an opaque ground the surface holds and
  // was lost.
  ['widgets/work-item-views/components/WorkItemColumn.vue', 1],
  ['widgets/work-item-views/components/WorkItemColumnFold.vue', 1],
  ['widgets/work-item-views/components/WorkItemLaneCell.vue', 1],
  ['widgets/work-item-views/components/WorkItemTile.vue', 1],
])

/**
 * The lines one file actually draws, and the ones drawn in an unnamed color.
 *
 * A transparent border is a reserved slot rather than a line, so it is not
 * counted -- unless it names a rule token, in which case it is a line whose
 * author meant it to show under some state.
 */
function drawnLines(file, source) {
  let drawn = 0
  const violations = []
  for (const match of source.matchAll(LINE_DECLARATION)) {
    const value = match[1]
    if (!/\b(?:solid|dashed|double)\b/i.test(value)) continue
    if (/\btransparent\b/i.test(value) && !LINE_TOKENS.test(value)) continue
    // Nor is one of no width: the reset that gives every element a solid style to colour later
    // (`base.css`) draws nothing. Its comment hid it from this count until comments were read out.
    if (/(?:^|\s)0(?:px)?(?=\s|$)/.test(value)) continue
    drawn += 1
    if (!LINE_TOKENS.test(value)) {
      violations.push(
        `${file}: a drawn line names a rule token or a status color; got "${value.trim()}"`,
      )
    }
  }
  return { drawn, violations }
}

/**
 * The entries a ledger keeps for files the scanned tree does not have.
 *
 * A ledger is exact in both directions only if a file that disappeared counts as
 * lines that disappeared. Scanning the files that exist never visits the entry of
 * one that does not, so twenty-four entries outlived the screens they described
 * — retired modules and a deleted inspector head among them — and any of those
 * paths coming back would have inherited a budget nobody had argued for.
 */
export function staleEntries(sources, budget, ledger) {
  const present = new Set(sources.map(({ file }) => file))
  return [...budget.keys()]
    .filter((file) => !present.has(file))
    .map((file) => `${file}: ${ledger} keeps an entry for a file the tree does not have; remove it`)
}

export function scanBorderBudget(sources, budget = LINE_BUDGET) {
  const violations = staleEntries(sources, budget, 'LINE_BUDGET')
  for (const { file, source } of sources) {
    if (!/\.(?:vue|css)$/.test(file)) continue
    // A line in a comment is not drawn, and the ledger counts what is.
    const reading = drawnLines(file, uncommented(file, source))
    violations.push(...reading.violations)
    const allowed = budget.get(file) ?? 0
    if (reading.drawn === allowed) continue
    violations.push(
      `${file}: draws ${reading.drawn} border line(s), the ledger says ${allowed} — separation is tone and air; an earned line (divider, field, overlay edge, status edge) is recorded in LINE_BUDGET with its role`,
    )
  }
  return violations
}

/**
 * The second line system, the one the ledger could not see.
 *
 * `LINE_BUDGET` counts what a file draws with `border`, which is what makes
 * every hairline an argued exception with a named role. A container that sets
 * its gap to one pixel and paints `--color-rule` behind its children draws exactly
 * the same hairlines — one per seam, and a list of eight rows draws seven —
 * for nothing, because the ledger reads borders. Seven containers were doing
 * it across five files, which is why the interface read as ruled everywhere
 * while the ledger said the product drew barely a line.
 *
 * The pair is what makes it a line: a `--color-rule` ground alone is the neutral fill
 * of a 7px status dot, and a hairline gap alone shows whatever is behind. Both
 * together is a grid of seams.
 */
const HAIRLINE_SEAM_GAP = /(?:^|[;{])\s*(?:row-|column-)?gap\s*:\s*[^;{}]*var\(\s*--space-hair\s*\)/
const RULE_AS_GROUND =
  /(?:^|[;{])\s*background(?:-color)?\s*:\s*var\(\s*--color-rule(?:-strong)?\s*\)/
/**
 * The declarations a rule makes itself, with every nested rule taken out.
 *
 * A depth scan rather than a substitution. `/[^{}]*\{[^{}]*\}/` looks like it
 * removes a nested rule, and it removes the parent's declarations along with it:
 * the leading `[^{}]*` is greedy and reaches back to the start of the body.
 * Dropping the nested selector matters too — leave `& > .cell` behind and it
 * runs into the next declaration, which then no longer follows a `;`.
 */
function ownDeclarations(body) {
  let depth = 0
  let kept = ''
  for (const character of body) {
    if (character === '{') {
      if (depth === 0) kept = kept.slice(0, kept.lastIndexOf(';') + 1)
      depth += 1
    } else if (character === '}') {
      depth -= 1
    } else if (depth === 0) {
      kept += character
    }
  }
  return kept
}

/**
 * Every rule in a stylesheet, at any depth, paired with its own declarations.
 *
 * This used to be one regex, `/([^{}]*)\{([^{}]*)\}/g`, which can only read a
 * flat stylesheet: a rule containing another rule does not match it. Under
 * native nesting that regex found nothing at all and the guard reported a clean
 * pass, which is the worst way for a check to fail. A brace walk has no opinion
 * about depth.
 */
function* eachRule(css) {
  const open = []
  let mark = 0
  for (let index = 0; index < css.length; index += 1) {
    const character = css[index]
    if (character === '{') {
      open.push({ selector: css.slice(mark, index), start: index + 1 })
      mark = index + 1
    } else if (character === '}') {
      const rule = open.pop()
      if (rule) yield { selector: rule.selector, body: css.slice(rule.start, index) }
      mark = index + 1
    }
  }
}

export function scanHiddenRules(sources) {
  const violations = []
  for (const { file, source } of sources) {
    if (!/\.(?:vue|css)$/.test(file)) continue
    for (const { selector, body } of eachRule(uncommented(file, source))) {
      const declarations = ownDeclarations(body)
      if (!HAIRLINE_SEAM_GAP.test(declarations) || !RULE_AS_GROUND.test(declarations)) continue
      const rule = (selector.split('\n').pop() ?? '').trim().replaceAll(/\s+/g, ' ')
      violations.push(
        `${file}: ${rule} draws a hairline at every seam by letting a rule-colored ground through a one-pixel gap, and the line ledger counts none of them; separate with air and a ground of its own`,
      )
    }
  }
  return violations
}

/**
 * How tall a control stands, from the two tokens that say it.
 *
 * The type ramp, the spacing ladder, the radii and the motion scale all became
 * tokens with a linter behind them. Height never did, so it drifted the way
 * every one of those had drifted before someone froze it: 44px was written out
 * in twenty-four places, and where a control could not afford 44 the file
 * invented 30, 32, 36, 38 or 52 on the spot. The visible cost was a 48px tab
 * track standing beside a 44px button in the same toolbar — a wrapper is taller
 * than what it wraps whenever the inner element owns the height.
 *
 * The band is 28-56px, which is the range a control occupies: below it are
 * dots, badges, hairlines and glyphs, above it are panels, rows and charts.
 * Inside it a literal is almost always a control that has opted out of the
 * scale, so the remedy is `--size-control-height`, `--size-control-height-compact`, or
 * `--size-control-target` where the number is the pointer area rather than the
 * drawing.
 *
 * The ledger is exact in both directions, like `LINE_BUDGET`: a file that
 * writes one more literal fails, and one that writes fewer fails until its
 * entry is corrected. What it holds today is the debt this pass did not
 * reach — screens outside the reviewed surfaces — recorded so it cannot grow.
 */
const CONTROL_SIZE_DECLARATION =
  /(?:^|[{;])\s*(?:(?:min-)?(?:height|block-size)|--size-[\w-]*(?:control|filter)[\w-]*)\s*:\s*(\d+)px\s*(?=[;}]|$)/gm

const CONTROL_BAND = { low: 28, high: 56 }

export const CONTROL_SIZE_BUDGET = new Map([
  // The grip of an edge that resizes, 56px: a mark standing in a 12px hit area and no
  // control's height, the one size the two tokens do not describe.
  ['shared/ui/OverlayResizer.vue', 1],

  // The debt. Every entry is a control that named its own number before the
  // tokens existed; card #333 empties this list. Nothing here is a new
  // decision — the counts are what the tree already writes.
  //
  // Settings came off it by asking what its 52px was for: a row holding one line
  // of text and a checkbox, with 8px of padding beside the number that supplied
  // the rest of the height. The height is the line and the air around it, so it
  // is the padding, and the ledger is exact in both directions — which is how
  // removing the literal shows up here as a failure until this entry goes too.
  ['widgets/work-item-graph/components/GraphControls.vue', 1],
])

export function scanControlSizes(sources, budget = CONTROL_SIZE_BUDGET) {
  const violations = staleEntries(sources, budget, 'CONTROL_SIZE_BUDGET')
  for (const { file, source } of sources) {
    if (!/\.(?:vue|css)$/.test(file)) continue
    if (file === 'app/styles/tokens.css') continue
    let literals = 0
    for (const [, value] of uncommented(file, source).matchAll(CONTROL_SIZE_DECLARATION)) {
      const size = Number(value)
      if (size < CONTROL_BAND.low || size > CONTROL_BAND.high) continue
      literals += 1
    }
    const allowed = budget.get(file) ?? 0
    if (literals !== allowed) {
      violations.push(
        `${file}: writes ${literals} literal control height(s) in the ${CONTROL_BAND.low}-${CONTROL_BAND.high}px band, the ledger says ${allowed} — name --size-control-height, --size-control-height-compact, or --size-control-target for a pointer area`,
      )
    }
  }
  return violations
}

/**
 * The layer order. A file may import from a layer strictly below its own and
 * from nowhere else, which is what makes any layer removable from the top
 * without touching what is underneath it.
 */
