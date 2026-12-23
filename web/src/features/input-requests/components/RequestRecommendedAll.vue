<script setup lang="ts">
/**
 * Accepting what is recommended in several questions at once: the options a choice recommends and
 * what an agent proposes to a question its kind's buttons answer.
 *
 * It chooses for the person only on their press, and sends only on a second one. The first opens
 * in place the list of what would go, a row per question (`RequestRecommendedRow`), split by what
 * comes of it (`recommendedSections`): what is not to be done and what is put off stand first,
 * since among many rows that take work on they went unread. «Send answers» sends what is ticked,
 * each by its own record (`useRecommendedReview`). With all of it sent the list closes; a question
 * that did not go stays in it with its reason, to be sent again. Focus stays here meanwhile and
 * comes, after, to the line that says how many went.
 *
 * An answer that cancels work under way, a result to accept and a goal to close are never here:
 * each is decided beside what it closes. The list says how many it leaves out.
 *
 * The boxes are one Tab stop, so the press that sends is one Tab from any of them; the arrows,
 * Home and End walk them. That press sticks to the panel's lower edge while the list scrolls.
 */
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener } from '@vueuse/core'

import RequestRecommendedRow from '@/features/input-requests/components/RequestRecommendedRow.vue'
import { useRecommendedReview } from '@/features/input-requests/composables/useRecommendedReview.ts'
import type { ReviewedQuestions } from '@/features/input-requests/composables/useRecommendedReview.ts'
import { useUncoveredFocus } from '@/features/input-requests/composables/useUncoveredFocus.ts'
import {
  recommendedSections,
  sectionDeed,
} from '@/features/input-requests/utils/recommendedSections.ts'

import { grantFocus } from '@/shared/lib/focusRight.ts'
import { moveFocus, walkFocus } from '@/shared/lib/moveFocus.ts'
import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<ReviewedQuestions>()
const { t } = useI18n()
const titleId = useId()
const title = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const resultLine = ref<HTMLElement | null>(null)
let trigger: HTMLElement | null = null
useUncoveredFocus(list)
const review = useRecommendedReview(props, {
  held: () => t('requests.record.held'),
  stale: () => t('requests.record.stale'),
})
const { available, blocked, changed, going, left, opened, result, rows, sending, tick } = review
const entries = computed<MenuEntry[]>(() =>
  available.value
    ? [
        {
          kind: 'action',
          key: 'recommendations',
          label: t('requests.record.acceptAll'),
          disabled: sending.value,
          opens: true,
          select: open,
        },
      ]
    : [],
)
const busyMark = computed(() => sending.value || undefined)
const resultText = computed(() => {
  if (changed.value) return t('requests.record.changed')
  if (!result.value) return ''
  const { sent, total } = result.value
  return sent === total
    ? t('requests.record.sent', { sent, total })
    : t('requests.record.sentPart', { sent, total, failed: total - sent })
})
const split = computed(() => recommendedSections(rows.value))
const nothingToSend = computed(() => blocked.value || !going.value.length)
const focused = ref('')
/** The box Tab stops at: the one last in focus, or the first that can be ticked. */
const stop = computed(() => {
  const boxes = split.value.flatMap((section) => section.rows).filter(({ stale }) => !stale)
  return (boxes.find(({ key }) => key === focused.value) ?? boxes[0])?.key
})
/** The sections with their headings, which questions of a choice alone need none of. */
const sections = computed(() => {
  const plain = split.value.every(({ option }) => !option)
  return split.value.map((section) => {
    const n = section.rows.filter(({ ticked }) => ticked).length
    const heading = plain ? '' : t('requests.record.section', { deed: sectionDeed(section, t), n })
    const name = section.option || 'choice'
    const id = `${titleId}-${name}`
    return {
      name,
      heading,
      headingId: id,
      labelledBy: heading ? id : titleId,
      effect: section.effect,
      rows: section.rows.map((row) => ({
        row,
        effect: section.effect ? '' : (row.answer.approved?.effect ?? ''),
        stop: row.key === stop.value,
      })),
    }
  })
})
function walk(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const boxes = [
    ...(list.value?.querySelectorAll<HTMLElement>('input[type="checkbox"]:enabled') ?? []),
  ]
  const at = boxes.indexOf(event.target as HTMLElement)
  const to = {
    [NAVIGATION_KEYS.first]: 0,
    [NAVIGATION_KEYS.last]: boxes.length - 1,
    [NAVIGATION_KEYS.next]: Math.min(at + 1, boxes.length - 1),
    [NAVIGATION_KEYS.previous]: Math.max(at - 1, 0),
  }[event.key]
  if (at < 0 || to === undefined) return
  event.preventDefault()
  walkFocus(boxes[to])
}
useEventListener(list, 'keydown', walk)
async function open() {
  const from = document.activeElement
  if (!review.open()) return
  trigger = from instanceof HTMLElement ? from : null
  focused.value = ''
  await nextTick()
  moveFocus(title.value)
}
function close() {
  if (review.close()) moveFocus(trigger)
}
async function accept() {
  const focus = grantFocus()
  if (!(await review.send())) return
  await nextTick()
  focus.take(() => moveFocus(resultLine.value))
}
defineExpose({ entries })
</script>

<template>
  <div
    v-if="opened || changed || result"
    class="request-recommended"
  >
    <p
      v-if="result || changed"
      ref="resultLine"
      class="request-recommended-result focus-landing"
      role="status"
      tabindex="-1"
    >
      {{ resultText }}
    </p>
    <div
      v-if="opened"
      ref="list"
      role="region"
      class="request-recommended-list"
      :aria-labelledby="titleId"
    >
      <div class="request-recommended-line">
        <h3
          :id="titleId"
          ref="title"
          class="request-recommended-title focus-landing"
          tabindex="-1"
        >
          {{ t('requests.record.reviewTitle') }}
        </h3>
        <VButton
          v-tooltip.name="t('requests.record.closeReview')"
          variant="ghost"
          size="compact"
          :aria-label="t('requests.record.closeReview')"
          :disabled="sending"
          icon
          @click="close"
          ><VIcon name="close"
        /></VButton>
      </div>
      <section
        v-for="section in sections"
        :key="section.name"
        class="request-recommended-section"
        :data-section="section.name"
      >
        <h4
          v-if="section.heading"
          :id="section.headingId"
          class="request-recommended-title"
        >
          {{ section.heading }}
        </h4>
        <p
          v-if="section.effect"
          class="request-recommended-left"
        >
          {{ section.effect }}
        </p>
        <ul
          class="request-recommended-items"
          :aria-labelledby="section.labelledBy"
        >
          <RequestRecommendedRow
            v-for="{ effect, row, stop: isStop } in section.rows"
            :key="row.key"
            :busy="sending"
            :effect="effect"
            :row="row"
            :stop="isStop"
            @focused="focused = row.key"
            @tick="tick(row.key, $event)"
          />
        </ul>
      </section>
      <p
        v-if="left.choices"
        class="request-recommended-left"
      >
        {{ t('requests.record.left', { n: left.choices }) }}
      </p>
      <p
        v-if="left.apart"
        class="request-recommended-left"
      >
        {{ t('requests.record.apart', { n: left.apart }) }}
      </p>
      <div
        class="request-recommended-foot"
        data-stuck-edge="end"
      >
        <span
          v-if="blocked"
          role="status"
          >{{ t('requests.record.held') }}</span
        >
        <VButton
          class="request-recommended-confirm"
          variant="primary"
          :disabled="nothingToSend"
          :aria-disabled="busyMark"
          @click="accept"
          >{{ t('requests.record.acceptN', { n: going.length }) }}</VButton
        >
      </div>
    </div>
  </div>
</template>

<style scoped>
.request-recommended {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.request-recommended-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2);
  justify-self: stretch;
  align-items: center;
  min-width: 0;
}

.request-recommended-title {
  margin: 0;
  font: var(--font-label);
}

.request-recommended-result,
.request-recommended-left {
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.request-recommended-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-3) var(--space-3) 0;
  background: var(--color-surface-sheet);

  /* The foot's square corners end with the sheet's, and rows pass under none of them. */
  overflow: clip;
  border-radius: var(--radius-card);
}

.request-recommended-section {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.request-recommended-items {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

/* At the panel's lower edge while the list scrolls, on the list's own ground, so that what passes
   under it is covered and the press that sends stays in reach. */
.request-recommended-foot {
  position: sticky;
  inset-block-end: var(--size-stuck-bottom, 0);
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  justify-content: end;
  align-items: center;
  min-width: 0;
  padding-block: var(--space-2) var(--space-3);
  background: var(--color-surface-sheet);

  /* A forced palette clears that ground, and with it the edge of what stays put. */
  @media (forced-colors: active) {
    outline: 1px solid CanvasText;
  }
}
</style>
