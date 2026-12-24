<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { AnswerProgress } from '@/features/input-requests/composables/useRequestWrites.ts'

import SessionSign from '@/shared/ui/SessionSign.vue'

const props = defineProps<{ progress?: AnswerProgress }>()
const { t } = useI18n()
/** What a waiting answer waits for, which its sign alone does not say. */
const waits = computed(() => {
  if (props.progress === 'writing' || props.progress === 'postponing')
    return t('requests.answerSending')
  return props.progress === 'checking' ? t('requests.answerChecking') : ''
})
const role = computed(() => (props.progress === 'failed' ? 'alert' : 'status'))
</script>

<template>
  <p
    v-if="progress"
    class="request-progress"
    :role="role"
  >
    <template v-if="waits">
      <SessionSign
        sign="working"
        :size="20"
      />
      <span class="visually-hidden">{{ waits }}</span>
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
