<script setup lang="ts">
/**
 * The notes on lines that wait to go with a return to work: how many, and each with a way to take
 * it off first. The answer that returns work shows them, and so does the reason of a move that
 * returns it, so whichever way work goes back the reader sees what goes with it.
 */
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import ReviewNoteBundle from '@/entities/work-item/components/ReviewNoteBundle.vue'
import { notesFor, removeNote } from '@/entities/work-item/utils/reviewNotes.ts'

import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

const props = defineProps<{
  /** Nothing here can be taken off now. */
  disabled: boolean
  /** Whose notes: `noteKey`. */
  of: string
  target?: PlanningTarget
}>()
/** The last note was taken off: the focus its button held goes to the host's field. */
const emit = defineEmits<{ emptied: [] }>()
const { t } = useI18n()
const notes = computed(() => notesFor(props.of))
const drafts = useTemplateRef<HTMLElement>('drafts')

async function takeOff(index: number) {
  removeNote(props.of, index)
  await nextTick()
  const left = drafts.value?.querySelectorAll<HTMLElement>('[data-note-off]')
  if (left?.length) placeFocus(left[Math.min(index, left.length - 1)])
  else emit('emptied')
}
</script>

<template>
  <section
    v-if="notes.length"
    ref="drafts"
    class="note-drafts"
    data-note-drafts
  >
    <p class="note-drafts-count">{{ t('reviewLines.drafts', { n: notes.length }) }}</p>
    <ReviewNoteBundle
      :rows="notes"
      :target="target"
      :draft="!disabled"
      @remove="takeOff"
    />
  </section>
</template>

<style scoped>
.note-drafts {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
}

.note-drafts-count {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
