/**
 * What the Analytics page shows, as its address holds it: the period, the section of the page on
 * show — the overview or the dimension the charts break work down by — the measure they draw, a
 * filter per dimension, whether a narrow screen shows that section in place of the list of
 * sections, and the second dimension a section's table is crossed with. A reload or a pasted link reads the same view back; a part the address does not hold
 * is the default, and a part it holds that this build cannot read is dropped rather than refusing
 * the whole link.
 *
 * The section is written under `by`, the key that held the breakdown before the page had
 * sections, so an address written then with a breakdown named opens the section of it. The
 * overview and the tokens by kind are the sections that are no dimension, and the page opens on
 * the overview: the plain address is the overview, and every other section is named, the
 * breakdown by task too. A build that knows no section by kind opens such a link on the
 * overview, as it does any part it cannot read. A plain address the
 * page wrote before it had sections, when the plain page was the breakdown by task, therefore
 * opens the overview, the period's figures with that breakdown's first values among them.
 *
 * The two sections of the subscription quota, its five hours and its week, are no dimension
 * either and read no usage of their own: they stand on the period's overview, which the rail's
 * first tiles read, so opening one asks no usage again.
 *
 * The side panel over the page is a part of the view too (`detail`): a value pressed, a section's
 * whole table, or what a quota window went to. Opened, it is a new place in the history, so Back
 * closes it and a reload opens it again.
 *
 * A preset is kept as its name, not as its dates: «this week» in a link opened next week is
 * next week's week, as the words say, «today» is the day it is opened on, and «now» is the hour
 * up to whenever it is opened.
 *
 * The reader's own period is held by its ends, both days or both moments. Two days are its first
 * and last day, both whole, as the page has always written them. Two moments, each a local time
 * to the minute (`2030-03-04T10:00`), are its start and its end, the end not included, so a frame
 * drawn across three hours of «Today» or ten minutes of «Now» is a period of its own. A moment
 * stands only beside a later one: a moment beside a day, beside nothing or not before its end is
 * a part this build cannot read, and is dropped.
 *
 * The one reader and the one writer of that address. The page reads its view here and writes
 * every change here; a way to the page from elsewhere, such as an item's Agents tab, writes its
 * link here too, so a link says what the page will read.
 */
import { isUsageDimension, USAGE_DIMENSIONS } from '@/shared/api/analyticsApi.ts'
import type { UsageDimension, UsageFilters } from '@/shared/api/analyticsApi.ts'
import { DEFAULT_MODULE_STATE_BYTES } from '@/shared/api/platformModuleContract.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { OperatingScope } from '@/shared/api/platformRoute.ts'
import { dayOf, localDay } from '@/shared/lib/periodDays.ts'
import { stateAcrossScopes } from '@/shared/lib/routeState.ts'
import { overLimit } from '@/shared/lib/textLimit.ts'

export const PERIODS = ['now', 'today', 'week', 'weeks4', 'custom'] as const
export type PeriodPreset = (typeof PERIODS)[number]

export const MEASURES = ['time', 'tokens', 'cost'] as const
export type Measure = (typeof MEASURES)[number]

/** The section of the page that is no dimension: the period's figures and its days. */
export const OVERVIEW = 'overview'

/**
 * The section of the period's tokens by kind: no dimension either, read from the overview's own
 * answer. Spelled as a dimension is, since a breakdown of tokens by kind is what it shows, and
 * no dimension of the read takes the name.
 */
export const TOKEN_KINDS_SECTION = 'token_kind'

/**
 * The sections of each account's subscription quota: its five hours, and its week with each
 * model's week. Spelled apart from every dimension, so no dimension of the read takes the name.
 */
export const QUOTA_SECTIONS = ['quota_five_hour', 'quota_week'] as const
export type QuotaSection = (typeof QUOTA_SECTIONS)[number]

export const isQuotaSection = (value: unknown): value is QuotaSection =>
  QUOTA_SECTIONS.includes(value as QuotaSection)

/**
 * The section of the pauses before model requests: how much of the prompt cache a request read
 * after a pause of each length. No dimension, and it reads no usage: its own read, of the period
 * alone, asked only while it is on show. Spelled apart from every dimension.
 */
export const PAUSES_SECTION = 'pauses'

/**
 * The section of the context composition: what the period's requests held in their context, by
 * class and source. No dimension of the page: its own read, of the period grouped by source with
 * the page's filters (`useContextRead`), which the page asks for its tile whatever is on show.
 * Spelled apart from every dimension, the read's `context` and `context_source` too.
 */
export const CONTEXT_SECTION = 'context_composition'
export const TIMELINE_SECTION = 'timeline'
export const WAITS_SECTION = 'waits'
export const MCP_ACTIVITY_SECTION = 'mcp_activity'
export const TIMELINE_SCOPES = ['session', 'item', 'items', 'goal'] as const
export type TimelineScope = (typeof TIMELINE_SCOPES)[number]

interface TimelineFocus {
  agentId: string | null
  callId: string | null
}

export interface TimelineSelection {
  references: readonly string[]
  scope: TimelineScope
  focus?: TimelineFocus
}

/**
 * A section of the page: the overview, the tokens by kind, a section of the quota, the pauses, the
 * context composition, or a dimension of the work.
 */
export type AnalyticsSection =
  | UsageDimension
  | typeof OVERVIEW
  | typeof TOKEN_KINDS_SECTION
  | QuotaSection
  | typeof PAUSES_SECTION
  | typeof CONTEXT_SECTION
  | typeof TIMELINE_SECTION
  | typeof WAITS_SECTION
  | typeof MCP_ACTIVITY_SECTION

/**
 * What the side panel over the page shows, while it is open: one value of a dimension, its id or
 * null for work with no value there (`value`); every value of the section's own dimension, its
 * whole table (`all`); or what one window of one account's quota went to (`window`), the account
 * and the window named by the keys the quota's answer gives them (`accountKey`, `windowKey`).
 */
export type AnalyticsDetail =
  | { by: UsageDimension; kind: 'all' }
  | { by: UsageDimension; kind: 'value'; value: string | null }
  | { account: string; kind: 'window'; window: string }

export interface AnalyticsView {
  /** The second dimension a section's table crosses its own with; null for none. */
  across: UsageDimension | null
  /**
   * The section on show: the overview, the tokens by kind, a section of the quota, or the
   * dimension the bars and the stacks break work down by.
   */
  by: AnalyticsSection
  /** What the side panel over the page shows; null while it is closed. */
  detail: AnalyticsDetail | null
  filters: UsageFilters
  /**
   * Where a custom period starts: its first day, included, `2030-03-04`, or the local moment it
   * starts at, `2030-03-04T10:00` (`isMomentSpan`). Empty otherwise.
   */
  from: string
  measure: Measure
  /** Whether a screen too narrow for the list of sections beside a section shows the section. */
  open: boolean
  period: PeriodPreset
  /**
   * Where a custom period ends: its last day, included, or the local moment it ends at, not
   * included, as `from` is written. Empty otherwise.
   */
  to: string
  timeline?: TimelineSelection
  /** The exact instant a wait's longest example selects on the timeline. */
  timelineMoment?: string
}

type AnalyticsPeriod = Pick<AnalyticsView, 'from' | 'period' | 'to'>

/** The dimension the overview's own read breaks work down by: its tasks, which it ranks. */
const OVERVIEW_BREAKDOWN: UsageDimension = 'work_item'

/** The filters, the panel and the timeline name work of the scope they were chosen in. */
export const analyticsAcrossScopes = stateAcrossScopes(
  'period',
  'from',
  'to',
  'by',
  'measure',
  'open',
)

export const DEFAULT_VIEW: AnalyticsView = {
  period: 'week',
  from: '',
  to: '',
  by: OVERVIEW,
  measure: 'time',
  filters: {},
  open: false,
  across: null,
  detail: null,
}

const isSection = (value: unknown): value is AnalyticsSection =>
  value === OVERVIEW ||
  value === TOKEN_KINDS_SECTION ||
  value === PAUSES_SECTION ||
  value === CONTEXT_SECTION ||
  value === TIMELINE_SECTION ||
  value === WAITS_SECTION ||
  value === MCP_ACTIVITY_SECTION ||
  isQuotaSection(value) ||
  isUsageDimension(value)

/**
 * The dimension a view's reads break work down by: its section's, or the overview's tasks, which
 * the tokens by kind and the quota's sections read too, so moving among them asks nothing again.
 */
export const breakdownOf = (view: AnalyticsView): UsageDimension =>
  isUsageDimension(view.by) ? view.by : OVERVIEW_BREAKDOWN

type RouteState = Readonly<Record<string, string | number | boolean>>

/** How the address says a narrow screen shows the section rather than the list of sections. */
const OPEN = 'section'

/** A local moment to the minute, as a custom period holds one: `2030-03-04T10:00`, hours 00-23. */
const MOMENT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/u

const pad = (value: number) => String(value).padStart(2, '0')

/**
 * A moment as the browser's clock names it and a custom period holds it, `2030-03-04T10:00`: its
 * seconds dropped, so it names the minute it falls in.
 */
const localMoment = (at: Date) => `${localDay(at)}T${pad(at.getHours())}:${pad(at.getMinutes())}`

const isLocalMoment = (value: unknown): value is string =>
  typeof value === 'string' &&
  MOMENT.test(value) &&
  dayOf(value.slice(0, 10)) !== '' &&
  localMoment(new Date(value)) === value

/** Whether a view is the reader's own period between two moments rather than between two days. */
export const isMomentSpan = (view: AnalyticsPeriod) =>
  view.period === 'custom' && isLocalMoment(view.from) && isLocalMoment(view.to)

/**
 * The reader's own period from one moment to another, each taken to the minute it falls in, as a
 * view's change holds it. A step of the history when the page writes it as a new place (`push`),
 * so Back returns to the view it was set from. A span whose end falls in no later minute than its
 * start is one the address drops (`readAddress`).
 */
export const momentSpan = (
  from: Date,
  to: Date,
): Pick<AnalyticsView, 'from' | 'period' | 'to'> => ({
  period: 'custom',
  from: localMoment(from),
  to: localMoment(to),
})

const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
  values.includes(value as T) ? (value as T) : fallback

/** The filters a link holds, each dimension once and in the list's order, nothing empty. */
function readFilters(text: unknown): UsageFilters {
  if (typeof text !== 'string' || !text) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const filters: UsageFilters = {}
  for (const [dimension, values] of Object.entries(parsed)) {
    if (!isUsageDimension(dimension) || !Array.isArray(values)) continue
    const admitted = values.filter(
      (value): value is string | null =>
        value === null || (typeof value === 'string' && Boolean(value)),
    )
    if (admitted.length) filters[dimension] = [...new Set(admitted)]
  }
  return orderFilters(filters)
}

/** A text the address admits as an id or a key: not empty, and no longer than a value's id. */
const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && !overLimit(value, 512)

/**
 * What a link opens the side panel on, or null for a panel this build cannot read or that has
 * nothing to show over the view: every value of a dimension is the table of the section on show,
 * so it opens only over that section.
 */
function readDetail(text: unknown, section: AnalyticsSection): AnalyticsDetail | null {
  if (typeof text !== 'string' || !text) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const held = parsed as Record<string, unknown>
  if (isKey(held.account) && isKey(held.window))
    return { kind: 'window', account: held.account, window: held.window }
  if (!isUsageDimension(held.by)) return null
  if (held.all === true) return held.by === section ? { kind: 'all', by: held.by } : null
  const { value } = held
  return value === null || isKey(value) ? { kind: 'value', by: held.by, value } : null
}

/** The side panel as the address holds it: its parts in one order, so one panel has one address. */
function writeDetail(detail: AnalyticsDetail): string {
  if (detail.kind === 'window')
    return JSON.stringify({ account: detail.account, window: detail.window })
  if (detail.kind === 'all') return JSON.stringify({ by: detail.by, all: true })
  return JSON.stringify({ by: detail.by, value: detail.value })
}

/** The ids by their code points, then «none»: an order that does not depend on the locale. */
function byValue(left: string | null, right: string | null) {
  if (left === right) return 0
  if (left === null) return 1
  if (right === null) return -1
  return left < right ? -1 : 1
}

/**
 * The filters in the dimensions' order and each filter's values in one order, whatever order
 * they were chosen in, so one view has one address.
 */
export function orderFilters(filters: UsageFilters): UsageFilters {
  const ordered: UsageFilters = {}
  for (const dimension of USAGE_DIMENSIONS) {
    const values = filters[dimension]
    if (values?.length) ordered[dimension] = [...values].sort(byValue)
  }
  return ordered
}

/** The view an address holds, with the default for every part it does not. */
export function readAddress(state: RouteState | undefined): AnalyticsView {
  const period = oneOf(PERIODS, state?.period, DEFAULT_VIEW.period)
  const custom = period === 'custom'
  const start = custom ? state?.from : ''
  const end = custom ? state?.to : ''
  const moments = isLocalMoment(start) && isLocalMoment(end) && start < end
  const by = isSection(state?.by) ? state.by : DEFAULT_VIEW.by
  const timeline = readTimeline(state?.timeline)
  const moment = state?.timeline_moment
  const at = typeof moment === 'string' ? Date.parse(moment) : Number.NaN
  return {
    period,
    from: moments ? start : dayOf(start),
    to: moments ? end : dayOf(end),
    by,
    measure: oneOf(MEASURES, state?.measure, DEFAULT_VIEW.measure),
    filters: readFilters(state?.filters),
    open: state?.open === OPEN,
    across: isUsageDimension(state?.across) ? state.across : null,
    detail: readDetail(state?.detail, by),
    ...(timeline ? { timeline } : {}),
    ...(timeline && by === TIMELINE_SECTION && Number.isFinite(at)
      ? { timelineMoment: new Date(at).toISOString() }
      : {}),
  }
}

/** The address of a view: only what differs from the default, so the plain page is plain. */
export function writeAddress(view: AnalyticsView): Record<string, string> {
  const state: Record<string, string> = {}
  if (view.period !== DEFAULT_VIEW.period) state.period = view.period
  if (view.period === 'custom') {
    if (view.from) state.from = view.from
    if (view.to) state.to = view.to
  }
  if (view.by !== DEFAULT_VIEW.by) state.by = view.by
  if (view.measure !== DEFAULT_VIEW.measure) state.measure = view.measure
  const filters = orderFilters(view.filters)
  if (Object.keys(filters).length) state.filters = JSON.stringify(filters)
  if (view.open) state.open = OPEN
  if (view.across) state.across = view.across
  if (view.detail) state.detail = writeDetail(view.detail)
  if (view.timeline) state.timeline = JSON.stringify(view.timeline)
  if (view.by === TIMELINE_SECTION && view.timeline && view.timelineMoment)
    state.timeline_moment = view.timelineMoment
  return state
}

export const MAX_TIMELINE_REFERENCES = 100
export const MAX_TIMELINE_ID = 64

type TimelineInput =
  | { selection: TimelineSelection }
  | { error: 'empty' | 'many' | 'single' }
  | { error: 'long'; index: number }

/** Validate both restored selections and drafts without discarding the reason a draft failed. */
export function checkTimelineSelection(
  scope: TimelineScope,
  values: readonly string[],
): TimelineInput {
  const entries = values.map((value) => value.trim()).filter(Boolean)
  if (!entries.length) return { error: 'empty' }
  if (scope !== 'items' && entries.length !== 1) return { error: 'single' }
  const index = entries.findIndex((entry) => Array.from(entry).length > MAX_TIMELINE_ID)
  if (index >= 0) return { error: 'long', index: index + 1 }
  const references = [...new Set(entries)]
  return references.length > MAX_TIMELINE_REFERENCES
    ? { error: 'many' }
    : { selection: { scope, references } }
}

export function timelineSelection(
  scope: TimelineScope,
  values: readonly string[],
): TimelineSelection | null {
  const checked = checkTimelineSelection(scope, values)
  return 'selection' in checked ? checked.selection : null
}

function readTimeline(text: unknown): TimelineSelection | null {
  if (typeof text !== 'string') return null
  try {
    const form: unknown = JSON.parse(text)
    if (!form || typeof form !== 'object' || !('scope' in form) || !('references' in form))
      return null
    const scope = TIMELINE_SCOPES.find((entry) => entry === form.scope)
    const references = form.references
    if (
      !scope ||
      !Array.isArray(references) ||
      !references.every((entry) => typeof entry === 'string')
    )
      return null
    const selection = timelineSelection(scope, references)
    if (!selection || scope !== 'session' || !('focus' in form)) return selection
    const focus = readTimelineFocus(form.focus)
    return focus ? { ...selection, focus } : selection
  } catch {
    return null
  }
}

const timelineIdentifier = (id: unknown): id is string | null => id === null || isKey(id)

function readTimelineFocus(value: unknown): TimelineFocus | null {
  if (!value || typeof value !== 'object' || !('agentId' in value) || !('callId' in value))
    return null
  const { agentId, callId } = value
  return timelineIdentifier(agentId) && timelineIdentifier(callId) ? { agentId, callId } : null
}

/**
 * The Analytics page showing a view, as a link. Links from other modules open globally by
 * default. Links within Analytics can keep the report's operating scope.
 */
export function analyticsPageAddress(
  view: AnalyticsView,
  scope: OperatingScope = { kind: 'global' },
): string {
  return serializePlatformRoute({
    module_id: 'analytics',
    scope,
    state: writeAddress(view),
  })
}

/** A card or session opens the same write records over the days its counts cover. */
export function mcpActivityAddress(
  dimension: 'work_item' | 'executor',
  value: string,
  first: string | null,
  last: string | null,
): string | null {
  const period = timelineDays(first, last)
  if (!period || value.includes(',')) return null
  const view = {
    ...DEFAULT_VIEW,
    ...period,
    by: MCP_ACTIVITY_SECTION,
    open: true,
    filters: { [dimension]: [value] },
  } as const
  return addressFits(view) ? analyticsPageAddress(view) : null
}

/** The same Analytics section is reached from links on cards, sessions and goals. */
export function timelinePageAddress(
  selection: TimelineSelection,
  period?: AnalyticsPeriod,
  moment?: string,
  scope?: OperatingScope,
): string {
  return analyticsPageAddress(
    {
      ...DEFAULT_VIEW,
      ...period,
      by: TIMELINE_SECTION,
      open: true,
      timeline: selection,
      timelineMoment: moment,
    },
    scope,
  )
}

/** Calendar days enclosing a link's existing activity, if the caller has both bounds. */
export function timelineDays(
  first: string | null,
  last: string | null,
): AnalyticsPeriod | undefined {
  if (!first || !last) return undefined
  const starts = new Date(first)
  const ends = new Date(last)
  return Number.isFinite(starts.getTime()) && Number.isFinite(ends.getTime())
    ? { period: 'custom', from: localDay(starts), to: localDay(ends) }
    : undefined
}

/**
 * Whether a view's address can be written: every part within what the route holds, as the
 * route's own check decides. A filter of many values is one string, and past that check a
 * navigation to it would fail.
 */
export function addressFits(view: AnalyticsView, maxBytes = DEFAULT_MODULE_STATE_BYTES): boolean {
  try {
    const state = writeAddress(view)
    if (new TextEncoder().encode(JSON.stringify(state)).byteLength > maxBytes) return false
    serializePlatformRoute({ module_id: 'analytics', scope: { kind: 'global' }, state })
    return true
  } catch {
    return false
  }
}
