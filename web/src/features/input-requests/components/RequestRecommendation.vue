<script setup lang="ts">
/** One recipient and exactly the visible fields, notes and option writes of the checked payload. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestOptionActions from '@/features/input-requests/components/RequestOptionActions.vue'
import { useAnswerWords } from '@/features/input-requests/composables/useAnswerWords.ts'
import { displayAnswer } from '@/features/input-requests/utils/answerDisplay.ts'
import type { RecommendedAnswer } from '@/features/input-requests/utils/questionRecord.ts'
import { answeredFields } from '@/features/input-requests/utils/spokenFields.ts'
import { choosesIn } from '@/features/input-requests/utils/validateAnswers.ts'

import { actorName } from '@/shared/lib/actor.ts'
import { labelled } from '@/shared/lib/sentences.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'

const props = defineProps<{ answer: RecommendedAnswer }>()
const { t } = useI18n()
const wordsOf = useAnswerWords()
const request = computed(() => props.answer.record.entry.request)
const { nameOf } = useSessionNames()
/** The conversation that asked; a subagent by the name it signed with. */
const recipient = computed(() => {
  const { author, author_session: asker } = request.value
  return (asker && !asker.agent_id && nameOf(asker.session_id)) || actorName(author)
})
const note = computed(() => props.answer.draft.note.trim())
const details = computed(() => {
  const { checked, picked } = props.answer
  return answeredFields(request.value, t, wordsOf(request.value)).flatMap((field) => {
    const value = checked.values[field.id]
    const own = checked.own[field.id]
    if (value === undefined && !own) return []
    const text =
      field.type === 'text' && typeof value === 'string' ? value : displayAnswer(field, value, t)
    const title = own ? t('requests.ownVariantSaid', { text: own }) : text
    const selected = Array.isArray(value) ? value : [value]
    const actions = field.options.flatMap((option) =>
      selected.includes(option.id) ? (option.actions ?? []) : [],
    )
    return [
      {
        id: field.id,
        line: labelled(field.label, title),
        suggested: !own && !choosesIn({ answers: picked }, field.id),
        note: checked.fieldNotes[field.id],
        actions,
      },
    ]
  })
})
</script>

<template>
  <span>{{ t('requests.record.recipient', { name: recipient }) }}</span>
  <template
    v-for="item in details"
    :key="item.id"
  >
    <span class="proposed-line"
      >{{ item.line
      }}<span v-if="item.suggested"> · {{ t('requests.record.suggested') }}</span></span
    >
    <span
      v-if="item.note"
      class="proposed-line"
      >{{ t('requests.fieldNoteSaid', { text: item.note }) }}</span
    >
    <RequestOptionActions
      v-if="item.actions.length"
      :actions="item.actions"
      complete
    />
  </template>
  <span
    v-if="note"
    class="proposed-line"
    >{{ t('requests.questionNoteSaid', { text: note }) }}</span
  >
</template>

<style scoped>
.proposed-line {
  white-space: pre-wrap;
}
</style>
