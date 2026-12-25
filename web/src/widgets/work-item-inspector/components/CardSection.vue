<script setup lang="ts">
/**
 * A section of the card that holds a list: its heading, whose press puts the list away and brings
 * it back, the actions on it, and the list. Folded, the heading keeps its count, and the actions
 * go with what they act on.
 *
 * A fold is the reader's for the section on every card alike, kept on this device: a list the
 * reader does not read on one card they do not read on the next. The description and the talk do
 * not fold: a long description is cut to its beginning by itself, and the talk is the end of the
 * card, where links and answers lead.
 *
 * The browser's find opens it, and so does a host that leads the reader into the list (`unfold`),
 * without changing what the reader chose.
 */
import { ref, watch } from 'vue'

import { useKeptOpen } from '@/shared/lib/useKeptOpen.ts'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  /** Which section this is, for the reader's fold to be kept by. */
  name: keyof typeof AT_FIRST
  title: string
  count?: string | number
}>()

const AT_FIRST = {
  chain: true,
  checklist: true,
  links: true,
  memory: true,
  moved: true,
  place: true,
  refs: true,
  watches: true,
}

defineSlots<{
  actions?: InstanceType<typeof SectionHeader>['$slots']['actions']
  default: () => unknown
}>()

const folds = useKeptOpen('valkama-card-sections', AT_FIRST)
const open = ref(folds.isOpen(props.name))
watch(
  () => folds.isOpen(props.name),
  (chosen) => (open.value = chosen),
)

function choose() {
  open.value = !open.value
  folds.set(props.name, open.value)
}
defineExpose({ unfold: () => (open.value = true) })
</script>

<template>
  <section :data-section="name">
    <VDisclosure
      v-model:open="open"
      class="card-section"
    >
      <template #head="{ bodyId }">
        <SectionHeader
          :title="title"
          :count="count"
          :fold="{ body: bodyId, open }"
          @fold="choose"
        >
          <template
            v-if="$slots.actions && open"
            #actions="{ size }"
          >
            <slot
              name="actions"
              :size="size"
            />
          </template>
        </SectionHeader>
      </template>
      <div class="card-section-body">
        <slot />
      </div>
    </VDisclosure>
  </section>
</template>

<style scoped>
.card-section {
  --space-disclosure-gap: var(--space-heading-content);
}

.card-section-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-heading-content);
  min-width: 0;
}
</style>
