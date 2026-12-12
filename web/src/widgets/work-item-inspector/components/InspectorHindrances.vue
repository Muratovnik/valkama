<script setup lang="ts">
/**
 * What stops an item, immediately below its state in the facts: the recorded reason for a manual
 * block, each open blocker as
 * «Ждёт MAIN-12» and its title, and work put off as «Отложено до 20 ноября», «Отложено до
 * 3 новых комментариев», both with «что наступит раньше», or «Отложено до закрытия MAIN-12», with
 * why it waits. A closed item is neither blocked nor waiting
 * (`openBlockers`), and the record names a put-off only while the item stands put off.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { blockReason, openBlockers } from '@/widgets/work-item-inspector/utils/openBlockers.ts'
import { putOffWords } from '@/widgets/work-item-inspector/utils/workEventWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { semanticStatePresentation } from '@/shared/lib/uiSystem.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import RichText from '@/shared/ui/RichText.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ item: WorkItem }>()

const { t } = useI18n()
const day = usePutOffDay()

const blockers = computed(() => openBlockers(props.item))
const inherited = computed(() => props.item.open && props.item.withheld.includes('ancestor_waits'))
const manual = computed(() => props.item.open && props.item.state?.category === 'blocked')
const reason = computed(() => blockReason(props.item) || t('workItem.head.noBlockReason'))
/** A blocker as the facet registry words a wait: «Ждёт MAIN-12», then what it is. */
const blockerTone = semanticStatePresentation({
  dimension: 'work-item-readiness',
  state: 'blocked',
}).tone

/**
 * Until when it is put off, as the owner reads a day, the count of new comments or both, or the
 * card whose close it waits on.
 */
const deferral = computed(() => {
  const put = props.item.deferred
  if (!put || props.item.state?.category !== 'deferred') return null
  const until = putOffWords(
    { comments: put.until_comments, item: put.until_item, until: put.until },
    t,
    day,
  )
  const line = `${t('workItem.closeActions.deferred.label')} ${until}`
  return put.reason ? `${line} — ${put.reason}` : line
})
</script>

<template>
  <ul
    v-if="manual || blockers.length || inherited || deferral"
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
        <span class="blocker-label">{{ t('workItem.head.blockReason') }}</span>
        <RichText
          :source="reason"
          inline
        />
      </div>
    </li>
    <li
      v-if="deferral"
      class="blocker"
      data-hindrance="deferred"
    >
      <VIcon
        class="blocker-glyph"
        name="pause"
        :size="14"
        :stroke-width="2"
      />
      <RichText
        class="blocker-text"
        :source="deferral"
        inline
      />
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
      v-if="inherited"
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
      <span class="blocker-text">{{ t('workItem.head.ancestorBlocker') }}</span>
    </li>
  </ul>
</template>

<style scoped>
.blockers {
  display: grid;
  grid-column: 2 / -1;
  gap: var(--space-1);
  min-width: 0;
  padding: 0;
  margin: 0;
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
  font: var(--font-line);
}

.blocker-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.blocker-label {
  margin-inline-end: var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-detail);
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
