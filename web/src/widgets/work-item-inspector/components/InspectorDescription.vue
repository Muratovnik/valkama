<script setup lang="ts">
/**
 * The item's description, and its editor. A task chosen from the editor's `@` list is
 * told when the description is saved, as a comment's is, while its number still stands
 * in the text; the server tells only those the saved text did not name before.
 *
 * Cancel and Escape ask before they drop what was written, as every form of the card does
 * (`useAskedCancel`).
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import DescriptionVersions from '@/widgets/work-item-inspector/components/DescriptionVersions.vue'
import { useTabDraft } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import { useInspectorMutation } from '@/widgets/work-item-inspector/utils/useInspectorMutation.ts'

import { useAskedCancel } from '@/features/discussion-thread/composables/useAskedCancel.ts'

import { updateWorkItemDescription } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { draftSlot } from '@/shared/lib/draftSlot.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { useCommentMentions } from '@/shared/lib/mentionSuggest.ts'
import { itemTextKey } from '@/shared/lib/sentPlace.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { provideEditorUploads } from '@/shared/ui/editorUploads.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  item: WorkItem
  writable: boolean
  /** Reads the card again after a write, done once what it shows is the write's. */
  reread: () => Promise<unknown>
}>()
const emit = defineEmits<{ refresh: [] }>()
const { t } = useI18n()
const sayUndoable = useUndoNotice()
const uploading = provideEditorUploads()
type EditSource = 'published' | 'draft'
const editSource = ref<EditSource | null>(null)
const editing = computed(() => editSource.value !== null)
// Only an exact match lets a restored draft skip comparison, even after another reload.
const revision = computed(() => String(props.item.revision))
const compared = ref('')
const newer = computed(() => editing.value && compared.value !== revision.value)
const previewing = ref(false)
const historyOpen = ref(false)
// A step ticked or a state set moves the revision and leaves the text the writer compared with.
watch([revision, () => props.item.description], ([now, text], [before, was]) => {
  if (now !== before) historyOpen.value = false
  if (text === was && compared.value === before) compared.value = now
})
const form = ref<HTMLFormElement | null>(null)
const editor = ref<InstanceType<typeof MarkdownEditor> | null>(null)
const opener = ref<InstanceType<typeof VButton> | null>(null)
const draft = ref('')
const mentions = useCommentMentions(props, draft)
const saved = useTabDraft(() => props.item.work_item_id, 'description')
const recovered = ref(saved.read())
let recoveryWrite: ReturnType<typeof saved.writeTracked>
const cancelFailed = ref(false)
function forget() {
  recovered.value = {}
  saved.forget()
}
/** The draft goes at a press, and the notice brings it back, the reader on another card by then or not. */
function dropDraft() {
  const key = saved.key()
  const dropped = recovered.value
  forget()
  sayUndoable(t('workItem.versions.forgotten', { reference: props.item.reference }), () => {
    const slot = draftSlot(() => key)
    // Another draft begun since is the reader's latest word.
    if (!Object.keys(slot.read()).length) slot.write(dropped)
    if (saved.key() === key) recovered.value = saved.read()
  })
}
let seeded = ''
watch(
  () => JSON.stringify([props.item.work_item_id, saved.key()]),
  () => {
    recovered.value = saved.read()
    draft.value = props.item.description
    seeded = props.item.description
    editSource.value = null
    previewing.value = false
    historyOpen.value = false
    recoveryWrite = undefined
    cancelFailed.value = false
    mentions.forget()
  },
  { immediate: true },
)
watch(
  () => props.item.description,
  (value) => {
    if (draft.value === seeded) draft.value = value
    seeded = value
  },
)
const { pending, error, submit } = useInspectorMutation(
  () => props.item.work_item_id,
  () => props.reread(),
)
const editorError = computed(
  () => error.value || (cancelFailed.value ? t('workItem.versions.storageError') : ''),
)
// The tab can keep text. An upload still belongs to this editor until its link lands.
useDraftSource('description', () => uploading.value)
useDraftSource('description', () => editing.value && draft.value !== props.item.description, {
  save: () => {
    const value = { text: draft.value, revision: compared.value }
    if (editSource.value !== 'published') return saved.write(value)
    const written = saved.writeTracked(value, recoveryWrite)
    if (!written) return false
    recoveryWrite = written
    return true
  },
  forget,
})
/** Longer than the server takes, which the editor says: kept whole and not sent. */
const long = computed(() => overLimit(draft.value, TEXT_LIMITS.description))
/** Lines of it shown at first. */
const HELD_LINES = 12
const editLabel = computed(() =>
  t(props.item.description ? 'workItem.editDescription' : 'workItem.addDescription'),
)
/** Edit what is written, or add the first words: the icon the action is drawn as. */
const editGlyph = computed(() => (props.item.description ? 'edit' : 'plus'))
/** The button that opened the editor is gone with it, so focus goes where the writing is. */
async function edit(source: EditSource) {
  historyOpen.value = false
  asking.value = false
  if (source === 'draft') {
    draft.value = recovered.value.text ?? props.item.description
    compared.value = recovered.value.revision ?? ''
  } else {
    compared.value = revision.value
  }
  editSource.value = source
  await nextTick()
  editor.value?.focusAtTop()
}
/** The editor goes with focus inside it, and the button that opened it is back to take that. */
function closeEditor() {
  editSource.value = null
  asking.value = false
  previewing.value = false
  recoveryWrite = undefined
  cancelFailed.value = false
  void nextTick(() => {
    const button = opener.value?.$el as HTMLElement | undefined
    if (focusOnNothing()) button?.focus({ preventScroll: true })
  })
}
function save() {
  if (!props.writable || !editing.value || newer.value || long.value || uploading.value) return
  void submit(
    () =>
      updateWorkItemDescription({
        id: props.item.work_item_id,
        description: draft.value,
        expected_revision: Number(compared.value),
        ...mentions.told(),
      }),
    () => {
      forget()
      seeded = draft.value
      mentions.forget()
      closeEditor()
    },
  )
}
function drop() {
  asking.value = false
  if (editSource.value === 'draft') forget()
  else if (recoveryWrite) {
    if (!saved.undoWrite(recoveryWrite)) {
      cancelFailed.value = true
      return
    }
    recovered.value = saved.read()
  }
  draft.value = props.item.description
  seeded = props.item.description
  mentions.forget()
  closeEditor()
}
const { asking, cancel } = useAskedCancel(
  form,
  () => draft.value === props.item.description && !uploading.value,
  drop,
)
const dropQuestion = computed(() =>
  t('workItem.discard.question', { drafts: t('workItem.discard.description') }),
)
const draftTitle = computed(() =>
  t(
    recovered.value.revision === revision.value
      ? 'workItem.versions.draft'
      : 'workItem.versions.newer',
  ),
)
</script>

<template>
  <section class="description-section">
    <SectionHeader
      class="description-heading"
      :title="t('workItem.description')"
    >
      <template
        v-if="writable && !editing"
        #actions="{ size }"
      >
        <VButton
          v-tooltip.name="t('workItem.versions.heading')"
          variant="ghost"
          :size="size"
          :aria-label="t('workItem.versions.heading')"
          :aria-expanded="historyOpen"
          icon
          @click="historyOpen = !historyOpen"
        >
          <VIcon name="clock" />
        </VButton>
        <VButton
          ref="opener"
          v-tooltip.name="editLabel"
          variant="ghost"
          :size="size"
          :aria-label="editLabel"
          icon
          @click="edit('published')"
        >
          <VIcon :name="editGlyph" />
        </VButton>
      </template>
    </SectionHeader>
    <DescriptionVersions
      v-if="writable && !editing"
      :key="`${item.work_item_id}:${item.revision}`"
      v-model:open="historyOpen"
      :item="item"
      :reread="reread"
    />
    <form
      v-if="editing"
      ref="form"
      class="description-form"
      @submit.prevent="save"
    >
      <template v-if="newer">
        <p class="description-copy">{{ t('workItem.versions.newer') }}</p>
        <CollapsibleText
          v-if="item.description"
          :text="item.description"
          :lines="6"
        />
        <p v-else>{{ t('workItem.noDescription') }}</p>
        <VButton
          size="compact"
          @click="compared = revision"
          >{{ t('workItem.versions.compared') }}</VButton
        >
      </template>
      <MarkdownEditor
        ref="editor"
        v-model="draft"
        v-model:preview="previewing"
        :label="t('workItem.description')"
        :suggest="mentions.suggest"
        :rows="6"
        :maxlength="TEXT_LIMITS.description"
        :disabled="pending"
        :error="editorError"
        hide-label
        @chose="mentions.chose"
        @submit="save"
      >
        <template #actions>
          <VButton
            v-if="error"
            :disabled="pending"
            @click="emit('refresh')"
            >{{ t('workItem.refreshDraft') }}</VButton
          >
          <VButton
            :disabled="pending"
            @click="cancel"
            >{{ t('workItem.cancel') }}</VButton
          >
          <VButton
            type="submit"
            variant="primary"
            :disabled="pending || newer || long || uploading"
            >{{ t('workItem.saveDescription') }}</VButton
          >
        </template>
      </MarkdownEditor>
      <ConfirmStrip
        v-if="asking"
        tone="danger"
        :message="dropQuestion"
        :cancel-label="t('workItem.discard.keep')"
        :confirm-label="t('workItem.discard.confirm')"
        @cancel="asking = false"
        @confirm="drop"
      />
    </form>
    <CollapsibleText
      v-else-if="item.description"
      class="description-copy"
      :text="item.description"
      :lines="HELD_LINES"
      :place="itemTextKey(item.reference)"
    />
    <DataEmptyState
      v-else
      :title="t('workItem.noDescription')"
      inline
    />
    <div
      v-if="
        writable && !editing && recovered.text !== undefined && recovered.text !== item.description
      "
      class="description-form"
    >
      <p class="description-copy">
        {{ draftTitle }}
      </p>
      <CollapsibleText
        v-if="recovered.text"
        :text="recovered.text"
        :lines="5"
      />
      <p
        v-else
        class="description-copy"
      >
        {{ t('workItem.noDescription') }}
      </p>
      <VButton
        size="compact"
        @click="edit('draft')"
        >{{ t('workItem.versions.resume') }}</VButton
      >
      <VButton
        size="compact"
        variant="text"
        @click="dropDraft"
        >{{ t('workItem.versions.forget') }}</VButton
      >
    </div>
  </section>
</template>

<style scoped>
.description-section,
.description-form {
  display: grid;
  gap: var(--space-heading-content);
}

.description-copy {
  --rich-table-reach: var(--drawer-table-reach, 0px);

  margin: 0;
  font: var(--font-reading);
  overflow-wrap: anywhere;
}
</style>
