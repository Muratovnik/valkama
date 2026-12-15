<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { AnswerProgress } from '@/features/input-requests/composables/useRequestWrites.ts'

import SessionSign from '@/shared/ui/SessionSign.vue'

const props = defineProps<{ progress?: AnswerProgress }>()
const { t } = useI18n()
const sending = computed(() => props.progress === 'writing' || props.progress === 'postponing')
const role = computed(() => {
  if (props.progress === 'failed') return 'alert'
  return sending.value ? 'status' : undefined
})
</script>

<template>
  <p
    v-if="progress"
    class="request-progress"
    :role="role"
  >
    <template v-if="sending">
      <SessionSign
        sign="working"
        :size="20"
      />
      <span class="visually-hidden">{{ t('requests.answerSending') }}</span>
    </template>
    <template v-else-if="progress === 'checking'">
      {{ t('requests.answerStatus') }} · {{ t('platform.states.loading') }}
    </template>
    <template v-else>{{ t('requests.answerUnread') }}</template>
  </p>
</template>

<style scoped>
.request-progress {
  flex: 1 1 100%;
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
