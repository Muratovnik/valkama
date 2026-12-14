<script setup lang="ts">
/**
 * Each mounted reader keeps the key of its own opener. A link in the other
 * pane can be followed while the selected tab or browser address stays put.
 */
import { provideTranscriptSource } from '@/shared/lib/sessionReading.ts'
import type { TabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'

const props = defineProps<{ tabs: TabIds; value: string }>()
provideTranscriptSource(props.value)
</script>

<template>
  <TabPanel
    :tabs="tabs"
    :value="value"
  >
    <slot />
  </TabPanel>
</template>
