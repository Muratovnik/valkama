<script setup lang="ts">
/**
 * A button of a question's row that comes to say another word in the same box, as an answer that
 * asks before it cancels does: it is as wide as the widest of the words it can say (`room`, one
 * a line), so none of the buttons beside it moves as the word changes. Its digits are of one
 * width: «(0)» drawn wider than the «(3)» it held room for sent the last button to another line.
 */
import VButton from '@/shared/ui/VButton.vue'

defineProps<{ room: string }>()
</script>

<template>
  <VButton
    class="request-held"
    :data-room="room"
    ><slot
  /></VButton>
</template>

<style scoped>
/* Both classes of the pair: the button's own rules weigh as much as one, and would stand or fall
   by the order the two files are built in. */
.request-held[data-room] {
  flex-direction: column;
  gap: 0;
  font-variant-numeric: tabular-nums;

  /* Scrolling to either the row or a button must leave the same clearance. Rounding at the scroll
     edge can clip a button, and a second scroll for its focus ring would cancel the
     confirmation. */
  scroll-margin-block: var(--size-ring-room);

  &::after {
    content: attr(data-room);
    height: 0;
    white-space: pre-line;
    overflow: hidden;
    visibility: hidden;
  }
}
</style>
