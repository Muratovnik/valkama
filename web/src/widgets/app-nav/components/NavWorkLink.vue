<script setup lang="ts">
/**
 * A full-width link under the row actions. Its subgrid keeps the number beside the sign
 * and leaves the last cell of that line for the actions. A session has no actions,
 * so its title shares the first line with the sign and client glyph.
 */
import { computed } from 'vue'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { IconName } from '@/shared/lib/uiSystem.ts'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** The state, how long and where the row belongs; empty on a row of one line. */
  detail: string
  /** A session's row: its glyph stands where an item's number does. */
  glyph: IconName | null
  /** The parent's title before the row's own, on a row of one line. */
  goal: string | null
  /** A closed item's state, or how many agents are on the row. */
  meta: { agents: boolean; word: string } | null
  number: string
  stacked: boolean
  tag: 'a' | 'button'
  title: string
  /** It holds the row's lead, in its default slot, before the number. */
  led?: boolean
}>()

/** Clamp live titles vertically. Capital trimming on the single line clips descenders on a wrap. */
const titleClass = computed(() => (props.detail ? 'two-lines' : 'trimmed-word one-line'))

/** How many letters the goal's title has: a short one keeps no more room than its letters. */
const goalStyle = computed(() => ({ '--nav-row-goal-letters': `${props.goal?.length ?? 0}ch` }))
</script>

<template>
  <component
    :is="tag"
    class="nav-row-link"
    :class="{ led, stacked, session: glyph && detail }"
  >
    <slot v-if="led" />
    <span class="nav-row-numeral">
      <VIcon
        v-if="glyph"
        class="nav-row-glyph"
        :name="glyph"
        :size="14"
      />
      <span
        v-else
        class="nav-row-number trimmed-word"
        >{{ number }}</span
      >
    </span>
    <span
      class="nav-row-words"
      :class="{ 'nav-row-pair': detail }"
    >
      <template v-if="goal">
        <span
          v-work-item-title="goal"
          v-tooltip.clipped="goal"
          class="nav-row-goal trimmed-word one-line"
          :style="goalStyle"
        />
        <span
          class="nav-row-goal-mark trimmed-word"
          aria-hidden="true"
          >›</span
        >
      </template>
      <span
        v-if="glyph"
        v-slash-breaks="title"
        v-tooltip.clipped="title"
        class="nav-row-title"
        :class="titleClass"
      />
      <span
        v-else
        v-work-item-title="title"
        v-tooltip.clipped="title"
        class="nav-row-title"
        :class="titleClass"
      />

      <span
        v-if="detail"
        v-tooltip.clipped="detail"
        class="nav-row-detail two-lines"
        aria-hidden="true"
        >{{ detail }}</span
      >
      <span
        v-if="meta"
        class="nav-row-meta"
        aria-hidden="true"
      >
        <VIcon
          v-if="meta.agents"
          name="agent"
          :size="12"
        /><span
          v-tooltip.clipped="meta.word"
          class="trimmed-word"
          >{{ meta.word }}</span
        >
      </span>
    </span>
  </component>
</template>

<style scoped>
.nav-row-link {
  display: grid;
  grid-template-rows: var(--nav-row-line);
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: var(--space-2);
  align-items: center;
  min-width: 0;
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: inherit;
  font: var(--font-detail);
  text-align: start;
  text-decoration: none;
  background: none;
  cursor: pointer;

  /* The row's lead column and the gap after it, then its own: the gap after the lead is the
     row's (`--space-1`), and the lead stands its width into the link's wider gap. */
  &.led {
    grid-template-columns:
      calc(var(--nav-row-lead) + var(--space-1) - var(--space-2)) auto
      minmax(0, 1fr);
    grid-column: span 2;
  }

  &.stacked {
    grid-area: 1 / 1 / 2 / -1;
    grid-template-columns: subgrid;
    column-gap: var(--space-1);

    /* Tab scrolls the link into view. Include the bottom of the row its ring surrounds. */
    padding-block-end: var(--space-1);

    .nav-row-words {
      grid-column: 1 / -1;
    }
  }

  &.session {
    grid-template-rows: auto auto;
    grid-template-columns: var(--nav-row-lead) 14px minmax(0, 1fr) auto;
    align-items: start;

    .nav-row-numeral {
      min-block-size: var(--nav-row-line);
      color: var(--color-text);

      &::before {
        content: none;
      }

      @media (forced-colors: active) {
        color: inherit;
      }
    }

    .nav-row-words {
      display: contents;
    }

    .nav-row-title {
      grid-column: 3 / -1;
      margin-block-start: calc(var(--nav-row-line) / 2 - 0.5lh);
    }

    .nav-row-detail {
      grid-column: 3 / -2;
      overflow-wrap: anywhere;
    }
  }

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius-control);
  }

  &:focus-visible {
    outline: none;

    &::before {
      outline: var(--size-focus-ring) solid var(--color-focus-ring);
      outline-offset: -2px;
    }
  }
}

.nav-row-words {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

/* Size the number column with the same tabular glyphs the numbers are drawn in.
   The ch unit can be narrower than those glyphs. The sizing sample shares the
   numeral's grid cell and stays out of the row's accessible name and selection. */
.nav-row-numeral {
  display: inline-grid;
  align-items: center;
  min-inline-size: 14px;
  color: var(--nav-row-aside-ink, var(--color-navigation-text-muted));
  font-variant-numeric: tabular-nums;

  &::before {
    content: var(--nav-row-width-digits);
    grid-area: 1/1;
    visibility: hidden;
  }

  > * {
    grid-area: 1/1;
  }
}

.nav-row-pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  row-gap: 0;
  align-content: start;

  &:has(.nav-row-meta) {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .nav-row-title {
    grid-column: 1 / -1;
    min-width: 0;
    color: var(--nav-row-title-ink, var(--color-text-on-dark));
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .nav-row-meta {
    align-self: start;
    max-width: none;
  }
}

.nav-row-detail,
.nav-row-pair .nav-row-meta {
  position: relative;
  min-width: 0;
  color: var(--nav-row-aside-ink, var(--color-navigation-text-muted));
  font-size: var(--font-size-meta);
}

.nav-row-detail {
  align-self: start;
  white-space: normal;
}

/* The parent's title, the row's context: muted, and the first to give way. It shrinks six
   times as fast as the row's own title, down to a few letters of it that the hint completes
   (or all of a shorter one), and never takes more than two fifths of the words. Cut sideways
   only, like every word of the row (`.trimmed-word`). */
.nav-row-goal {
  --nav-row-goal-letters: 3ch;

  position: relative;
  flex: 0 6 auto;
  min-width: min(3ch, var(--nav-row-goal-letters));
  max-width: 40%;
  color: var(--nav-row-aside-ink, var(--color-navigation-text-muted));
}

.nav-row-goal-mark {
  flex: none;
  color: var(--nav-row-aside-ink, var(--color-navigation-text-muted));
}

/* The title ends in an ellipsis after one or two lines. Each of these texts
   paints over the link's own box (`position: relative`), so the pointer reaches its hint
   (`clipped`), not the link under it. */
.nav-row-title {
  position: relative;
  flex: 1 1 auto;
  color: var(--nav-row-title-ink, currentcolor);
}

/* A closed item's state is the space's own name and may be long: it never takes more than
   half the words, so the item's own title keeps the rest, and a longer name ends in an
   ellipsis that the row's hint completes rather than pushing the title out of the row and
   running under the pin. The standard closed states are shorter and stand whole. */
.nav-row-meta {
  display: inline-flex;
  flex: none;
  gap: var(--space-half);
  align-items: center;
  max-width: 50%;
  color: var(--nav-row-aside-ink, var(--color-navigation-text-muted));
  white-space: nowrap;

  > .trimmed-word {
    position: relative;
    min-width: 0;
  }
}
</style>
