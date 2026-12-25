<script setup lang="ts">
/**
 * A part of a surface that opens on request: technical details, a run's record, the rest of
 * a report under its preview.
 *
 * These were the browser's `<details>`, and its `<summary>` drew the browser's triangle, set
 * in whatever weight the words around it had: inside a flex row the triangle stood on a line
 * of its own above them, and in a 600 summary holding a `<strong>` it came out at 900. The
 * toggle here is the bare `text` weight that every other disclosure in the product wears,
 * with room for its chevron inside the control. A trailing chevron leaves the whole row
 * available for a command name, status and time.
 *
 * What it opens stays in the document while closed, as a `<details>` body did, hidden until
 * the browser's find reaches into it, which opens it. Reka's collapsible owns that, the open
 * state and the toggle's `aria-expanded`. The body's id is named here: Reka gives the body
 * its id only as the body is set up, after the toggle has drawn, so the toggle came out
 * naming an empty `aria-controls` until it was first pressed.
 *
 * A host may set the type of the toggle's words (`--font-disclosure`), give the toggle's line
 * an inset and a fill of its own (`--space-disclosure-inset`, `--color-disclosure-head`) and
 * change the step to what it opens (`--space-disclosure-gap`), on this component's root; the
 * defaults are in `tokens.css`. `heading` puts the toggle inside a heading of that rank, for
 * a disclosure whose words name a section of the outline.
 *
 * A heading with its own layout can supply a single button in `trigger`. Bind its
 * `aria-controls` to the slot's `bodyId`; the disclosure handles expansion and presses.
 *
 * A heading that has actions beside its press draws its whole line in `head`, given the body's id;
 * the press there changes `open`.
 *
 * `reach` lets a finger press the toggle across the full target (`reach.css`), for a host with room
 * over and under its line.
 *
 * `subgrid` stands it on the columns of the grid it is placed in: it spans them, its toggle's
 * line crosses them, and what it opens takes them on, so rows in several disclosures share
 * one set of columns. A host cannot reach the body to say that, and each disclosure sizing
 * columns of its own put the same column at a different edge in each.
 */
import { computed, useId } from 'vue'

import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'reka-ui'

import { useArrival } from '@/shared/ui/arrival.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    heading?: 'h3' | 'h4'
    /** The toggle answers a finger across the full target, where its host leaves room round it. */
    reach?: boolean
    subgrid?: boolean
    trailing?: boolean
  }>(),
  {
    heading: undefined,
    reach: false,
    subgrid: false,
    trailing: false,
  },
)

const open = defineModel<boolean>('open', { default: false })
const arrival = useArrival(() => open.value, 'under')
const bodyId = useId()
const chevron = computed(() => {
  if (props.trailing) return open.value ? 'chevron-down' : 'chevron-right'
  return open.value ? 'disclosure-open' : 'disclosure-closed'
})
</script>

<template>
  <CollapsibleRoot
    v-model:open="open"
    :unmount-on-hide="false"
    as-child
  >
    <div
      class="disclosure"
      :class="{ 'disclosure-subgrid': subgrid }"
    >
      <slot
        v-if="$slots.head"
        name="head"
        :body-id="bodyId"
      />
      <component
        :is="heading ?? 'div'"
        v-else
        class="disclosure-head"
        :class="{ 'disclosure-across': subgrid }"
      >
        <CollapsibleTrigger as-child>
          <slot
            name="trigger"
            :body-id="bodyId"
          >
            <VButton
              class="disclosure-toggle"
              variant="text"
              size="inline"
              :reach="reach"
              :class="{ 'disclosure-trailing': trailing }"
              :aria-controls="bodyId"
            >
              <span class="disclosure-words">
                <VIcon
                  class="disclosure-chevron"
                  :name="chevron"
                  :size="16"
                />
                <span class="disclosure-summary"><slot name="summary" /></span>
              </span>
            </VButton>
          </slot>
        </CollapsibleTrigger>
      </component>
      <CollapsibleContent as-child>
        <div
          :id="bodyId"
          class="disclosure-body"
          :data-arrive="arrival"
          :class="{ 'disclosure-subgrid': subgrid }"
        >
          <slot />
        </div>
      </CollapsibleContent>
    </div>
  </CollapsibleRoot>
</template>

<style scoped>
.disclosure {
  display: grid;
  min-width: 0;
}

.disclosure-head {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: var(--space-disclosure-inset);
  margin: 0;
  background: var(--color-disclosure-head);
}

.disclosure-toggle {
  flex-shrink: 1;
  min-width: 0;
  max-width: 100%;
}

.disclosure-trailing {
  width: 100%;

  & .disclosure-words {
    flex: 1;
  }

  & .disclosure-summary {
    flex: 1;
    order: -1;
  }
}

/* The mark and the words are one box, which the press centres: a line of them stood at the top
   of the fill drawn round it on hover. */
.disclosure-words {
  display: flex;
  gap: var(--space-1);
  align-items: baseline;
  min-width: 0;
}

/* The mark belongs to the words' first line: centred on a summary of several, it pointed at
   the middle of a paragraph. Its foot stands on the line's baseline, the border box's: a margin
   under it moves nothing there. It is then let down until its middle, half its 16px over its
   foot, is the middle of the line's capitals; the margin over it keeps the line's own height. */
.disclosure-chevron {
  position: relative;
  inset-block-start: calc(8px - var(--size-text-middle));
  margin-block-start: calc(-1 * var(--space-1));
}

.disclosure-summary {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  font: var(--font-disclosure);
  text-align: start;
  overflow-wrap: anywhere;
  white-space: normal;
}

/* The root and the body take the host's columns, and the toggle's line spans them. The body
   is a grid only while open: closed, it is contained, and a contained grid is no subgrid. */
.disclosure-subgrid {
  grid-template-columns: subgrid;
  grid-column: 1 / -1;

  &.disclosure-body:not([hidden]) {
    display: grid;
  }
}

.disclosure-across {
  grid-column: 1 / -1;
}

/* Closed, the body keeps its box with nothing drawn in it, so the space between it and the
   toggle belongs to it only while it is open. */
.disclosure-body {
  min-width: 0;

  &:not([hidden]) {
    margin-block-start: var(--space-disclosure-gap);
  }
}
</style>
