<script setup lang="ts">
/**
 * The current inventory and the work closed in the selected period have separate headings.
 * The snapshot heading explains the short ages present below it, once for each kind of wait.
 *
 * «Не разобрано» says under its figure how many of its cards are new, those no triage review has
 * marked, and its hint what the word means, in the words of the Work bar (`useWorkBarLine`).
 *
 * A category's number counts its tasks, goals and stages, which the board's filter by category
 * shows together; under a filter only tasks match, and the number counts them alone. A number
 * opens the place that shows exactly what it counts (`volumesTargets`): an open category the board
 * with the page's filter, Done and Cancelled the Work list with the page's filter and the
 * condition «Closed in a period» for its period, «Waiting for me» the questions section. A number
 * that opens nothing is a figure whose hint says why: every space has no board.
 * «Commits on no card» counts the commits on no card of the scope's projects and shows or hides
 * their list over the report (`commitsOpen`); where their list cannot be read for
 * the scope, or could not be read when it was opened (`commitsUnread`), its number is «—».
 *
 * «Closed in 30 days, code not merged» counts the cards of the same scope closed in the last
 * thirty days, over a day ago, whose code is not on the main branch, whatever the page's period,
 * and shows or hides their list (`unlandedOpen`), which holds the older ones too. It is read apart
 * from the rest (`unlanded`), so it stands as «…» until its answer lands, and as «—» where the
 * read failed. Under it stands how many cards are the other way round, open with their code merged,
 * when there are any.
 *
 * Each number carries `data-number`: the category, `waiting`, `commits` or `unlanded`; its name, figure and
 * what stands under it carry `data-part`: `label`, `figure` and `under`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { UnlandedCount } from '@/pages/volumes/composables/useVolumesUnlanded.ts'
import { useVolumesWords } from '@/pages/volumes/composables/useVolumesWords.ts'
import {
  categoryTarget,
  CLOSED,
  COMMITS_TARGET,
  UNLANDED_TARGET,
  WAITING_TARGET,
} from '@/pages/volumes/utils/volumesTargets.ts'
import type { VolumesTarget } from '@/pages/volumes/utils/volumesTargets.ts'
import type { VolumesView } from '@/pages/volumes/utils/volumesView.ts'

import { UNKNOWN } from '@/entities/work-item/composables/useGoalSpendWords.ts'

import type { OperatingScope } from '@/shared/api/platformRoute.ts'
import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  /** Whether the list of the commits on no card is shown. */
  commitsOpen: boolean
  /** Whether that list could not be read, which its number says as «—». */
  commitsUnread: boolean
  counts: Volumes['counts']
  /** The moment the ages are counted to. */
  now: Date
  period: Volumes['period']
  scope: OperatingScope
  /** The recent closed cards whose code is not merged: their number, or where its read is. */
  unlanded: UnlandedCount
  /** Whether the list of those cards is shown. */
  unlandedOpen: boolean
  /** How many open cards have all their code merged, which the same list shows. */
  unlandedStillOpen: number
  view: VolumesView
  previous?: boolean
}>()
const emit = defineEmits<{
  /** A number pressed, with the place it opens. */
  open: [target: VolumesTarget]
}>()

const { n, t } = useI18n()
const words = useVolumesWords()

/** What a number's press does, in words, or why it does nothing. */
function opensWords(target: VolumesTarget): string {
  if (target.kind === 'none') return t(`volumes.numbers.none.${target.reason}`)
  if (target.kind === 'commits')
    return t(props.commitsOpen ? 'volumes.numbers.closeCommits' : 'volumes.numbers.openCommits')
  if (target.kind === 'unlanded')
    return t(props.unlandedOpen ? 'volumes.unlanded.hide' : 'volumes.unlanded.show')
  if (target.kind === 'list') return t('volumes.numbers.openList')
  return t(target.kind === 'board' ? 'volumes.numbers.openBoard' : 'volumes.numbers.openQuestions')
}

interface VolumesNumber {
  figure: string
  hint: string
  key: string
  label: string
  /** What its press opens. */
  target: VolumesTarget
  under: string
  /** A closed category counts entries in the selected dates and stands in their group. */
  inPeriod?: boolean
}

/** What the number of closed cards without their code says before it has a figure. */
const UNLANDED_WORDS = {
  reading: { figure: '…', hint: 'volumes.unlanded.reading' },
  failed: { figure: UNKNOWN, hint: 'volumes.unlanded.unknown' },
}
const unlandedNumber = computed<VolumesNumber>(() => {
  const words = typeof props.unlanded === 'number' ? null : UNLANDED_WORDS[props.unlanded]
  return {
    key: 'unlanded',
    label: t('volumes.unlanded.number'),
    figure: typeof props.unlanded === 'number' ? n(props.unlanded) : (words?.figure ?? UNKNOWN),
    under: props.unlandedStillOpen
      ? t('volumes.unlanded.stillOpen.under', { count: n(props.unlandedStillOpen) })
      : '',
    hint: [
      words && t(words.hint),
      t('volumes.unlanded.window'),
      props.unlandedStillOpen > 0 && t('volumes.unlanded.stillOpen.hint'),
      opensWords(UNLANDED_TARGET),
    ]
      .filter(Boolean)
      .join(' · '),
    target: UNLANDED_TARGET,
  }
})

const counted = computed<VolumesNumber[]>(() => {
  const categories = props.counts.categories.map((row) => {
    const target = categoryTarget(props.scope, row.category, props.view)
    const parts =
      row.goals === null || row.stages === null
        ? ''
        : t('volumes.numbers.parts', {
            tasks: n(row.tasks),
            goals: n(row.goals),
            stages: n(row.stages),
          })
    const age = row.oldest ? words.age(row.oldest.since, props.now) : ''
    const fresh = row.unreviewed
      ? t('volumes.numbers.new', { count: n(row.unreviewed) }, row.unreviewed)
      : ''
    return {
      key: row.category,
      label: t(`workItem.category.${row.category}`),
      figure: n(row.tasks + (row.goals ?? 0) + (row.stages ?? 0)),
      under: [fresh, age].filter(Boolean).join(' · '),
      hint: [
        parts,
        fresh && t('volumes.numbers.newMeans'),
        age && t('volumes.numbers.oldestCard', { age }),
        opensWords(target),
      ]
        .filter(Boolean)
        .join(' · '),
      target,
      inPeriod: CLOSED.includes(row.category),
    }
  })
  const waiting = props.counts.waiting_owner
  const waitingAge = waiting.oldest ? words.age(waiting.oldest.since, props.now) : ''
  const commits = props.commitsUnread ? null : props.counts.unattached_commits
  return [
    ...categories,
    {
      key: 'waiting',
      label: t('volumes.numbers.waiting'),
      figure: n(waiting.count),
      under: waitingAge,
      hint: [
        waiting.sessions > 0 && t('volumes.numbers.waitingSessions', { n: n(waiting.sessions) }),
        waitingAge && t('volumes.numbers.oldestQuestion', { age: waitingAge }),
        opensWords(WAITING_TARGET),
      ]
        .filter(Boolean)
        .join(' · '),
      target: WAITING_TARGET,
    },
    {
      key: 'commits',
      label: t('volumes.numbers.commits'),
      figure: commits === null ? UNKNOWN : n(commits),
      under: '',
      hint: [
        commits === null ? t('volumes.numbers.commitsUnknown') : '',
        opensWords(COMMITS_TARGET),
      ]
        .filter(Boolean)
        .join(' · '),
      target: COMMITS_TARGET,
    },
    unlandedNumber.value,
  ]
})

/**
 * Each number as it is drawn: a button where it opens a place, a figure where it opens nothing,
 * and its hint as its description, absent with none so nothing empty is read out. A button that
 * opens a list on the page says whether that list is shown.
 */
const lists = computed<Partial<Record<VolumesTarget['kind'], boolean>>>(() => ({
  commits: props.commitsOpen,
  unlanded: props.unlandedOpen,
}))
const numbers = computed(() =>
  counted.value.map((number) => ({
    ...number,
    opens: number.target.kind !== 'none',
    tag: number.target.kind === 'none' ? 'div' : 'button',
    type: number.target.kind === 'none' ? undefined : 'button',
    popup: number.target.kind in lists.value ? ('dialog' as const) : undefined,
    description: number.hint || undefined,
    expanded: lists.value[number.target.kind],
  })),
)
const snapshotLabel = computed(() =>
  t(props.previous ? 'volumes.numbers.previous' : 'volumes.numbers.current'),
)
const snapshotHeading = computed(() =>
  [
    snapshotLabel.value,
    props.counts.categories.some((row) => row.oldest) && t('volumes.numbers.timeInState'),
    props.counts.waiting_owner.oldest && t('volumes.numbers.questionAge'),
  ]
    .filter(Boolean)
    .join(' · '),
)
const groups = computed(() => {
  const period = t('volumes.numbers.period', { range: words.dateRange(props.period) })
  return [
    {
      key: 'current',
      label: snapshotLabel.value,
      heading: snapshotHeading.value,
      numbers: numbers.value.filter((number) => !number.inPeriod),
    },
    {
      key: 'period',
      label: period,
      heading: period,
      numbers: numbers.value.filter((number) => number.inPeriod),
    },
  ]
})

function press(number: VolumesNumber) {
  if (number.target.kind !== 'none') emit('open', number.target)
}
</script>

<template>
  <div
    class="volumes-numbers"
    data-hint-walk
  >
    <section
      v-for="group in groups"
      :key="group.key"
      class="volumes-number-group"
      :data-count-window="group.key"
      :aria-label="group.label"
    >
      <h2 class="volumes-number-group-title">{{ group.heading }}</h2>
      <ul class="volumes-number-list">
        <li
          v-for="number in group.numbers"
          :key="number.key"
          class="volumes-number-place"
        >
          <component
            :is="number.tag"
            v-tooltip.detail="number.hint"
            class="volumes-number"
            :type="number.type"
            :class="{ 'volumes-number-press': number.opens }"
            :data-number="number.key"
            :aria-description="number.description"
            :aria-haspopup="number.popup"
            :aria-expanded="number.expanded"
            @click="press(number)"
          >
            <span
              class="volumes-number-label"
              data-part="label"
              >{{ number.label }}</span
            >
            <span
              class="volumes-number-figure"
              data-part="figure"
              >{{ number.figure }}</span
            >
            <span
              class="volumes-number-under"
              data-part="under"
              >{{ number.under }}</span
            >
          </component>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
/* The numbers stand in one row while the page has room for every name, and in as many rows as
   the names need where it has not, a row sharing its width among its numbers. A number is never
   narrower than its longest word, which is never broken, and the numbers never scroll sideways:
   in a frame of their own they did on a phone, and opening the commits' list under them scrolled
   the frame to the pressed number, moving every other one. */

/* Both groups borrow the same flexible rows, so a wrapped name sizes every cell. */
.volumes-numbers {
  display: grid;
  grid-template-rows: auto 1fr;
  grid-template-columns: minmax(min-content, 4fr) minmax(min-content, 1fr);
  gap: var(--space-2) var(--space-4);
}

.volumes-number-group {
  display: grid;
  grid-template-rows: subgrid;
  grid-row: span 2;
  min-width: 0;
}

.volumes-number-group-title {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.volumes-number-list {
  display: grid;
  grid-template-rows: subgrid;
  grid-template-columns: repeat(9, minmax(min-content, 1fr));
  grid-row: 2 / -1;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;

  .volumes-number-group[data-count-window='period'] & {
    grid-template-columns: repeat(2, minmax(min-content, 1fr));
  }
}

@container volumes-panel (width < 56rem) {
  .volumes-numbers {
    grid-template-rows: auto repeat(2, 1fr) auto 1fr;
    grid-template-columns: minmax(0, 1fr);
  }

  .volumes-number-group:first-child {
    grid-row: span 3;
  }

  .volumes-number-list {
    grid-template-columns: repeat(5, minmax(min-content, 1fr));
  }
}

@container volumes-panel (width < 44rem) {
  .volumes-numbers {
    grid-template-rows: auto repeat(3, 1fr) auto 1fr;
  }

  .volumes-number-group:first-child {
    grid-row: span 4;
  }

  .volumes-number-list {
    grid-template-columns: repeat(3, minmax(min-content, 1fr));
  }
}

@container volumes-panel (width < 32rem) {
  .volumes-numbers {
    grid-template-rows: auto repeat(5, 1fr) auto 1fr;
  }

  .volumes-number-group:first-child {
    grid-row: span 6;
  }

  .volumes-number-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.volumes-number-place {
  display: flex;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* A number: its figure over its name over its age, the figure in the ink of the figures. The
   figure stands first, at the number's top, so every figure of a row stands at one height
   whatever lines the names take; under its name, it stood a line lower under a name of two lines
   than under one, and «Коммиты без карточки», three lines, put it 34px under the row's highest.
   The name still comes first to assistive technology, which reads the elements in their order. */
.volumes-number {
  display: grid;
  flex: 1;
  grid-template-rows: auto auto auto;
  align-content: start;
  min-width: 0;
  padding: var(--space-2);
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: start;
  background: var(--color-surface);
  border-radius: var(--radius-control);
}

.volumes-number-press {
  cursor: pointer;

  .volumes-number-label {
    text-decoration: underline;
    text-underline-offset: var(--space-half);
  }

  &:hover {
    background: var(--color-surface-hover);
  }

  &[aria-expanded='true'] {
    background: var(--color-surface-active);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: 1px;
  }
}

.volumes-number-label {
  grid-row: 2;
  overflow-wrap: normal;
}

.volumes-number-figure {
  grid-row: 1;
  color: var(--color-text);
  font: var(--font-heading);
  font-variant-numeric: tabular-nums;
}

.volumes-number-under {
  grid-row: 3;
  color: var(--color-text-tertiary);
  overflow-wrap: normal;

  &:empty {
    display: none;
  }
}
</style>
