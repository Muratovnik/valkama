<script setup lang="ts">
/**
 * Raising one work item by hand.
 *
 * The owner's write goes to the first ready state or, where there is none, the
 * workflow's initial state. Offer the one triage state only if it changes where
 * the item lands. Derive both choices from the destination space's workflow so
 * changing projects or choosing a parent cannot submit a hidden override.
 *
 * The description is written the way the card writes it: in the markdown
 * editor, with a preview of what the card will show, `#` linking a task of the
 * space the item is created in, and Ctrl+Enter as this dialog's Create. Escape
 * closes an open `#` list first and the dialog only after.
 *
 * The fields follow the card's order (`COMPOSER_ROWS`): the kind and the priority, the project
 * and the labels, the parent, the description, and the conditions the work closes on last, as
 * they stand under it there: a line is a condition (`conditionLines`), and they are written in
 * the same write as the item. A goal chosen with a parent is a
 * stage, and the kind's field names it so (`composerKinds`). The project is the space's: the
 * one the workspace is narrowed to, else its default. The field always shows the project the
 * item will be created with, a kept draft whose project left the space included. A goal or stage holds the work of any
 * project and names none, so for one the field says so and takes no choice; the server
 * refuses a container that names a project. A space with no project draws no field.
 *
 * The parent and the labels are chosen from what the space already has, searched as they
 * are typed (`SearchCombobox`): a reference typed by hand named a parent only when it was
 * spelled right, and a label typed by hand forked the one the filter menu knew. A new
 * label is still one Enter away.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  COMPOSER_ROWS,
  composerKinds,
  labelChoices,
  parentChoices,
  triageState,
} from '@/features/work-item-compose/composerChoices.ts'
import type { ComposerField } from '@/features/work-item-compose/composerChoices.ts'
import { conditionLines } from '@/features/work-item-compose/conditionLines.ts'

import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'
import { useFacetChoices } from '@/entities/work-item/composables/useFacetChoices.ts'
import { useLabelError } from '@/entities/work-item/composables/useLabelError.ts'
import { PRIORITY_CHOICES } from '@/entities/work-item/utils/facetChoices.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { createWorkItem, planningRefusal } from '@/shared/api/planningApi.ts'
import type { PlanningWorkflow, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { saidWithin } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { mentionSuggest } from '@/shared/lib/mentionSuggest.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { useDialogWrite } from '@/shared/lib/useDialogWrite.ts'
import { useStandingName, useStateName } from '@/shared/lib/useStateName.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VButton from '@/shared/ui/VButton.vue'
import VField from '@/shared/ui/VField.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

/** The passage a task is raised from: what it starts with, and what it goes on to say of it. */
interface ComposerSeed {
  description: string
  /** The item it is linked to as discovered from; empty for none. */
  found: string
  /** What is said of that link, after where the item goes. */
  note: string
  /** The plan's section it is raised from; empty for none. */
  source: string
  title: string
}

const props = withDefaults(
  defineProps<{
    open: boolean
    space: string
    spaceKey: string
    workflow: PlanningWorkflow | null
    externalProject?: { display_name: string; project_id: string; space_key: string | null } | null
    externalWorkflow?: PlanningWorkflow | null
    /** The space's work, whose goals and labels the dialog offers. */
    items?: readonly WorkItemBrief[]
    /** The project the field starts on: the one the workspace is narrowed to, else the default. */
    project?: string
    /** The space's projects, its default marked; none, or null when unread, draws no field. */
    projects?: readonly { default: boolean; display_name: string; project_id: string }[] | null
    /** What a new draft starts filled in with, for one raised from a text (`TaskFromText`). */
    seed?: ComposerSeed | null
    suspended?: boolean
  }>(),
  {
    items: () => [],
    projects: null,
    externalProject: null,
    externalWorkflow: null,
    project: '',
    seed: null,
  },
)

const emit = defineEmits<{ 'close': []; 'created': [reference: string]; 'retry-context': [] }>()

// The finder can open just this form over a card while the board stays hidden.
provideOverlayScope(() => Boolean(props.suspended))
const { locale, t } = useI18n()
const labelError = useLabelError()

const title = ref('')
const description = ref('')
const conditions = ref('')
const kind = ref<string>('task')
const priority = ref<string>('medium')
const labels = ref<string[]>([])
const parent = ref('')
const project = ref('')
const triaged = ref(false)
const { acknowledge, busy, run, unconfirmed } = useDialogWrite(() => props.space)
let intent = ''
let attempted: Parameters<typeof createWorkItem>[0] | undefined
const checkWarning = ref('')
const error = ref<FailureWords>('')
const previewing = ref(false)
const editor = useTemplateRef<InstanceType<typeof MarkdownEditor>>('editor')
const canInsertExample = computed(
  () => description.value === '' && (kind.value === 'bug' || kind.value === 'task'),
)

async function insertExample() {
  if (!canInsertExample.value || busy.value) return
  description.value = t('compose.bugExample')
  previewing.value = false
  await nextTick()
  editor.value?.focusAtTop()
}
const defaultProject = computed(() => props.projects?.find((one) => one.default)?.project_id)
const startProject = computed(() => props.project || (defaultProject.value ?? ''))
const suggest = mentionSuggest(() => props.space)
// The preview's references are text: opening one from this modal dialog put the
// card it named behind the dialog, where it could be seen and not reached.
provideReferenceLinks(() => null)

watch(
  () => props.space,
  () => {
    intent = ''
    attempted = undefined
    checkWarning.value = ''
  },
)
watch(
  [() => props.open, () => props.space],
  ([open]) => {
    if (!open) return
    previewing.value = false
    if (intent) return
    checkWarning.value = ''
    // A retry belongs to this draft even if the first response never arrived.
    intent = crypto.randomUUID()
    title.value = props.seed?.title ?? ''
    description.value = props.seed?.description ?? ''
    conditions.value = ''
    kind.value = 'task'
    priority.value = 'medium'
    labels.value = []
    parent.value = ''
    project.value = startProject.value
    triaged.value = false
    error.value = ''
  },
  { immediate: true },
)

/** The kinds and the priorities as the card draws them: a glyph, a word and what it means. */
const facetChoices = useFacetChoices()
/** A goal under a parent is offered as the stage it becomes, and still sent as a goal. */
const kindOptions = computed(() =>
  facetChoices(composerKinds(parent.value !== '')).map((option) =>
    option.value === 'stage' ? { ...option, value: 'goal' } : option,
  ),
)
const priorityOptions = computed(() => facetChoices(PRIORITY_CHOICES))
const choiceFields = {
  kind: { label: 'workItem.kindLabel', options: kindOptions, model: kind },
  priority: { label: 'workItem.priority', options: priorityOptions, model: priority },
} as const

const standingName = useStandingName()
const parentOptions = computed(() => parentChoices(props.items, t('compose.noGoal'), standingName))
const parentUnavailable = computed(
  () => parent.value !== '' && !parentOptions.value.some((option) => option.value === parent.value),
)
const labelOptions = computed(() => labelChoices(props.items, locale.value))
/** The rows a parent's title or the labels' chips stand in, which need more than a phone's half. */
const holdsTitles = (row: readonly ComposerField[]) =>
  row.includes('parent') || row.includes('labels')

/** A goal or stage names no project: it holds the work of any. */
const container = computed(() => kind.value === 'goal')
// Cross-space filters can name a project outside the local list. Keep it visible and
// selectable even after switching to a local project and back.
const offeredProjects = computed(() => {
  const options = (props.projects ?? []).map((one) => ({
    value: one.project_id,
    label: one.display_name,
  }))
  if (props.project && !options.some((one) => one.value === props.project)) {
    const external = props.externalProject
    const name = external?.project_id === props.project ? external.display_name : props.project
    const source = external?.space_key
      ? t('platform.scope.fromSpace', { key: external.space_key })
      : t('platform.scope.otherSpace')
    options.push({ value: props.project, label: external ? `${name} · ${source}` : name })
  }
  return options
})
// A closed draft outlives a refresh of the space's projects. One the field no longer offers
// would leave it blank and still be sent.
watch(offeredProjects, (offered) => {
  if (!offered.some((one) => one.value === project.value)) project.value = startProject.value
})
const projectOptions = computed(() =>
  container.value ? [{ value: '', label: t('compose.anyProject') }] : offeredProjects.value,
)
/** Why the field takes no choice for a goal or stage, as its accessible description. */
const anyProjectId = useId()
const projectHint = computed(() => (container.value ? anyProjectId : undefined))
const projectChoice = computed({
  get: () => (container.value ? '' : project.value),
  set: (value: string) => {
    project.value = value
  },
})
/** The project to name: none where the server reads the default without being told. */
const projectSent = computed(() =>
  container.value || project.value === defaultProject.value ? '' : project.value,
)
const externalHome = computed(() =>
  !parent.value && projectSent.value === props.externalProject?.project_id
    ? props.externalProject.space_key
    : null,
)
const dialogTitle = computed(() => {
  const type = container.value && parent.value ? 'stage' : kind.value
  const heading = type === 'task' ? t('workItem.create') : t(`compose.newTitle.${type}`)
  return externalHome.value
    ? t('compose.newInSpace', { heading, key: externalHome.value })
    : heading
})
const stateName = useStateName()
const destinationWorkflow = computed(() =>
  externalHome.value ? props.externalWorkflow : props.workflow,
)
const defaultState = computed(() => {
  const workflow = destinationWorkflow.value
  const ordered = [...(workflow?.states ?? [])].sort((a, b) => a.position - b.position)
  return (
    ordered.find((state) => state.category === 'ready') ??
    ordered.find((state) => state.state_id === workflow?.initial_state_id) ??
    null
  )
})
const destinationTriage = computed(() => {
  const triage = triageState(destinationWorkflow.value?.states ?? [])
  return triage?.state_id === defaultState.value?.state_id ? null : triage
})
const triageOverride = computed(() => (triaged.value ? destinationTriage.value : null))
const destinationName = computed(() => {
  const state = triageOverride.value ?? defaultState.value
  if (!destinationWorkflow.value) return ''
  if (container.value && (!state || state.category === 'ready'))
    return t('workItem.containerState.not_started')
  return state ? stateName(state) : ''
})
const destination = computed(() =>
  destinationName.value
    ? t('compose.destination', {
        space: externalHome.value ?? props.spaceKey,
        state: destinationName.value,
      })
    : t('compose.destinationUnreadable'),
)
const triageLabel = computed(() =>
  destinationTriage.value ? t('compose.triage', { state: stateName(destinationTriage.value) }) : '',
)
const addLabel = (label: string) => t('compose.addLabel', { label })
const removeLabel = (label: string) => t('compose.removeLabel', { label })

const asked = computed(() => conditionLines(conditions.value))
const conditionsIssue = computed(() => {
  const issue = asked.value.issue
  if (!issue) return ''
  return t(issue.kind === 'long' ? 'compose.conditionLong' : 'compose.conditionsMany', { ...issue })
})
const conditionsHint = computed(() =>
  asked.value.conditions.length
    ? t('compose.conditionsCount', asked.value.conditions.length)
    : t('compose.conditionsHint'),
)

const titleNeeded = computed(() => !title.value.trim())
const submitNote = computed(() =>
  [
    titleNeeded.value ? t('compose.titleRequired') : '',
    parentUnavailable.value ? t('compose.chooseOpenParent') : '',
    conditionsIssue.value,
  ]
    .filter(Boolean)
    .join(' '),
)
const noteId = useId()
const titleDescription = computed(() => (titleNeeded.value ? noteId : undefined))
const conditionsDescription = computed(() => (conditionsIssue.value ? noteId : undefined))
const submitDescription = computed(() => (submitNote.value ? noteId : undefined))
const submittable = computed(
  () =>
    Boolean(destinationName.value) &&
    !titleNeeded.value &&
    !parentUnavailable.value &&
    !conditionsIssue.value &&
    !overLimit(title.value.trim(), TEXT_LIMITS.title) &&
    !overLimit(description.value, TEXT_LIMITS.description) &&
    !busy.value &&
    !unconfirmed.value,
)

function cancel() {
  if (!unconfirmed.value) intent = ''
  emit('close')
}
function packet() {
  return {
    intent_id: intent,
    space: externalHome.value ?? props.space,
    title: title.value.trim(),
    kind: kind.value,
    priority: priority.value,
    description: description.value,
    ...(asked.value.conditions.length ? { checklist: asked.value.conditions } : {}),
    labels: [...labels.value],
    ...(parent.value ? { parent: parent.value } : {}),
    ...(projectSent.value ? { projects: [projectSent.value] } : {}),
    ...(triageOverride.value ? { state: triageOverride.value.key } : {}),
    ...(props.seed?.source ? { source: props.seed.source } : {}),
    ...(props.seed?.found
      ? { links: [{ kind: 'discovered-from' as const, other: props.seed.found }] }
      : {}),
  }
}

function created(reference: string) {
  intent = ''
  attempted = undefined
  emit('created', reference)
}

async function verify() {
  const original = attempted
  if (!original || !unconfirmed.value || busy.value) return
  acknowledge()
  checkWarning.value = ''
  await run(
    () => createWorkItem(original, 'check'),
    (result) => {
      if (JSON.stringify(packet()) === JSON.stringify(original)) created(result.reference)
      else {
        error.value = t('compose.savedEarlier')
      }
    },
    (failure) => {
      const code = planningRefusal(failure)?.code
      if (code === 'intent_missing') error.value = t('workItem.intent.missing')
      else {
        unconfirmed.value = true
        checkWarning.value = t(
          code === 'intent_changed' ? 'workItem.intent.changed' : 'workItem.intent.unavailable',
        )
      }
    },
  )
}

/** Ctrl+Enter creates from the title and the conditions as it does from the description between. */
function submitKey(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing || !(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  void submit()
}

async function submit() {
  if (!props.open || !submittable.value) return
  error.value = ''
  const body = packet()
  attempted = body
  await run(
    () => createWorkItem(body),
    (result) => created(result.reference),
    (failure) => {
      const refusal = planningRefusal(failure)
      if (refusal?.code === 'intent_changed') error.value = t('workItem.intent.changed')
      else if (refusal?.guards.includes('intent_saved')) error.value = t('compose.savedEarlier')
      else
        error.value = saidWithin(writeFailure(failure, t), (reason) =>
          t('compose.refused', { reason }),
        )
    },
  )
}
</script>

<template>
  <DialogFrame
    :open="open"
    :busy="busy"
    :writing="busy"
    :write-unconfirmed="unconfirmed"
    :error="error"
    :note="submitNote"
    :note-id="noteId"
    :title="dialogTitle"
    :close-label="t('workItem.cancel')"
    :write-action="t('workItem.intent.lookup')"
    :write-warning="checkWarning"
    @acknowledge-write="verify"
    @close="emit('close')"
    @submit="submit"
  >
    <div class="composer">
      <p
        class="composer-destination"
        role="status"
      >
        {{ destination }} {{ seed?.note }}
      </p>
      <VButton
        v-if="externalHome && !destinationName"
        size="compact"
        :disabled="busy"
        @click="emit('retry-context')"
        >{{ t('compose.retryContext') }}</VButton
      >
      <VTextInput
        v-model="title"
        :label="t('workItem.title')"
        :disabled="busy"
        :describedby="titleDescription"
        :maxlength="TEXT_LIMITS.title"
        focus-on-open
        @keydown="submitKey"
      />
      <div
        v-for="(row, place) in COMPOSER_ROWS"
        :key="place"
        class="composer-pair"
        :class="{ 'has-titles': holdsTitles(row) }"
      >
        <template
          v-for="facet in row"
          :key="facet"
        >
          <VField
            v-if="facet === 'kind' || facet === 'priority'"
            as="div"
            :label="t(choiceFields[facet].label)"
          >
            <ChoiceSelect
              v-model="choiceFields[facet].model.value"
              :label="t(choiceFields[facet].label)"
              :disabled="busy"
              :options="choiceFields[facet].options.value"
            >
              <template #value="{ selected }">
                <FacetChoiceMark
                  v-if="selected"
                  :mark="selected.mark"
                />
              </template>
              <template #option="{ option }">
                <FacetChoiceMark :mark="option.mark" />
              </template>
            </ChoiceSelect>
          </VField>
          <SearchCombobox
            v-else-if="facet === 'labels'"
            v-model="labels"
            :label="t('workItem.labels')"
            :placeholder="t('compose.labelsHint')"
            :options="labelOptions"
            :empty-label="t('compose.labelsEmpty')"
            :create-label="addLabel"
            :remove-label="removeLabel"
            :max="32"
            :create-error="labelError"
            :disabled="busy"
            keep-typed
          />
          <!-- Named above, as the labels beside it are, so the two inputs stand level. -->
          <VField
            v-else-if="facet === 'project' && (projects?.length || props.project)"
            as="div"
            :label="t('compose.project')"
          >
            <ChoiceSelect
              v-model="projectChoice"
              :label="t('compose.project')"
              :options="projectOptions"
              :disabled="busy || container"
              :describedby="projectHint"
            />
            <span
              v-if="container"
              :id="anyProjectId"
              class="visually-hidden"
              >{{ t('compose.anyProjectWhy') }}</span
            >
          </VField>
          <SearchCombobox
            v-else-if="facet === 'parent'"
            v-model="parent"
            :label="t('workItem.parent')"
            :options="parentOptions"
            :empty-label="t('compose.parentsEmpty')"
            :disabled="busy"
          />
        </template>
      </div>
      <MarkdownEditor
        ref="editor"
        v-model="description"
        v-model:preview="previewing"
        :label="t('workItem.description')"
        :suggest="suggest"
        :rows="3"
        :maxlength="TEXT_LIMITS.description"
        :disabled="busy"
        @submit="submit"
      >
        <template
          v-if="canInsertExample"
          #label-action
        >
          <VButton
            class="composer-example"
            type="button"
            variant="text"
            size="inline"
            :disabled="busy"
            @click="insertExample"
            >{{ t('compose.insertBugExample') }}</VButton
          >
        </template>
      </MarkdownEditor>
      <VTextInput
        v-model="conditions"
        :label="t('compose.conditions')"
        :hint="conditionsHint"
        :rows="3"
        :disabled="busy"
        :invalid="Boolean(conditionsIssue)"
        :describedby="conditionsDescription"
        @keydown="submitKey"
      />
    </div>

    <template #footer>
      <ToggleSwitch
        v-if="destinationTriage"
        v-model="triaged"
        class="composer-triage"
        :label="triageLabel"
        :on-label="triageLabel"
        :off-label="triageLabel"
        :disabled="busy"
      />
      <div class="composer-actions">
        <VButton
          class="composer-action"
          :disabled="busy"
          @click="cancel"
          >{{ t('workItem.cancel') }}</VButton
        >
        <VButton
          class="composer-action"
          variant="primary"
          type="submit"
          :disabled="!submittable"
          :aria-describedby="submitDescription"
        >
          {{ t('compose.createAction') }}
        </VButton>
      </div>
    </template>
  </DialogFrame>
</template>

<style scoped>
.composer {
  display: grid;
  gap: var(--space-3);
}

.composer-destination {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* On the label's line: the button's room goes over and under it rather than into the form. */
.composer-example {
  margin-block: calc(1lh / 2 - var(--size-control-inline) / 2);
  margin-inline-end: calc(-1 * var(--space-fill-inset));
}

.composer-triage {
  max-inline-size: 100%;
  margin-inline-end: auto;
  overflow-wrap: anywhere;
}

/* Beside the retry acknowledgement and destination, let the label break at a word before
   the whole pair moves down. Another footer row can cost the editor its last visible line. */
.composer-actions {
  display: grid;
  flex: 1 1 min-content;
  grid-template-columns: max-content minmax(min-content, max-content);
  gap: var(--space-2);
  justify-content: end;
  align-items: center;

  & .composer-action {
    padding-inline: var(--space-3);
    white-space: normal;
  }
}

.composer-pair {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: var(--space-3);

  /* A parent's title and a row of labels need more than a phone's half: under 240px a column,
     the two stand one above the other, and each list opens as wide as its field. Side by side
     at 172px a goal's title was cut to a few words in its field and took six lines in its
     list. */
  &.has-titles {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
  }
}
</style>
