<script setup lang="ts">
/**
 * The Analytics rail (data-analytics-rail) offers a destination (data-section) for each visible
 * section. Beside its full name (data-rail-name) stands how many values it has, a bare number
 * (data-rail-figure) whose words a reader is given with the entry's figures (data-rail-count); a
 * section of the quota has the state of its window on a line of its own instead (data-rail-state).
 * The order buttons never navigate.
 *
 * A section is a place on the page, so the rail is navigation — a landmark of buttons, the one on
 * show marked as the page — rather than a value chosen in a field. Every entry is a box at rest,
 * and the entries take their states from the model the page's rows share (`rowStates.css`): the
 * selected entry has a brighter ground. Only a forced palette, which removes that ground, needs
 * the row's start mark as well.
 *
 * Each entry is a tile: the section's name and, under it, its figures in the page's measure
 * (`RailTile`) — the overview's total, its change and its days; a dimension's count of values, its
 * first value with that value's share and the shares of the first few; a section of the quota
 * shows the state of its tightest window, that window's account and share over a thin bar.
 * The name is the entry's
 * name to a reader and the figures its description, so the name stays what a voice command says.
 *
 * On a screen too narrow for the rail beside the panel the rail is the whole screen, a list whose
 * entries each lead on to their section, with a chevron where it fits.
 */
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'
import { moveArrayElement } from '@vueuse/integrations/useSortable'

import RailTile from '@/pages/analytics/components/RailTile.vue'
import type { RailTileModel } from '@/pages/analytics/composables/useRailTiles.ts'

import { isQuotaSection, OVERVIEW } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsSection } from '@/shared/api/analyticsAddress.ts'
import { listOrder, mergeOrder, orderStorage } from '@/shared/lib/listOrder.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import { listOrderActions, ORDER_KEYS, orderStep } from '@/shared/ui/listOrderActions.ts'
import OrderGrip from '@/shared/ui/OrderGrip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** The rail's name to a reader. */
  label: string
  /** Whether the rail is the whole screen, each entry leading on to its section. */
  list: boolean
  sections: readonly { label: string; value: AnalyticsSection }[]
  /** The section on show. */
  selected: AnalyticsSection
  /** Each section's figures; a section without them shows its name alone. */
  tiles: Partial<Record<AnalyticsSection, RailTileModel>>
  projectScoped?: boolean
}>()
const emit = defineEmits<{ choose: [section: AnalyticsSection] }>()

/**
 * The two marks of the entry on show, which cannot disagree: its class and `aria-current`, which
 * the other entries leave out rather than set to false.
 */
function mark(section: AnalyticsSection) {
  const current = section === props.selected
  return { 'class': { selected: current }, 'aria-current': current ? ('page' as const) : undefined }
}

const ids = useId()

const { t } = useI18n()
const sayUndoable = useUndoNotice()

/** The chart a section's tile draws: the overview's days, a window of the quota, or shares. */
function chartOf(section: AnalyticsSection) {
  if (section === OVERVIEW) return 'trend' as const
  return isQuotaSection(section) ? ('window' as const) : ('shares' as const)
}

const stored = useStorage<string[]>('valkama-analytics-section-order', [], undefined, orderStorage)
const sectionById = computed(() => new Map(props.sections.map((entry) => [entry.value, entry])))
const fullOrder = computed(() => listOrder([...sectionById.value.keys()], stored.value).order)
const sectionOrder = computed({
  get() {
    return props.projectScoped
      ? fullOrder.value.filter((value) => value !== 'project')
      : [...fullOrder.value]
  },
  set(order: AnalyticsSection[]) {
    // A project-scoped page omits the project dimension. Keep its saved place on the global page.
    stored.value = mergeOrder(fullOrder.value, order)
  },
})

const sequence = computed(() => sectionOrder.value.join('.'))
const announcement = ref('')
function announce(index: number) {
  const section = props.sections.find((one) => one.value === sectionOrder.value[index])
  if (section)
    announcement.value = t('analytics.rail.position', {
      name: section.label,
      position: index + 1,
      total: sectionOrder.value.length,
    })
}

function dragAt(index: number) {
  return { bucket: ids, index, sequence: sequence.value, move: (to: number) => move(index, to) }
}

function actionsAt(index: number) {
  return listOrderActions(index, sectionOrder.value.length, {
    up: t('analytics.rail.earlier'),
    down: t('analytics.rail.later'),
    note: t('liveWork.orderKeys'),
    reset: t('analytics.rail.reset'),
    resetIcon: 'reopen',
    canReset: fullOrder.value.some((value, at) => props.sections[at]?.value !== value),
    move(to) {
      if (to === null) {
        const moved = sectionOrder.value[index]
        const own = stored.value
        stored.value = []
        sayUndoable(t('liveWork.orderReset'), () => {
          stored.value = own
        })
        announce(sectionOrder.value.indexOf(moved))
      } else move(index, to)
    },
  })
}

/** The handle menu and the drag write the same visible order, without opening a section. */
function move(index: number, to: number) {
  if (to < 0 || to >= sectionOrder.value.length) return
  moveArrayElement(sectionOrder, index, to)
  void nextTick(() => announce(to))
}

/** Moves the section in focus by the keys every ordered list takes, and keeps focus on it. */
function moveByKey(index: number, event: KeyboardEvent) {
  const step = orderStep(event)
  if (!step) return
  const from = event.currentTarget
  move(index, index + step)
  if (from instanceof HTMLElement) void nextTick(() => placeFocus(from))
}

/**
 * The sections with the figures each has, if any, the ids that name an entry by its name and
 * describe it by its figures, and the chart its tile draws: the overview's days, a dimension's
 * shares.
 */
const entries = computed(() =>
  sectionOrder.value.flatMap((value) => {
    const section = sectionById.value.get(value)
    if (!section) return []
    const tile = props.tiles[section.value]
    const quota = isQuotaSection(value)
    const accountLine = quota || value === 'seat'
    return {
      ...section,
      tile,
      nameId: `${ids}-${section.value}-name`,
      tileId: tile ? `${ids}-${section.value}-tile` : undefined,
      chart: chartOf(section.value),
      quota,
      accountLine,
      wrapLead: value === 'work_item' || (!props.list && value === 'executor'),
    }
  }),
)

const rail = ref<HTMLElement | null>(null)
const selectedEntry = () => rail.value?.querySelector<HTMLElement>('[aria-current="page"]')

/** Reveal the chosen section within the rail without moving the report or taking focus. */
function revealSelected() {
  selectedEntry()?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** Puts focus on the entry of the section on show, as a return to the list leaves it. */
function focusSelected() {
  placeFocus(selectedEntry(), { preventScroll: true })
  revealSelected()
}
defineExpose({ focusSelected, revealSelected })
</script>

<template>
  <nav
    ref="rail"
    class="analytics-rail"
    :class="{ 'analytics-rail-whole': list }"
    :aria-label="label"
    data-analytics-rail
  >
    <span
      class="visually-hidden"
      role="status"
      >{{ announcement }}</span
    >
    <!-- A list of rows: a tile's hint stands past the rail's edge, level with its entry,
         rather than under its bar and over the entry after it. -->
    <ul
      class="analytics-rail-list"
      data-hint-list="rows"
    >
      <li
        v-for="(section, index) in entries"
        :key="section.value"
        class="rail-order-row reveal-row"
        :data-order-scope="ids"
        :data-order-index="index"
        data-order-row
      >
        <button
          type="button"
          class="analytics-rail-entry row-state boxed"
          :data-section="section.value"
          :aria-labelledby="section.nameId"
          :aria-describedby="section.tileId"
          :aria-keyshortcuts="ORDER_KEYS"
          v-bind="mark(section.value)"
          @keydown="moveByKey(index, $event)"
          @click="emit('choose', section.value)"
        >
          <span class="analytics-rail-head">
            <span
              :id="section.nameId"
              class="analytics-rail-name"
              data-rail-name
              >{{ section.label }}</span
            >
            <span
              v-tooltip.detail="section.tile?.count"
              class="analytics-rail-figure"
              data-rail-figure
              >{{ section.tile?.figure }}</span
            >
            <VIcon
              v-if="list"
              class="analytics-rail-chevron"
              name="chevron-right"
              :size="16"
            />
          </span>
          <span
            v-if="section.tile"
            :id="section.tileId"
            class="analytics-rail-figures"
          >
            <span
              v-if="section.quota"
              class="analytics-rail-state"
              data-rail-state
              >{{ section.tile.count }}</span
            >
            <span
              v-else-if="section.tile.count"
              class="visually-hidden"
              data-rail-count
              >{{ section.tile.count }}</span
            >
            <RailTile
              :account-line="section.accountLine"
              :wrap-lead="section.wrapLead"
              :chart="section.chart"
              :tile="section.tile"
            />
          </span>
        </button>
        <OrderGrip
          class="rail-order-tools reveal"
          size="compact"
          :drag="dragAt(index)"
          :entries="actionsAt(index)"
          :label="t('analytics.rail.move', { name: section.label })"
          keyed
        />
      </li>
    </ul>
  </nav>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped>
/* A ground on the module's panel, which is what parts the rail from the panel and the bar, and a
   column that scrolls on its own and holds what it scrolls, a copy for a reader placed out of
   sight among it too. It keeps its scrollbar's room whether it scrolls or not, so a window too
   low for its sections narrows no entry. Beside the panel its width leaves room for the
   panel's charts.
   Its entries' edge stands on the page's left line, the module
   name's inset in `AppContextBar.vue` (`AnalyticsView`). */
.analytics-rail {
  /* In a panel wider than the page's column the rail's ground runs on to the panel's edge, and
     its entries keep their width. */
  --rail-beyond: calc(var(--space-page-start) - var(--size-page-inset));

  position: relative;
  min-height: 0;
  min-inline-size: calc(15rem + var(--rail-beyond));
  max-inline-size: calc(16rem + var(--rail-beyond));
  padding: var(--space-3) var(--space-2) var(--space-3) var(--space-page-start);
  background: var(--color-surface);
  overflow-y: auto;
  overscroll-behavior: contain;
  border-start-end-radius: var(--radius-card);
  scrollbar-gutter: stable;
}

/* The whole screen, as the list of sections: across it, from the page's line to its gutter. The
   room it keeps for its scrollbar is paid for out of its end inset, as the panel's is
   (`AnalyticsView`), so its entries end on the bar's right edge and the section's: kept on top of
   the inset, they ended 10px short of both, scrolling or not. */
.analytics-rail-whole {
  min-inline-size: 0;
  max-inline-size: none;
  padding-inline: var(--size-page-inset) calc(var(--size-page-gutter) - var(--size-scrollbar));
  border-start-end-radius: 0;
}

.rail-order-row {
  position: relative;
  min-inline-size: 0;
}

.rail-order-tools {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: 0;
}

.analytics-rail-list {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* A navigation tile already has a ground. Keep the shared row mark only where forced colours
   replace it. */
@media (forced-colors: none) {
  .analytics-rail-entry.row-state.selected[aria-current='page']::before {
    content: none;
  }
}

.analytics-rail-entry {
  display: grid;
  gap: var(--space-1);
  width: 100%;
  min-width: 0;
  min-height: var(--size-control-height);
  padding: var(--space-2) var(--space-3);
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-name);
  text-align: start;
  cursor: pointer;
}

/* A section with no figures is as tall as its handle needs for a finger: with the list's gap a
   press on one handle never lands on the next (`reach.css`). */
.analytics-rail-whole .analytics-rail-entry {
  min-height: calc(var(--size-control-target) - var(--space-1));
}

/* The figures take the name's column without deciding its width. */
.analytics-rail-figures {
  display: grid;
  row-gap: var(--space-1);
  contain: inline-size;
}

/* Leave the end of the heading to the handle even while it is hidden. The rest of the tile
   can still use the full width for its figures and chart. */
.analytics-rail-head {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  padding-inline-end: var(--space-8);
}

.analytics-rail-name {
  min-width: 0;
  color: var(--color-text);
  overflow-wrap: anywhere;
}

/* The number of values keeps its room before its first read, so that a name wraps the same with it
   and without. */
.analytics-rail-figure {
  flex: 1 0 auto;
  min-inline-size: 3ch;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

/* The state of a window keeps its line, so arriving words leave the list still. */
.analytics-rail-state {
  min-block-size: 1lh;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.analytics-rail-chevron {
  flex: none;
  margin-inline-start: var(--space-1);
  color: var(--color-text-muted);
}

.analytics-rail:not(.analytics-rail-whole) .analytics-rail-entry {
  padding-inline: var(--space-2);
}

/* In the compact list the section name takes precedence over the decorative arrow. */
@container main (width <= 586px) {
  .analytics-rail-chevron {
    display: none;
  }
}
</style>
