<script setup lang="ts">
/**
 * The other end of a link started on the graph, found by its title: the card's own window for a
 * related task (`RelatedWorkPicker`), open on how the graph's menu said the task is linked. It
 * serves where the other task is not drawn, being closed, filtered out or folded away, and can
 * create one. The window needs the whole item, which the graph does not hold, so it is read first.
 */
import { shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LinkAsk } from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'
import RelatedWorkPicker from '@/widgets/work-item-inspector/components/RelatedWorkPicker.vue'

import { useOpenNotice } from '@/features/session-open/openNotice.ts'

import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'

const props = defineProps<{ ask: LinkAsk; space: PlanningSpaceRef; writable: boolean }>()
const emit = defineEmits<{ close: []; open: [reference: string] }>()
const { t } = useI18n()
const say = useOpenNotice()

const item = shallowRef<WorkItem | null>(null)
watch(
  () => props.ask.source.reference,
  async (reference, _previous, onCleanup) => {
    let current = true
    onCleanup(() => (current = false))
    item.value = null
    try {
      const read = await fetchWorkItem(reference, props.space)
      if (current) item.value = read
    } catch (error) {
      if (!current) return
      say(failureSentence(writeFailure(error, t)), 'refused')
      emit('close')
    }
  },
  { immediate: true },
)

function open(reference: string) {
  emit('close')
  emit('open', reference)
}
</script>

<template>
  <RelatedWorkPicker
    v-if="item"
    :item="item"
    :initial-kind="ask.kind"
    :initial-direction="ask.direction"
    :writable="writable"
    open
    @close="emit('close')"
    @open="open"
  />
</template>
