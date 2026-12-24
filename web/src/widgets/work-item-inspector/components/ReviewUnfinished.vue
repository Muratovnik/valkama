<script setup lang="ts">
/**
 * What is not closed on a task whose review waits, right over the answers that accept or return it:
 * the conditions nobody has met, whose tick waits for another or whose check failed, then the
 * questions still without an answer. Each is a press that leads to its place on the card
 * (`data-unfinished`), the only thing it does.
 *
 * With nothing left it draws nothing: the question of a review otherwise says only what its asker
 * wrote, and how many ticks a run stands behind is said once, over the conditions. Past `SHOWN` the
 * rest stand behind one line, so the answers stay in sight.
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStepReveal } from '@/widgets/work-item-inspector/utils/entrySteps.ts'

import { evidenceOf } from '@/entities/work-item/utils/conditionEvidence.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ item: WorkItem; questions: readonly InputRequestEntry[] }>()
const emit = defineEmits<{ question: [id: string] }>()
const { t } = useI18n()
const composed = useComposedText()
const revealStep = useStepReveal()
const titleId = useId()

const SHOWN = 4
const said = (mark: string) => t(`workItem.evidence.unfinished.${mark}`)
const rows = computed(() => [
  ...props.item.checklist.flatMap((step) => {
    const evidence = evidenceOf(props.item, step)
    return evidence === 'open' || evidence === 'confirm' || evidence === 'failed'
      ? [
          {
            id: step.id,
            kind: 'step' as const,
            mark: evidence,
            said: said(evidence),
            text: plainText(step.text),
          },
        ]
      : []
  }),
  ...props.questions.map(({ request }) => ({
    id: request.request_id,
    kind: 'question' as const,
    mark: 'question' as const,
    said: said('question'),
    text: plainText(composed.prompt(request)),
  })),
])
/** The rows in sight, and those behind the line that counts them. */
const lists = computed(() => {
  const kept = rows.value.length > SHOWN + 1 ? SHOWN : rows.value.length
  return [
    { behind: '', rows: rows.value.slice(0, kept) },
    {
      behind: t('workItem.evidence.unfinished.more', { n: rows.value.length - kept }),
      rows: rows.value.slice(kept),
    },
  ].filter((list) => list.rows.length > 0)
})
const frameOf = (list: { behind: string }) => (list.behind ? VDisclosure : 'div')
const lead = ({ id, kind }: (typeof rows.value)[number]) =>
  kind === 'step' ? revealStep(id) : emit('question', id)
</script>

<template>
  <section
    v-if="rows.length"
    class="unfinished reach-room"
    :aria-labelledby="titleId"
    data-review-unfinished
  >
    <p
      :id="titleId"
      class="unfinished-title"
    >
      {{ t('workItem.evidence.unfinished.title', { n: rows.length }) }}
    </p>
    <component
      :is="frameOf(list)"
      v-for="list in lists"
      :key="list.behind"
    >
      <template
        v-if="list.behind"
        #summary
        >{{ list.behind }}</template
      >
      <ul class="unfinished-rows">
        <li
          v-for="row in list.rows"
          :key="row.id"
        >
          <VButton
            variant="text"
            size="inline"
            :data-unfinished="row.mark"
            flush
            @click="lead(row)"
          >
            <span class="unfinished-words"
              ><span class="unfinished-mark">{{ `${row.said} ` }}</span>
              <span class="text-link">{{ row.text }}</span></span
            >
          </VButton>
        </li>
      </ul>
    </component>
  </section>
</template>

<style scoped>
.unfinished {
  --font-disclosure: var(--font-detail);

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  min-width: 0;
}

.unfinished-title {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.unfinished-rows {
  --size-button-target: var(--reach-target);

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* A question's prompt can run to a page: two lines name it, and the press leads to the rest. */
.unfinished-words {
  display: -webkit-box;

  /* Room for the last line's underline, which the clamp would cut. */
  padding-block-end: var(--space-half);
  color: var(--color-text);
  font: var(--font-line);
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.unfinished-mark {
  color: var(--color-text-muted);
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
