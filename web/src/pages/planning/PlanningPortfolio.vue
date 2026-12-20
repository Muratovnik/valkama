<script setup lang="ts">
/**
 * Every space this workstation has, at «All spaces», with its projects.
 *
 * The space's name leads each card and its key stands under it, as the space choice names
 * it. The work states open the board with that category selected. Pending questions
 * and the total include only the space's own cards. Board filters also cover shared projects.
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
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import UnplacedProjects from '@/features/space-window/UnplacedProjects.vue'

import { filterRouteState } from '@/entities/work-item/utils/workFilter.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { spaceKeyLabel } from '@/shared/lib/spaceNames.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ spaces: PlatformPlanningReady['spaces'] }>()
const emit = defineEmits<{
  'go': [route: PlatformRoute]
  'open-space': [space: PlanningSpaceRef]
  'requests': [scope: QuestionScope | null]
}>()
const spaceRefs = computed(() => props.spaces.map((space) => space.space_ref))
const { t, n } = useI18n()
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
const openName = (space: PortfolioSpace) => t('workItemLink.openSpace', { space: keyOf(space) })
const waitingLabel = (space: PortfolioSpace) =>
  t('platform.planning.waitingQuestions', {
    space: keyOf(space),
    count: space.numbers && n(space.numbers.waiting_owner),
  })

// Keep the directory order within each group.
function rank(space: PortfolioSpace) {
  if (space.numbers?.waiting_owner) return 0
  return inProgress(space) ? 1 : 2
}
const ordered = computed(() => [...props.spaces].sort((a, b) => rank(a) - rank(b)))
function questions(space: PortfolioSpace) {
  emit('requests', {
    space: space.space_ref,
    ownQuestionsOnly: true,
    project: null,
    labels: [],
    kinds: [],
  })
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
function board(space: PortfolioSpace, category: (typeof NUMBERS)[number]) {
  emit('go', {
    module_id: 'planning',
    scope: { kind: 'space', space_ref: space.space_ref },
    state: filterRouteState({ text: '', category: [category] }),
  })
}

const ABSENT = '—'

/** The space's state counts as drawn, each «—» where the read gives none. */
function numbersOf(space: PortfolioSpace) {
  const title = keyOf(space)
  return NUMBERS.map((key) => {
    const label = t(`workItem.category.${key}`)
    const figure = space.numbers === null ? ABSENT : n(space.numbers[key])
    const name = space.numbers
      ? t('platform.planning.openStatus', { space: title, label, count: figure })
      : undefined
    return { key, label, figure, name }
  })
}

const projectSpace = ref<PlanningSpaceRef | null>(null)
const expanded = computed(() => {
  const current = projectSpace.value
  return current && props.spaces.find(({ space_ref }) => sameSpace(space_ref, current))
})
const projectsTitle = (space: PortfolioSpace) =>
  t('platform.planning.allProjects', { space: keyOf(space), count: n(space.projects.length) })

const projectLabel = (space: PortfolioSpace, name: string) =>
  space.projects.length === 1 && name === space.title ? t('platform.planning.projectWork') : name

function projectBoard(space: PortfolioSpace, project_id: string) {
  projectSpace.value = null
  emit('go', {
    module_id: 'planning',
    scope: { kind: 'space', space_ref: space.space_ref, project_ref: { project_id } },
  })
}
</script>

<template>
  <div
    v-if="creatable"
    class="portfolio-head"
  >
    <VButton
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
        variant="primary"
        @click="questions(space)"
        >{{ waitingLabel(space) }}</VButton
      >
      <p
        v-if="space.numbers_absent"
        class="numbers-absent"
        data-part="absent"
      >
        {{ t(`platform.planning.numbersAbsent.${space.numbers_absent}`) }}
      </p>
      <VDisclosure
        v-if="space.work_item_count !== null"
        trailing
      >
        <template #summary>{{ t('platform.planning.composition') }}</template>
        <strong class="space-count">{{
          t('platform.planning.workItemCount', { count: n(space.work_item_count) })
        }}</strong>
        <p class="count-note">{{ t('platform.planning.countScope') }}</p>
      </VDisclosure>
      <VButton
        v-if="space.projects.length > 4"
        class="space-status"
        variant="text"
        size="compact"
        aria-haspopup="dialog"
        :aria-label="projectsTitle(space)"
        @click="projectSpace = space.space_ref"
      >
        {{ t('platform.planning.projects') }} ({{ n(space.projects.length) }})
        <VIcon
          name="chevron-down"
          :size="15"
        />
      </VButton>
      <ul
        v-else-if="space.projects.length"
        class="project-list"
      >
        <li
          v-for="project in space.projects"
          :key="project.project_id"
        >
          <VButton
            variant="text"
            size="compact"
            class="project-link"
            :aria-label="
              t('platform.planning.openProject', {
                project: project.display_name,
                space: keyOf(space),
              })
            "
            @click="projectBoard(space, project.project_id)"
          >
            <span
              v-tooltip.clipped="project.display_name"
              class="one-line"
              >{{ projectLabel(space, project.display_name) }}</span
            >
            <VIcon
              name="arrow-right"
              :size="15"
            />
          </VButton>
        </li>
      </ul>
      <span
        v-else
        class="projects-names"
        >{{ t('platform.planning.noProjects') }}</span
      >
      <div
        class="space-numbers"
        role="group"
        :aria-label="t('platform.planning.numbers')"
      >
        <VButton
          v-for="number in numbersOf(space)"
          :key="number.key"
          variant="text"
          size="compact"
          class="space-status"
          :data-number="number.key"
          :disabled="!space.numbers"
          :aria-label="number.name"
          @click="board(space, number.key)"
        >
          <span data-part="label">{{ number.label }}</span>
          <strong
            class="metric-value"
            data-part="figure"
            >{{ number.figure }}</strong
          >
          <VIcon
            name="arrow-right"
            :class="{ unavailable: !space.numbers }"
            :size="15"
          />
        </VButton>
      </div>
      <VButton
        class="open-space"
        data-part="open-space"
        :aria-label="openName(space)"
        @click="emit('open-space', space.space_ref)"
      >
        {{ t('platform.planning.open') }}
      </VButton>
    </article>
  </section>
  <DialogFrame
    v-if="expanded"
    :as-form="false"
    :title="projectsTitle(expanded)"
    :close-label="t('platform.planning.closeProjects')"
    open
    @close="projectSpace = null"
  >
    <ol class="project-list">
      <li
        v-for="project in expanded.projects"
        :key="project.project_id"
      >
        <VButton
          variant="text"
          class="project-link"
          size="compact"
          @click="projectBoard(expanded, project.project_id)"
        >
          {{ project.display_name }}
          <VIcon
            name="arrow-right"
            :size="15"
          />
        </VButton>
      </li>
    </ol>
  </DialogFrame>
  <UnplacedProjects />
</template>

<style scoped>
/* Cards of 280px at least, as many to a row as fit; never wider than the frame, where a phone's
   is narrower: at 320px a card of 280 stood in a frame of 256 and scrolled it 44px sideways. */
.portfolio-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  grid-auto-rows: 1fr;
  gap: var(--space-3);
}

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
  display: grid;
  margin-block-start: auto;
}

.count-note {
  margin: var(--space-1) 0 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.project-link,
.space-status {
  justify-content: flex-start;
  margin-inline: calc(-1 * var(--space-compact-button-inset));
  text-align: start;
  text-wrap: balance;
  white-space: normal;
}

.unavailable {
  visibility: hidden;
}

.metric-value {
  margin-inline-start: auto;
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}

.numbers-absent {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-dense);
}

.space-count {
  font-size: var(--font-size-dense);
}

.space-waiting,
.open-space {
  text-wrap: balance;
  white-space: normal;
}

.projects-names {
  color: var(--color-text-muted);
  font-size: var(--font-size-dense);
}

.project-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: 0;
  margin: 0;
  overflow-wrap: anywhere;
  list-style: none;
}

.project-link {
  justify-content: space-between;
  width: calc(100% + 2 * var(--space-compact-button-inset));
}

.portfolio-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
  align-items: flex-start;
}
</style>
