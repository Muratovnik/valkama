<script setup lang="ts">
/**
 * The replies under a comment or question and the field for the next one.
 *
 * A thread of four or more shows its last two until asked, and the button asks in place;
 * what it opens takes focus, so the reader lands on the first reply they had not seen.
 *
 * A reply can be answered as the root can, and the answer joins the same thread: threads are
 * one level deep, so whichever entry was pressed, the field is the one under the last reply
 * and the parent is the thread's root.
 */
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorCommentMove from '@/widgets/work-item-inspector/components/InspectorCommentMove.vue'
import InspectorEntrySteps from '@/widgets/work-item-inspector/components/InspectorEntrySteps.vue'
import InspectorStepsAction from '@/widgets/work-item-inspector/components/InspectorStepsAction.vue'
import { waitsForReply } from '@/widgets/work-item-inspector/utils/threadRows.ts'
import type { ThreadComment } from '@/widgets/work-item-inspector/utils/threadRows.ts'
import {
  injectThreadForms,
  writtenAnchor,
} from '@/widgets/work-item-inspector/utils/useThreadForms.ts'

import ReplyComposer from '@/features/discussion-thread/components/ReplyComposer.vue'
import type { ThreadParent } from '@/features/discussion-thread/composables/useThreadWrites.ts'

import NoticeDelivery from '@/entities/work-item/components/NoticeDelivery.vue'
import { unconfirmedRecipients } from '@/entities/work-item/utils/noticeRecipients.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { actorName, actorSession } from '@/shared/lib/actor.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { itemTextKey, placeFor } from '@/shared/lib/sentPlace.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import EntryAction from '@/shared/ui/EntryAction.vue'
import EntryHead from '@/shared/ui/EntryHead.vue'
import type MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import MetaLine from '@/shared/ui/MetaLine.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    parent: ThreadParent | null
    replies: readonly ThreadComment[]
    threadKey: string
    /** A write on the card is under way, so nothing can be asked of it yet. */
    busy?: boolean
    /** The card's task, whose holder a reply is meant for; a detached thread names none. */
    item?: WorkItem
    suggest?: InstanceType<typeof MarkdownEditor>['$props']['suggest']
    /** This card can be written on. A thread with no `parent` still takes no reply. */
    writable?: boolean
    when: (value: string | null) => string
  }>(),
  { busy: false, item: undefined, suggest: undefined, writable: false },
)
const emit = defineEmits<{ refresh: [] }>()
const { t } = useI18n()
const forms = injectThreadForms()
const {
  cancel,
  chose,
  editReply,
  errorAt,
  isOpen,
  pending,
  replies: drafts,
  replyIntent,
  replyTo,
  sendReply,
  setReply,
  show,
} = forms

const SHOWN_WHEN_HELD = 2
const HELD_FROM = 4
const listId = useId()
const list = ref<HTMLElement | null>(null)
const showingAll = ref(false)
const held = computed(() => props.replies.length >= HELD_FROM)
const shown = computed(() =>
  held.value && !showingAll.value ? props.replies.slice(-SHOWN_WHEN_HELD) : props.replies,
)
const toggleLabel = computed(() =>
  showingAll.value
    ? t('threads.hideEarlier')
    : t('threads.showMore', props.replies.length - SHOWN_WHEN_HELD),
)
const writing = computed(() => isOpen(props.threadKey, 'reply'))
const addressed = computed(() => props.replies.find((reply) => reply.id === replyTo.value))
const canReply = computed(() => props.writable && props.parent !== null)
const replyError = computed(
  () => replyIntent.message(props.threadKey) || errorAt(props.threadKey, 'reply'),
)
const recovery = computed(() => replyIntent.label(props.threadKey))
const changed = computed(() => replyIntent.status(props.threadKey) === 'changed')
const text = computed({
  get: () => drafts.value[props.threadKey] ?? '',
  set: (value) => setReply(props.threadKey, value),
})

const placeOf = (reply: ThreadComment) => props.item && itemTextKey(props.item.reference, reply.id)
/** A link to a passage of a reply held back brings the replies out. */
watch(
  () =>
    props.replies.some((reply) => {
      const place = placeOf(reply)
      return place !== undefined && placeFor(place) !== null
    }),
  (sent) => {
    if (sent) showingAll.value = true
  },
  { immediate: true },
)

async function toggleAll() {
  showingAll.value = !showingAll.value
  if (!showingAll.value) return
  await nextTick()
  moveFocus(list.value?.querySelector<HTMLElement>('li'))
}
function authorOf(reply: ThreadComment) {
  return reply.by_person === true
    ? t('threads.you')
    : actorName(reply.author) || t('workItem.unknownAuthor')
}
function sessionOf(reply: ThreadComment) {
  return reply.by_person === true ? '' : actorSession(reply.author)
}
function waitingOf(reply: ThreadComment) {
  return waitsForReply(reply) ? t('threads.awaitsReply') : ''
}
function send() {
  if (!props.parent) return
  const target = replyTo.value === null ? props.parent : { reply_to: replyTo.value }
  sendReply(props.threadKey, target)
}
const replyIdentity = (reply: ThreadComment) => (reply.by_person ? null : reply.author_session)
function unconfirmedOf(reply: ThreadComment) {
  if (!props.item) return []
  const later = props.replies.slice(props.replies.indexOf(reply) + 1)
  return unconfirmedRecipients(props.item, reply, later)
}
</script>

<template>
  <div
    v-if="replies.length || writing"
    class="thread-replies"
  >
    <VButton
      v-if="held"
      class="replies-toggle"
      variant="text"
      size="inline"
      :aria-expanded="showingAll"
      :aria-controls="listId"
      flush
      @click="toggleAll"
      >{{ toggleLabel }}</VButton
    >
    <ol
      v-if="replies.length"
      :id="listId"
      ref="list"
      class="replies"
      :aria-label="t('threads.replies')"
    >
      <li
        v-for="reply in shown"
        :id="writtenAnchor(reply.id)"
        :key="reply.id"
        class="reply focus-landing"
        tabindex="-1"
      >
        <EntryHead>
          <MetaLine
            class="reply-meta"
            :when="when(reply.at)"
            :session="sessionOf(reply)"
            :identity="replyIdentity(reply)"
            :who="authorOf(reply)"
            :after="waitingOf(reply)"
          />
          <template
            v-if="canReply"
            #actions
          >
            <InspectorStepsAction
              :busy="busy"
              :entry="reply"
              :thread-key="threadKey"
            />
            <EntryAction
              icon="reply"
              :disabled="busy"
              :label="t('threads.reply')"
              @click="show(threadKey, 'reply', $event, reply.id)"
            />
          </template>
        </EntryHead>
        <CollapsibleText
          class="reply-text"
          :text="reply.body"
          :lines="6"
          :place="placeOf(reply)"
          lead
        />
        <InspectorCommentMove
          v-for="move in reply.moves"
          :key="move.eventId"
          :move="move"
        />
        <NoticeDelivery
          :receipts="reply.delivery"
          :unconfirmed="unconfirmedOf(reply)"
        />
        <InspectorEntrySteps
          :busy="busy"
          :entry="reply"
          :thread-key="threadKey"
        />
      </li>
    </ol>
    <p v-if="writing && addressed">
      {{ t('threads.replyingTo', { author: authorOf(addressed) }) }}
    </p>
    <ReplyComposer
      v-if="writing"
      :ref="forms.composer"
      v-model:text="text"
      :changed="changed"
      :recovery="recovery"
      :error="replyError"
      :pending="pending"
      :suggest="suggest"
      @cancel="cancel"
      @edit="editReply(threadKey)"
      @chose="chose(threadKey, $event)"
      @refresh="emit('refresh')"
      @submit="send"
    />
  </div>
</template>

<style scoped>
.thread-replies {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.replies-toggle {
  justify-self: start;
}

.replies {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding: 0 0 0 var(--space-set-in);
  margin: 0;
  border-inline-start: 1px solid var(--color-rule-strong);
  list-style: none;
}

/* A reply takes focus from the press that showed it or the write that made it, and
   rings only when a key was the last input. Its words run to both edges of the reply, so the
   ring stands clear of them (`focus-landing`); at two pixels it lay on the letters. The inset
   before the replies' line is wider than the ring at every width, so the two never cross. */
.reply {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  scroll-margin-top: var(--space-4);
}

.reply-text {
  font: var(--font-reading);
}

@container drawer (width < 520px) {
  .replies {
    padding-inline-start: var(--space-2);
  }
}
</style>
