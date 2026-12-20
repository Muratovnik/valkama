<script setup lang="ts">
import { computed, onMounted, useTemplateRef } from 'vue'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

const props = defineProps<{ activity: string; state: string }>()
const text = computed(() => [props.activity, props.state].filter(Boolean).join('\n'))
const reading = useTemplateRef('reading')

onMounted(() => {
  const element = reading.value
  if (!element) return
  placeFocus(element, { preventScroll: true })
  element.ownerDocument.getSelection()?.selectAllChildren(element)
})
</script>

<template>
  <span
    ref="reading"
    class="reading"
    tabindex="-1"
    >{{ text }}</span
  >
</template>

<style scoped>
.reading {
  display: block;
  white-space: pre-line;
  user-select: text;
}
</style>
