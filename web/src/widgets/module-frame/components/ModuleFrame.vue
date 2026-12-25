<script setup lang="ts">
import { moduleFrameScrollOwner } from '@/widgets/module-frame/utils/moduleFrame'
import type { ModuleFrameModule } from '@/widgets/module-frame/utils/moduleFrame'

const props = defineProps<{ label: string; module: ModuleFrameModule }>()
</script>

<template>
  <main
    class="module-frame"
    tabindex="-1"
    :aria-label="props.label"
    :data-scroll-owner="moduleFrameScrollOwner(props.module)"
  >
    <div
      class="module-frame-content"
      :class="[`module-${props.module}`]"
    >
      <slot />
    </div>
  </main>
</template>

<style scoped>
.module-frame {
  /* What the keyboard reaches at an edge of the scroll keeps room for its ring there. */
  --size-focus-margin: var(--size-ring-room);

  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  color: var(--color-text);
  background: var(--color-canvas);
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* The frame around it already paints the workspace; a second copy of the same
   value on the column only made the two harder to keep equal. */
.module-frame-content {
  position: relative;
  min-height: 100%;
  padding: var(--space-4) var(--space-page-end) var(--space-12) var(--space-page-start);
}

/* The settings are read a row at a time, a name and its value at the two ends of it. */
.module-frame-content.module-settings {
  padding-inline: var(--space-form-start) var(--space-form-end);
}

@container workspace (width <= 696px) {
  .module-frame-content {
    padding-bottom: var(--space-24);
  }
}

/* A module that lays out the whole of the frame itself, scrolling its own parts: Analytics is
   a bar over a rail and a panel, each of which scrolls, Agent decisions a bar over a table in
   its own frame, Volumes a bar over a panel of sections that scrolls, and «Needs my answer» a
   bar over a list and a question that scroll apart, so the frame holds it at its own size
   and has nothing of it to scroll. It stands after the narrow frame's room at the foot and
   takes that room away: such a module keeps its own, inside the part that scrolls. */
.module-frame-content:is(
  .module-requests,
  .module-sessions,
  .module-analytics,
  .module-decisions,
  .module-volumes
) {
  /* Out of the frame's flow, so it is laid out once, at the frame's own size. In the flow a frame
     that takes what its pane leaves is first measured with no height and then with its own, and a
     module that asks how tall its room is (`ReportRoom`) had everything in it styled anew each
     time: a tenth of a second and more on a full page, whatever had changed on it. */
  position: absolute;
  inset: 0;
  min-height: 0;
  padding: 0;
}
</style>
