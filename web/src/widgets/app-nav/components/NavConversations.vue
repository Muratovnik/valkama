<script setup lang="ts">
/**
 * The conversations of every space, in one list (`conversations`): the first ten, every one that
 * asks a person and the one on show, and the rest behind «More». A search looks through all, and
 * under them stand the conversations whose client is closed (`useEarlierConversations`).
 *
 * A name is the client's own title for the conversation, which one read brings for the whole
 * list; the list is drawn once the names are known, or after half a second without them, and a
 * name still being read then stands as an outline (`AwaitedName`), so no row appears under one
 * name and changes to another. A list the server never sent is said to be unread, not empty.
 *
 * Opening a conversation marks its last answer as read, and so does having it on show while it
 * answers; until then a finished one keeps its sign.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDocumentVisibility } from '@vueuse/core'

import NavConversationRow from '@/widgets/app-nav/components/NavConversationRow.vue'
import NavMore from '@/widgets/app-nav/components/NavMore.vue'
import NavSection from '@/widgets/app-nav/components/NavSection.vue'
import { useEarlierConversations } from '@/widgets/app-nav/composables/useEarlierConversations.ts'
import type { NavShown, NavTarget } from '@/widgets/app-nav/composables/useNavSpaces.ts'
import {
  conversations,
  holdsWords,
  pastConversation,
} from '@/widgets/app-nav/utils/conversations.ts'
import type { Conversation } from '@/widgets/app-nav/utils/conversations.ts'

import { useOpenPanel } from '@/features/session-open/openPress.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { useSeenTurns } from '@/shared/lib/seenTurns.ts'
import { knownSession, useSessionNames } from '@/shared/lib/sessionNames.ts'
import { termOf } from '@/shared/lib/textFold.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{
  activeSession: string | null
  shown: NavShown | null
  target: NavTarget
  order?: { keys?: string; shortcut: (event: KeyboardEvent) => void }
  touch?: boolean
}>()
const emit = defineEmits<{
  'go': [route: PlatformRoute]
  'open-session': [target: TranscriptTarget, title: string, space: string]
}>()
const expanded = defineModel<boolean>('expanded', { default: true })
/** As many as a reader takes in at a glance, and more than are usually at work at once. */
const FIRST = 10
const { t } = useI18n()
const store = useLiveWorkStore()
const { awaited, nameOf } = useSessionNames()
const words = ref('')
const query = computed(() => termOf(words.value))
const all = ref(false)

const rows = computed(() => conversations(store.spaces, store.elsewhere, store.frame?.turns))
const unnamed = (row: Conversation) =>
  row.session !== null && !row.title && knownSession(row.session) === undefined
const first = computed(() => rows.value.slice(0, FIRST))
const wait = useLoadingPresence(
  () => (store.frame === null && !store.stale) || first.value.some((row) => unnamed(row)),
)
/** The names came once: a conversation that joins later is drawn at once, by what is known. */
const named = ref(false)
watch(
  () => store.frame !== null && !first.value.some((row) => unnamed(row)),
  (now) => {
    if (now) named.value = true
  },
  { immediate: true },
)
const waits = computed(() => store.frame === null && !store.stale)
const isUnread = computed(() => store.frame === null && store.stale)
const drawn = computed(() => !waits.value && (named.value || wait.shown.value))

/** A session's own title, the one its client shows; else its task, where it ran, or that it is one. */
const nameRow = (row: Conversation) =>
  row.title ||
  (row.session ? nameOf(row.session) : '') ||
  row.tasks[0]?.title ||
  row.folder ||
  t('liveWork.unnamed')

/** Whether its name is still to come, and whether the list has waited for it already. */
function namingOf({ session, title }: Conversation): boolean | 'late' {
  return title || !session || !awaited(session) ? false : named.value || 'late'
}

const isCurrent = ({ session, tasks }: Conversation) =>
  session === null
    ? !props.activeSession && props.shown?.reference === tasks[0]?.reference
    : session === props.activeSession

const { isSeen, see } = useSeenTurns()
const isRead = ({ session, since }: Conversation) =>
  session !== null && since !== null && isSeen(session, since)

const drawnAs = (row: Conversation) => ({
  row,
  name: nameRow(row),
  naming: namingOf(row),
  current: isCurrent(row),
  seen: isRead(row),
})
const { failed, found: earlier, settled } = useEarlierConversations(() => words.value)
const holds = ({ row, name }: ReturnType<typeof drawnAs>) => holdsWords(row, name, query.value)
const found = computed(() => {
  const here = rows.value.map((row) => drawnAs(row)).filter((one) => holds(one))
  if (!earlier.value.length) return here
  const taken = new Set(here.map(({ row }) => row.key))
  const past = earlier.value
    .map((session) => pastConversation(session))
    .filter(({ key }) => !taken.has(key))
    // The server finds words that stand apart in a name, where the list looks for them together.
    .map((row) => drawnAs(rows.value.find(({ key }) => key === row.key) ?? row))
  return [...here, ...(settled.value ? past : past.filter((one) => holds(one)))]
})
const listed = computed(() =>
  query.value || all.value
    ? found.value
    : found.value.filter(
        ({ current, row }, index) => index < FIRST || current || row.state === 'asks',
      ),
)
const hidden = computed(() => found.value.length - listed.value.length)
const moreShown = computed(
  () => !query.value && found.value.length > FIRST && (all.value || hidden.value > 0),
)
const caption = computed(() => {
  if (isUnread.value) return t('liveWork.unread')
  if (!drawn.value || listed.value.length || !settled.value) return ''
  if (failed.value) return t('liveWork.unread')
  return t(query.value ? 'liveWork.noMatches' : 'liveWork.empty')
})

const visibility = useDocumentVisibility()
/** What the conversation on show answered last, while the page is in sight. */
const answered = computed(() => {
  const row = rows.value.find((one) => one.session && one.session === props.activeSession)
  return row?.state === 'turnComplete' && visibility.value === 'visible' ? row : undefined
})
watch(
  answered,
  (row) => {
    if (row?.session && row.since) see(row.session, row.since)
  },
  { immediate: true },
)

function read({ client, session, since, spaceKey, state }: Conversation, name: string) {
  if (session === null) return
  if (state === 'turnComplete' && since) see(session, since)
  emit('open-session', { session_id: session, ...(client ? { client } : {}) }, name, spaceKey)
}

/**
 * The panel that opens a session gives focus back to the row's menu; a refresh can have taken
 * the row away meanwhile, and focus then comes to the section's name instead of the page.
 */
const section = useTemplateRef<InstanceType<typeof NavSection>>('section')
const openPanel = useOpenPanel()
let mine = false
watch(openPanel, async (now) => {
  if (now) mine = section.value?.$el.contains(document.activeElement) ?? false
  else if (mine) {
    mine = false
    await nextTick()
    if (focusOnNothing()) section.value?.focusHeading()
  }
})
</script>

<template>
  <NavSection
    ref="section"
    v-model:expanded="expanded"
    v-model:words="words"
    :label="t('liveWork.chats')"
    :search="t('liveWork.searchSessions')"
    :order="order"
    :headless="touch"
    :touch="touch"
    data-nav-conversations
  >
    <template #order><slot name="order" /></template>
    <template v-if="drawn">
      <NavConversationRow
        v-for="{ row, name, naming, current, seen } in listed"
        :key="row.key"
        :row="row"
        :name="name"
        :naming="naming"
        :current="current"
        :seen="seen"
        :target="target"
        :touch="touch"
        @go="emit('go', $event)"
        @read="read(row, name)"
      />
      <NavMore
        v-if="moreShown"
        v-model="all"
        :hidden="hidden"
      />
    </template>
    <div
      v-if="waits"
      class="conversations-wait"
    >
      <WaitBlock
        form="options"
        :shown="wait.shown.value"
      />
    </div>
    <p
      v-if="caption"
      class="conversations-caption"
      role="status"
    >
      {{ caption }}
    </p>
  </NavSection>
</template>

<style scoped>
.conversations-wait {
  padding: var(--space-2) var(--space-3) var(--space-2) var(--space-nav-lead);
}

.conversations-caption {
  min-height: var(--size-control-height);
  padding: 0;
  padding-inline: var(--space-nav-lead) var(--space-1);
  margin: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-detail);
}
</style>
