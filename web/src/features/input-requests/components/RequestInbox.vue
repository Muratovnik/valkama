<script setup lang="ts">
/**
 * What waits for the owner, under one row of tabs: what to answer, the questions and the
 * sessions stopped in their client; what to accept, the results in review; what to sort out, the
 * findings due for triage; and what is new, for which nobody waits. Each tab says how many it
 * holds, with a plus where a source or a page was not read, and a question mark where nothing was.
 *
 * It draws what `useInbox` holds and knows nothing of the frame around it, so it stands in the
 * dialog today and can stand in a tab of the page. The frame draws `inbox.refresh` and the way
 * through the questions (`inbox.steps`) in its head, and says the scope's words there.
 *
 * Everything that changes how the questions are shown stands in one menu at the end of the tabs
 * (`useInboxMenu`), so the first question stands right under them. A narrowing chosen there or by
 * the place the window was opened from is said on a chip over the list, which removes it; without
 * one no row stands between the tabs and what waits.
 *
 * The questions of the first two tabs are one list, which stays in the page while another tab is
 * up, so typed words, choices and writes in progress survive a visit. The sessions and what is
 * new come through the slots `sessions` and `news`, since opening a session is another feature.
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestTriageDue from '@/features/input-requests/components/RequestTriageDue.vue'
import type { Inbox, ShownList } from '@/features/input-requests/composables/useInbox.ts'
import { useInboxMenu } from '@/features/input-requests/composables/useInboxMenu.ts'
import type { InboxTab, WaitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import { questionScopeWords } from '@/features/input-requests/utils/questionScopeWords.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useSpaceNames } from '@/shared/lib/spaceNames.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ScopeChip from '@/shared/ui/ScopeChip.vue'
import SourceCoverageNotes from '@/shared/ui/SourceCoverageNotes.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'
import TabStrip from '@/shared/ui/TabStrip.vue'
import VMenu from '@/shared/ui/VMenu.vue'

/** How many a tab holds, and whether that is all of it; null while nothing has been read. */
export interface TabCount {
  incomplete: boolean
  value: number | null
}

const props = defineProps<{
  inbox: Inbox
  /** How much is new, which the host reads; null while it has not, or cannot. */
  news: TabCount | null
  scope: QuestionScope | null
}>()
const emit = defineEmits<{
  empty: []
  narrow: [scope: QuestionScope | null]
  open: [route: PlatformRoute]
  select: [target: PlanningTarget]
}>()
const { t } = useI18n()
const RequestList = requestListView.component
const inbox = props.inbox
const root = ref<HTMLElement | null>(null)
const shown = computed(() => inbox.shown)
const due = computed(() => shown.value.result?.triage_due ?? [])

const tabs = useTabIds()
const tab = computed({
  get: () => inbox.tab,
  set: (next: string) => inbox.choose(next as InboxTab),
})
/** The panel of the questions is the tab's on show, and answers what to answer while neither is. */
const listTab = computed<WaitingTab>({
  get: () => (inbox.tab === 'accept' ? 'accept' : 'answer'),
  set: (next) => inbox.choose(next),
})
/** A tab with its number, once there is one: `?` says that it could not be read. */
function choice(value: InboxTab, count: TabCount | null) {
  const label = t(`requests.hub.tab.${value}`)
  if (!count) return { value, label }
  if (count.value === null) return { value, label: `${label} ?` }
  return { value, label: `${label} ${count.value}${count.incomplete ? '+' : ''}` }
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
    choice('findings', of(findings, partial)),
    choice('news', props.news),
  ]
})

const menu = useInboxMenu(inbox, () => props.scope, narrow)
const spaces = useSpaceNames()
const words = computed(() => questionScopeWords(props.scope, spaces.value, t))
/** The kind the list is narrowed to, as its menu names it. */
const kind = computed(() => {
  return inbox.tab !== 'answer' || inbox.kindTab === 'all'
    ? ''
    : (inbox.list?.kindOptions?.find(({ value }) => value === inbox.kindTab)?.label ?? '')
})
/** The chip or the entry pressed is gone with the narrowing: focus goes to the tab it is of. */
async function keepFocus() {
  await nextTick()
  if (focusOnNothing())
    moveFocus(root.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))
}
function narrow(scope: QuestionScope | null) {
  emit('narrow', scope)
  void keepFocus()
}
function everyKind() {
  inbox.kindTab = 'all'
  void keepFocus()
}

const { shown: findingWait, held: findingHeld } = useLoadingPresence(
  () => shown.value.loading && !shown.value.result,
)
const findingsLoading = computed(() => (findingWait.value ? t('platform.states.loading') : ''))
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
      <TabStrip
        v-model="tab"
        class="inbox-tabs"
        :label="t('requests.hub.sections')"
        :sections="sections"
        :tabs="tabs"
      />
      <VMenu
        v-if="menu.length"
        size="compact"
        :label="t('requests.record.menu')"
        :entries="menu"
      />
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
        @exit="narrow(null)"
      />
      <ScopeChip
        v-if="kind"
        data-part="kind"
        :label="kind"
        :exit-label="t('requests.hub.everyKind')"
        @exit="everyKind"
      />
    </div>
    <TabPanel
      v-show="inbox.inList"
      class="inbox-panel"
      :value="listTab"
      :tabs="tabs"
    >
      <p
        v-if="inbox.sessionsUnread"
        v-show="listTab === 'answer'"
        class="inbox-note"
        role="status"
      >
        {{ t('requests.hub.sessionsUnread') }}
      </p>
      <div
        v-if="shown.sessions.length"
        v-show="listTab === 'answer'"
      >
        <slot
          name="sessions"
          :sessions="shown.sessions"
        />
      </div>
      <RequestList
        :ref="(list) => (inbox.list = list as ShownList | null)"
        v-model:waiting-tab="listTab"
        v-model:kind-tab="inbox.kindTab"
        v-model:pinned-request="inbox.pinnedRequest"
        v-model:answered-open="inbox.answeredOpen"
        :sequence="inbox.sequence"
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
        @empty="emit('empty')"
        @refresh="inbox.refresh"
        @updated="inbox.changed"
        @dismiss="inbox.remove"
        @draft="(key, value) => (inbox.drafts[key] = value)"
        @select="emit('select', $event)"
      />
    </TabPanel>
    <TabPanel
      v-show="tab === 'findings'"
      class="inbox-panel"
      value="findings"
      :tabs="tabs"
    >
      <span
        v-if="findingHeld"
        role="status"
        >{{ findingsLoading }}</span
      >
      <div
        v-else-if="shown.failed || shown.partial"
        role="status"
      >
        <span v-if="shown.failed">{{ t('requests.hub.findingsFailed') }}</span>
        <SourceCoverageNotes
          v-if="tab === 'findings'"
          :coverage="shown.result?.coverage ?? []"
        />
      </div>
      <p
        v-if="words.narrowed && due.length"
        class="inbox-note"
      >
        {{ t('requests.hub.findingsWhole') }}
      </p>
      <RequestTriageDue
        v-if="!findingHeld && due.length"
        :lines="due"
        @open="emit('open', $event)"
      />
      <DataEmptyState
        v-else-if="!findingHeld && shown.result && !shown.failed"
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
  </div>
</template>

<style scoped>
.inbox,
.inbox-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

/* The tabs give way and scroll inside themselves, and the menu keeps its place at the end. */
.inbox-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.inbox-narrowed {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
}

.inbox-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-note);
}
</style>
