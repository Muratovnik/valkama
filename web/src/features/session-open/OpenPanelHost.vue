<script setup lang="ts">
/** The window's one panel of a press that takes more than one step, drawn by the shell. */
import OpenPanel from '@/features/session-open/OpenPanel.vue'
import type { Outcome } from '@/features/session-open/openPlan.ts'
import { useOpenPanel } from '@/features/session-open/openPress.ts'

const panel = useOpenPanel()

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
