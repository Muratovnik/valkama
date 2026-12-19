<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCopyNote } from '@/shared/lib/copyNote.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ activity: string; state: string }>()
const { t } = useI18n()
const { clear, copy, note } = useCopyNote()
const text = computed(() => [props.activity, props.state].filter(Boolean).join('\n'))
const reading = useTemplateRef('reading')
watch(text, clear)

// The dialog focuses Copy on opening. Select the same lines for the keyboard's
// native copy command, including where clipboard access is refused.
function selectReading() {
  const element = reading.value
  if (element) element.ownerDocument.getSelection()?.selectAllChildren(element)
}
</script>

<template>
  <span
    ref="reading"
    class="reading"
    tabindex="-1"
    >{{ text }}</span
  >
  <VButton
    size="inline"
    @focus="selectReading"
    @click="copy(text, t('workTiming.copied'), t('workTiming.refused'))"
    >{{ t('workTiming.copy') }}</VButton
  >
  <span role="status">{{ note }}</span>
</template>

<style scoped>
.reading {
  display: block;
  margin-block-end: var(--space-2);
  white-space: pre-line;
  user-select: text;
}
</style>
