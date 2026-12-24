<script setup lang="ts">
/**
 * The window's one panel of a press that takes more than one step, drawn by the shell. It goes
 * with what it was opened from: the browser's Back that takes that away leaves no panel standing
 * over the next page, and one that leaves it in sight leaves the panel too.
 */
import { watch } from 'vue'

import { useEventListener } from '@vueuse/core'

import OpenPanel from '@/features/session-open/OpenPanel.vue'
import type { Outcome } from '@/features/session-open/openPlan.ts'
import { useOpenPanel } from '@/features/session-open/openPress.ts'

import { returnPlace } from '@/shared/ui/overlayStack.ts'

const panel = useOpenPanel()
let opener: HTMLElement | null = null
watch(
  panel,
  (now, before) => {
    if (now && !before && document.activeElement instanceof HTMLElement)
      opener = document.activeElement
  },
  { flush: 'sync' },
)
useEventListener(window, 'popstate', () => {
  // The page Back goes to is drawn by the next frame.
  requestAnimationFrame(() => {
    if (panel.value && !returnPlace(opener)?.checkVisibility({ visibilityProperty: true }))
      panel.value = null
  })
})

function finished(outcome: Outcome) {
  const report = panel.value?.report
  panel.value = null
  report?.(outcome)
}
</script>

<template>
  <OpenPanel
    v-if="panel"
    :actions="panel.actions"
    :context="panel.context"
    :notice="panel.notice"
    :offer="panel.offer"
    :opens="panel.opens"
    @close="panel = null"
    @finished="finished"
  />
</template>
