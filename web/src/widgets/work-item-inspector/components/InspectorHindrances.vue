<script setup lang="ts">
/**
 * Open blockers and inherited waits sit below the state. The state row itself
 * explains deferrals, including on tabs that do not show Overview.
 *
 * Why a task at work stands with nobody on it stands here in the words of its tile
 * (`useWaitWords`), unless the blockers it waits on are listed already. So do the commits an
 * earlier holder left off the main branch: how many, on which branch and who held the task; which
 * they are, the list of commits in Relations marks (`InspectorCommits`). Neither takes the tone of
 * a hindrance: a merge or an answer is the way of work.
 *
 * What its waits, watches and being put off, brought since the task was last taken stands here too, each on a line
 * of its own (`useOutcomeWords`), after a check when the condition came, with the reason the task is blocked, or was before
 * such an outcome put it back in the queue: whoever takes it decides by the two together.
 *
 * Each line carries `data-hindrance` with what it is: `manual`, `outcome`, `before`, `waits`,
 * `unmerged`, `link` or `ancestor`; `data-hindrance-note` is the note of a process beside an
 * outcome, as written: it stands behind an «i», since what a program wrote for whoever takes the
 * task, sums of its files among it, stood over the card's facts in six lines.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { openBlockers } from '@/widgets/work-item-inspector/utils/openBlockers.ts'

import { useOutcomeWords } from '@/entities/work-item/composables/useOutcomeWords.ts'
import { useWaitWords } from '@/entities/work-item/composables/useWaitWords.ts'
import { waitOf } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { semanticStatePresentation } from '@/shared/lib/uiSystem.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import RichText from '@/shared/ui/RichText.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ item: WorkItem }>()

const { t } = useI18n()
const { holderInLine } = useSessionNames()

const blockers = computed(() => openBlockers(props.item))
/**
 * What holds it from above: a wait on other work, and a goal to start on the person's word, which
 * keeps back only work nobody holds.
 */
const inherited = computed(() => {
  const { open, withheld } = props.item
  if (!open) return []
  return [
    ...(withheld.includes('ancestor_waits') ? [t('workItem.head.ancestorBlocker')] : []),
    ...(withheld.includes('ancestor_start_on_word') && !withheld.includes('held')
      ? [t('workItem.head.ancestorOnWord')]
      : []),
  ]
})
const waitWords = useWaitWords()
const waits = computed(() =>
  waitOf(props.item) === 'blocked' && blockers.value.length ? '' : waitWords(props.item),
)
/** The branches a line names before it says there are others. */
const NAMED_BRANCHES = 2
const left = computed(() => {
  const work = props.item.unmerged_work
  if (!work) return ''
  const branches = [...new Set(work.commits.flatMap((commit) => commit.branches))]
  const names = branches.slice(0, NAMED_BRANCHES).join(', ')
  const count = work.commits_total
  return [
    t('workItem.work.waits.unmerged', { count }, count),
    names &&
      (branches.length > NAMED_BRANCHES
        ? t('commits.branchesMore', { names })
        : t('commits.branches', { names }, branches.length)),
    work.holder && t('history.event.heldBy', { who: holderInLine(work.holder) }),
  ]
    .filter(Boolean)
    .join(' · ')
})
/** The two lines about the work itself, each by what a reader of the card finds it by. */
const ofWork = computed(() =>
  [
    { id: 'waits', words: waits.value },
    { id: 'unmerged', words: left.value },
  ].filter(({ words }) => words),
)
const outcomeWords = useOutcomeWords()
const outcomes = computed(() => outcomeWords.all(props.item))
const manual = computed(() => props.item.open && props.item.state?.category === 'blocked')
/** A blocker as the facet registry words a wait: «Ждёт MAIN-12», then what it is. */
const blockerTone = semanticStatePresentation({
  dimension: 'work-item-readiness',
  state: 'blocked',
}).tone
</script>

<template>
  <ul
    v-if="manual || outcomes.length || ofWork.length || blockers.length || inherited.length"
    class="blockers"
  >
    <li
      v-if="manual"
      class="blocker"
      data-hindrance="manual"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :data-tone="blockerTone"
        :size="14"
        :stroke-width="2"
      />
      <div class="blocker-text">
        <template v-if="item.blocked_reason">
          <span class="blocker-label">{{ `${t('workItem.head.blockReason')} ` }}</span>
          <RichText
            :source="item.blocked_reason"
            inline
          />
        </template>
        <span
          v-else
          class="blocker-label"
          >{{ t('workItem.head.noBlockReason') }}</span
        >
      </div>
    </li>
    <li
      v-for="outcome in outcomes"
      :key="outcome.id"
      class="blocker"
      data-hindrance="outcome"
    >
      <VIcon
        class="blocker-glyph"
        :name="outcome.sign"
        :size="14"
        :stroke-width="2"
      />
      <div class="blocker-text">
        <RichText
          :source="outcome.words"
          inline
        />
        <span
          v-if="outcome.note"
          class="blocker-note"
        >
          <InfoTip
            side="bottom"
            :label="t('workItem.watches.note')"
          >
            <span class="note">
              <span class="blocker-label">{{ t('workItem.watches.note') }}</span>
              <span data-hindrance-note>{{ outcome.note }}</span>
            </span>
          </InfoTip>
        </span>
      </div>
    </li>
    <li
      v-if="item.blocked_before"
      class="blocker"
      data-hindrance="before"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :size="14"
        :stroke-width="2"
      />
      <div class="blocker-text">
        <span class="blocker-label">{{ `${t('workItem.watches.before')} ` }}</span>
        <RichText
          :source="item.blocked_before"
          inline
        />
      </div>
    </li>
    <li
      v-for="line in ofWork"
      :key="line.id"
      class="blocker"
      :data-hindrance="line.id"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :size="14"
        :stroke-width="2"
      />
      <span class="blocker-text">{{ line.words }}</span>
    </li>
    <li
      v-for="link in blockers"
      :key="link.reference"
      class="blocker"
      data-hindrance="link"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :data-tone="blockerTone"
        :size="14"
        :stroke-width="2"
      />
      <RichText
        class="blocker-text"
        :source="`${t('workItem.facet.waiting', { reference: link.reference })} — ${link.title}`"
        inline
      />
    </li>
    <li
      v-for="line in inherited"
      :key="line"
      class="blocker"
      data-hindrance="ancestor"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :data-tone="blockerTone"
        :size="14"
        :stroke-width="2"
      />
      <span class="blocker-text">{{ line }}</span>
    </li>
  </ul>
</template>

<style scoped>
.blockers {
  display: grid;
  grid-column: 2 / -1;
  gap: var(--space-2);
  min-width: 0;

  /* The reason stands under its state as a row of the facts does, and further from the next one. */
  padding: 0;
  margin: 0;
  margin-block-end: var(--space-2);
  list-style: none;
}

/* A wait reads as the facet does everywhere else: its glyph in the hue of a
   stop, then «Ждёт» and the reference, which opens the blocker. The glyph sits
   on the first line's baseline, as a letter would, and a long title wraps
   under the words rather than under the glyph. */
.blocker {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);
  align-items: baseline;
  color: var(--color-text);
  font: var(--font-detail);
}

.blocker-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* The sign stands a space after the words it adds to, and never opens a line of its own. */
.blocker-note {
  padding-inline-start: var(--space-2);
  white-space: nowrap;
}

/* In the tip the note stands under what it is, broken only where it does not fit. */
.note {
  display: grid;
  gap: var(--space-1);
  overflow-wrap: anywhere;
  white-space: pre-line;
}

/* The space after it is a character, so the line keeps it when it is copied or read out. */
.blocker-label {
  color: var(--color-text-muted);
}

/* A glyph's baseline is its bottom edge; the margin sets it a little below the
   line's baseline, where a letter's descender would end. */
.blocker-glyph {
  margin-bottom: calc(-2 * var(--space-hair));
  color: var(--color-text-tertiary);

  &[data-tone='danger'] {
    color: var(--color-danger);
  }
}
</style>
