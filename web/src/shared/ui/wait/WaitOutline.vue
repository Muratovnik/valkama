<script setup lang="ts">
/**
 * The picture of a wait: the form of what is coming (`waitForms.ts`), breathing quietly. It
 * holds its place from the wait's first moment and is seen once the wait is `shown`
 * (`loadingPresence`), so nothing moves when it appears. It says nothing: the word is the
 * status region's or `WaitPlace`'s.
 */
import { computed } from 'vue'

import { WAIT_FORMS, WAIT_SCREENS } from '@/shared/ui/wait/waitForms.ts'
import type { WaitForm } from '@/shared/ui/wait/waitForms.ts'
import WaitPart from '@/shared/ui/wait/WaitPart.vue'

const props = defineProps<{ form: WaitForm; shown: boolean }>()
const parts = computed(() => WAIT_FORMS[props.form])
const room = computed(() => (WAIT_SCREENS.has(props.form) ? 'screen' : 'section'))
const part = computed(() => (props.shown ? 'wait-mark' : undefined))
</script>

<template>
  <span
    class="wait-outline"
    aria-hidden="true"
    :class="{ shown, 'wait-breath': shown }"
    :data-part="part"
    :data-form="form"
    :data-room="room"
  >
    <WaitPart
      v-for="(held, index) in parts"
      :key="index"
      :part="held"
    />
  </span>
</template>

<style scoped src="@/shared/ui/wait/waitBreath.css"></style>
<style scoped>
.wait-outline {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-5);
  align-content: start;
  min-width: 0;
  opacity: 0;
}

/* It comes in as softly as it goes on: a wait is no event. */
.wait-outline.shown {
  opacity: 1;
  transition: opacity var(--duration-surface) var(--ease-out);
}

/* A screen's form goes out towards the window's foot and gives nothing to scroll to. The room
   left out is what stands over a screen's content at its most: tabs, a bar and a heading. */
.wait-outline[data-room='screen'] {
  max-block-size: max(12rem, calc(100dvb - 16rem));
  overflow: clip;
  mask-image: linear-gradient(to bottom, black 45%, transparent);
  container: wait / inline-size;
}
</style>
