<script setup lang="ts">
/**
 * Opening the dialog is the only thing that starts a private read. A new
 * attachment or a close discards the old text, even if its answer is still in flight.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { fetchMemoryRecord } from '@/shared/api/memoryApi.ts'
import type { MemoryRecord } from '@/shared/api/memoryApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import RichText from '@/shared/ui/RichText.vue'

const props = defineProps<{ itemId: string; record: WorkItem['refs'][number] }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const { holderName } = useSessionNames()
const moment = useMoment()
const attempt = ref(0)
const state = shallowRef<PlatformUiState<MemoryRecord>>(uiLoading())
const reason = {
  memory_missing: 'textLinks.memoryMissing',
  memory_disconnected: 'textLinks.memoryDisconnected',
  memory_unavailable: 'textLinks.memoryUnavailable',
}

watch(
  [() => props.itemId, () => props.record.value, attempt],
  async ([itemId, id], _, cleanup) => {
    const controller = new AbortController()
    cleanup(() => controller.abort())
    state.value = uiLoading()
    try {
      const answer = await fetchMemoryRecord(itemId, id, controller.signal)
      if (!controller.signal.aborted)
        state.value = typeof answer === 'string' ? uiError(reason[answer]) : uiReady(answer)
    } catch {
      if (!controller.signal.aborted) state.value = uiError(reason.memory_unavailable)
    }
  },
  { immediate: true },
)

const attached = computed(() => {
  return t('workItem.refAttached', {
    author: holderName(props.record.author),
    at: moment(props.record.at),
  })
})
</script>

<template>
  <DialogFrame
    placement="top"
    :open="true"
    :title="t(`reference.${record.kind}`)"
    :context="record.value"
    :close-label="t('drawer.close')"
    steady-scroll
    @close="emit('close')"
  >
    <div class="peek">
      <RichText
        v-if="record.label && record.label !== record.value"
        class="peek-label"
        :source="record.label"
        inline
      />
      <PlatformStatePanel
        v-slot="{ payload }"
        :state="state"
        reason-as-title
        compact
        @retry="attempt++"
      >
        <RichText
          class="peek-text"
          :source="payload.text"
        />
        <p
          v-if="payload.truncated"
          class="peek-meta"
        >
          {{ t('textLinks.memoryTruncated') }}
        </p>
      </PlatformStatePanel>
      <p class="peek-meta">{{ attached }}</p>
    </div>
  </DialogFrame>
</template>

<style scoped>
.peek {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.peek-label {
  font: var(--font-reading);
}

.peek-text {
  font: var(--font-reading);
}

.peek-meta {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
