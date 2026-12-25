/**
 * The facets of a work item, and for each surface whether it prints one.
 *
 * Every surface used to decide for itself, in its own strings: the tile wrote
 * the priority word and the kind word and «можно брать» on one crowded line,
 * the list appended the kind after the title, the graph printed readiness in
 * bold, the card laid five facts out as an equal-weight grid. Defaults were
 * printed as if they were news — «Средний» on most tiles, «можно брать» on
 * nearly every tile of the two columns where it can be true at all — and a
 * type looked exactly like a tag.
 *
 * Here a surface asks one question, "do I print this facet for this item?",
 * and gets back what to draw: a glyph, a word, the tone the state owner gives
 * it, and the filter token a click adds. The rules are data, one row per facet
 * and one cell per surface, so a surface never re-derives them. Colour is
 * never named here: a mark carries the `uiSystem` pair, and the component
 * that draws it asks `uiSystem` for the tone. A kind says what an item is rather
 * than how it stands, so it has no tone: its mark carries the kind as its `ink`,
 * and its colour is the custom property the owner can set.
 */

import type { OutcomeKind } from '@/entities/work-item/composables/useOutcomeWords.ts'
import { executorOf, executorWords, holderGlyph } from '@/entities/work-item/utils/facetExecutor.ts'
import type { Executor, SessionDoing } from '@/entities/work-item/utils/facetExecutor.ts'
import { labelMarks } from '@/entities/work-item/utils/labelMarks.ts'
import { stateMark } from '@/entities/work-item/utils/standingMark.ts'
import type { StateSubject } from '@/entities/work-item/utils/standingMark.ts'
import { isSummarized, summarizedMark } from '@/entities/work-item/utils/summarized.ts'
import { withheldMark, withheldReason } from '@/entities/work-item/utils/withheld.ts'
import type { HeldBackSubject } from '@/entities/work-item/utils/withheld.ts'
import type { WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { holderTitle } from '@/shared/lib/sessionNames.ts'
import { standingOf } from '@/shared/lib/standing.ts'
import type { NamedState } from '@/shared/lib/stateNames.ts'
import type { IconName, SemanticStatePair } from '@/shared/lib/uiSystem.ts'

/**
 * `chain` is a member row of a card's chain: a list of items that holds no facets
 * but readiness. `lane` is the head of a goal's row on the grouped board.
 * `preview` is the card that a reference in text shows while the pointer rests on
 * it: nothing beside the reference says anything about the item, so it answers
 * what the item is and where it stands, and every mark keeps its word, because
 * the card is read rather than pressed and a glyph alone would bring a second,
 * native hover text over it.
 */
export type FacetSurface =
  'tile' | 'list' | 'graph' | 'card' | 'finder' | 'chain' | 'lane' | 'preview'
export type FacetId =
  'kind' | 'priority' | 'state' | 'readiness' | 'outcome' | 'labels' | 'holder' | 'parent' | 'steps'

/**
 * What a surface knows of an item. A board, a list and a graph hold the whole
 * brief; a search result holds its kind, its priority and its state, and
 * nothing else. A fact the subject does not carry prints nothing rather than a
 * default it would be mistaken for.
 */
export type FacetSubject = Pick<WorkItemBrief, 'kind'> &
  StateSubject &
  Partial<
    Pick<
      WorkItemBrief,
      | 'checklist'
      | 'claim_ref'
      | 'claim_state'
      | 'labels'
      | 'last_claim_ref'
      | 'left_with_summary'
      | 'parent_id'
      | 'priority'
      | 'workable'
      | 'withheld'
    >
  >

/** What a surface knows about an item that the item itself does not carry. */
export interface FacetContext {
  /** The board is grouped by goal, so the lane already names the parent. */
  grouped?: boolean
  /** Whole chips that fit beside the disclosure before it opens. */
  labelRoom?: number
  labelsExpanded?: boolean
  /**
   * What an agent's session is doing on the item now, as the read model's `live_work` says
   * it; absent or null when no session is at it.
   */
  live?: LiveWork | null
  /** What a wait brought to a ready task (`useOutcomeWords`); absent for none. */
  outcome?: { how: OutcomeKind; words: string }
  /**
   * The parent's kind, from the same record the reference comes from: any item may hold
   * others, so the card names the parent by what it is rather than by one word for them all.
   */
  parentKind?: WorkItemBrief['kind'] | null
  /** The parent's reference, which the brief carries only as an id. */
  parentReference?: string | null
  /**
   * The reference of an open item that blocks this one, or null for none.
   * The brief carries no blockers; the caller reads them from the links.
   */
  waitingOn?: string | null
  /** Why a task at work stands with nobody on it (`useWaitWords`); empty or absent for none. */
  waits?: string
  /** The inline size of the container the item is drawn in, in px. */
  width?: number
}

/**
 * How a surface prints one facet.
 *
 * `glyph` is the glyph alone with its word as the accessible name and the
 * hover text; `word` is the word alone; `glyph-word` both. `chips` is a row of
 * label chips and `action` means the surface says it through its primary
 * action rather than a mark.
 */
export type FacetForm = 'glyph' | 'word' | 'glyph-word' | 'chips' | 'action'

export interface FacetRule {
  form: FacetForm
  /** The surface prints this facet even when nothing holds it (a column). */
  always?: boolean
  /**
   * The holder is drawn as its executor: the glyph of the client that holds the item and
   * what its session is doing, and nothing where no session stands behind the claim.
   */
  executor?: boolean
  /** Not on the grouped board, whose lane says it. */
  flatOnly?: boolean
  /**
   * The facet can stand by the reference as its glyph, apart from where the surface prints
   * it: the list does so once the facet's column has folded away for want of room.
   */
  lead?: true
  /** Chips before the rest fold into «+N». */
  limit?: number
  /** Below this container width the facet does not print. */
  minWidth?: number
  /** Only these values print; absent prints every value the facet has. */
  only?: readonly string[]
  /** Not on a finished or cancelled item. */
  openOnly?: boolean
  /**
   * The mark is read, not pressed: a click on it adds nothing to the filter.
   * A tile and a graph node are one open target each, and a glyph that
   * filtered spent a 28px pointer box of a line that has to hold the
   * reference and what stops the work. The list, the card and the bar's
   * filter menu filter by the same values.
   */
  plain?: boolean
  /** When this facet prints, it takes the place of `state`. */
  replacesState?: boolean
  /**
   * The form draws the mark's short words where it has them — a waiting mark
   * the reference it waits on — and keeps the whole words as its name and
   * hover text.
   */
  terse?: boolean
}

/** The kinds a surface marks apart from the norm, a plain task. */
const GLYPH_KINDS = ['bug', 'goal', 'stage', 'improvement']
/** The categories that say work has moved; a goal derives two more of its own. */
const MOVED_STATES = ['active', 'review', 'blocked', 'completed', 'cancelled']

/**
 * Which surface prints which facet, and how. A surface that has no cell for a
 * facet never prints it. This is the table of the design specification's
 * §3.2, cell for cell.
 */
const FACET_RULES: Readonly<Record<FacetId, Partial<Record<FacetSurface, FacetRule>>>> = {
  // Kind carries no tone, only its own ink. A plain task is the norm, so only the card and a
  // choice of kinds mark it.
  kind: {
    tile: { form: 'glyph', only: GLYPH_KINDS, plain: true },
    list: { form: 'glyph', only: GLYPH_KINDS },
    graph: { form: 'glyph', only: GLYPH_KINDS, plain: true },
    card: { form: 'glyph-word' },
    finder: { form: 'glyph', only: GLYPH_KINDS },
    preview: { form: 'glyph-word', only: GLYPH_KINDS },
  },
  // A tile says every priority by its mark: with medium left out, a card with none read as one
  // whose priority nobody set. The list's column says the word, in its tone, and where it has
  // folded away the mark follows the reference (`lead`). A node and a finder row are read for
  // something else and keep to what presses.
  priority: {
    tile: { form: 'glyph', plain: true },
    list: { form: 'word', always: true, lead: true },
    graph: { form: 'glyph', only: ['high', 'urgent'], plain: true },
    card: { form: 'glyph-word', always: true },
    finder: { form: 'glyph', only: ['high', 'urgent'] },
    // A preview leads with what is news about an item; low, like medium, is not.
    preview: { form: 'glyph-word', only: ['high', 'urgent'] },
  },
  // The board's column already says the state. A goal is no tile, so its row's
  // head says it, but only once it has moved: a goal not started is the norm of
  // a board that holds a hundred of them, and a word per row said nothing.
  state: {
    lane: { form: 'glyph-word', only: [...MOVED_STATES, 'in_progress', 'awaiting_confirmation'] },
    list: { form: 'glyph-word', always: true },
    graph: { form: 'glyph-word', always: true },
    card: { form: 'glyph-word', always: true },
    finder: { form: 'glyph-word', always: true },
    preview: { form: 'glyph-word', always: true },
  },
  // Workable is the norm of the two waiting columns, so the tile and the list print
  // only its exception, an open blocker. The graph mixes every state, so it
  // says workable too, quietly, in place of the state word. The card says it
  // with «Взять».
  readiness: {
    // «Ждёт MAIN-12» does not fit a desktop tile's first line after its glyphs
    // and its own reference, so it folded to the bare glyph and the reference
    // was hover-only. The glyph already says "waiting"; the reference is what
    // the line has to show.
    // A ready tile the queue would not give says why in a word (`withheld`), muted.
    tile: { form: 'glyph-word', only: ['waiting', 'withheld'], terse: true },
    list: { form: 'glyph-word', only: ['waiting'] },
    graph: { form: 'glyph-word', only: ['ready', 'waiting'], replacesState: true },
    card: { form: 'action' },
    // A chain member reads as the norm of its group: workable prints nothing.
    chain: { form: 'glyph-word', only: ['waiting'] },
    // Why an item is not moving, which its state does not say.
    preview: { form: 'glyph-word', only: ['waiting'] },
  },
  // An open task nobody holds whose outcome is written looks like one never begun, and is
  // done twice (`summarized.ts`). Said where work is chosen; the card shows the outcome itself.
  outcome: {
    tile: { form: 'glyph-word' },
    list: { form: 'glyph-word' },
  },
  labels: {
    tile: { form: 'chips', limit: 3 },
    list: { form: 'chips', limit: 2, minWidth: 900 },
    card: { form: 'chips' },
  },
  // A tile and a list row say who holds the item as its executor: the client's glyph, and what its
  // session is doing as the side panel says it, or that the claim is stale; the hover
  // names who. A claim no session holds or proved prints nothing: a person's glyph there
  // said only that a claim existed, on items nobody was working. The name and «Захват
  // устарел» as words were the longest things on the sheet after its title; the card and
  // the hover card say both.
  holder: {
    tile: { form: 'glyph', openOnly: true, executor: true },
    list: { form: 'glyph', openOnly: true, executor: true },
    graph: { form: 'glyph-word' },
    card: { form: 'glyph-word', always: true },
    // Nobody prints nothing; a finished item names who held it before.
    preview: { form: 'glyph-word' },
  },
  // The card's row is named «Родитель» and draws the parent's own kind, as a tile of that
  // item does — the goal's sign for a goal or a stage, the generic parent's for a plain
  // task — before the reference, which the card draws as a link to it. The row once called
  // every parent by the one container word with its sign, whatever the parent was.
  parent: {
    tile: { form: 'glyph-word', flatOnly: true },
    graph: { form: 'glyph-word' },
    card: { form: 'glyph' },
  },
  // A closed item's steps are all done, as the guard on closing asks: on a tile of
  // Done that was a line saying what the column already says.
  steps: {
    tile: { form: 'glyph-word', openOnly: true },
    list: { form: 'word', always: true },
    card: { form: 'word' },
    preview: { form: 'glyph-word', openOnly: true },
  },
}

/**
 * The one order every surface reads a work item's marks in: what the item is —
 * its kind, then its number, which the host draws and `drawHead` places right
 * after the kind — then how much it asks (priority), where it stands (state,
 * an outcome already written, readiness), its labels, who holds it, its parent and
 * its steps. A host chooses
 * which facets a run holds and never their order: `surfaceMarks` sorts them by
 * this list. Surfaces used to order them each their own way — the tile and the
 * list put the priority before the kind and both before the number, the hover
 * card the number first, the graph the priority at its foot.
 */
export const FACET_ORDER: readonly FacetId[] = [
  'kind',
  'priority',
  'state',
  'outcome',
  'readiness',
  'labels',
  'holder',
  'parent',
  'steps',
]

/**
 * The words a mark can say: an i18n key and its parameters, data as it is, or a workflow
 * state, which the reader's language and the owner's choice name.
 */
type FacetMessage = { key: string; params?: Record<string, string | number> }
type FacetText = FacetMessage | { literal: string } | { state: NamedState }

export interface FacetMark {
  facet: FacetId
  /**
   * What a click on the mark adds to the filter, or null when it filters
   * nothing. Kind, priority and labels filter, as the owner decided, except
   * where a surface reads its glyphs rather than presses them (`plain`: a
   * tile and a graph node); the filter model takes every facet, and the
   * bar's menu reaches the rest.
   */
  filter: WorkFilterToken | null
  form: FacetForm
  glyph: IconName | null
  /** The value is the norm or asks for less — medium, low, workable, nobody: a quiet word. */
  quiet: boolean
  /** The word, shown when the form shows it and always the accessible name. */
  text: FacetText
  /** The state owner's pair for this mark; a facet with no colour says so too. */
  tone: SemanticStatePair
  /** The facet's value: a kind, a priority, a category, `ready`/`waiting`, a label. */
  value: string
  /** The kind whose own colour this mark's glyph and word are drawn in. */
  ink?: WorkItemBrief['kind']
  /**
   * What the executor's session is doing, drawn after the glyph as the side panel draws
   * it; absent where the mark says nothing of a session.
   */
  session?: SessionDoing
  /**
   * Shorter words the form draws in place of `text`, which stays the name and
   * the hover text; absent, the form draws `text`.
   */
  short?: FacetText
}

/** A facet that carries no meaning colour, as the state owner says it. */
const PLAIN: SemanticStatePair = { dimension: 'work-item-facet', state: 'plain' }

const KIND_GLYPHS: Record<WorkItemBrief['kind'], IconName> = {
  task: 'kind-task',
  bug: 'kind-bug',
  goal: 'kind-container',
  stage: 'kind-container',
  improvement: 'kind-improvement',
}

/** The glyph of a kind wherever one is named apart from a mark. */
export function kindGlyph(kind: WorkItemBrief['kind']): IconName {
  return KIND_GLYPHS[kind]
}

const PRIORITY_GLYPHS: Record<WorkItemBrief['priority'], IconName> = {
  urgent: 'priority-urgent',
  high: 'priority-high',
  medium: 'priority-medium',
  low: 'priority-low',
}

/**
 * What readiness reads of an item: its state and whether it is workable, and why the
 * queue holds it back where the surface carries that. A chain member carries the first
 * two, so it needs no kind or priority to be given a readiness mark.
 */
export type ReadinessSubject = Pick<FacetSubject, 'open' | 'workable'> & HeldBackSubject

/**
 * Readiness as a facet value: startable, waiting on an open blocker, ready yet held back
 * by the queue for a reason its column does not say (`withheld`), or none of these.
 */
export function readinessOf(item: ReadinessSubject, context: FacetContext = {}): string | null {
  if (!item.open) return null
  if (context.waitingOn) return 'waiting'
  if (item.workable) return 'ready'
  return withheldReason(item) === null ? null : 'withheld'
}

/**
 * The readiness mark one surface prints for an item, or none: the surface's
 * rule decides whether the value prints at all, so a ready item on a surface
 * that prints only the exception returns nothing.
 */
export function readinessMarks(
  item: ReadinessSubject,
  surface: FacetSurface,
  context: FacetContext = {},
): FacetMark[] {
  const rule = FACET_RULES.readiness[surface]
  if (!rule || rule.form === 'action') return []
  const value = readinessOf(item, context)
  const printed = value !== null && (!rule.only || rule.only.includes(value))
  if (!printed) return []
  const reason = value === 'withheld' ? withheldReason(item) : null
  return [reason ? withheldMark(reason, rule.form) : readinessMark(value, rule, context)]
}

function steps(item: FacetSubject) {
  const checklist = item.checklist ?? []
  return {
    done: checklist.filter((step) => step.done).length,
    total: checklist.length,
  }
}

/** The value one facet has on one item, or null when the item has none. */
function valueOf(facet: FacetId, item: FacetSubject, context: FacetContext): string | null {
  if (facet === 'kind') return item.kind
  if (facet === 'priority') return item.priority ?? null
  if (facet === 'state') return standingOf(item)
  if (facet === 'readiness') return readinessOf(item, context)
  if (facet === 'outcome') return isSummarized(item) ? 'summarized' : null
  if (facet === 'labels') return item.labels?.join(',') || null
  if (facet === 'holder') return holderRef(item) || null
  if (facet === 'parent')
    return item.parent_id && context.parentReference ? context.parentReference : null
  return item.checklist?.length ? 'steps' : null
}

/**
 * A width as a surface's facets read it: the widest `minWidth` of its rules the width
 * reaches, or 0. Every facet prints at this width as at the width itself, so what is
 * keyed on it changes only where a width decides what prints, not at every pixel.
 */
export function markWidth(surface: FacetSurface, width: number): number {
  let reached = 0
  for (const rules of Object.values(FACET_RULES)) {
    const step = rules[surface]?.minWidth
    if (step !== undefined && step <= width && step > reached) reached = step
  }
  return reached
}

/**
 * Whether a surface prints a facet for an item. A surface that prints a
 * column (`always`) prints it whatever the value, including none, and says
 * "nobody" or "—" in its own words; every other cell prints only a value the
 * item has and its rule lets through.
 */
export function printsFacet(
  facet: FacetId,
  surface: FacetSurface,
  item: FacetSubject,
  context: FacetContext = {},
): boolean {
  const rule = FACET_RULES[facet][surface]
  if (!rule) return false
  if (rule.minWidth !== undefined && (context.width ?? Infinity) < rule.minWidth) return false
  if (rule.openOnly && !item.open) return false
  if (rule.flatOnly && context.grouped) return false
  const value = valueOf(facet, item, context)
  if (value === null) return rule.always === true
  if (rule.only && !rule.only.includes(value)) return false
  // No session stands behind what the person at this window holds, and it is the one hold they
  // look for: taken from the board, a task said nothing of whose it had become.
  if (rule.executor && executorOf(item, context.live) === null && !isWebAuthor(holderRef(item)))
    return false
  // Where readiness takes the state's place — the graph — the state yields
  // whenever readiness prints.
  if (facet === 'state' && FACET_RULES.readiness[surface]?.replacesState)
    return !printsFacet('readiness', surface, item, context)
  return true
}

export function kindMark(kind: WorkItemBrief['kind'], { form, plain }: FacetRule): FacetMark {
  return {
    facet: 'kind',
    value: kind,
    form,
    glyph: KIND_GLYPHS[kind],
    text: { key: `workItem.kind.${kind}` },
    tone: PLAIN,
    ink: kind,
    filter: plain ? null : { facet: 'kind', value: kind },
    quiet: false,
  }
}

function parentMark(surface: FacetSurface, form: FacetForm, context: FacetContext): FacetMark {
  const value = context.parentReference ?? ''
  const mark = { facet: 'parent', value, form, tone: PLAIN, filter: null, quiet: false } as const
  if (surface !== 'card') return { ...mark, glyph: 'parent', text: { literal: value } }
  // A parent the card cannot place is still a parent, never a goal it may not be.
  const kind = context.parentKind ?? undefined
  const text = { key: kind ? `workItem.kind.${kind}` : 'workItem.parent' }
  return { ...mark, glyph: kind ? KIND_GLYPHS[kind] : 'parent', text, ink: kind }
}

export function priorityMark(
  priority: WorkItemBrief['priority'],
  { form, plain }: FacetRule,
): FacetMark {
  return {
    facet: 'priority',
    value: priority,
    form,
    glyph: PRIORITY_GLYPHS[priority],
    text: { key: `priority.${priority}` },
    tone: { dimension: 'work-item-priority', state: priority },
    filter: plain ? null : { facet: 'priority', value: priority },
    // Low asks for less than medium: in the brighter ink it read as the louder of the two.
    quiet: priority === 'medium' || priority === 'low',
  }
}

function readinessMark(value: string, rule: FacetRule, context: FacetContext): FacetMark {
  const waiting = value === 'waiting'
  const { form } = rule
  const short = waiting && rule.terse ? { short: { literal: context.waitingOn ?? '' } } : {}
  return {
    facet: 'readiness',
    value,
    form,
    glyph: waiting ? 'waiting' : null,
    text: waiting
      ? { key: 'workItem.facet.waiting', params: { reference: context.waitingOn ?? '' } }
      : { key: 'workItem.facet.ready' },
    tone: { dimension: 'work-item-readiness', state: waiting ? 'blocked' : 'ready' },
    filter: null,
    quiet: !waiting,
    ...short,
  }
}

/** The person at this window holds it: a glyph's hint, finished work's fact, or the bare name. */
function yourHold(item: FacetSubject, rule: FacetRule) {
  if (rule.executor) return 'workItem.facet.heldByYou'
  return item.open ? 'requests.you' : 'workItem.previousHolderYou'
}

/**
 * Nobody is said in words. Whoever held finished work is named with the fact's own name, as a
 * card's row has it: a bare name read as somebody still on it.
 */
function holderText(item: FacetSubject, rule: FacetRule, executor: Executor | null): FacetText {
  const holder = holderRef(item)
  if (isWebAuthor(holder)) return { key: yourHold(item, rule) }
  // A glyph alone says its words on hover, where a bare name would not say what it is.
  if (holder && rule.executor)
    return { key: executorWords(executor), params: { holder: holderTitle(holder) } }
  if (holder && !item.open)
    return { key: 'workItem.previousHolder', params: { holder: holderTitle(holder) } }
  if (holder) return { literal: holderTitle(holder) }
  return { key: 'workItem.noClaim' }
}

/**
 * Who the holder facet names: the claim on open work, and on finished work
 * whoever held it when it closed. A close ends the claim, so the server says
 * that holder apart; an item closed while closing still left the claim on it
 * carries no such field, and its claim is that holder.
 */
export function holderRef(item: FacetSubject): string {
  const current = item.claim_ref ?? ''
  return item.open ? current : item.last_claim_ref || current
}

function holderMark(item: FacetSubject, rule: FacetRule, context: FacetContext): FacetMark {
  const stale = item.claim_state === 'stale' && item.open
  const holder = holderRef(item)
  const executor = rule.executor ? executorOf(item, context.live) : null
  return {
    facet: 'holder',
    value: holder,
    form: rule.form,
    glyph: holderGlyph(holder, executor),
    text: holderText(item, rule, executor),
    // Only a stale claim has something to say; a live or unconfirmed one is quiet.
    tone: stale ? { dimension: 'claim-lease', state: 'stale' } : PLAIN,
    filter: null,
    quiet: !holder,
    ...(executor?.session ? { session: executor.session } : {}),
  }
}

/**
 * The marks one facet prints on one surface for one item: none, one, or a
 * chip per label. `action` facets print nothing here, because the surface says
 * them through its primary action.
 */
export function facetMarks(
  facet: FacetId,
  surface: FacetSurface,
  item: FacetSubject,
  context: FacetContext = {},
): FacetMark[] {
  const rule = FACET_RULES[facet][surface]
  if (!rule || rule.form === 'action' || !printsFacet(facet, surface, item, context)) return []
  const { form } = rule
  if (facet === 'kind') return [kindMark(item.kind, rule)]
  if (facet === 'priority') return item.priority ? [priorityMark(item.priority, rule)] : []
  if (facet === 'state')
    return [stateMark(item, form, surface === 'preview' ? context.waits : undefined)]
  if (facet === 'labels') return labelMarks(item, rule, context)
  if (facet === 'holder') return [holderMark(item, rule, context)]
  if (facet === 'readiness') return readinessMarks(item, surface, context)
  if (facet === 'outcome') return [summarizedMark(form)]
  if (facet === 'parent') return [parentMark(surface, form, context)]
  const count = steps(item)
  return [
    {
      facet,
      value: `${count.done}/${count.total}`,
      form,
      glyph: count.total ? 'steps' : null,
      text: count.total ? { key: 'workItem.facet.steps', params: count } : { literal: '—' },
      tone: PLAIN,
      filter: null,
      quiet: count.total === 0,
    },
  ]
}

/**
 * The glyph a facet stands by the reference with on a surface: its own mark where the surface
 * prints the facet as a glyph, else the same value as a glyph where its rule lets it (`lead`).
 */
export function leadMarks(
  facet: FacetId,
  surface: FacetSurface,
  item: FacetSubject,
  context: FacetContext = {},
): FacetMark[] {
  const rule = FACET_RULES[facet][surface]
  if (!rule) return []
  const marks = facetMarks(facet, surface, item, context)
  if (!rule.lead) return rule.form === 'glyph' ? marks : []
  return marks.map((mark) => ({ ...mark, form: 'glyph' }))
}

/**
 * Every mark a surface prints for an item from the facets it asks for, in the one
 * reading order (`FACET_ORDER`) whatever order they were asked in.
 */
export function surfaceMarks(
  surface: FacetSurface,
  item: FacetSubject,
  context: FacetContext = {},
  facets: readonly FacetId[] = FACET_ORDER,
): FacetMark[] {
  return FACET_ORDER.filter((facet) => facets.includes(facet)).flatMap((facet) =>
    facetMarks(facet, surface, item, context),
  )
}
