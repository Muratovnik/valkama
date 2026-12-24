<script setup lang="ts">
/**
 * How the reading of the questions stands, over the list: that a read failed, with the way to ask
 * again, or how many wait, which the eye reads on the tab and a screen reader hears from here
 * (`quiet`). A first read that failed (`unread`) leaves nothing to stand over, so it is the panel
 * every page fails with; one over questions already read is a line above them.
 *
 * Focus is the list's to send here (`takeFocus`), and lands on what says the failure.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { uiError } from '@/shared/api/platformUiState.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ResultNotice from '@/shared/ui/ResultNotice.vue'

defineProps<{
  failed: boolean
  quiet: boolean
  unread: boolean
  words: string
}>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
const panel = ref<HTMLElement | null>(null)
const line = ref<InstanceType<typeof ResultNotice> | null>(null)
const nothing = computed(() => uiError(t('requests.unread')))
defineExpose({
  takeFocus: () => moveFocus(panel.value ?? (line.value?.$el as HTMLElement | undefined)),
})
</script>

<template>
  <div
    v-if="unread"
    ref="panel"
    class="request-unread focus-landing"
    data-part="unread"
    tabindex="-1"
  >
    <PlatformStatePanel
      :state="nothing"
      reason-as-title
      @retry="emit('retry')"
    />
  </div>
  <div
    v-else-if="words"
    class="request-toolbar"
    :class="{ 'visually-hidden': quiet }"
  >
    <ResultNotice
      v-if="failed"
      ref="line"
      class="request-error focus-landing"
      role="alert"
      tabindex="-1"
      @retry="emit('retry')"
      >{{ words }}</ResultNotice
    >
    <p
      v-else
      class="request-status"
      role="status"
    >
      {{ words }}
    </p>
  </div>
</template>

<style scoped>
/* On the column the list and the question share (`RequestList`). */
.request-unread,
.request-toolbar {
  margin-inline-start: var(--space-inbox-side);
}

.request-error,
.request-status {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.request-error {
  color: var(--color-danger);
}
</style>
