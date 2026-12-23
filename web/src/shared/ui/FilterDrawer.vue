<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementBounding } from '@vueuse/core'

import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VButton from '@/shared/ui/VButton.vue'

defineProps<{
  disabled?: boolean
  /** Nothing is chosen, so there is nothing to take out. */
  empty?: boolean
  refused?: string
}>()
const emit = defineEmits<{ apply: []; cancel: []; reset: [] }>()
const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()

// The teleported surface must not cover an adjacent group's work.
const origin = ref<HTMLElement | null>(null)
const pane = computed(() => origin.value?.closest<HTMLElement>('[data-workspace-panel]'))
const bounds = useElementBounding(pane, { windowScroll: false })
const placement = computed(() =>
  bounds.width.value && bounds.height.value
    ? {
        width: bounds.width.value,
        height: bounds.height.value,
        top: bounds.top.value,
        right: bounds.right.value,
      }
    : 'center',
)
</script>
<template>
  <span
    ref="origin"
    hidden
  />
  <DialogFrame
    variant="drawer"
    :placement="placement"
    :as-form="false"
    :error="refused"
    :open="open"
    :title="t('workItem.filter.conditions')"
    :close-label="t('workItem.filter.dismiss')"
    @close="open = false"
  >
    <section
      class="filter-drawer"
      :aria-label="t('workItem.filter.conditions')"
    >
      <slot />
    </section>
    <template #footer>
      <VButton
        class="filter-reset filter-press"
        variant="ghost"
        :disabled="empty"
        @click="emit('reset')"
        >{{ t('workItem.filter.resetAll') }}</VButton
      >
      <VButton
        class="filter-press"
        variant="ghost"
        @click="emit('cancel')"
        >{{ t('workItem.filter.cancel') }}</VButton
      >
      <VButton
        class="filter-press"
        variant="primary"
        :disabled="disabled"
        @click="emit('apply')"
        >{{ t('workItem.filter.apply') }}</VButton
      >
    </template>
  </DialogFrame>
</template>
<style scoped>
.filter-drawer {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-5);
}

/* Apart from the pair that ends the panel, at the other end of the foot. */
.filter-reset {
  margin-inline-end: auto;
}

/* On a phone the three stand on one row by giving up some of the air inside them. */
.filter-press {
  @container overlay (width <= 30rem) {
    padding-inline: var(--space-3);
  }
}
</style>
