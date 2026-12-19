<script setup lang="ts">
/**
 * data-workspace-target marks each hit area. data-workspace-drop marks the
 * resulting pane, which can be larger than the edge that selected it.
 */
import { computed } from 'vue'

import { workspaceTargets } from '@/app/composables/workspaceTargets'
import type { Destination } from '@/app/composables/workspaceTargets'

const props = defineProps<{
  active: Destination | 'order' | null
  horizontal: boolean
  join: boolean
  labels: Record<Destination, string>
  vertical: boolean
  landing?: { height?: string; inset?: string; width?: string }
}>()
const targets = computed(() => workspaceTargets(props.horizontal, props.vertical, props.join))
const isCurrent = (kind: Destination) => kind === props.active
const selected = computed(() => targets.value.find(({ kind }) => isCurrent(kind)))
</script>

<template>
  <div
    class="workspace-targets"
    aria-hidden="true"
  >
    <div
      v-if="selected"
      class="destination"
      :style="{ inset: landing?.inset }"
    >
      <div
        class="landing"
        :style="{ width: landing?.width, height: landing?.height }"
        :data-workspace-drop="selected.kind"
      />
    </div>
    <div
      v-for="target in targets"
      :key="target.kind"
      class="target"
      :class="{ current: isCurrent(target.kind) }"
      :data-workspace-target="target.kind"
      :style="{
        left: target.left,
        top: target.top,
        width: target.width,
        height: target.height,
      }"
    >
      <span class="caption">{{ labels[target.kind] }}</span>
    </div>
  </div>
</template>

<style scoped>
.destination,
.workspace-targets {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.workspace-targets {
  &::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 5;
    background: color-mix(in srgb, var(--color-canvas) 62%, transparent);
  }
}

.target {
  position: absolute;
  display: grid;
  place-items: center;
  padding: var(--space-2);

  &[data-workspace-target='join'] {
    align-items: start;
  }
}

.target::before {
  content: '';
  position: absolute;
  inset: var(--space-1);
  z-index: 6;
  background: color-mix(in srgb, var(--color-accent) 4%, transparent);
  border-radius: var(--radius-control);
  outline: 1px dashed var(--color-accent);
}

.current::before {
  background: color-mix(in srgb, var(--color-accent) 10%, transparent);
  outline-style: solid;
}

.caption {
  position: relative;
  z-index: 91;
  padding: var(--space-1) var(--space-3);
  color: var(--color-text);
  font: var(--font-label);
  text-align: center;
  overflow-wrap: anywhere;
  background: var(--color-surface-sheet);
  border-radius: var(--radius-control);
  box-shadow: var(--shadow-overlay);

  .current & {
    color: var(--color-text-on-action);
    background: var(--color-action-primary);
  }
}

.landing {
  position: absolute;
  inset: 0;
  z-index: 5;
  background: color-mix(in srgb, var(--color-accent) 20%, transparent);
  outline: var(--size-focus-ring) solid var(--color-accent);
  outline-offset: calc(-1 * var(--size-focus-ring));

  &[data-workspace-drop='right'] {
    left: auto;
  }

  &[data-workspace-drop='bottom'] {
    top: auto;
  }
}

@media (forced-colors: active) {
  .caption {
    outline: 1px solid CanvasText;

    .current & {
      color: HighlightText;
      background: Highlight;
    }
  }

  .landing,
  .current::before {
    outline: var(--size-focus-ring) solid Highlight;
  }
}
</style>
