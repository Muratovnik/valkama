<script setup lang="ts">
/**
 * Every space this workstation has, each a card with its name and the way in. What stands in a
 * space is its board's to say, so the card says none of it. «Configure space» comes up on the
 * card under the pointer and the keyboard; a space of an attached store has none, as that store
 * is opened read-only. Under the cards stand the projects no space holds, while there are any.
 *
 * With no space at all the block offers to create the first one, where the main store can be
 * written (`data-part="create-first"`).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeBlock from '@/pages/planning/home/HomeBlock.vue'

import { useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import UnplacedProjects from '@/features/space-window/UnplacedProjects.vue'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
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
      openName: t('workItemLink.openSpace', { space: key }),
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
/** The way to a new space, where the main store can be written. */
const creation = computed(() => {
  if (!known.value || !spaceWindow?.creatable()) return null
  return state.value === 'empty'
    ? { label: t('spaceWindow.createFirst'), part: 'create-first' }
    : { label: t('spaceWindow.create'), part: 'new-space' }
})
const create = () => spaceWindow?.create()
const configure = (space: PlanningSpaceRef) => spaceWindow?.edit(space)
</script>

<template>
  <HomeBlock
    form="cards"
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
        <header class="card-head">
          <h3 class="card-name">
            <span v-slash-breaks="card.title" />
            <span
              class="card-key"
              data-part="key"
              >/ {{ card.key }}</span
            >
          </h3>
          <VButton
            v-if="card.configurable"
            v-tooltip.name="card.configureName"
            class="reveal"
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
        </header>
        <VButton
          class="card-open"
          data-part="open-space"
          :aria-label="card.openName"
          @click="emit('open-space', card.space_ref)"
        >
          {{ t('platform.planning.open') }}
        </VButton>
      </article>
    </div>
  </HomeBlock>
  <UnplacedProjects v-if="known" />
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
  display: grid;
  grid-template-rows: 1fr auto;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--color-surface);
  border-radius: var(--radius-card);
}

.card-head {
  display: flex;
  gap: var(--space-2);
  justify-content: space-between;
  align-items: start;
}

/* The name and its key are one line while both fit; a long name keeps the key at its end. */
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

.card-open {
  min-height: var(--size-card-action);
}
</style>
