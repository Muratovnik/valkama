<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'

import CountBadge from '@/shared/ui/CountBadge.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  pendingCount: PendingCount | null
  /** «Needs my answer» is the section on show. */
  current?: boolean
  layout?: 'rail' | 'menu' | 'top'
}>()
const emit = defineEmits<{
  find: []
  prefetch: [trigger: 'hover' | 'focus']
  requests: []
}>()
const { t } = useI18n()
const onTop = computed(() => props.layout === 'top')
const onRail = computed(() => props.layout === 'rail')
/** Absent on another section: a false one is still read out by some readers. */
const pageMark = computed(() => (props.current ? 'page' : undefined))
const answerHint = computed(() => ({ text: t('requests.title'), clipped: !onTop.value }))
</script>

<template>
  <div
    class="work-actions"
    :class="{ 'work-actions-top': onTop, 'work-actions-rail': onRail }"
  >
    <button
      v-if="!onTop"
      v-tooltip.clipped="t('finder.trigger')"
      class="work-action"
      type="button"
      aria-keyshortcuts="Control+k Meta+k"
      @click="emit('find')"
    >
      <VIcon
        class="action-icon"
        name="search"
        :size="20"
      />
      <span class="action-label one-line">{{ t('finder.trigger') }}</span>
      <kbd
        class="action-shortcut"
        aria-hidden="true"
        >Ctrl K</kbd
      >
    </button>
    <button
      v-if="layout !== 'menu'"
      v-tooltip.name="answerHint"
      class="work-action"
      type="button"
      :class="{ current }"
      :aria-current="pageMark"
      @focus="emit('prefetch', 'focus')"
      @pointerenter="emit('prefetch', 'hover')"
      @click="emit('requests')"
    >
      <VIcon
        class="action-icon"
        name="message-square"
        :size="20"
      />
      <span
        class="action-label one-line"
        :class="{ 'visually-hidden': onTop }"
        >{{ t('requests.title') }}</span
      >
      <!-- Questions waiting are work for the reader: in the hint's grey, beside
           the Ctrl K shortcut, the number read as part of the furniture. -->
      <!-- A count cut short by an unreadable source reads "2+": the number is
           real, and the plus says the rest may still be waiting. A read that
           failed outright reads "?", named for a reader: gone, it read as zero. -->
      <CountBadge
        v-if="pendingCount === 'unknown'"
        class="action-count"
        placement="inline"
        tone="waiting"
        :value="0"
        :label="t('requests.countUnknown')"
        unknown
      />
      <CountBadge
        v-else-if="pendingCount !== null && pendingCount.value > 0"
        class="action-count"
        placement="inline"
        tone="waiting"
        :value="pendingCount.value"
        :incomplete="pendingCount.incomplete"
      />
    </button>
  </div>
</template>

<style scoped>
.work-actions {
  display: grid;
  gap: var(--space-half);
}

.work-action {
  position: relative;
  display: flex;
  gap: var(--space-3);
  align-items: center;
  width: 100%;
  min-width: 0;
  min-height: var(--size-control-height);
  padding: 0 var(--space-3);
  border: 0;
  color: var(--color-text-on-dark-muted);
  text-align: left;
  background: transparent;
  border-radius: var(--radius-control);
  cursor: pointer;

  .work-actions-rail & {
    min-height: var(--size-control-height-compact);

    @container nav (width >= 150px) {
      gap: var(--space-nav-gap);
      padding-inline: var(--space-nav-inset) var(--space-1);

      /* A 20px icon in the middle of the rail's 22px column (`--size-nav-icon`). */
      .action-icon {
        margin-inline: calc(var(--space-half) / 2);
      }
    }
  }

  &:hover {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-raised);
  }

  /* The section on show, marked as the other sections of the navigation are. */
  &.current {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-active);

    .action-label {
      font-weight: 600;
    }

    @media (forced-colors: active) {
      color: HighlightText;
      background: Highlight;
      forced-color-adjust: none;

      .action-count {
        forced-color-adjust: auto;
      }

      &:focus-visible {
        outline-color: Highlight;
      }
    }
  }
}

/* One line: a label short of room ends in an ellipsis, and the action's `clipped` hint says
   it whole, instead of the word wrapping under itself in a row one control high. */
.action-label {
  font: var(--font-name);
}

.action-shortcut {
  margin-left: auto;
  color: var(--color-navigation-text-muted);
  font: var(--font-detail);
  white-space: nowrap;

  @container nav (width < 224px) {
    display: none;
  }
}

.work-actions-top .work-action {
  gap: var(--space-1);
  justify-content: center;
  min-width: var(--size-control-target);
  min-height: var(--size-control-target);
  padding-inline: var(--space-1);
}

@container nav (width < 150px) {
  .work-action {
    justify-content: center;
    padding: 0;
  }

  /* Out of sight, never out of the name: each action is named by what it
     shows, its label and any count, so the label stays for a reader once the
     rail has no line for it. The shortcut is never part of the name, at any
     width, because `aria-keyshortcuts` already states it. */
  .action-label {
    position: absolute;
    width: 1px;
    height: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .action-shortcut {
    display: none;
  }

  /* No line for the count, so it shares the icon's cell and rides its top
     corner, as the module list's count does. It was asked to be
     `position: absolute`, which the badge's own inline placement outranks, so it
     stayed in the row beside the icon and squeezed the glyph to 12px. One cell
     overrides nothing the badge says about itself. */
  .work-action:has(.action-count) {
    display: grid;
    grid-template-columns: 1fr;
    place-items: center;
  }

  :is(.action-icon, .action-count) {
    grid-area: 1/1;
  }

  .action-count {
    place-self: start end;
  }
}
</style>
