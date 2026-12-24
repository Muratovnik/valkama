<script setup lang="ts">
/**
 * One thread under a comment or a report: the root as a sheet, what can be done to it, and
 * its replies.
 *
 * The article is named by its meta line. Its header offers Reply and the actions for lists and reports.
 * A write one of them sends disables them all while it waits, which drops focus to the page;
 * the one pressed takes it back once the wait is over (`useFocusThroughWait`), refused or not.
 *
 * A list the agent put under the root stands under the root's words (`list`), in this sheet.
 */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorCommentMove from '@/widgets/work-item-inspector/components/InspectorCommentMove.vue'
import InspectorEntrySteps from '@/widgets/work-item-inspector/components/InspectorEntrySteps.vue'
import InspectorStepsAction from '@/widgets/work-item-inspector/components/InspectorStepsAction.vue'
import InspectorThreadFlags from '@/widgets/work-item-inspector/components/InspectorThreadFlags.vue'
import InspectorThreadReplies from '@/widgets/work-item-inspector/components/InspectorThreadReplies.vue'
import { anchorState } from '@/widgets/work-item-inspector/utils/checklistAnchor.ts'
import { waitsForReply } from '@/widgets/work-item-inspector/utils/threadRows.ts'
import type { ThreadRow } from '@/widgets/work-item-inspector/utils/threadRows.ts'
import {
  entryAnchor,
  injectThreadForms,
  replyAnchor,
} from '@/widgets/work-item-inspector/utils/useThreadForms.ts'

import NoticeDelivery from '@/entities/work-item/components/NoticeDelivery.vue'
import WorkReport from '@/entities/work-item/components/WorkReport.vue'
import { unconfirmedRecipients } from '@/entities/work-item/utils/noticeRecipients.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { actorName, actorSession } from '@/shared/lib/actor.ts'
import { itemTextKey } from '@/shared/lib/sentPlace.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import EntryAction from '@/shared/ui/EntryAction.vue'
import EntryHead from '@/shared/ui/EntryHead.vue'
import type MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import MetaLine from '@/shared/ui/MetaLine.vue'
import RichText from '@/shared/ui/RichText.vue'

const props = withDefaults(
  defineProps<{
    fresh: boolean
    item: WorkItem
    pending: boolean
    row: Extract<ThreadRow, { kind: 'comment' }>
    writable: boolean
    suggest?: InstanceType<typeof MarkdownEditor>['$props']['suggest']
    when: (value: string | null) => string
  }>(),
  { suggest: undefined },
)
const emit = defineEmits<{ refresh: []; select: [commentId: number] }>()
const { t } = useI18n()
const { hasDraft, isOpen, busy: writing, show } = injectThreadForms()

const metaId = useId()
const head = ref<InstanceType<typeof EntryHead> | null>(null)
const root = computed(() => props.row.comment)
const key = computed(() => props.row.key)
const busy = computed(() => props.pending || writing.value)
useFocusThroughWait(
  () => head.value?.$el as HTMLElement | undefined,
  () => busy.value,
)
const formOpen = computed(() => isOpen(key.value))
const entryId = computed(() => entryAnchor(root.value.id))
const replyId = computed(() => replyAnchor(key.value))
const place = computed(() => itemTextKey(props.item.reference, root.value.id))
const parent = computed(() => ({ reply_to: root.value.id }))

const isOutcome = computed(() => root.value.id === props.item.summary_comment_id)
const reportLabel = computed(() =>
  t(isOutcome.value ? 'workItem.currentOutcome' : 'workItem.workReport'),
)
const quoteLabel = computed(() => {
  const standing = anchorState(
    props.item,
    root.value.checklist_item_id ?? '',
    root.value.checklist_item_text,
  )
  return t(`checklistComment.${standing}`)
})
const authorName = computed(() =>
  root.value.by_person === true
    ? t('threads.you')
    : actorName(root.value.author) || t('workItem.unknownAuthor'),
)
const authorSession = computed(() =>
  root.value.by_person === true ? '' : actorSession(root.value.author),
)
const waiting = computed(() => (waitsForReply(root.value) ? t('threads.awaitsReply') : ''))

/** What a reader of the thread should know about it, each said in words. */
const flags = computed(() => [
  ...(props.fresh ? [t('threads.newReply')] : []),
  ...(hasDraft(key.value) && !formOpen.value ? [t('threads.draft')] : []),
])
const unconfirmed = computed(() => unconfirmedRecipients(props.item, root.value, props.row.replies))
function pressReply(press: Event) {
  show(key.value, 'reply', press)
}
const authorIdentity = computed(() => (root.value.by_person ? null : root.value.author_session))
</script>

<template>
  <article
    :id="entryId"
    tabindex="-1"
    class="thread-entry"
    :data-thread="key"
    :aria-labelledby="metaId"
  >
    <EntryHead ref="head">
      <MetaLine
        :id="metaId"
        class="thread-meta"
        :when="when(root.at)"
        :session="authorSession"
        :identity="authorIdentity"
        :who="authorName"
        :after="waiting"
      />
      <template
        v-if="writable"
        #actions
      >
        <EntryAction
          v-if="root.kind === 'report' && root.report && !isOutcome"
          icon="outcome"
          :disabled="busy"
          :label="t('workItem.makeOutcome')"
          @click="emit('select', root.id)"
        />
        <InspectorStepsAction
          :busy="busy"
          :entry="root"
          :thread-key="key"
        />
        <EntryAction
          :id="replyId"
          icon="reply"
          :disabled="busy"
          :label="t('threads.reply')"
          @click="pressReply"
        />
      </template>
    </EntryHead>
    <template v-if="root.kind === 'report' && root.report">
      <strong class="thread-label">{{ reportLabel }}</strong>
      <CollapsibleText
        class="thread-text"
        :reset-key="root.id"
        :lines="10"
        :place="place"
      >
        <WorkReport :report="root.report" />
      </CollapsibleText>
    </template>
    <blockquote
      v-if="root.kind === 'comment' && root.checklist_item_id"
      class="thread-quote"
    >
      <strong>{{ quoteLabel }}</strong>
      <RichText
        class="thread-quote-text"
        :source="root.checklist_item_text ?? ''"
      />
    </blockquote>
    <CollapsibleText
      v-if="root.kind === 'comment'"
      class="thread-text"
      :text="root.body"
      :place="place"
      lead
    />
    <InspectorCommentMove
      v-for="move in root.moves"
      :key="move.eventId"
      :move="move"
    />
    <NoticeDelivery
      :receipts="root.delivery"
      :unconfirmed="unconfirmed"
    />
    <slot name="list" />
    <InspectorThreadFlags :flags="flags" />
    <InspectorEntrySteps
      :busy="busy"
      :entry="root"
      :thread-key="key"
    />
    <InspectorThreadReplies
      :busy="busy"
      :item="item"
      :parent="parent"
      :replies="row.replies"
      :suggest="suggest"
      :thread-key="key"
      :when="when"
      :writable="writable"
      @refresh="emit('refresh')"
    />
  </article>
</template>

<style scoped>
/* A sheet on the drawer's ground: the card is visible, so its padding reads
   as the card's inset rather than as text shifted off the column. */
.thread-entry {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface-sheet);
  border-radius: var(--radius-card);
  scroll-margin-top: var(--space-4);

  &:focus-visible {
    outline-offset: var(--space-half);
  }

  /* A forced palette clears the sheet, and with it where one thread ends. */
  @media (forced-colors: active) {
    &:not(:focus-visible) {
      outline: 1px solid;
      outline-offset: -1px;
    }
  }
}

.thread-label {
  font: var(--font-label);
}

.thread-text {
  font: var(--font-reading);
}

.thread-quote {
  display: grid;
  gap: var(--space-2);
  padding-inline-start: var(--space-set-in);
  margin: 0;
  border-inline-start: 1px solid var(--color-rule-strong);
  color: var(--color-text-muted);
  font: var(--font-line);
}

.thread-quote-text {
  font: var(--font-reading);
}
</style>
