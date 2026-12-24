<script setup lang="ts">
/**
 * The service's own answer to a refused action, closed under the sentence that words it.
 *
 * The answer is English and written for an agent, so it never stands in place of that sentence:
 * a host draws `failureSentence(failure)` and this after it, which draws nothing where the
 * sentence says all there is. Its part is `data-part` `failure-answer`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { FailureWords } from '@/shared/lib/failureWords.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ failure: FailureWords }>()
const { t } = useI18n()
const answer = computed(() => (typeof props.failure === 'string' ? '' : props.failure.answer))
</script>

<template>
  <VDisclosure
    v-if="answer"
    :key="answer"
    class="failure-answer"
    reach
    data-part="failure-answer"
  >
    <template #summary>{{ t('workItem.refusal.answer') }}</template>
    <p
      class="failure-answer-words"
      lang="en"
    >
      {{ answer }}
    </p>
  </VDisclosure>
</template>

<style scoped>
.failure-answer {
  --font-disclosure: var(--font-detail);
}

.failure-answer-words {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
