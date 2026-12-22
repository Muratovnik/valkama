<script setup lang="ts">
/**
 * The mark that leaves the start of the work an answer takes on to the person's own word. The line
 * over the answers says what comes of it either way, so the mark says only what it does.
 */
import { useI18n } from 'vue-i18n'

defineProps<{ disabled: boolean }>()
const onWord = defineModel<boolean>({ required: true })
const { t } = useI18n()
</script>

<template>
  <label
    class="request-start-mark"
    data-start-mark
  >
    <input
      v-model="onWord"
      class="request-start-box"
      type="checkbox"
      :disabled="disabled"
    />
    <span>{{ t('requests.kinds.startOnWord') }}</span>
  </label>
</template>

<style scoped>
/* A press anywhere on the words marks it, so the whole line is as tall as a control. */
.request-start-mark {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-block-size: var(--size-control-height);
  font: var(--font-line);
  cursor: pointer;

  &:has(:disabled) {
    color: var(--color-text-muted);
    cursor: default;
  }
}

.request-start-box {
  flex: none;
  inline-size: var(--font-size-interface);
  block-size: var(--font-size-interface);
  margin: 0;
}
</style>
