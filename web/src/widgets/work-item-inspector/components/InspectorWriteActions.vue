<script setup lang="ts">
/**
 * The one thing to do about an item from its head, or why there is nothing.
 *
 * An unheld task can be claimed when it waits on no other work. This client can release
 * its claim, and taking work from another holder lives in the card menu. The facts say
 * why work waits and who contributes to a goal or stage.
 *
 * A refusal of any of these is the host's to show, in the band that stays in
 * view while the card scrolls.
 *
 * It stands twice on a card, with the facts and in the bar once the facts have
 * scrolled away. The bar holds an action and no reason: a reason is a fact about
 * the item, and it goes with the facts.
 *
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { canClaim } from '@/widgets/work-item-inspector/utils/openBlockers.ts'

import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = withDefaults(
  defineProps<{
    busy: boolean
    item: WorkItem
    /** The other copy owns the action at the current scroll position. */
    inactive?: boolean
  }>(),
  { inactive: false },
)

const emit = defineEmits<{
  claim: []
  release: []
}>()

const { t } = useI18n()

type Action = 'claim' | 'release'

const action = computed<Action | null>(() => {
  const { item } = props
  if (canClaim(item)) return 'claim'
  return item.open &&
    !WORK_ITEM_TREE.isContainer(item) &&
    item.claim_ref &&
    isWebAuthor(item.claim_ref)
    ? 'release'
    : null
})

const menu = computed(() => {
  const id = props.item.work_item_id
  return [
    {
      key: 'claim',
      kind: 'action' as const,
      label: t('workItem.claim'),
      disabled: props.busy,
      select() {
        if (!props.busy && props.item.work_item_id === id && action.value === 'claim') emit('claim')
      },
    },
  ]
})
/** Absent rather than false, because `aria-disabled="false"` is a claim and not a default. */
const held = computed(() => props.busy || undefined)
const tools = ref<HTMLElement>()

/** A scroll must not take focus away. Once Tab moves on, only the visible copy remains. */
const focused = ref(false)
const inert = computed(() => props.inactive && !focused.value)

watch(action, () => {
  if (focused.value) void nextTick(() => placeFocus(tools.value?.querySelector('button')))
})
</script>

<template>
  <div
    v-if="action"
    ref="tools"
    class="write-actions"
  >
    <VMenu
      v-if="action === 'claim'"
      align="start"
      :label="t('workItem.noClaim')"
      :entries="menu"
    >
      <template #trigger>
        <VButton
          class="write-action write-action-claim"
          size="compact"
          :aria-disabled="held"
          :inert="inert"
          @blur="focused = false"
          @focus="focused = true"
        >
          {{ t('workItem.noClaim') }}
          <VIcon
            name="chevron-down"
            :size="14"
          />
        </VButton>
      </template>
    </VMenu>
    <VButton
      v-else
      class="write-action"
      size="compact"
      variant="text"
      :aria-disabled="held"
      :inert="inert"
      @blur="focused = false"
      @focus="focused = true"
      @click="!busy && emit('release')"
    >
      {{ t('workItem.release') }}
    </VButton>
  </div>
</template>

<style scoped>
.write-actions {
  display: grid;
  min-width: 0;
}

/* A value with a menu, as the state and the priority beside it are (`ChoiceSelect`, `fact`): their
   ground, their painted height inside the whole row's target, and their room round the word. */
.write-actions .write-action-claim {
  gap: var(--space-1);
  padding-inline: var(--space-2) var(--space-1);
  border-block: var(--space-1) solid transparent;
  background-clip: padding-box;

  &:hover:not(:disabled, [aria-disabled='true']) {
    background-clip: padding-box;
  }
}
</style>
