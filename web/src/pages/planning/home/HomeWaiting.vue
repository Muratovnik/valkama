<script setup lang="ts">
/**
 * What waits for the owner, the first five of it, with the numbers of the two kinds: questions,
 * the sessions stopped in their client among them, and results to accept. It draws the shell's
 * inbox (`useSharedInbox`) over every space, whatever the section itself is narrowed to, so its
 * numbers are the rail's.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeBlock from '@/pages/planning/home/HomeBlock.vue'
import HomeRow from '@/pages/planning/home/HomeRow.vue'

import { useSharedInbox } from '@/features/input-requests/composables/useInbox.ts'
import { waitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { questionAddress, requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'

import type { WaitingSession } from '@/shared/api/inputRequestModel.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'

const emit = defineEmits<{ go: [route: PlatformRoute] }>()
const SHOWN = 5
const { t } = useI18n()
const inbox = useSharedInbox()
const spaces = useSpaceNames()
const { nameOf } = useSessionNames()
const reader = useTranscriptOpening()

const tab = ref<'accept' | 'all' | 'answer'>('all')
const read = computed(() => inbox.total)
const questions = computed(() =>
  read.value.entries
    .filter((entry) => read.value.waits(entry))
    .map((entry) => {
      const kind = waitingTab(entry)
      const { created_at: at, reference, title } = entry.request
      return {
        key: requestIdentity(entry),
        at,
        facts: [
          t(`home.waits.${kind}`),
          reference,
          spaceName(spaces.value, entry.target.space_ref),
        ],
        kind,
        route: requestsRoute(null, { question: questionAddress(entry), tab: kind }),
        session: null,
        title,
      }
    }),
)
const sessions = computed(() =>
  read.value.sessions.map((session) => ({
    key: `session ${session.session}`,
    at: session.since,
    facts: [t(`liveWork.waitReason.${session.reason}`), session.reference ?? session.folder],
    kind: 'answer' as const,
    route: null,
    session,
    title: nameOf(session.session) || session.title || session.task || t('liveWork.unnamed'),
  })),
)
const all = computed(() => [...sessions.value, ...questions.value])
const of = (kind: 'accept' | 'answer') => all.value.filter((row) => row.kind === kind)
const tabs = computed(() => [
  { value: 'all' as const, label: t('home.tab.all', { n: all.value.length }) },
  { value: 'answer' as const, label: t('home.tab.answer', { n: of('answer').length }) },
  { value: 'accept' as const, label: t('home.tab.accept', { n: of('accept').length }) },
])
/** One kind alone needs no choice of kinds. */
const mixed = computed(() => of('answer').length > 0 && of('accept').length > 0)
const rows = computed(() =>
  (mixed.value && tab.value !== 'all' ? of(tab.value) : all.value).slice(0, SHOWN),
)
const more = computed(() => all.value.length > SHOWN)
const state = computed(() => {
  if (!read.value.result) return read.value.failed ? 'failed' : 'loading'
  return all.value.length ? 'ready' : 'empty'
})
const readAgain = () => void read.value.refresh()
const openAll = () => emit('go', requestsRoute())
function open(row: { route: PlatformRoute | null; session: WaitingSession | null; title: string }) {
  if (row.route) emit('go', row.route)
  if (row.session) {
    const { client, session } = row.session
    reader.open?.({ session_id: session, client, sessionTitle: row.title })
  }
}
</script>

<template>
  <HomeBlock
    form="rows"
    :title="t('home.waiting')"
    :state="state"
    :empty="t('home.waitingEmpty')"
    :failure="t('home.waitingFailed')"
    @retry="readAgain"
  >
    <template
      v-if="mixed"
      #action
    >
      <SegmentedControl
        v-model="tab"
        size="compact"
        :label="t('home.tab.label')"
        :options="tabs"
      />
    </template>
    <ul class="home-list">
      <li
        v-for="row in rows"
        :key="row.key"
      >
        <HomeRow
          :at="row.at"
          :facts="row.facts"
          :route="row.route"
          :title="row.title"
          @open="open(row)"
        />
      </li>
    </ul>
    <VButton
      v-if="more"
      class="waiting-all"
      variant="text"
      size="compact"
      @click="openAll"
      >{{ t('home.waitingAll', { n: all.length }) }}</VButton
    >
  </HomeBlock>
</template>

<style scoped src="./home-list.css"></style>
<style scoped>
.waiting-all {
  justify-self: start;
}
</style>
