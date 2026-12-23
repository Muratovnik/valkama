<script setup lang="ts">
/**
 * Every space this workstation has, at «All spaces», with its projects.
 *
 * The space's name leads each card and its key stands under it, as the space choice names
 * it. The work states open the board with that category selected. The total includes
 * only the space’s own cards. Board filters also cover shared projects.
 *
 * Over the states stand the rows that ask for the owner, each only while its number is not zero:
 * what waits for an answer, which opens the questions section on the space (`requests`), the tasks
 * in review and the blocked ones. They stand first, so the constant rows stay level across cards.
 * Under the key the card says when its work last changed (`data-part="changed"`).
 *
 * Each row carries `data-number` (`waiting_owner`, `review`, `blocked`, `triage`, `ready`,
 * `active`), its name and figure `data-part` `label` and `figure`. Missing data `data-part="absent"`.
 *
 * Above the cards «New space» opens the space window empty, and each card of the main store
 * has its sign «Configure space» beside its name, which opens the window on that space; a
 * card of an attached store has none, as that store is opened read-only. The cards rest at one
 * height, and a card whose composition is unfolded grows alone (`useRestingCards`). Under the cards the
 * projects in no space are named (`UnplacedProjects`). The ways in are `data-part`
 * `new-space`, `configure` and `open-space`.
 */
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRestingCards } from '@/pages/planning/composables/useRestingCards.ts'

import { useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import UnplacedProjects from '@/features/space-window/UnplacedProjects.vue'

import { filterRouteState } from '@/entities/work-item/utils/workFilter.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { spaceKeyLabel } from '@/shared/lib/spaceNames.ts'
import { agoWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ spaces: PlatformPlanningReady['spaces'] }>()
const emit = defineEmits<{
  'go': [route: PlatformRoute]
  'open-space': [space: PlanningSpaceRef]
  /** Open the questions section on what waits for the owner on this space's board. */
  'requests': [scope: QuestionScope]
}>()
const spaceRefs = computed(() => props.spaces.map((space) => space.space_ref))
const { t, n } = useI18n()
const now = useMinuteClock()
const changed = (at: string) =>
  t('platform.planning.changed', { ago: agoWords(Date.parse(at), now.value, spanWordsOf(t)) })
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
// Keep the directory order within each group.
function rank(space: PortfolioSpace) {
  if (space.numbers?.waiting_owner) return 0
  return inProgress(space) ? 1 : 2
}
const ordered = computed(() => [...props.spaces].sort((a, b) => rank(a) - rank(b)))
type PortfolioSpace = PlatformPlanningReady['spaces'][number]

const cardKey = (space: PortfolioSpace) =>
  `${space.space_ref.data_scope_id}:${space.space_ref.space_key}`
const { open: unfolded, setOpen } = useRestingCards(
  useTemplateRef<HTMLElement>('grid'),
  () => props.spaces,
)
const isUnfolded = (space: PortfolioSpace) => unfolded.value.has(cardKey(space))

/** The rows of a card, in order: a row of the first three is drawn only when it is not zero. */
const ASKING = ['waiting_owner', 'review', 'blocked'] as const
const STATES = ['triage', 'ready', 'active'] as const
type NumberKey = (typeof ASKING)[number] | (typeof STATES)[number]
function openNumber({ space_ref }: PortfolioSpace, category: NumberKey) {
  if (category === 'waiting_owner') {
    emit('requests', { space: space_ref, project: null, kinds: [], labels: [] })
    return
  }
  emit('go', {
    module_id: 'planning',
    scope: { kind: 'space', space_ref },
    state: filterRouteState({ text: '', category: [category] }),
  })
}

const ABSENT = '—'

/** The space's counts as drawn, each state «—» where the read gives none. */
function numbersOf(space: PortfolioSpace) {
  const title = keyOf(space)
  const { numbers } = space
  const asking = ASKING.filter((key) => (numbers?.[key] ?? 0) > 0)
  return [...asking, ...STATES].map((key: NumberKey) => {
    const waits = key === 'waiting_owner'
    const label = waits ? t('platform.planning.waiting') : t(`workItem.category.${key}`)
    const figure = numbers === null ? ABSENT : n(numbers[key])
    const opens = waits ? 'platform.planning.openWaiting' : 'platform.planning.openStatus'
    const name = numbers ? t(opens, { space: title, label, count: figure }) : undefined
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
    :class="{ 'one-unfolded': unfolded.size }"
  >
    <article
      v-for="space in ordered"
      :key="cardKey(space)"
      class="portfolio-space"
    >
      <header class="space-head">
        <strong class="space-title">{{ space.title }}</strong>
        <small class="space-key">{{ keyOf(space) }}</small>
        <time
          v-if="space.changed_at"
          class="space-changed"
          data-part="changed"
          :datetime="space.changed_at"
          >{{ changed(space.changed_at) }}</time
        >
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
      <p
        v-if="space.numbers_absent"
        class="numbers-absent"
        data-part="absent"
      >
        {{ t(`platform.planning.numbersAbsent.${space.numbers_absent}`) }}
      </p>
      <VDisclosure
        v-if="space.work_item_count !== null"
        class="space-composition"
        :open="isUnfolded(space)"
        trailing
        @update:open="(opened) => setOpen(cardKey(space), opened)"
      >
        <template #summary>{{ t('platform.planning.composition') }}</template>
        <div class="composition-body">
          <strong class="space-count">{{
            t('platform.planning.workItemCount', { count: n(space.work_item_count) })
          }}</strong>
          <p class="count-note">{{ t('platform.planning.countScope') }}</p>
        </div>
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
          @click="openNumber(space, number.key)"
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
  /* Set by `useRestingCards` while a card is unfolded. */
  --card-rest-height: auto;

  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  grid-auto-rows: 1fr;
  gap: var(--space-3);
}

/* What one card unfolds is its own: the others keep the height they rest at. */
.one-unfolded:not([data-measuring]) {
  grid-auto-rows: auto;
  align-items: start;

  & .portfolio-space {
    min-block-size: var(--card-rest-height);
  }
}

[data-measuring] .space-composition {
  --space-disclosure-gap: 0;

  & .composition-body {
    display: none;
  }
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
.space-key,
.space-changed {
  grid-column: 1;
  overflow-wrap: anywhere;
}

.space-configure {
  grid-area: 1 / 2 / 3 / 3;
  align-self: start;
}

.space-title {
  font: var(--font-heading);
}

.space-key,
.space-changed {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.space-numbers {
  display: grid;
  margin-block-start: auto;
}

.space-composition {
  margin-inline: calc(-1 * var(--space-fill-inset));
}

.composition-body {
  padding-inline: var(--space-fill-inset);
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
  font-size: var(--font-size-interface);
}

.space-count {
  font-size: var(--font-size-interface);
}

.open-space {
  text-wrap: balance;
  white-space: normal;
}

.projects-names {
  color: var(--color-text-muted);
  font-size: var(--font-size-interface);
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
