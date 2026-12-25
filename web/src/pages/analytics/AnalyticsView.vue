<script setup lang="ts">
/**
 * What agent work was spent on in a period, and how that changed from the period before.
 *
 * A monitor screen that fills the module's frame: a bar of the period, the filters, how fresh the
 * figures are and a read of them again over the whole of it; under that a rail of the page's
 * sections — the overview, the tokens by kind, the subscription quota's five hours and week, the
 * pauses before model requests, the context composition, then a dimension each — and the panel of
 * the section on show.
 * The quota's two sections read where each account's quota stands now (`QuotaPanel`), which no
 * filter changes; the period reaches only each window's step line, which draws every window of
 * its kind the period overlaps. The pauses read the period in the page's scope, none of its filters, and only while their section is
 * on show (`PausesPanel`). The context composition reads the period by source with the page's
 * filters whatever is on show, since its tile says its first class (`useContextRead`), and its
 * panel draws that read (`ContextPanel`). The rail and the panel scroll on their own. When
 * there is too little height for the bar and results the pane scrolls with the report.
 * Where the page leaves the panel beside the rail too narrow for its charts (`usePanelRoom`)
 * the rail is the screen, a list, and a section chosen there takes its place as a new place in the
 * history, so Back returns to the list. Beside the rail a section chosen on it or from a card of
 * the overview is a new place too, so Back returns to the section it was chosen in, and so is a
 * split chosen in a section's heading, so Back returns the split before; the period, the measure
 * and the filters change the place in hand. Each section's
 * entry on the rail carries its figures (`useRailTiles`).
 *
 * The view — the period, the section, the measure, a filter per dimension and whether a narrow
 * screen shows the section — is the page's address: every change is written there, and a reload
 * or a pasted link reads the same view back. The read is asked in the browser's own time, so a day
 * starts at the reader's midnight. While it is read the panel waits, fails and stands empty
 * through the product's shared state panel; the bar stays above it in every state, since changing
 * the period is how an empty one is left.
 *
 * A change the address cannot hold — a filter of more values than its link has room for — is
 * not made: the view stays as its address says, and the words where it was asked say why, so the
 * page never shows a view its link would not give back.
 *
 * A value pressed in the report — a bar, a sector, a segment, a legend entry, a name in a table —
 * opens its side panel over the page (`DetailPanel`, `useDetail`), and the page stays as it was;
 * the panel is a part of the view, so Back closes it and a reload opens it again. A task's value
 * is a link to its card as well, which a press with a modifier or the middle button opens
 * elsewhere (`useLineActions`). The panel's «Add to filter» adds the value to its dimension's
 * filter beside the values there, as choosing it in the filter's field does, with the section kept
 * and the panel closed, as a new place in the history (`usePageFilter`). A period pressed in the
 * report — a day, an hour or a minute — narrows the view to it and breaks it down by task, a new
 * place too, so Back returns to the view it was pressed in. A frame along a chart of periods sets
 * the page's period to the periods it covers, the section kept, as a new place too.
 *
 * The page opens on its overview (`OverviewPanel`), the period at a glance; a dimension's section
 * is its whole report.
 *
 * The periods still running, «Now» and «Today», read themselves again on an interval while the
 * page is seen (`useLiveRefresh`); no other period does.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AnalyticsBar from '@/pages/analytics/components/AnalyticsBar.vue'
import AnalyticsRail from '@/pages/analytics/components/AnalyticsRail.vue'
import ContextPanel from '@/pages/analytics/components/ContextPanel.vue'
import DetailPanel from '@/pages/analytics/components/DetailPanel.vue'
import DimensionPanel from '@/pages/analytics/components/DimensionPanel.vue'
import McpActivityPanel from '@/pages/analytics/components/McpActivityPanel.vue'
import OverviewPanel from '@/pages/analytics/components/OverviewPanel.vue'
import PausesPanel from '@/pages/analytics/components/PausesPanel.vue'
import QuotaPanel from '@/pages/analytics/components/QuotaPanel.vue'
import TimelinePanel from '@/pages/analytics/components/TimelinePanel.vue'
import TokenKindsPanel from '@/pages/analytics/components/TokenKindsPanel.vue'
import WaitsPanel from '@/pages/analytics/components/WaitsPanel.vue'
import { provideColourPlaces } from '@/pages/analytics/composables/useColourPlaces.ts'
import { useContextRead } from '@/pages/analytics/composables/useContextRead.ts'
import { useContextTile } from '@/pages/analytics/composables/useContextTile.ts'
import { useDetail } from '@/pages/analytics/composables/useDetail.ts'
import { useLiveRefresh } from '@/pages/analytics/composables/useLiveRefresh.ts'
import { providePageFilter } from '@/pages/analytics/composables/usePageFilter.ts'
import { usePageSections } from '@/pages/analytics/composables/usePageSections.ts'
import { usePanelRoom } from '@/pages/analytics/composables/usePanelRoom.ts'
import { useQuota } from '@/pages/analytics/composables/useQuota.ts'
import { useRailTiles } from '@/pages/analytics/composables/useRailTiles.ts'
import { provideReadTurns } from '@/pages/analytics/composables/useReadTurns.ts'
import { provideReadWaits } from '@/pages/analytics/composables/useReadWaits.ts'
import { useRefusal } from '@/pages/analytics/composables/useRefusal.ts'
import { provideScopeWords } from '@/pages/analytics/composables/useScopeWords.ts'
import { useSectionFocus } from '@/pages/analytics/composables/useSectionFocus.ts'
import { useSectionUses } from '@/pages/analytics/composables/useSectionUses.ts'
import { provideSharedUsage } from '@/pages/analytics/composables/useSharedUsage.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { useUsageRead } from '@/pages/analytics/composables/useUsageRead.ts'
import { isCurrentDay } from '@/pages/analytics/utils/analyticsPeriod.ts'
import type { OwnPeriod } from '@/pages/analytics/utils/analyticsPeriod.ts'

import {
  addressFits,
  CONTEXT_SECTION,
  isQuotaSection,
  MCP_ACTIVITY_SECTION,
  OVERVIEW,
  PAUSES_SECTION,
  readAddress,
  TIMELINE_SECTION,
  TOKEN_KINDS_SECTION,
  WAITS_SECTION,
  writeAddress,
} from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsSection, AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import { USAGE_DIMENSIONS } from '@/shared/api/analyticsApi.ts'
import type { Usage, UsageDimension } from '@/shared/api/analyticsApi.ts'
import { unsupportedMcpFilters } from '@/shared/api/analyticsMcpApi.ts'
import { reportAnalyticsUse } from '@/shared/api/analyticsUses.ts'
import type { OperatingScope } from '@/shared/api/platformRoute.ts'
import { uiLoading } from '@/shared/api/platformUiState.ts'
import { moveFocus, showFocusedRow } from '@/shared/lib/moveFocus.ts'
import { localDay } from '@/shared/lib/periodDays.ts'
import { scrollable, scrollBox } from '@/shared/lib/scrollBox.ts'
import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ReportRoom from '@/shared/ui/ReportRoom.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import WaitStatus from '@/shared/ui/wait/WaitStatus.vue'

const props = withDefaults(
  defineProps<{
    /** Whether a card stands over the page, which the side panel waits under, closed. */
    covered?: boolean
    mcpReadable?: boolean
    /** The project the page is scoped to; every figure is that project's. */
    projectId?: string | null
    /** That project's name, as the shell names it; its id where it has none. */
    projectTitle?: string | null
    routeScope?: OperatingScope
    /** The module's part of the address: what `writeAddress` wrote, or nothing. */
    routeState?: Readonly<Record<string, string | number | boolean>>
    /** The space the page is scoped to, by its key; every figure is of the work its board holds. */
    space?: string | null
    /** That space's name, as the app names it; its key where it has none. */
    spaceTitle?: string | null
    stateBytes?: number
    /** A workspace tab hidden behind another, independent of any overlay. */
    suspended?: boolean
  }>(),
  { routeState: undefined, projectId: null, space: null, covered: false, mcpReadable: true },
)
/** The view's new address: a change in place, or a new place in the history (`push`). */
const emit = defineEmits<{
  state: [state: Record<string, string | number | boolean>, mode?: 'push' | 'replace']
}>()

const { t } = useI18n()
// Once per opening: the stage sets this page up each time it is navigated to.
reportAnalyticsUse('page_open')
// The names Valkama keeps for accounts, read again at each opening; until they answer, and if
// they fail, an account is named by the start of its id as it would be with no name.
const accountNames = useAccountNamesStore()
void accountNames.read()
const words = useSpendingWords()

const view = computed(() => readAddress(props.routeState))

/** Why the last change asked for was not made, and where it was asked, until the view moves. */
const { filtersRefused, refuse, reportRefused } = useRefusal(() => view.value)

/**
 * Writes a change of the view into its address; false, with nothing written, if it does not fit.
 * A section opened — from the rail or a card's heading — a narrowing and the side panel opened or
 * closed are new places Back returns from (`push`); the period, the measure, the filters and the
 * second dimension change the place in hand (`replace`). Each caller names which, so none falls
 * to a default.
 */
function change(next: Partial<AnalyticsView>, mode: 'push' | 'replace'): boolean {
  const changed = { ...view.value, ...next }
  if (!addressFits(changed, props.stateBytes)) return false
  emit('state', writeAddress(changed), mode)
  return true
}

/**
 * The view narrowed to one period pressed in a chart of periods — a day, an hour or a minute —
 * broken down by task; or, given the periods a frame covers, set to them with its section kept.
 * Either is a new place in the history, so Back returns the view it was set from.
 */
function narrowToPeriod(span: OwnPeriod, label: string, framed = false) {
  if (change(framed ? span : { ...span, by: 'work_item' }, 'push')) return
  refuse('days', t('analytics.drill.full', { value: label }))
}

/** What the context strip narrows every read of the page to; the quota is an account's and is not. */
const scope = () => ({ space: props.space, projectId: props.projectId })
/** The sections that read an answer of their own, which the page's other reads wait for. */
const OWN_ANSWER: ReadonlySet<AnalyticsSection> = new Set([
  MCP_ACTIVITY_SECTION,
  PAUSES_SECTION,
  TIMELINE_SECTION,
  WAITS_SECTION,
])
const { turn } = provideReadTurns(() => OWN_ANSWER.has(view.value.by))
/** The page's reads, asked once however many of its parts ask them (`useSharedUsage`). */
const shared = provideSharedUsage({ view: () => view.value, scope, turn })
// Register the selected context report before the page asks for its background tiles.
// In any other section useContextRead gives the visible report the first request.
const context = useContextRead({ now: shared.now, scope, turn, view: () => view.value })
/** What the page's colours are ranked over: the period without its filters (`useColourPlaces`). */
const places = provideColourPlaces({ shared, view: () => view.value, scope })
/** The page's one status region for its read waits: it says the word while any of them shows. */
const { shown: readWaitShown } = provideReadWaits()
const read = useUsageRead({ places, shared, view: () => view.value, scope })
/**
 * The report as its panel takes it: it waits for the accounts' names too, which are read beside it
 * and answer in moments, or an account drawn by the start of its id changed its name in sight.
 */
const report = computed(() =>
  accountNames.state === 'loading' ? uiLoading<Usage>() : read.state.value,
)

// The retained answer belongs to another request. Its actions would change the new address.
// Lock it immediately, independently of the delayed dimming, leaving navigation and retry live.
const retained = computed(() => read.anew.value || undefined)

const mcp = ref<InstanceType<typeof McpActivityPanel> | null>(null)
// The MCP journal can name sessions without any local spending rows.
const filterValues = computed(() => {
  const choices = mcp.value?.choices
  const values = read.filterValues.value
  if (!choices || view.value.by !== MCP_ACTIVITY_SECTION || !props.mcpReadable) return values
  return {
    ...values,
    executor: choices.executors.map((id) => ({
      group: { executor: { id, unknown: false } },
    })),
    work_item: choices.items.map(({ id, reference }) => ({
      group: { work_item: { id, reference, unknown: false } },
    })),
  }
})

const today = computed(() => localDay(read.askedAt.value))

/** Which projects the figures are of, beside each section's heading and in the overview's «ⓘ». */
const scopeWords = provideScopeWords({
  id: () => props.projectId,
  space: () => (props.space ? (props.spaceTitle ?? props.space) : null),
  title: () => props.projectTitle ?? null,
})
/** Whether the view's read failed with nothing to show, which the panel says. */
const readFailed = computed(
  () =>
    read.state.value.status === 'error' ||
    context.read.value.status === 'failed' ||
    (context.read.value.status === 'ready' && context.read.value.failedAgain),
)

/** The dimensions a person filters on: at a project's scope its project is already chosen. */
const filterScope = computed(() => JSON.stringify([props.routeScope, props.space, props.projectId]))
const filterDimensions = computed<UsageDimension[]>(() =>
  USAGE_DIMENSIONS.filter((dimension) => !(props.projectId && dimension === 'project')),
)

/** The page's sections and the name of the one on show (`usePageSections`). */
const { sections, sectionName } = usePageSections({
  dimensions: () => USAGE_DIMENSIONS,
  shown: () => view.value.by,
})
/** The rail's tiles that hold figures; a section read only while on show stands by its name. */
const tiles = computed(() => ({
  ...usageTiles.value,
  ...quota.tiles.value,
  [CONTEXT_SECTION]: contextTile.value,
}))

const overview = computed(() => view.value.by === OVERVIEW)

/**
 * Whether the page is too narrow for the panel beside the rail, which then take turns; the rail's
 * own width beside the panel decides it with the page's.
 */
const page = ref<HTMLElement | null>(null)
const rail = ref<InstanceType<typeof AnalyticsRail> | null>(null)
const { narrow: narrowScreen, beside } = usePanelRoom(page, rail)
const retainedForResize = ref(false)
let focusedWhileRetaining: HTMLElement | null = null
watch(beside, async (wide, wasWide) => {
  if (!wasWide || wide || (!view.value.open && overview.value)) return
  const focused = document.activeElement
  const row = focused instanceof HTMLElement && panelBox.value?.contains(focused) ? focused : null
  if (!view.value.open) {
    // The same report must stay visible while the router writes the narrow layout.
    retainedForResize.value = true
    focusedWhileRetaining = row
    change({ open: true }, 'replace')
  }
  await nextTick()
  if (row) showResizedRow(row)
})
watch(
  [() => view.value.open, () => view.value.by],
  () => {
    const row = focusedWhileRetaining
    focusedWhileRetaining = null
    retainedForResize.value = false
    if (row && view.value.open) showResizedRow(row)
  },
  { flush: 'post' },
)

/** A narrowed chart can move the table down, and the shorter scrollport can cover a row. */
function showResizedRow(row: HTMLElement) {
  requestAnimationFrame(() => {
    const panel = panelBox.value
    const frame = row.closest<HTMLElement>('[data-region="table-frame"]')
    if (!narrowScreen.value || row !== document.activeElement || !panel || !frame) return

    const report = panel.getBoundingClientRect()
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(frame)
    const head = Number.parseFloat(scrollPaddingTop) || 0
    const foot = Number.parseFloat(scrollPaddingBottom) || 0
    const tableBox = frame.getBoundingClientRect()
    const rowBox = (row.closest('tbody tr') ?? row).getBoundingClientRect()
    if (
      rowBox.top >= Math.max(report.top, tableBox.top + head) &&
      rowBox.bottom <= Math.min(report.bottom, tableBox.bottom - foot)
    )
      return

    showFocusedRow(row, 'center')
  })
}
const sectionOpen = computed(() => view.value.open || retainedForResize.value)
const showsRail = computed(() => !narrowScreen.value || !sectionOpen.value)
const showsPanel = computed(() => !narrowScreen.value || sectionOpen.value)
useSectionUses(() => (showsPanel.value ? view.value.by : null))

watch(
  [rail, showsRail, () => view.value.by],
  () => {
    if (showsRail.value) rail.value?.revealSelected()
  },
  { flush: 'post' },
)

async function showSections() {
  if (view.value.open) {
    change({ open: false }, 'push')
    return
  }
  retainedForResize.value = false
  await nextTick()
  rail.value?.focusSelected()
}

const quotaSection = computed(() => (isQuotaSection(view.value.by) ? view.value.by : null))

/**
 * How many times the page was read again, by the bar's refresh or a live period's interval, which
 * the pauses' panel reads again on.
 */
const refreshes = ref(0)

/**
 * A section chosen on the rail or from a card's heading, as a new place in the history, so Back
 * returns to the section it was chosen in: beside the rail, or in place of the list.
 */
function chooseSection(by: AnalyticsSection) {
  if (narrowScreen.value) change({ by, open: true }, 'push')
  else if (by !== view.value.by) change({ by }, 'push')
}

/** The panel that shows the section on show, and the way back to the list on a narrow page. */
function clearMcpFilters() {
  const remove = new Set(unsupportedMcpFilters(view.value.filters))
  const filters = Object.fromEntries(
    Object.entries(view.value.filters).filter(([dimension]) => !remove.has(dimension)),
  )
  change({ filters }, 'replace')
}

const panelBox = ref<HTMLElement | null>(null)
/** A custom period adds a row of dates. Let the reader reclaim the bar's room on a phone. */
const barId = useId()
const resultsOnly = ref(false)
const resultsLabel = computed(() =>
  t(resultsOnly.value ? 'analytics.frame.controls' : 'analytics.frame.results'),
)
const customPanel = computed(
  () =>
    narrowScreen.value &&
    sectionOpen.value &&
    view.value.period === 'custom' &&
    Boolean(read.bounds.value),
)
const periodSummary = computed(() => {
  const bounds = read.bounds.value
  if (!bounds) return ''
  const period = words.period(bounds.from, bounds.to)
  const filtered = view.value.by !== TIMELINE_SECTION && Object.keys(view.value.filters).length
  return filtered ? `${period} · ${t('analytics.frame.filtered')}` : period
})
watch([customPanel, () => view.value.by, () => view.value.from, () => view.value.to], () => {
  resultsOnly.value = false
})
async function toggleResults() {
  resultsOnly.value = !resultsOnly.value
  await nextTick()
  if (resultsOnly.value) moveFocus(panelBox.value)
}

watch(
  [
    () => view.value.by,
    () => view.value.period,
    () => view.value.from,
    () => view.value.to,
    () => props.space,
    () => props.projectId,
  ],
  () => {
    // Let the return to an overview card restore its focus after the new report starts.
    const panel = panelBox.value
    if (!panel) return
    panel.scrollTop = 0
    // In a short space it is the pane that scrolled past the previous heading.
    if (scrollable(panel, 'overflowY')) return
    const pane = scrollBox(panel)
    if (pane && panel.getBoundingClientRect().top < pane.getBoundingClientRect().top)
      panel.scrollIntoView({ block: 'start', inline: 'nearest' })
  },
  { flush: 'pre' },
)
const back = ref<InstanceType<typeof VButton> | null>(null)
const { openFromCard } = useSectionFocus({
  back: () => back.value?.$el as HTMLElement | undefined,
  choose: chooseSection,
  drawn: () => read.state.value,
  focusList: () => rail.value?.focusSelected(),
  retainedForResize: () => retainedForResize.value,
  narrow: () => narrowScreen.value,
  open: () => view.value.open,
  // A retained overview has headings already, but they cannot take focus yet.
  overview: () => overview.value && !retained.value,
  panel: panelBox,
})

/**
 * The dimensions whose values the filter's menu shows, which are read for it as it shows them and
 * again for a new period: none while the menu is closed.
 */
const offered = ref<readonly UsageDimension[]>([])
watch(
  [offered, () => read.bounds.value],
  ([dimensions]) => {
    if (dimensions.length) void read.offer(dimensions)
  },
  { immediate: true },
)

/**
 * The page's filters, set from their fields and added to from a value's panel or an account of the
 * quota; a value the address cannot hold is refused under the filters.
 */
const pageFilter = providePageFilter({
  change,
  full: (dimension) =>
    refuse('filters', t('analytics.filters.full', { dimension: words.dimension(dimension) })),
  view: () => view.value,
})

const { tiles: usageTiles, refresh: refreshTiles } = useRailTiles({
  dimensions: () => filterDimensions.value,
  overview: () => read.state.value,
  overviewAt: () => read.askedAt.value,
  places,
  scope,
  shared,
  view: () => view.value,
})

/** The context composition of the view, which its tile and its panel draw (`useContextRead`). */
const contextTile = useContextTile(() => context.read.value)
/**
 * The quota of each account now, read whatever the view, on its own interval (`useQuota`), with
 * each window's earlier windows since the start of the period on show, which its line draws.
 */
const visible = () => !props.suspended
const quota = useQuota({ view: () => view.value, visible })

/** The side panel over the page: what opens and closes it, and what it asks of the page. */
const detail = useDetail({
  change,
  covered: () => props.covered,
  filter: pageFilter,
  refuse,
  view: () => view.value,
})

/**
 * Reads the page and its scoped reports again, as of now. Not the quota: it reads
 * itself on its own interval whatever the period (`useQuotaRead`), so a live period's read again
 * leaves it out rather than read it a second time and cut its own read short.
 */
async function readAgain() {
  shared.renew()
  places.renew()
  refreshes.value += 1
  const results = await Promise.all([
    context.refresh(),
    read.refresh(offered.value),
    refreshTiles(),
  ])
  return results.includes(false) ? false : results.every(Boolean) || null
}

/** The bar's refresh also reads the quota. */
async function refresh() {
  const [usage, quotas] = await Promise.all([readAgain(), quota.refresh()])
  return usage === false || quotas === false ? false : usage && quotas
}

/**
 * «Now», «Today» and a fixed day still running refresh while visible, an interval after the last read
 * of the view, whatever asked it: a refresh, or a new period or filter. Their period chart opens
 * on the step running (`live`).
 */
const live = computed(
  () => view.value.period === 'now' || isCurrentDay(view.value, read.askedAt.value),
)
const liveRefresh = useLiveRefresh({ live: () => live.value, visible, refresh: readAgain })
watch(
  () => read.askedAt.value,
  () => liveRefresh.restart(),
)

/** Only a filtered result can suggest removing a filter. */
const emptyDescription = computed(() => {
  if (!read.bounds.value) return t('analytics.period.incomplete')
  const filtered = Object.values(view.value.filters).some((values) => values?.length)
  return filtered ? t('analytics.empty.description') : t('analytics.empty.unfiltered')
})

const bar = useTemplateRef<InstanceType<typeof AnalyticsBar>>('bar')
defineExpose({ refresh, scopeTarget: computed(() => bar.value?.scopeTarget ?? null) })
</script>

<template>
  <section
    ref="page"
    class="analytics-page report-page"
    :class="{ 'analytics-narrow': narrowScreen }"
    :aria-label="t('analytics.title')"
  >
    <!-- Always in the markup, empty until a wait has lasted: the page's waits are said here once. -->
    <WaitStatus
      class="analytics-read-wait"
      :shown="readWaitShown"
    />
    <AnalyticsBar
      v-show="!resultsOnly"
      :id="barId"
      ref="bar"
      class="analytics-page-bar report-bar"
      :dimensions="filterDimensions"
      :scope="filterScope"
      :state-bytes="stateBytes"
      :filters-refused="filtersRefused"
      :last-event-at="read.lastEventAt.value"
      :live="live"
      :read-failed="readFailed"
      :today="today"
      :values="filterValues"
      :named-items="read.filterItems.value"
      :view="view"
      @amend="(next) => change(next, 'replace')"
      @filter="pageFilter.set"
      @need="(dimensions) => (offered = dimensions)"
      @refresh="refresh"
    />

    <ReportRoom>
      <div class="analytics-body report-body">
        <AnalyticsRail
          v-show="showsRail"
          ref="rail"
          class="analytics-page-rail report-rail"
          :class="{ 'report-beside': !narrowScreen }"
          :label="t('analytics.frame.sections')"
          :list="narrowScreen"
          :project-scoped="Boolean(projectId)"
          :sections="sections"
          :selected="view.by"
          :tiles="tiles"
          @choose="chooseSection"
        />
        <section
          v-show="showsPanel"
          ref="panelBox"
          class="analytics-panel report-panel"
          tabindex="-1"
          :aria-label="sectionName"
        >
          <div
            v-if="narrowScreen"
            class="analytics-panel-head"
          >
            <VButton
              ref="back"
              class="analytics-panel-back"
              variant="text"
              size="compact"
              @click="showSections"
            >
              <VIcon
                name="chevron-left"
                :size="16"
              />
              {{ t('analytics.frame.back') }}
            </VButton>
            <VButton
              v-if="customPanel"
              variant="text"
              size="compact"
              :aria-controls="barId"
              :aria-expanded="!resultsOnly"
              @click="toggleResults"
            >
              {{ resultsLabel }}
            </VButton>
            <p
              v-if="resultsOnly"
              class="analytics-period-summary"
            >
              {{ periodSummary }}
            </p>
          </div>
          <McpActivityPanel
            v-if="view.by === MCP_ACTIVITY_SECTION"
            ref="mcp"
            :view="view"
            :space="space"
            :project-id="projectId"
            :refreshes="refreshes"
            :readable="mcpReadable"
            @clear-unsupported="clearMcpFilters"
          />
          <QuotaPanel
            v-else-if="quotaSection"
            :read="quota.read.value"
            :section="quotaSection"
            :now="quota.now.value"
            @retry="quota.refresh"
          />
          <PausesPanel
            v-else-if="view.by === PAUSES_SECTION"
            :view="view"
            :refreshes="refreshes"
            :scope="scope()"
          />
          <ContextPanel
            v-else-if="view.by === CONTEXT_SECTION"
            :project-id="projectId"
            :read="context.read.value"
            :anew="context.anew.value"
            :empty-description="emptyDescription"
            @retry="context.refresh"
          />
          <TimelinePanel
            v-else-if="view.by === TIMELINE_SECTION"
            :view="view"
            :state-bytes="stateBytes"
            :space="space"
            :project-id="projectId"
            :refreshes="refreshes"
            @selection="(timeline) => change({ timeline, timelineMoment: undefined }, 'push')"
          />
          <WaitsPanel
            v-else-if="view.by === WAITS_SECTION"
            :view="view"
            :state-bytes="stateBytes"
            :space="space"
            :project-id="projectId"
            :route-scope="routeScope"
            :refreshes="refreshes"
            @selection="(timeline) => change({ timeline }, 'push')"
          />
          <PlatformStatePanel
            v-else
            outline="report"
            :state="report"
            :empty-description="emptyDescription"
            reason-as-title
            @retry="read.retry"
          >
            <template
              v-if="
                overview &&
                mcpReadable &&
                report.status === 'empty' &&
                report.reason === 'analytics.empty.title'
              "
              #action
            >
              <VButton
                variant="text"
                size="compact"
                :data-open-section="MCP_ACTIVITY_SECTION"
                @click="openFromCard(MCP_ACTIVITY_SECTION)"
                >{{ t('mcpActivity.heading') }}</VButton
              >
            </template>
            <template #default="{ payload }">
              <OverviewPanel
                v-if="overview"
                class="analytics-panel-fill"
                :inert="retained"
                :usage="payload"
                :accounts="read.accounts.value"
                :compared="read.comparedWith.value"
                :period="read.bounds.value"
                :filters="read.readWith.value"
                :live="live"
                :read-at="read.askedAt.value"
                :measure="view.measure"
                :project-scoped="Boolean(projectId)"
                :scope="scopeWords.about"
                :refused="reportRefused"
                @update:measure="(measure) => change({ measure }, 'replace')"
                @inspect="detail.inspect"
                @step="narrowToPeriod"
                @frame="(span, label) => narrowToPeriod(span, label, true)"
                @open="openFromCard"
                @retry="read.retry"
              />
              <TokenKindsPanel
                v-else-if="view.by === TOKEN_KINDS_SECTION"
                :inert="retained"
                :usage="payload"
                @retry="read.retry"
              />
              <DimensionPanel
                v-else
                :inert="retained"
                :usage="payload"
                :accounts="read.accounts.value"
                :across="view.across"
                :dimensions="filterDimensions"
                :filters="read.readWith.value"
                :live="live"
                :read-at="read.askedAt.value"
                :measure="view.measure"
                :refused="reportRefused"
                @update:measure="(measure) => change({ measure }, 'replace')"
                @update:across="(across) => change({ across }, 'push')"
                @inspect="detail.inspect"
                @all="detail.all"
                @step="narrowToPeriod"
                @frame="(span, label) => narrowToPeriod(span, label, true)"
                @retry="read.retry"
              />
            </template>
          </PlatformStatePanel>
        </section>
      </div>
    </ReportRoom>
    <DetailPanel
      :across="view.across"
      :compared="read.comparedWith.value"
      :detail="detail.detail.value"
      :filters="read.readWith.value"
      :live="live"
      :measure="view.measure"
      :notice="detail.notice.value"
      :open="detail.open.value"
      :page="read.state.value"
      :quota="quota.read.value"
      :read-at="read.askedAt.value"
      @close="detail.close"
      @inspect="detail.inspectHere"
      @add="detail.add"
      @retry-page="read.retry"
    />
  </section>
</template>

<style scoped>
/* One column while the list and a section take turns; beside each other, the rail's column is
   as wide as the rail asks, and the panel has the rest (`usePanelRoom` reads the rail's width to
   decide which). What the panel raises over itself — a table's held heading — stays inside it,
   under the list of filters the bar opens over it. */
.analytics-body {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  min-height: 0;
  isolation: isolate;
}

/* The rail's ground, its scroll and its width are its own (`AnalyticsRail`), on the page's left
   line. The panel holds what it scrolls, a copy for a reader placed out of sight among it too:
   placed against the frame, a table's hidden caption stood far under it and gave the frame
   something to scroll. It keeps its scrollbar's room whether it scrolls or not, paid for out of
   its end inset, so what it holds ends on the bar's right edge either way: with the room taken
   only while it scrolled, a section ended 10px short of the bar while it scrolled and on the
   bar's edge when it did not. */
.analytics-panel {
  /* What the keyboard reaches at an edge of the scroll keeps room for its ring there. */
  --size-focus-margin: var(--size-ring-room);

  /* What stays at the top as a section scrolls stands at the panel's edge: at its padding, the
     rows that pass under it showed again over it. */
  --size-stuck-top: calc(-1 * var(--space-3));

  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-content: start;
  min-width: 0;
  min-height: 0;
  padding: var(--space-3) calc(var(--space-page-end) - var(--size-scrollbar)) var(--space-6)
    var(--size-page-gutter);
  overflow-y: auto;
  overscroll-behavior: contain;

  /* A tick of the age in the bar can make the browser adjust this panel's scroll offset
     even when its height is unchanged, moving the reading out from under the pointer. */
  overflow-anchor: none;
  scrollbar-gutter: stable;
  container: analytics-panel / size;

  /* Focus taken to the section after a key rings the panel inside its edge, which the window
     and the rail would cut outside it. */
  &:focus-visible {
    outline-offset: calc(-1 * (var(--size-focus-ring) + var(--space-half)));
  }
}

/* The overview takes the rest of the panel's height, what stands over it keeping its own, so its
   chart's room is laid out rather than measured (`OverviewPanel`). */
.analytics-panel:has(> .analytics-panel-fill) {
  display: flex;
  flex-direction: column;
}

.analytics-panel-fill {
  flex: 1 0 auto;
}

/* One at a time: the list of sections on its ground across the screen, or the section in its
   place, both on the page's left line. */
.analytics-narrow .analytics-body {
  grid-template-columns: minmax(0, 1fr);
}

.analytics-narrow .analytics-panel {
  padding-inline-start: var(--size-page-inset);
}

.analytics-panel-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  justify-content: space-between;
}

.analytics-period-summary {
  flex-basis: 100%;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>

<style scoped src="@/shared/ui/reportPage.css"></style>
