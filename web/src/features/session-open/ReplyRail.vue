<script setup lang="ts">
/**
 * A mark for each reply of the person's, down the side of a conversation: the way back to a
 * question asked an hour and a thousand calls ago.
 *
 * Every turn on screen has its mark lit, so the long answer to a question keeps the question's
 * lit. Pointing at a mark or walking to it with the arrows brings its card up: how the message
 * begins and how the answer to it does. The marks are one stop of Tab.
 */
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ReplyMark } from '@/features/session-open/useReplies.ts'

import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'

const props = defineProps<{ marks: readonly ReplyMark[] }>()
const emit = defineEmits<{ visit: [mark: ReplyMark] }>()
const { t } = useI18n()
const rail = useTemplateRef<HTMLElement>('rail')
const shown = ref<string>()
const last = computed(() => props.marks.length - 1)
const card = computed(() => {
  const index = props.marks.findIndex(({ id }) => id === shown.value)
  return index < 0 ? null : { ...props.marks[index], at: `${(index / last.value) * 100}%` }
})
const lowest = computed(() => props.marks.map(({ lit }) => Boolean(lit)).lastIndexOf(true))
const stop = computed(
  () => card.value?.id ?? (props.marks[lowest.value] ?? props.marks[last.value])?.id,
)
const tabStop = ({ id }: ReplyMark) => (id === stop.value ? 0 : -1)
const current = ({ lit }: ReplyMark) => lit || undefined
function walk(event: KeyboardEvent, index: number) {
  if (event.key === 'Escape' && shown.value) {
    event.stopPropagation()
    shown.value = undefined
    return
  }
  const to = {
    [NAVIGATION_KEYS.next]: Math.min(index + 1, last.value),
    [NAVIGATION_KEYS.previous]: Math.max(index - 1, 0),
    [NAVIGATION_KEYS.first]: 0,
    [NAVIGATION_KEYS.last]: last.value,
  }[event.key]
  if (to === undefined) return
  event.preventDefault()
  walkFocus(rail.value?.querySelectorAll('button')[to])
}
</script>

<template>
  <nav
    ref="rail"
    class="reply-rail"
    :aria-label="t('transcript.replies')"
    @pointerleave="shown = undefined"
    @focusout="shown = undefined"
  >
    <button
      v-for="(mark, index) in marks"
      :key="mark.id"
      type="button"
      class="reply-mark"
      :class="{ lit: mark.lit }"
      :tabindex="tabStop(mark)"
      :aria-label="mark.text"
      :aria-current="current(mark)"
      @pointerenter="shown = mark.id"
      @focus="shown = mark.id"
      @keydown="walk($event, index)"
      @click="emit('visit', mark)"
    />
    <div
      v-if="card"
      class="reply-card"
      aria-hidden="true"
      :style="{ '--reply-card-at': card.at }"
    >
      <span class="one-line reply-said">{{ card.text }}</span>
      <span
        v-if="card.answer"
        class="reply-answer"
        >{{ card.answer }}</span
      >
    </div>
  </nav>
</template>

<style scoped>
.reply-rail {
  display: flex;
  flex-direction: column;
  max-block-size: 70%;
}

/* The mark is drawn at the start of its button, which is as wide as the longest it grows to. */
.reply-mark {
  display: grid;
  flex: 0 1 var(--space-2);
  align-items: center;
  inline-size: var(--space-8);
  min-block-size: 5px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;

  &::before {
    content: '';
    inline-size: var(--space-6);
    block-size: 2px;
    background: var(--color-rule-strong);
    transition: scale var(--duration-quick) var(--ease-out);
    transform-origin: 0 50%;
    scale: 0.33 1;
  }

  &.lit::before {
    background: var(--color-text);
  }

  &:is(:has(+ :hover), :hover + *)::before {
    scale: 0.66 1;
  }

  &:is(:hover, :focus-visible)::before {
    background: var(--color-text);
    scale: 1 1;
  }

  @media (prefers-reduced-motion: reduce) {
    &::before {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    &::before {
      background: GrayText;
    }

    &:is(.lit, :hover, :focus-visible)::before {
      background: CanvasText;
    }
  }
}

/* The first card starts at the first mark and the last ends at the last, so none leaves the
   height the marks take. */
.reply-card {
  --reply-card-at: 0%;

  position: absolute;
  inset-block-start: var(--reply-card-at);
  inset-inline-start: 100%;
  display: grid;
  gap: var(--space-1);
  inline-size: 320px;
  padding: var(--space-3);
  border: 1px solid var(--color-tooltip-border);
  font: var(--font-detail);
  overflow-wrap: anywhere;
  background: var(--color-surface-sheet);
  border-radius: var(--radius-card);
  translate: 0 calc(-1 * var(--reply-card-at));
  pointer-events: none;
}

.reply-said {
  color: var(--color-text);
  font: var(--font-name);
}

.reply-answer {
  display: -webkit-box;
  color: var(--color-text-muted);
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}
</style>
