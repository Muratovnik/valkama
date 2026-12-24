<script setup lang="ts">
/**
 * A remark on a place of a document, sent to the task that works on it.
 *
 * Valkama writes no project file: the remark is a comment of the person's on one task, with the
 * passage quoted and a link to it, and the agent holding the task changes the document. A section
 * several tasks work on gets one discussion, in the task chosen here, and the others are told by
 * the comment's mentions; for a section nobody works on the person says which task takes it.
 *
 * What is written stays while the document is open: closing the form keeps it, and sending ends it.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRemarkTasks } from '@/features/text-remark/useRemarkTasks.ts'

import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { resolveDocuments } from '@/shared/api/documentApi.ts'
import { commentWorkItem } from '@/shared/api/planningApi.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { mentionSuggest } from '@/shared/lib/mentionSuggest.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { quoted } from '@/shared/lib/textPlace.ts'
import { usePlanningIntent } from '@/shared/lib/usePlanningIntent.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'
import VButton from '@/shared/ui/VButton.vue'

/** What the remark is about, as the viewer found it. */
export interface RemarkedPlace {
  /** The section's words, for the form's head. */
  heading: string
  /** The link as a text of the document's own project writes it. */
  link: string
  path: string
  plan: readonly string[]
  project: string
  /** The selected words; empty for a remark on the whole section. */
  text: string
}

const props = defineProps<{ place: RemarkedPlace | null }>()
const emit = defineEmits<{ close: []; sent: [reference: string] }>()
const { t } = useI18n()

/** The most items one comment tells through the interface; the server refuses more. */
const MOST_TOLD = 20
const words = ref('')
const busy = ref(false)
const failure = ref<FailureWords>('')
const { chosen, note, options, others, reading, search, task } = useRemarkTasks(() => props.place)
const comment = usePlanningIntent(() => task.value, commentWorkItem)
const suggest = mentionSuggest(() => chosen.value?.planning_space_id ?? '')
const open = computed(() => props.place !== null)
const heading = computed(() =>
  props.place ? [props.place.path, props.place.heading].filter(Boolean).join(' · ') : '',
)
/** The selected words as the task will show them. */
const passage = computed(() => `> ${props.place?.text ?? ''}`)
const error = computed(() => comment.message() || failure.value)
const sendLabel = computed(() => comment.label() || t('textPlace.form.send'))
const recovering = computed(() => Boolean(comment.status()))
const locked = computed(() => busy.value || recovering.value)
const canSend = computed(
  () =>
    Boolean(chosen.value && words.value.trim()) &&
    !busy.value &&
    comment.status() !== 'changed' &&
    !overLimit(words.value, TEXT_LIMITS.comment - 2000),
)
watch(
  () => props.place,
  () => {
    failure.value = ''
  },
)

/** The link, or the bare address where a path in the task's space leads to another project. */
async function linkIn(space: string, { link, path, project }: RemarkedPlace): Promise<string> {
  try {
    const [found] = await resolveDocuments({ space }, [path], new AbortController().signal)
    const elsewhere =
      found?.status === 'missing' || (found?.status === 'file' && found.project !== project)
    return elsewhere ? `${project}: \`${path}\`` : link
  } catch {
    return link
  }
}

function edit() {
  comment.edit()
  failure.value = ''
}

async function send() {
  const { place } = props
  const to = chosen.value
  if (!place || !to || !canSend.value) return
  busy.value = true
  failure.value = ''
  try {
    const link = await linkIn(to.planning_space_id, place)
    const told = others.value.slice(0, MOST_TOLD)
    await comment.submit({
      id: to.work_item_id,
      body: quoted(place.text, link) + words.value.trim(),
      ...(told.length ? { mentions: told } : {}),
    })
    words.value = ''
    emit('sent', to.reference)
  } catch (error_) {
    failure.value = writeFailure(error_, t)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <DialogFrame
    :open="open"
    :title="t('textPlace.form.title')"
    :context="heading"
    :close-label="t('textPlace.form.close')"
    :busy="busy"
    :error="error"
    @close="emit('close')"
    @submit="send"
  >
    <CollapsibleText
      v-if="place?.text"
      :text="passage"
      :lines="6"
    />
    <MarkdownEditor
      v-model="words"
      :label="t('textPlace.form.remark')"
      :suggest="suggest"
      :rows="4"
      :maxlength="TEXT_LIMITS.comment - 2000"
      :disabled="locked"
      @submit="send"
    />
    <SearchCombobox
      v-model="task"
      :label="t('textPlace.form.task')"
      :empty-label="t('textPlace.form.taskEmpty')"
      :placeholder="t('textPlace.form.taskSearch')"
      :hint="note"
      :options="options"
      :waiting="reading"
      :disabled="locked"
      @search="search"
    />
    <template #footer>
      <VButton
        :disabled="busy"
        @click="emit('close')"
        >{{ t('textPlace.form.cancel') }}</VButton
      >
      <VButton
        v-if="recovering"
        :disabled="busy"
        @click="edit"
        >{{ t('workItem.intent.edit') }}</VButton
      >
      <VButton
        type="submit"
        variant="primary"
        :disabled="!canSend"
        >{{ sendLabel }}</VButton
      >
    </template>
  </DialogFrame>
</template>
