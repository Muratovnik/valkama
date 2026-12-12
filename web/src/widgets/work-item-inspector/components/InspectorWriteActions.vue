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
 * Whatever it offers it is one button, and it stays enabled through a write that says
 * so without doing anything. Focus lives on this button when the write is sent and
 * after it comes back: disabling it, or swapping it for the next offer's, dropped focus
 * to the page, and the keyboard reader started the card over.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { waitsOnWork } from '@/widgets/work-item-inspector/utils/openBlockers.ts'

import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import VButton from '@/shared/ui/VButton.vue'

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
  if (!item.open || WORK_ITEM_TREE.isContainer(item)) return null
  if (item.claim_ref) return isWebAuthor(item.claim_ref) ? 'release' : null
  return waitsOnWork(item) ? null : 'claim'
})

const label = computed(() => t(action.value === 'release' ? 'workItem.release' : 'workItem.claim'))
/** Absent rather than false, because `aria-disabled="false"` is a claim and not a default. */
const held = computed(() => props.busy || undefined)
const claims = computed(() => action.value === 'claim')

/** A scroll must not take focus away. Once Tab moves on, only the visible copy remains. */
const focused = ref(false)
const inert = computed(() => props.inactive && !focused.value)

function press() {
  if (props.busy) return
  if (action.value === 'release') emit('release')
  else if (action.value === 'claim') emit('claim')
}
</script>

<template>
  <div
    v-if="action"
    class="write-actions"
  >
    <VButton
      class="write-action"
      size="compact"
      variant="text"
      :class="{ 'write-action-claim': claims }"
      :aria-disabled="held"
      :inert="inert"
      @blur="focused = false"
      @focus="focused = true"
      @click="press"
    >
      {{ label }}
    </VButton>
  </div>
</template>

<style scoped>
.write-actions {
  display: grid;
  min-width: 0;
}

/* Full width where the head stacks it under the labels; its own label's width
   where it ends the holder's row or stands in the bar. */
.write-action {
  width: 100%;
}

/* The text weight sets its muted ink on its own root, so a claim names the ink it reads in
   from here, one selector deeper than that weight. */
.write-actions .write-action.write-action-claim {
  --color-button-ink: var(--color-text);
}
</style>
