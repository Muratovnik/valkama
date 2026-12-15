<script setup lang="ts">
/**
 * Every space this workstation has, at «All spaces», with its projects.
 *
 * The space's name leads each card and its key stands under it, as the space choice names
 * it. The three state counts are aligned across the card. Pending questions stand apart
 * because they can overlap those states. The work and projects follow, with the way in at
 * the foot. A space without counts marks the states «—» and says why: an earlier build
 * wrote its store, or its store could not be read.
 *
 * Each state carries `data-number` (`triage`, `ready`, `active`), its name and figure `data-part`
 * `label` and `figure`. The question count uses `data-part="waiting"`, missing data `data-part="absent"`.
 *
 * Above the cards «New space» opens the space window empty, and each card of the main store
 * has its sign «Configure space» beside its name, which opens the window on that space; a
 * card of an attached store has none, as that store is opened read-only. Under the cards the
 * projects in no space are named (`UnplacedProjects`). The ways in are `data-part`
 * `new-space`, `configure` and `open-space`.
 */
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import UnplacedProjects from '@/features/space-window/UnplacedProjects.vue'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { spaceKeyLabel } from '@/shared/lib/spaceNames.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ spaces: PlatformPlanningReady['spaces'] }>()
const emit = defineEmits<{
  'open-space': [space: PlanningSpaceRef]
  'requests': [scope: QuestionScope | null, section?: 'results']
}>()
const spaceRefs = computed(() => props.spaces.map((space) => space.space_ref))
const { t } = useI18n()
const spaceWindow = useSpaceWindow()
/** Whether a space can be created here, which only the main store's writer can. */
const creatable = computed(() => spaceWindow?.creatable() ?? false)
const newSpace = () => spaceWindow?.create()
/** A card of the main store's has «Configure space»; an attached store's is read-only. */
const configurable = (space: PortfolioSpace) => spaceWindow?.editable(space.space_ref) ?? false
const configure = (space: PortfolioSpace) => spaceWindow?.edit(space.space_ref)
/** The sign's accessible name, which says which space it configures. */
const configureName = (space: PortfolioSpace) =>
  t('spaceWindow.configureNamed', { key: space.space_ref.space_key })

const keyOf = (space: PortfolioSpace) => spaceKeyLabel(spaceRefs.value, space.space_ref)
const inProgress = (space: PortfolioSpace) => Boolean(space.numbers?.active)
const openLabel = (space: PortfolioSpace) =>
  t(inProgress(space) ? 'platform.planning.continue' : 'platform.planning.open')
const openName = (space: PortfolioSpace) =>
  t(inProgress(space) ? 'platform.planning.continueNamed' : 'workItemLink.openSpace', {
    space: keyOf(space),
  })
const waitingLabel = (space: PortfolioSpace) =>
  t('platform.planning.waitingQuestions', { count: space.numbers?.waiting_owner })
const waitingName = (space: PortfolioSpace) => [waitingLabel(space), keyOf(space)].join(' · ')

// Keep the directory order within each group. Linked projects can put one
// question in two spaces, so the portfolio never sums their counts.
function rank(space: PortfolioSpace) {
  if (space.numbers?.waiting_owner) return 0
  return inProgress(space) ? 1 : 2
}
const ordered = computed(() => [...props.spaces].sort((a, b) => rank(a) - rank(b)))
function questions(space: PortfolioSpace) {
  emit('requests', { space: space.space_ref, project: null, labels: [], kinds: [] })
}
// A space with no local work may still have work from a linked project.
// Missing figures must keep the reason and their dashes.
function showNumbers(space: PortfolioSpace) {
  return (
    space.numbers === null ||
    space.work_item_count !== 0 ||
    Object.values(space.numbers).some((n) => n !== 0)
  )
}

const grid = useTemplateRef<HTMLElement>('grid')
// A completed answer removes its button. If the keyboard was still there,
// continue on the same space rather than losing it to the page.
watch(
  () => props.spaces,
  async () => {
    const active = document.activeElement
    if (!active || !grid.value?.contains(active) || !active.matches('[data-part="waiting"]')) return
    const next = active.closest('article')?.querySelector<HTMLElement>('[data-part="open-space"]')
    await nextTick()
    if (!focusOnNothing() || !next?.isConnected) return
    placeFocus(active instanceof HTMLElement && active.isConnected ? active : next)
  },
)

type PortfolioSpace = PlatformPlanningReady['spaces'][number]

const NUMBERS = ['triage', 'ready', 'active'] as const
const ABSENT = '—'

/** Each state uses its category's name. */
function numberLabel(key: (typeof NUMBERS)[number]): string {
  return t(`workItem.category.${key}`)
}

/** The space's state counts as drawn, each «—» where the read gives none. */
function numbersOf(space: PortfolioSpace) {
  return NUMBERS.map((key) => ({
    key,
    label: numberLabel(key),
    figure: space.numbers === null ? ABSENT : String(space.numbers[key]),
  }))
}

/** The space's projects, or that it has none. */
function projectsLine(space: PortfolioSpace): string {
  const names = space.projects.map((project) => project.display_name)
  return names.length ? names.join(' · ') : t('platform.planning.noProjects')
}
</script>

<template>
  <div class="portfolio-head">
    <VButton
      variant="text"
      data-part="primary-results"
      flush
      @click="emit('requests', null, 'results')"
      >{{ t('platform.planning.results') }}</VButton
    >
    <VButton
      v-if="creatable"
      data-part="new-space"
      @click="newSpace"
      ><VIcon
        name="plus"
        :size="15"
      />{{ t('spaceWindow.create') }}</VButton
    >
  </div>
  <section
    ref="grid"
    class="portfolio-grid"
  >
    <article
      v-for="space in ordered"
      :key="`${space.space_ref.data_scope_id}:${space.space_ref.space_key}`"
      class="portfolio-space"
    >
      <header class="space-head">
        <strong class="space-title">{{ space.title }}</strong>
        <small class="space-key">{{ keyOf(space) }}</small>
        <VButton
          v-if="configurable(space)"
          v-tooltip.name="configureName(space)"
          class="space-configure"
          variant="ghost"
          data-part="configure"
          :aria-label="configureName(space)"
          icon
          @click="configure(space)"
        >
          <VIcon
            name="settings"
            :size="20"
          />
        </VButton>
      </header>
      <VButton
        v-if="space.numbers?.waiting_owner"
        class="space-waiting"
        data-part="waiting"
        :aria-label="waitingName(space)"
        @click="questions(space)"
        >{{ waitingLabel(space) }}</VButton
      >
      <dl
        v-if="showNumbers(space)"
        class="space-numbers metric-group"
        :aria-label="t('platform.planning.numbers')"
      >
        <div
          v-for="number in numbersOf(space)"
          :key="number.key"
          class="metric"
          :data-number="number.key"
        >
          <dt
            class="metric-label"
            data-part="label"
          >
            {{ number.label }}
          </dt>
          <dd
            class="metric-value"
            data-part="figure"
          >
            {{ number.figure }}
          </dd>
        </div>
      </dl>
      <p
        v-if="space.numbers_absent"
        class="numbers-absent"
        data-part="absent"
      >
        {{ t(`platform.planning.numbersAbsent.${space.numbers_absent}`) }}
      </p>
      <!-- A space whose store could not be read has no count to show. -->
      <span
        v-if="space.work_item_count !== null"
        class="space-count"
        >{{ t('platform.planning.workItemCount', { count: space.work_item_count }) }}</span
      >
      <div class="space-projects">
        <span class="projects-label">{{ t('platform.planning.projects') }}</span>
        <span class="projects-names">{{ projectsLine(space) }}</span>
      </div>
      <VButton
        class="open-space"
        variant="text"
        data-part="open-space"
        :aria-label="openName(space)"
        @click="emit('open-space', space.space_ref)"
      >
        {{ openLabel(space) }}
        <VIcon
          name="arrow-right"
          :size="15"
        />
      </VButton>
    </article>
  </section>
  <UnplacedProjects />
</template>

<style scoped src="@/shared/ui/metricGroup.css"></style>
<style scoped>
/* Cards of 280px at least, as many to a row as fit; never wider than the frame, where a phone's
   is narrower: at 320px a card of 280 stood in a frame of 256 and scrolled it 44px sideways. */
.portfolio-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  gap: var(--space-3);
}

/* A column whose foot is the card's: a row of cards is as tall as its tallest, and each
   card's way in stands on that foot, whatever the card says above it. Stood after its
   words instead, «Open space» of one row stood 78px apart at 1280px, where one card's
   projects ran to three lines and another's to one. */
.portfolio-space {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  overflow-wrap: anywhere;
  background: var(--color-surface);
  border-radius: var(--radius-card);
}

.space-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-1) var(--space-2);
}

.space-title,
.space-key {
  grid-column: 1;
  overflow-wrap: anywhere;
}

.space-configure {
  grid-area: 1 / 2 / 3 / 3;
  align-self: start;
}

.space-title {
  font: var(--font-name);
}

.space-key {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.space-numbers {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2) var(--space-3);
}

.metric-value {
  font: var(--font-section-title);
}

.numbers-absent {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-dense);
}

.space-count {
  font-size: var(--font-size-dense);
}

.space-waiting {
  white-space: normal;
}

.space-projects {
  display: grid;
  gap: var(--space-1);
  font-size: var(--font-size-dense);
}

.projects-label {
  color: var(--color-text-muted);
  font-size: var(--font-size-meta);
}

.portfolio-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: space-between;
  align-items: center;
}

.open-space {
  align-self: flex-end;
  margin-block-start: auto;
}
</style>
