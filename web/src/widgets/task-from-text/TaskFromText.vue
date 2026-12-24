<script setup lang="ts">
/**
 * The new-task dialog filled in from a passage selected in a card or a document
 * (`passageTask`). Nothing is written until Create, and the reader stays where they read.
 *
 * Each passage has a draft of its own: closing the dialog keeps what was written, and the same
 * passage brings it back, while another passage and the board's own New task start clean, so no
 * draft takes a quote it was not about. Cancel leaves the passage's words as they were filled in.
 */
import { shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { passageTask } from '@/widgets/task-from-text/passageTask.ts'
import type { PassageTask } from '@/widgets/task-from-text/passageTask.ts'

import WorkItemComposer from '@/features/work-item-compose/WorkItemComposer.vue'

import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { ShellSpace } from '@/shared/api/platformApiTypes.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import type { TaskPassage } from '@/shared/lib/taskFromText.ts'

const props = defineProps<{
  /** The space on show, for a document that no task works on. */
  current: PlanningSpaceRef | null
  primary: string | null
  spaces: readonly ShellSpace[]
  suspended?: boolean
}>()
const emit = defineEmits<{ created: [target: PlanningTarget]; refused: [message: string] }>()
const { t } = useI18n()

interface Draft {
  id: string
  passage: TaskPassage
  task: PassageTask
}
/** The passages asked for, each with the draft made of it. */
const drafts = shallowRef<readonly Draft[]>([])
const shown = shallowRef('')
let made = ''
let asked = 0

const keyOf = ({ link, origin }: TaskPassage) =>
  `${origin.kind === 'item' ? origin.reference : origin.project} ${link}`

async function open(passage: TaskPassage) {
  const { current, primary, spaces } = props
  if (primary === null) return
  asked += 1
  const turn = asked
  try {
    const task = await passageTask(passage, { current, primary, spaces })
    if (turn !== asked) return
    if (!task) {
      emit('refused', t('textPlace.task.nowhere'))
      return
    }
    const id = keyOf(passage)
    const next = { id, passage, task }
    const kept = drafts.value.filter((draft) => draft.id !== made)
    drafts.value = kept.some((draft) => draft.id === id)
      ? kept.map((draft) => (draft.id === id ? next : draft))
      : [...kept, next]
    made = ''
    shown.value = id
  } catch (error) {
    if (turn !== asked) return
    const message = failureMessage(typedFailure(error))
    const reason = t(message.key, message.params ?? {})
    emit('refused', t('textPlace.task.unopened', { reason }))
  }
}

const seedOf = ({ description, found, source, title }: PassageTask) => ({
  description,
  found,
  note: found ? t('textPlace.task.found', { reference: found }) : t('textPlace.task.nobody'),
  source,
  title,
})

function created({ id, passage, task }: Draft, reference: string) {
  made = id
  shown.value = ''
  if (passage.origin.kind === 'item') void passage.origin.created()
  emit('created', { reference, space_ref: task.space, writable: true })
}

const isShown = ({ id }: Draft) => shown.value === id

defineExpose({ open })
</script>

<template>
  <WorkItemComposer
    v-for="draft in drafts"
    :key="draft.id"
    :open="isShown(draft)"
    :suspended="suspended"
    :space="draft.task.model.planning_space.planning_space_id"
    :space-key="draft.task.model.planning_space.key"
    :workflow="draft.task.model.workflow"
    :items="draft.task.model.work_items"
    :projects="draft.task.projects"
    :project="draft.task.project"
    :seed="seedOf(draft.task)"
    @close="shown = ''"
    @created="(reference) => created(draft, reference)"
  />
</template>
