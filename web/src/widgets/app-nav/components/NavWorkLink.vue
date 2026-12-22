<script setup lang="ts">
/**
 * A row's link, stretched over the row under its actions. Every row of the rail and the live rows
 * of the phone's panel have one template: the sign of the state in the lead, the title beside it,
 * and one line under the title (`NavWorkDetail`), so titles start at one x whatever a row is of.
 * A folded or pinned row of the phone's panel is `compact`: one line, its number in a column of
 * its own before the title and the state at the end.
 */
import { computed } from 'vue'

import NavWorkDetail from '@/widgets/app-nav/components/NavWorkDetail.vue'
import type { RowLine } from '@/widgets/app-nav/utils/liveWords.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  compact: boolean
  line: RowLine
  /** A session's title: free text, which may break after a slash. */
  session: boolean
  tag: 'a' | 'button'
  title: string
  /** The work on view wraps its title to a second line; a folded or pinned row does not. */
  wraps: boolean
  /** It holds the row's lead, in its default slot. */
  led?: boolean
}>()

const titleClass = computed(() => (props.wraps ? 'two-lines' : 'one-line'))

/** How many letters the goal's title has: a short one keeps no more room than its letters. */
const goalStyle = computed(() => ({ '--nav-row-goal-letters': `${props.line.place.length}ch` }))
</script>

<template>
  <component
    :is="tag"
    class="nav-row-link"
    :class="{ compact, led }"
  >
    <slot />
    <template v-if="compact">
      <span class="nav-row-numeral">
        <span class="nav-row-number trimmed-word">{{ line.number }}</span>
      </span>
      <span class="nav-row-words">
        <template v-if="line.place">
          <span
            v-work-item-title="line.place"
            v-tooltip.clipped="line.place"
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
          v-work-item-title="title"
          v-tooltip.clipped="title"
          class="nav-row-title trimmed-word one-line"
        />
        <span
          v-if="line.state || line.agents"
          class="nav-row-meta"
          aria-hidden="true"
        >
          <span
            v-if="line.state"
            v-tooltip.clipped="line.state"
            class="nav-row-state trimmed-word one-line"
            >{{ line.state }}</span
          >
          <template v-else>
            <VIcon
              name="agent"
              :size="12"
            />{{ line.agents }}
          </template>
        </span>
      </span>
    </template>
    <template v-else>
      <span
        v-if="session"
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
      <NavWorkDetail
        class="nav-row-under"
        :line="line"
      />
    </template>
  </component>
</template>

<style scoped>
/* The row's own columns and lines, so the actions share the second line's (`NavWorkRow`). Tab
   scrolls the link into view, so its padding takes in the edge its ring surrounds. */
.nav-row-link {
  display: grid;
  grid-area: 1 / 1 / -1 / -1;
  grid-template-rows: subgrid;
  grid-template-columns: subgrid;
  align-items: start;
  min-width: 0;
  min-block-size: 0;
  padding: var(--space-nav-row) 0;
  border: 0;
  color: inherit;
  font: var(--font-detail);
  text-align: start;
  text-decoration: none;
  background: none;
  cursor: pointer;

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

  &.compact {
    grid-area: 1 / 1 / -1 / 3;
    grid-template-rows: var(--size-control-target);
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    padding-block: 0;
    padding-inline-start: var(--space-1);

    &.led {
      grid-template-columns: var(--space-nav-lead) auto minmax(0, 1fr);
      padding-inline-start: 0;
    }
  }
}

/* Each of these texts paints over the link's own box (`position: relative`), so the pointer
   reaches its hint (`clipped`), not the link under it. */
.nav-row-title {
  position: relative;
  grid-area: 1 / 2 / 2 / -1;
  min-width: 0;
  color: var(--nav-row-title-ink, var(--color-text-on-dark));

  .compact & {
    flex: 1 1 auto;
    color: var(--nav-row-title-ink, currentcolor);
  }
}

.nav-row-under {
  grid-area: 2 / 2;
  align-self: center;
}

.nav-row-words {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  padding-inline-start: var(--space-2);
}

/* Size the number column with the same tabular glyphs the numbers are drawn in.
   The ch unit can be narrower than those glyphs. The sizing sample shares the
   numeral's grid cell and stays out of the row's accessible name and selection. */
.nav-row-numeral {
  display: inline-grid;
  align-items: center;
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
}

.nav-row-state {
  position: relative;
}
</style>
