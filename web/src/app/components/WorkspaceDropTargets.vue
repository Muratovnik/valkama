<script setup lang="ts">
/**
 * data-workspace-drop marks only the pane the tab will occupy.
 */
import { computed } from 'vue'

import { workspaceTargets } from '@/app/composables/workspaceTargets'
import type { Destination } from '@/app/composables/workspaceTargets'

const props = defineProps<{
  active: Destination | 'order' | null
  horizontal: boolean
  join: boolean
  vertical: boolean
  landing?: { borderRadius?: string; height?: string; inset?: string; width?: string }
}>()
const targets = computed(() => workspaceTargets(props.horizontal, props.vertical, props.join))
const selected = computed(() => targets.value.find(({ kind }) => kind === props.active))
</script>

<template>
  <div
    v-if="selected"
    class="destination"
    aria-hidden="true"
    :style="{ inset: landing?.inset }"
  >
    <div
      class="landing"
      :style="{
        width: landing?.width,
        borderRadius: landing?.borderRadius,
        height: landing?.height,
      }"
      :data-workspace-drop="selected.kind"
    />
  </div>
</template>

<style scoped>
.destination {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.landing {
  position: absolute;
  inset: 0;
  z-index: 5;

  &[data-workspace-drop='right'] {
    left: auto;
  }

  &[data-workspace-drop='bottom'] {
    top: auto;
  }
}
</style>
