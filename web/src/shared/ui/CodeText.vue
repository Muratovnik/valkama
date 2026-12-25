<script setup lang="ts">
/** Code in the colours of its parts, inside the frame its host draws. A picture of the text: the
 * letters are the text's own, and a language it does not know stands in one colour. */
import { computed } from 'vue'

import { codeParts } from '@/shared/lib/codeParts.ts'

const props = defineProps<{ text: string; language?: string }>()
const parts = computed(() => codeParts(props.text, props.language))
</script>

<template>
  <span
    v-for="(part, index) in parts"
    :key="index"
    :data-syntax="part.kind"
    >{{ part.text }}</span
  >
</template>

<style scoped>
[data-syntax='name'],
[data-syntax='option'] {
  color: var(--color-code-name);
}

[data-syntax='string'] {
  color: var(--color-code-string);
}

[data-syntax='keyword'],
[data-syntax='operator'],
[data-syntax='value'] {
  color: var(--color-code-mark);
}

[data-syntax='operator'] {
  font-weight: 600;
}

[data-syntax='comment'] {
  color: var(--color-text-muted);
}

[data-syntax='added'] {
  color: var(--color-diff-added);
}

[data-syntax='removed'] {
  color: var(--color-diff-removed);
}

@media (forced-colors: active) {
  [data-syntax='name'],
  [data-syntax='option'] {
    text-decoration: underline;
  }

  [data-syntax='string'] {
    font-style: italic;
  }
}
</style>
