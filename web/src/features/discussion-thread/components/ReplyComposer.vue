<script setup lang="ts">
/**
 * The field a reply is written in, under the replies of its thread.
 *
 * The host owns the text and the write, so a draft outlives this form while another
 * thread's form is open. Cancel asks before it drops words, as a code review's reply does,
 * and Escape is Cancel: it closes an empty field, and with words in it asks the same
 * question here. The key stops at this form either way. It used to go on to the card while
 * the field held words, and the card answered it with its own question about closing the
 * whole card, which was not what the key was pressed for.
 *
 * Sending disables the form while it waits, and the browser drops focus from a control disabled
 * under it. The editor restores focus to the field on refusal.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAskedCancel } from '@/features/discussion-thread/composables/useAskedCancel.ts'

import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import { provideEditorUploads } from '@/shared/ui/editorUploads.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import type { EditorSuggestion } from '@/shared/ui/MarkdownEditor.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    error: FailureWords
    pending: boolean
    changed?: boolean
    recovery?: string
    suggest?: InstanceType<typeof MarkdownEditor>['$props']['suggest']
  }>(),
  { changed: false, recovery: '', suggest: undefined },
)
const emit = defineEmits<{
  cancel: []
  chose: [row: EditorSuggestion]
  edit: []
  refresh: []
  submit: []
}>()
const text = defineModel<string>('text', { required: true })
const { t } = useI18n()
const uploading = provideEditorUploads()

const form = ref<HTMLFormElement | null>(null)
const editor = ref<InstanceType<typeof MarkdownEditor> | null>(null)
const previewing = ref(false)
const empty = computed(() => !text.value.trim())
const frozen = computed(() => props.pending || Boolean(props.recovery))
const canSend = computed(
  () =>
    !props.pending &&
    !empty.value &&
    !overLimit(text.value, TEXT_LIMITS.comment) &&
    !uploading.value &&
    !props.changed,
)
const { asking, cancel } = useAskedCancel(
  form,
  () => empty.value && !uploading.value,
  () => emit('cancel'),
)
onMounted(() => editor.value?.focusAtTop())

function send() {
  if (canSend.value) emit('submit')
}
defineExpose({ uploading, takeFocus: () => editor.value?.focusAtTop() })
</script>

<template>
  <form
    ref="form"
    class="reply-composer"
    @submit.prevent="send"
  >
    <MarkdownEditor
      ref="editor"
      v-model="text"
      v-model:preview="previewing"
      :label="t('threads.replyField')"
      :placeholder="t('threads.replyField')"
      :suggest="suggest"
      :rows="5"
      :maxlength="TEXT_LIMITS.comment"
      :disabled="frozen"
      :error="error"
      hide-label
      @chose="emit('chose', $event)"
      @submit="send"
    >
      <template #actions>
        <VButton
          v-if="error && !recovery"
          :disabled="pending"
          @click="emit('refresh')"
          >{{ t('workItem.refreshDraft') }}</VButton
        >
        <VButton
          :disabled="pending"
          @click="cancel"
          >{{ t('threads.cancel') }}</VButton
        >
        <VButton
          type="submit"
          variant="primary"
          :disabled="!canSend"
          >{{ recovery || t('threads.send') }}</VButton
        >
        <VButton
          v-if="recovery"
          :disabled="pending"
          @click="emit('edit')"
          >{{ t('workItem.intent.edit') }}</VButton
        >
      </template>
    </MarkdownEditor>
    <ConfirmStrip
      v-if="asking"
      tone="danger"
      :message="t('threads.dropReply')"
      :cancel-label="t('threads.keepReply')"
      :confirm-label="t('threads.confirmDrop')"
      @cancel="asking = false"
      @confirm="emit('cancel')"
    />
  </form>
</template>

<style scoped>
.reply-composer {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}
</style>
