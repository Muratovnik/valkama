<script setup lang="ts">
/** Only attached ids use the card's reference layer. Search hits stay plain text. */
import { computed } from 'vue'

import type { RichInline } from '@/shared/lib/richText.ts'
import { wholeReference } from '@/shared/lib/textReferences.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import RichText from '@/shared/ui/RichText.vue'

const props = defineProps<{ label: string; value: string; attached?: boolean }>()
const nodes = computed<RichInline[]>(() => {
  const { value } = props
  const reference = props.attached ? wholeReference(value) : null
  return reference?.kind === 'memory' && reference.value === value
    ? [{ kind: 'reference', code: false, reference }]
    : [{ kind: 'text', text: value }]
})
</script>

<template>
  <span
    v-if="label && label !== value"
    class="memory-label"
  >
    <RichText
      v-if="attached"
      :source="label"
      inline
    />
    <template v-else>{{ label }}</template>
  </span>
  <span class="memory-id"><RichInlines :nodes="nodes" /></span>
</template>

<style scoped>
.memory-label {
  color: var(--color-text);
  font: var(--font-line);
  overflow-wrap: anywhere;
}

.memory-id {
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
