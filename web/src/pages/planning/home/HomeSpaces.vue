<script setup lang="ts">
/**
 * Every space this workstation has, each a card that is the link to its board whole. What stands
 * in a space is its board's to say, so the card says none of it. «Configure space» comes up on
 * the card under the pointer and the keyboard; a space of an attached store has none, as that
 * store is opened read-only. Under the cards stand the projects no space holds, while there are
 * any.
 *
 * With no space at all the block offers to create the first one, where the main store can be
 * written (`data-part="create-first"`).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeBlock from '@/pages/planning/home/HomeBlock.vue'

import { useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import UnplacedProjects from '@/features/space-window/UnplacedProjects.vue'

import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { spaceKeyLabel } from '@/shared/lib/spaceNames.ts'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ portfolio: PlatformUiState<PlatformPlanningReady> }>()
const emit = defineEmits<{ 'open-space': [space: PlanningSpaceRef]; 'retry': [] }>()
const { t } = useI18n()
const spaceWindow = useSpaceWindow()

const spaces = computed(() =>
  'payload' in props.portfolio ? (props.portfolio.payload?.spaces ?? []) : [],
)
const cards = computed(() => {
  const refs = spaces.value.map((space) => space.space_ref)
  return spaces.value.map(({ space_ref, title }) => {
    const key = spaceKeyLabel(refs, space_ref)
    return {
      id: `${space_ref.data_scope_id}:${space_ref.space_key}`,
      configurable: spaceWindow?.editable(space_ref) ?? false,
      configureName: t('spaceWindow.configureNamed', { key }),
      key,
      href: serializePlatformRoute(planningSpaceRoute(space_ref)),
      space_ref,
      title,
    }
  })
})
const state = computed(() => {
  if (cards.value.length) return 'ready'
  const { status } = props.portfolio
  if (status === 'loading') return 'loading'
  return status === 'empty' || status === 'ready' ? 'empty' : 'failed'
})
/** Whether the read is over, so what the spaces are is known. */
const known = computed(() => state.value === 'ready' || state.value === 'empty')
/** Whether a space stands here, whose window the projects in none can be added in. */
const placed = computed(() => cards.value.length > 0)
/** The way to a new space, where the main store can be written. */
const creation = computed(() => {
  if (!known.value || !spaceWindow?.creatable()) return null
  return state.value === 'empty'
    ? { label: t('spaceWindow.createFirst'), part: 'create-first' }
    : { label: t('spaceWindow.create'), part: 'new-space' }
})
const create = () => spaceWindow?.create()
const configure = (space: PlanningSpaceRef) => spaceWindow?.edit(space)
function press(event: MouseEvent, space: PlanningSpaceRef) {
  if (takeLinkPress(event)) emit('open-space', space)
}
</script>

<template>
  <HomeBlock
    form="cards"
    room="spaces"
    :title="t('home.spaces')"
    :state="state"
    :empty="t('home.spacesEmpty')"
    :failure="t('home.spacesFailed')"
    @retry="emit('retry')"
  >
    <template
      v-if="creation"
      #action
    >
      <VButton
        size="compact"
        :data-part="creation.part"
        @click="create"
        ><VIcon
          name="plus"
          :size="16"
        />{{ creation.label }}</VButton
      >
    </template>
    <div class="space-cards">
      <article
        v-for="card in cards"
        :key="card.id"
        class="space-card reveal-row"
        :data-space="card.key"
      >
        <h3 class="card-name">
          <a
            class="card-link"
            data-part="open-space"
            :href="card.href"
            @click="press($event, card.space_ref)"
            @auxclick="press($event, card.space_ref)"
          >
            <span v-slash-breaks="card.title" />
            <span
              class="card-key"
              data-part="key"
              >/ {{ card.key }}</span
            >
          </a>
        </h3>
        <VButton
          v-if="card.configurable"
          v-tooltip.name="card.configureName"
          class="card-action reveal"
          variant="ghost"
          size="inline"
          data-part="configure"
          :aria-label="card.configureName"
          icon
          @click="configure(card.space_ref)"
        >
          <VIcon
            name="settings"
            :size="16"
          />
        </VButton>
      </article>
    </div>
  </HomeBlock>
  <UnplacedProjects
    v-if="known"
    :hint="placed"
  />
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
/* As many cards to a row as fit at 260px, and never wider than the page of a phone. */
.space-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: var(--space-5);
}

.space-card {
  position: relative;
  display: flex;
  gap: var(--space-2);
  justify-content: space-between;
  align-items: center;
  padding: var(--space-4);
  background: var(--color-surface);
  border-radius: var(--radius-card);

  &:hover {
    background: var(--color-surface-hover);
  }
}

/* The name is the link, and its reach and its ring are the card's. */
.card-link {
  color: inherit;
  text-decoration: none;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius-card);
  }

  &:focus-visible {
    outline: none;
  }

  &:focus-visible::after {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
  }
}

.card-action {
  position: relative;
}

/* The name is all a card says, so it is the largest thing on it. The name and its key are one
   line while both fit; a long name keeps the key at its end. */
.card-name {
  min-width: 0;
  margin: 0;
  font: var(--font-title);
  overflow-wrap: anywhere;
}

.card-key {
  margin-inline-start: var(--space-1);
  color: var(--color-text-muted);
  font-weight: 400;
  word-spacing: calc(var(--space-1) - 1ch / 2);
  white-space: nowrap;
}
</style>
