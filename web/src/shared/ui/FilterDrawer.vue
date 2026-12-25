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

/*
 * The panel is as tall as the window, as every drawer is. Beside another group of tabs it takes
 * the box of its own group, tabs and all, so it covers nothing of the other's work. Under the tabs
 * alone, with the scrim over them, its top read as cut off.
 */
const origin = ref<HTMLElement | null>(null)
const pane = computed(() => origin.value?.closest<HTMLElement>('[data-workspace-panel]'))
const bounds = useElementBounding(pane, { windowScroll: false })
const placement = computed(() => {
  const { bottom, right, width } = bounds
  const groups = open.value ? [...document.querySelectorAll('[data-workspace-tabs]')] : []
  const own = groups.find((group) => group.matches(`[data-group="${pane.value?.dataset.group}"]`))
  if (!own || groups.length === 1 || !width.value) return 'center'
  const { top } = own.getBoundingClientRect()
  return { width: width.value, height: bottom.value - top, top, right: right.value }
})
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
