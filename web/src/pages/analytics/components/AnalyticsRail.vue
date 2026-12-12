<script setup lang="ts">
/**
 * The Analytics rail (data-analytics-rail) offers a destination (data-section) for each visible
 * section. Its full name (data-rail-name) and the count or quota state beside it (data-rail-count)
 * may take separate lines in the sidebar or a narrow list. The buttons for changing order never navigate.
 *
 * A section is a place on the page, so the rail is navigation — a landmark of buttons, the one on
 * show marked as the page — rather than a value chosen in a field. Every entry is a box at rest,
 * and the entries take their states from the model the page's rows share (`rowStates.css`): the
 * one on show carries the mark three ways, a line inside its box on the start side, the heavier
 * weight and a brighter ground, so it reads without its colour and in a forced palette, where the
 * line is drawn in the system's own ink.
 *
 * Each entry is a tile: the section's name and, under it, its figures in the page's measure
 * (`RailTile`) — the overview's total, its change and its days; a dimension's count of values, its
 * first value with that value's share and the shares of the first few; a section of the quota,
 * beside its name the state of its tightest window, under it that window's account and share over
 * a thin bar of it. The name is the entry's
 * name to a reader and the figures its description, so the name stays what a voice command says.
 *
 * On a screen too narrow for the rail beside the panel the rail is the whole screen, a list whose
 * entries each lead on to their section, with a chevron where it fits.
 */
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'
import { moveArrayElement, useSortable } from '@vueuse/integrations/useSortable'

import RailTile from '@/pages/analytics/components/RailTile.vue'
import type { RailTileModel } from '@/pages/analytics/composables/useRailTiles.ts'

import { isQuotaSection, OVERVIEW, PAUSES_SECTION } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsSection } from '@/shared/api/analyticsAddress.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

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

/**
 * Keep the count's room in the reader's language before the first answer so arriving
 * figures do not push a count onto a second line. The sidebar reserves five digits for
 * busy dimensions. The list has room for longer counts beside the title.
 */
const { t } = useI18n()
const countRoom = computed(() => {
  const count = props.list ? 999 : 99_999
  return t('analytics.rail.values', { count }, count)
})

/** The chart a section's tile draws: the overview's days, a window of the quota, or shares. */
function chartOf(section: AnalyticsSection) {
  if (section === OVERVIEW) return 'trend' as const
  return isQuotaSection(section) ? ('window' as const) : ('shares' as const)
}

const stored = useStorage<string[]>('valkama-analytics-section-order', [])
const sectionById = computed(() => new Map(props.sections.map((entry) => [entry.value, entry])))
const fullOrder = computed(() => {
  const sections = [...sectionById.value.keys()]
  const saved: unknown = stored.value
  if (!Array.isArray(saved)) return sections
  const available = new Set(sections)
  const ordered = saved.filter((value): value is AnalyticsSection => available.delete(value))
  return [...ordered, ...available]
})
const sectionOrder = computed({
  get() {
    return props.projectScoped
      ? fullOrder.value.filter((value) => value !== 'project')
      : [...fullOrder.value]
  },
  set(order: AnalyticsSection[]) {
    const next = [...order]
    // A project-scoped page omits the project dimension. Keep its saved place on the global page.
    const projectAt = fullOrder.value.indexOf('project')
    if (projectAt >= 0 && !next.includes('project')) next.splice(projectAt, 0, 'project')
    stored.value = next
  },
})

const listElement = ref<HTMLElement | null>(null)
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

useSortable(listElement, sectionOrder, {
  direction: 'vertical',
  handle: '.rail-order-grip',
  onEnd(event) {
    const index = event.newIndex
    if (index !== undefined && index !== event.oldIndex) {
      void nextTick(() => announce(index))
    }
  },
})
function actionsAt(index: number): MenuEntry[] {
  return [
    {
      key: 'up',
      kind: 'action',
      label: t('analytics.rail.earlier'),
      icon: 'arrow-up',
      disabled: index === 0,
      select: () => move(index, index - 1),
    },
    {
      key: 'down',
      kind: 'action',
      label: t('analytics.rail.later'),
      icon: 'arrow-down',
      disabled: index === sectionOrder.value.length - 1,
      select: () => move(index, index + 1),
    },
    {
      key: 'reset',
      kind: 'action',
      label: t('analytics.rail.reset'),
      icon: 'reopen',
      disabled: fullOrder.value.every((value, at) => props.sections[at]?.value === value),
      select: () => {
        const moved = sectionOrder.value[index]
        stored.value = []
        announce(sectionOrder.value.indexOf(moved))
      },
    },
  ]
}

/** The handle menu and the drag write the same visible order, without opening a section. */
function move(index: number, to: number) {
  if (to < 0 || to >= sectionOrder.value.length) return
  moveArrayElement(sectionOrder, index, to)
  void nextTick(() => announce(to))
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
    const forecast = isQuotaSection(section.value)
    return {
      ...section,
      tile,
      nameId: `${ids}-${section.value}-name`,
      tileId: tile ? `${ids}-${section.value}-tile` : undefined,
      chart: chartOf(section.value),
      forecast,
      accountLine: forecast || section.value === 'seat',
    }
  }),
)

const rail = ref<HTMLElement | null>(null)

/** Puts focus on the entry of the section on show, as a return to the list leaves it. */
function focusSelected() {
  placeFocus(rail.value?.querySelector<HTMLElement>('[aria-current="page"]'))
}
defineExpose({ focusSelected })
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
      ref="listElement"
      class="analytics-rail-list"
      data-hint-list="rows"
    >
      <li
        v-for="(section, index) in entries"
        :key="section.value"
        class="rail-order-row reveal-row"
      >
        <button
          type="button"
          class="analytics-rail-entry row-state boxed"
          :data-section="section.value"
          :aria-labelledby="section.nameId"
          :aria-describedby="section.tileId"
          v-bind="mark(section.value)"
          @click="emit('choose', section.value)"
        >
          <span class="analytics-rail-head">
            <span
              class="analytics-rail-name-room"
              :data-room="section.label"
            >
              <span
                :id="section.nameId"
                class="analytics-rail-name"
                data-rail-name
                >{{ section.label }}</span
              >
            </span>
            <span
              v-if="section.tile && section.value !== OVERVIEW && section.value !== PAUSES_SECTION"
              class="analytics-rail-count"
              :class="{ 'analytics-rail-forecast': section.forecast }"
              :data-room="countRoom"
              data-rail-count
              ><span
                v-if="section.tile.count"
                class="analytics-rail-count-words"
                >{{ section.tile.count }}</span
              ></span
            >
            <VIcon
              v-if="list"
              class="analytics-rail-chevron"
              name="chevron-right"
              :size="16"
            />
          </span>
          <RailTile
            v-if="section.tile"
            :id="section.tileId"
            class="analytics-rail-tile"
            :account-line="section.accountLine"
            :wrap-account="!list"
            :chart="section.chart"
            :tile="section.tile"
          />
        </button>
        <div class="rail-order-tools reveal">
          <VMenu
            :entries="actionsAt(index)"
            :label="t('analytics.rail.move', { name: section.label })"
          >
            <template #trigger>
              <VButton
                v-tooltip.name="t('analytics.rail.move', { name: section.label })"
                class="rail-order-grip"
                variant="ghost"
                size="compact"
                :aria-label="t('analytics.rail.move', { name: section.label })"
                icon
              >
                <VIcon
                  name="grip-vertical"
                  :size="16"
                />
              </VButton>
            </template>
          </VMenu>
        </div>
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
   panel's charts. Long entries use a second line for the count instead of shrinking the name.
   Its entries' edge stands on the page's left line, the module
   name's inset in `AppContextBar.vue` (`AnalyticsView`). */
.analytics-rail {
  position: relative;
  min-height: 0;
  min-inline-size: 15rem;
  max-inline-size: 16rem;
  padding: var(--space-3) var(--space-2) var(--space-3) var(--space-5);
  background: var(--color-surface);
  overflow-y: auto;
  overscroll-behavior: contain;
  border-start-end-radius: var(--radius-card);
  scrollbar-gutter: stable;
}

/* The whole screen, as the list of sections: across it, from the page's line to its gutter. */
.analytics-rail-whole {
  min-inline-size: 0;
  max-inline-size: none;
  padding-inline: var(--space-5) var(--size-page-gutter);
  border-start-end-radius: 0;
}

/* The module's name stands a step nearer the edge in a main column of 586px or less. */
@container main (width <= 586px) {
  .analytics-rail-whole {
    padding-inline-start: var(--space-3);
  }
}

.rail-order-row {
  position: relative;
  min-inline-size: 0;
}

.rail-order-tools {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: 0;
  display: flex;

  & .rail-order-grip {
    touch-action: none;
    cursor: grab;
  }
}

.analytics-rail-list {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* The name over the tile's figures, in a box its states share with the page's rows
   (`rowStates.css`): the chosen entry's line stands inside the start padding, clear of the
   words, so choosing one moves no word. */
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

/* Beside the panel the rail is as wide as the widest head asks (`AnalyticsView`): its figures
   ask for no width of their own and take the column the names leave them. */
.analytics-rail-tile {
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

/* The copy in the chosen weight reserves both width and wrapped lines. A new selection
   never moves the entries below it, even when the heavier name needs another line. */
.analytics-rail-name-room {
  display: grid;
  flex: 0 1 auto;
  min-width: 0;
  margin-inline-end: auto;
  overflow-wrap: anywhere;

  &::after {
    content: attr(data-room) / '';
    grid-area: 1 / 1;
    font-weight: 600;
    visibility: hidden;
  }
}

.analytics-rail-name {
  grid-area: 1 / 1;
  color: var(--color-text);
}

/* The count keeps the room of its placeholder (`countRoom`) and stands at its end. */
.analytics-rail-count {
  display: grid;
  flex: none;
  justify-items: end;
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;

  &::before {
    content: attr(data-room) / '';
    grid-area: 1 / 1;
    block-size: 0;
    visibility: hidden;
  }
}

.analytics-rail-count-words {
  grid-area: 1 / 1;
}

.analytics-rail-chevron {
  flex: none;
  margin-inline-start: var(--space-1);
  color: var(--color-text-muted);
}

/* Keep the title together and move a count that would crowd it to the next line. The
   forecast always has its own line, so a change from a short status to a time moves no row. */
.analytics-rail:not(.analytics-rail-whole) {
  & .analytics-rail-entry {
    padding-inline: var(--space-2);
  }

  & .analytics-rail-head {
    flex-wrap: wrap;
    row-gap: 0;
  }

  & .analytics-rail-name-room {
    flex-shrink: 0;
    max-inline-size: 100%;
  }

  & .analytics-rail-count {
    justify-items: start;

    &::before {
      block-size: auto;
    }
  }

  & .analytics-rail-forecast {
    flex-basis: 100%;
    overflow-wrap: anywhere;
    white-space: normal;
  }
}

/* In the compact list the section name takes precedence over the decorative arrow. */
@container main (width <= 586px) {
  .analytics-rail-chevron {
    display: none;
  }
}

/* Below the width of a name, quota forecast and handle, keep a second line for the count
   even before the answer comes. Sections without a count keep their single line. */
@container main (width <= 19rem) {
  .analytics-rail-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  .analytics-rail-count {
    justify-items: start;
    overflow-wrap: anywhere;
    white-space: normal;

    &::before {
      block-size: auto;
    }
  }
}
</style>
