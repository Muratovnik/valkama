<script setup lang="ts">
/**
 * A section's wait, in the place of what it waits for: the outline of what is coming, and the
 * one word every wait has, for a screen reader alone. The word's place stands empty from the
 * wait's first moment, so a view that speaks for itself (`announced`) is heard when the word
 * arrives; a section inside a view says it only to who reads the section.
 *
 * The host follows the wait (`loadingPresence`); one that needs nothing of it takes `WaitPlace`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WaitForm } from '@/shared/ui/wait/waitForms.ts'
import WaitOutline from '@/shared/ui/wait/WaitOutline.vue'

const props = defineProps<{ form: WaitForm; shown: boolean; announced?: boolean }>()
const { t } = useI18n()
const role = computed(() => (props.announced ? 'status' : undefined))
const word = computed(() => (props.shown ? t('platform.states.loading') : ''))
</script>

<template>
  <span
    class="wait-block"
    aria-busy="true"
  >
    <WaitOutline
      :form="form"
      :shown="shown"
    />
    <span
      class="visually-hidden"
      :role="role"
      >{{ word }}</span
    >
  </span>
</template>

<style scoped>
.wait-block {
  display: block;
  min-width: 0;
}
</style>
