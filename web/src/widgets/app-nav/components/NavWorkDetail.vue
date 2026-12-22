<script setup lang="ts">
/**
 * The one line under a row's title: the item's number, the state, how long, the agents on it and
 * where it belongs. It never wraps, and what does not fit gives way whole, so a number never
 * parts from its unit: first where it belongs, cut and then gone, then the agents, then the
 * item's number, then how long. The state goes last, and only an ellipsis cuts it, in a rail
 * narrower than the state's own words. The hint says the line whole while any of it is out of sight.
 *
 * It is the row's drawing alone: the link's accessible name says all of it in a sentence.
 */
import { computed } from 'vue'

import type { RowLine } from '@/widgets/app-nav/utils/liveWords.ts'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ line: RowLine }>()

/** A space that a line's edge does not swallow stands on the outer side of each dot. */
const AFTER = ' ·\u{A0}'
const BEFORE = '\u{A0}· '
const number = computed(() => {
  const { number: own, place, state } = props.line
  return state || place ? `${own}${AFTER}` : own
})
const span = computed(() => `${BEFORE}${props.line.span}`)
/** What the number gives way to: the state and how long, read by the style as one width. */
const room = computed(() => `${props.line.state}${props.line.span ? span.value : ''}`)
const place = computed(() => `${props.line.state ? BEFORE : ''}${props.line.place}`)
</script>

<template>
  <span
    v-tooltip.clipped="line.whole"
    class="nav-row-detail"
    aria-hidden="true"
  >
    <span
      v-if="line.number"
      class="nav-row-number"
      >{{ number }}</span
    >
    <span
      class="detail-rest"
      :data-room="room"
    >
      <span class="detail-line">
        <span
          v-if="line.state"
          class="nav-row-state one-line"
          >{{ line.state }}</span
        >
        <span class="detail-tail">
          <span
            v-if="line.span"
            class="nav-row-span"
            >{{ span }}</span
          >
          <span
            v-if="line.agents"
            class="nav-row-meta"
          >
            <VIcon
              name="agent"
              :size="12"
            />{{ line.agents }}
          </span>
          <span
            v-if="line.place"
            class="detail-place one-line"
            >{{ place }}</span
          >
        </span>
      </span>
    </span>
  </span>
</template>

<style scoped>
/* One line tall, and the last line of its parts is the one in sight: the number stands on the
   line before it when the state does not fit beside it. The lines stack upwards, so what is out
   of sight lies below, where the hint finds it cut. It paints over the link's own box
   (`position: relative`), so the pointer reaches its hint, not the link under it. */
.nav-row-detail {
  position: relative;
  display: flex;
  flex-wrap: wrap-reverse;
  align-content: flex-end;
  min-inline-size: 0;
  block-size: 1lh;
  color: var(--nav-row-aside-ink, var(--color-navigation-text-muted));
  font-size: var(--font-size-meta);
  overflow: hidden;
}

.nav-row-number {
  font-variant-numeric: tabular-nums;
}

.nav-row-number,
.nav-row-span {
  flex: none;
  white-space: pre;
}

/* As wide as the state and how long ask, which is what decides whether the number stands beside
   them. The tail below says nothing of its width, so words of no height say it here. */
.detail-rest {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: minmax(0, 1fr);
  min-inline-size: 0;
  max-inline-size: 100%;

  &::before {
    content: attr(data-room);
    grid-area: 1/1;
    block-size: 0;
    white-space: pre;
    overflow: hidden;
    visibility: hidden;
  }
}

.detail-line {
  display: flex;
  grid-area: 1/1;
  min-inline-size: 0;
}

.nav-row-state {
  flex: 0 1 auto;
}

/* The room the state leaves. A part too wide for it goes to the next line, out of sight. The
   first box takes no room and holds the first line, so even the first part can leave it. */
.detail-tail {
  display: flex;
  flex: 1 1 0;
  flex-wrap: wrap;
  min-inline-size: 0;
  block-size: 1lh;
  overflow: hidden;
  contain: inline-size;

  &::before {
    content: '';
    block-size: 1lh;
  }
}

.nav-row-meta {
  display: inline-flex;
  flex: none;
  gap: var(--space-half);
  align-items: center;
  padding-inline-start: var(--space-2);
}

/* A few letters of the place are worth showing; fewer are not. */
.detail-place {
  flex: 1 1 4em;
}
</style>
