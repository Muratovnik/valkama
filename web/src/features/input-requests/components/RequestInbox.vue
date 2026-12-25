<script setup lang="ts">
/**
 * What waits for the owner, under one row of tabs: what to answer, the questions and the
 * sessions stopped in their client; what to accept, the results in review; what to start, the
 * goals that wait for the owner's word, a tab only while there are any; what to sort out, the
 * findings due for triage; what is new, for which nobody waits; and what the owner has decided,
 * to be found again (`RequestDecided`). Each tab of what waits or is new says how many it holds, with a plus where a source or a page was not read, and a question mark where nothing was.
 *
 * It draws what `useInbox` holds and knows nothing of the frame around it. The questions stand as
 * a list and the one on show beside it (`RequestList`); where the section is too narrow for both,
 * they stand in turn, and the head follows: over the list the tabs, over a question the way back
 * and, on a line of its own, the way through the questions. The head also holds the one command
 * to read again, which reads what the tab on show holds.
 *
 * Everything that changes how the questions are shown stands in one menu at the end of the head
 * (`useInboxMenu`). A narrowing chosen there or by
 * the place the section was opened from is said on a chip over the list, which removes it; without
 * one no row stands between the head and what waits.
 *
 * The questions of the first two tabs are one list, which stays in the page while another tab is
 * up, so typed words, choices and writes in progress survive a visit. The sessions and what is
 * new come through the slots `sessions` and `news`, since opening a session is another feature.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize } from '@vueuse/core'

import RequestDecided from '@/features/input-requests/components/RequestDecided.vue'
import RequestLostDrafts from '@/features/input-requests/components/RequestLostDrafts.vue'
import RequestNavigator from '@/features/input-requests/components/RequestNavigator.vue'
import RequestStartHolds from '@/features/input-requests/components/RequestStartHolds.vue'
import RequestTriageDue from '@/features/input-requests/components/RequestTriageDue.vue'
import type { Inbox, ShownList } from '@/features/input-requests/composables/useInbox.ts'
import { useInboxMenu } from '@/features/input-requests/composables/useInboxMenu.ts'
import type { InboxTab, TabCount, WaitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import { questionScopeWords } from '@/features/input-requests/utils/questionScopeWords.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import ScopeChip from '@/shared/ui/ScopeChip.vue'
import SourceCoverageNotes from '@/shared/ui/SourceCoverageNotes.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'
import TabStrip from '@/shared/ui/TabStrip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{
  inbox: Inbox
  /** How much is new, which the host reads; null while it has not, or cannot. */
  news: TabCount | null
  /** What is new cannot be read for this scope, so there is nothing to read again. */
  newsOutside?: boolean
}>()
const emit = defineEmits<{
  'open': [route: PlatformRoute]
  'refresh-news': []
  'select': [target: PlanningTarget]
}>()
const { t } = useI18n()
const sayUndoable = useUndoNotice()
const RequestList = requestListView.component
const inbox = props.inbox
const root = ref<HTMLElement | null>(null)
/** The list's column and a question's line that still reads, side by side, and the insets. */
const ROOM_FOR_BOTH = 752
const { width } = useElementSize(root, undefined, { box: 'border-box' })
/**
 * On the screen, with its width read: nothing is put on show before that, or a narrow section
 * would now and then open on a question and not on its list.
 */
const standing = ref(false)
function stand() {
  if (inbox.active && root.value) width.value = root.value.offsetWidth
  standing.value = inbox.active
}
onMounted(stand)
watch(() => inbox.active, stand, { flush: 'post' })
/** Not measured yet, there is room for both. */
const narrow = computed(() => width.value > 0 && width.value < ROOM_FOR_BOTH)
/** The question stands in the list's place, so its head holds the way back instead of the tabs. */
const inItsTurn = computed(
  () => narrow.value && inbox.inList && (inbox.chosen !== undefined || inbox.seeking !== null),
)
const way = computed(() => {
  const found = inbox.inList && inbox.chosen && (!narrow.value || inItsTurn.value)
  return found && inbox.list?.way && inbox.list.way.total > 1 ? inbox.list.way : null
})
const toList = () => inbox.show(null)
const toAnswer = () => inbox.list?.toAnswer?.()
const go = (place: number) => inbox.list?.go?.(place)
const shown = computed(() => inbox.shown)
const due = computed(() => shown.value.result?.triage_due ?? [])

const tabs = useTabIds()
const tab = computed({
  get: () => inbox.tab,
  set: (next: string) => inbox.choose(next as InboxTab, narrow.value),
})
/** The panel of the questions is the tab's on show, and answers what to answer while neither is. */
const listTab = computed<WaitingTab>({
  get: () => (inbox.tab === 'accept' ? 'accept' : 'answer'),
  set: (next) => inbox.choose(next, narrow.value),
})
/** What the number of a tab counts, where the tab's own words do not say it. */
const COUNTED: Partial<Record<InboxTab, string>> = {
  findings: 'requests.hub.findingsCount',
  start: 'requests.hub.start.count',
}
/**
 * A tab with its number, once there is one: `?` says that it could not be read, and
 * its hint what the number counts where its words do not.
 */
function choice(value: InboxTab, count: TabCount | null) {
  const label = t(`requests.hub.tab.${value}`)
  if (!count) return { value, label }
  if (count.value === null) return { value, label: `${label} ?` }
  const n = `${count.value}${count.incomplete ? '+' : ''}`
  const counted = COUNTED[value]
  return { value, label: `${label} ${n}`, ...(counted ? { title: t(counted, { n }) } : {}) }
}
const sections = computed(() => {
  const { failed, partial, result } = shown.value
  const of = (value: number, incomplete: boolean): TabCount | null => {
    if (failed) return { value: null, incomplete }
    return result ? { value, incomplete } : null
  }
  const cut = partial || Boolean(result?.has_more)
  const findings = due.value.reduce((sum, line) => sum + line.count, 0)
  return [
    choice('answer', of(inbox.counts.answer, cut || inbox.sessionsUnread)),
    choice('accept', of(inbox.counts.accept, cut)),
    ...(inbox.startStands || inbox.tab === 'start'
      ? [choice('start', of(inbox.starts.rows.length, partial))]
      : []),
    choice('findings', of(findings, partial)),
    choice('news', props.news),
    choice('decided', null),
  ]
})

const menu = useInboxMenu(inbox, narrowTo)
const spaces = useSpaceNames()
const words = computed(() => questionScopeWords(inbox.scope, spaces.value, t))
/** The kind the list is narrowed to, as its menu names it. */
const kind = computed(() => {
  return inbox.tab !== 'answer' || inbox.kindTab === 'all'
    ? ''
    : (inbox.list?.kindOptions?.find(({ value }) => value === inbox.kindTab)?.label ?? '')
})
/** The chip, the entry or the button pressed is gone with what it ended: focus goes to the tab. */
async function keepFocus() {
  await nextTick()
  if (focusOnNothing())
    moveFocus(root.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))
}
function narrowTo(scope: QuestionScope | null) {
  inbox.narrow(scope)
  void keepFocus()
}
function dropDraft(key: string) {
  sayUndoable(t('requests.hub.draftDropped'), inbox.drop(key))
  void keepFocus()
}
function everyKind() {
  inbox.kindTab = 'all'
  void keepFocus()
}

const refreshButton = ref<InstanceType<typeof VButton> | null>(null)
const REFRESHES: Partial<Record<InboxTab, string>> = {
  decided: 'requests.hub.decided.refresh',
  news: 'requests.hub.refreshNews',
}
const refreshHint = computed(() => t(REFRESHES[inbox.tab] ?? 'requests.hub.refreshLists'))
const refreshable = computed(() => inbox.tab !== 'news' || !props.newsOutside)
function focusRefresh() {
  moveFocus(refreshButton.value?.$el as HTMLElement | undefined)
}
/** Questions and findings share a read; what is new is the host's. */
function refresh() {
  if (inbox.tab === 'news') {
    emit('refresh-news')
    return
  }
  if (inbox.tab === 'decided') {
    inbox.decided.refresh()
    return
  }
  if (inbox.inList) inbox.list?.expectRefresh?.()
  inbox.refresh()
}

/** The findings and the starts come with the questions' read, so they wait for its first one. */
const { shown: listWait, held: listHeld } = useLoadingPresence(
  () => shown.value.loading && !shown.value.result,
)
const noFindings = computed(() =>
  t(shown.value.partial ? 'requests.hub.noFindingsChecked' : 'requests.hub.noFindings'),
)
</script>

<template>
  <div
    ref="root"
    class="inbox"
  >
    <div class="inbox-bar">
      <VButton
        v-if="inItsTurn"
        class="inbox-back"
        variant="text"
        flush
        reach
        @click="toList"
      >
        <VIcon name="arrow-left" />
        {{ t('requests.hub.toList') }}
      </VButton>
      <TabStrip
        v-show="!inItsTurn"
        v-model="tab"
        class="inbox-tabs"
        :label="t('requests.hub.sections')"
        :sections="sections"
        :tabs="tabs"
      />
      <RequestNavigator
        v-if="way"
        :at="way.at"
        :left="way.left"
        :short="narrow"
        :total="way.total"
        @answer="toAnswer"
        @go="go"
      />
      <div class="inbox-commands reach-compact-row">
        <VButton
          v-if="refreshable"
          ref="refreshButton"
          v-tooltip.detail="refreshHint"
          variant="ghost"
          :aria-label="t('requests.refresh')"
          icon
          @click="refresh"
        >
          <VIcon name="refresh" />
        </VButton>
        <VMenu
          v-if="menu.length"
          size="compact"
          :label="t('requests.record.menu')"
          :entries="menu"
        />
      </div>
    </div>
    <div
      v-if="words.chip || kind"
      class="inbox-narrowed"
    >
      <ScopeChip
        v-if="words.chip"
        data-part="scope"
        :label="words.chip"
        :exit-label="words.exit"
        @exit="narrowTo(null)"
      />
      <span
        v-if="words.subtitle"
        class="inbox-note"
        >{{ words.subtitle }}</span
      >
      <ScopeChip
        v-if="kind"
        data-part="kind"
        :label="kind"
        :exit-label="t('requests.hub.everyKind')"
        @exit="everyKind"
      />
    </div>
    <RequestLostDrafts
      v-if="inbox.lost.length && inbox.inList && !inItsTurn"
      class="inbox-lost"
      :drafts="inbox.lost"
      @drop="dropDraft"
    />
    <TabPanel
      v-show="inbox.inList"
      class="inbox-questions"
      :value="listTab"
      :tabs="tabs"
    >
      <RequestList
        :ref="(list) => (inbox.list = list as ShownList | null)"
        v-model:waiting-tab="listTab"
        v-model:kind-tab="inbox.kindTab"
        v-model:answered-open="inbox.answeredOpen"
        :active="standing && inbox.inList"
        :chosen="inbox.chosen"
        :named="inbox.named"
        :narrow="narrow"
        :seeking="inbox.seeking"
        :entries="inbox.inPlace"
        :answered="inbox.answered"
        :answered-read="inbox.answeredRead"
        :answer-reads="shown.answerReads"
        :waiting="inbox.waiting"
        :sessions="shown.sessions.length"
        :result="shown.result"
        :loading="shown.loading"
        :failed="shown.failed"
        :partial="shown.partial"
        :drafts="inbox.drafts"
        recommend-all
        @choose="inbox.show"
        @empty="focusRefresh"
        @refresh="inbox.refresh"
        @updated="inbox.changed"
        @dismiss="inbox.remove"
        @draft="(key, value) => (inbox.drafts[key] = value)"
        @select="emit('select', $event)"
      >
        <template #sessions>
          <template v-if="listTab === 'answer'">
            <p
              v-if="inbox.sessionsUnread"
              class="inbox-note"
              role="status"
            >
              {{ t('requests.hub.sessionsUnread') }}
            </p>
            <slot
              v-if="shown.sessions.length"
              name="sessions"
              :sessions="shown.sessions"
            />
          </template>
        </template>
      </RequestList>
    </TabPanel>
    <TabPanel
      v-if="tab === 'start'"
      class="inbox-panel"
      value="start"
      :tabs="tabs"
    >
      <WaitBlock
        v-if="listHeld"
        form="rows"
        :shown="listWait"
        announced
      />
      <div
        v-else-if="shown.failed || shown.partial"
        role="status"
      >
        <span v-if="shown.failed">{{ t('requests.hub.start.failed') }}</span>
        <SourceCoverageNotes :coverage="shown.result?.coverage ?? []" />
      </div>
      <RequestStartHolds
        :starts="inbox.starts"
        @select="emit('select', $event)"
      />
      <DataEmptyState
        v-if="!inbox.starts.rows.length && !inbox.starts.result && shown.result && !shown.failed"
        :title="t('requests.hub.start.none')"
        compact
      />
    </TabPanel>
    <TabPanel
      v-show="tab === 'findings'"
      class="inbox-panel"
      value="findings"
      :tabs="tabs"
    >
      <WaitBlock
        v-if="listHeld"
        form="rows"
        :shown="listWait"
        announced
      />
      <template v-else>
        <ResultNotice
          v-if="shown.failed"
          class="inbox-note"
          @retry="inbox.refresh"
          >{{ t('requests.hub.findingsFailed') }}</ResultNotice
        >
        <SourceCoverageNotes
          v-if="tab === 'findings'"
          :coverage="shown.result?.coverage ?? []"
        />
      </template>
      <p
        v-if="words.narrowed && due.length"
        class="inbox-note"
      >
        {{ t('requests.hub.findingsWhole') }}
      </p>
      <RequestTriageDue
        v-if="!listHeld && due.length"
        :lines="due"
        @open="emit('open', $event)"
      />
      <DataEmptyState
        v-else-if="!listHeld && shown.result && !shown.failed"
        :title="noFindings"
        compact
      />
    </TabPanel>
    <TabPanel
      v-show="tab === 'news'"
      class="inbox-panel"
      value="news"
      :tabs="tabs"
    >
      <slot name="news" />
    </TabPanel>
    <TabPanel
      v-if="tab === 'decided'"
      class="inbox-panel"
      value="decided"
      :tabs="tabs"
    >
      <RequestDecided
        v-model:words="inbox.decided.words"
        :answers="inbox.decided"
        @select="emit('select', $event)"
      />
    </TabPanel>
  </div>
</template>

<style scoped>
/* The list and the question stand together in the middle of a wide panel, under a head as wide as
   the two (`--space-inbox-side` is the room left at each side of them). The room is padding of what
   scrolls, not a margin, so each scrolls under the pointer up to the panel's edge. */
.inbox {
  --size-inbox-list: 20rem;
  --space-inbox-gap: var(--size-column-gutter);
  --space-inbox-side: max(
    0px,
    calc(
      (100cqi - var(--size-inbox-list) - var(--space-inbox-gap) - var(--size-reading-column)) / 2 -
        var(--space-dialog-inset)
    )
  );

  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  block-size: 100%;
}

/* The tabs give way and scroll inside themselves; the commands keep their place at the end. A
   question in the list's place has one line over it, the way back, its place and the steps: a
   second line there left a phone little more than half its height for the question. */
.inbox-bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  min-width: 0;
  margin-inline: var(--space-inbox-side);
  reading-flow: flex-visual;
}

.inbox-tabs {
  flex: 1 1 0;
  min-width: 0;
}

.inbox-back {
  margin-inline-end: auto;
}

.inbox-commands {
  display: flex;
  align-items: center;
}

.inbox-questions {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr);
  min-block-size: 0;
}

.inbox-panel {
  position: relative;
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
  min-block-size: 0;
  padding: var(--space-2) calc(var(--space-2) + var(--space-inbox-side));
  margin-inline: calc(-1 * var(--space-2));
  overflow: hidden auto;
}

.inbox-narrowed {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
  margin-inline: var(--space-inbox-side);
}

.inbox-lost {
  margin-inline: var(--space-inbox-side);
}

.inbox-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
