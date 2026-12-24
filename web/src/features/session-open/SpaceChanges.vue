<script setup lang="ts">
/**
 * New questions, answers and commits since the reader last marked them read, of one space or of
 * every space of the primary store: how many of each on the line itself, and each on its card
 * once the line is opened. With no mark yet it starts a day back. Opening the dialog never moves
 * the mark.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useResultFocus } from '@/features/session-open/useResultFocus.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { fetchSpaceChanges, historyEventRoute } from '@/shared/api/turnResultApi.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{
  scope: QuestionScope | null
  /** The primary store, which every card named here is in. */
  store: string
}>()
const emit = defineEmits<{
  /** How many are new; a null value could not be read, and null is still being read. */
  count: [value: { incomplete: boolean; value: number | null } | null]
  open: [route: PlatformRoute]
}>()
const { t } = useI18n()
const moment = useMoment()
useResultFocus((panel) => panel.querySelector<HTMLElement>('button') ?? panel)
const page = ref<Awaited<ReturnType<typeof fetchSpaceChanges>>>()
/** What failed last: the read of the changes, or keeping the mark they were seen to. */
const failed = ref<'mark' | 'read' | null>(null)
const pending = ref(false)
const expanded = ref(false)
const address = computed(() => `valkama.activity.1.${JSON.stringify(props.scope)}`)
let request: AbortController | undefined

/**
 * The position the page was read from. Marking writes only while storage still holds it, read
 * from storage at the moment of the mark, as `tabDraft`'s conditional write does; VueUse's
 * `useStorage` would compare with a copy another window's storage event may not have reached.
 */
let loadedAt: string | null = null

function position(value: string | null) {
  if (value === null) return { after: null, anchor: undefined }
  const match = /^(\d{1,16})(?:\.([a-f0-9]{64}))?$/u.exec(value)
  return match && Number.isSafeInteger(Number(match[1]))
    ? { after: Number(match[1]), anchor: match[2] }
    : { after: 0, anchor: undefined }
}

async function load() {
  request?.abort()
  const next = new AbortController()
  request = next
  pending.value = true
  failed.value = null
  try {
    loadedAt = localStorage.getItem(address.value)
    const { after, anchor } = position(loadedAt)
    const result = await fetchSpaceChanges(props.scope, after, next.signal, anchor)
    if (next.signal.aborted) return
    page.value = result
  } catch {
    if (!next.signal.aborted) failed.value = 'read'
  } finally {
    if (!next.signal.aborted) pending.value = false
  }
}

function mark() {
  if (!page.value || pending.value) return
  try {
    // A second tab may have advanced or reset this same journal in the meantime.
    if (localStorage.getItem(address.value) === loadedAt) {
      const { cursor, anchor } = page.value
      localStorage.setItem(address.value, `${cursor}.${anchor}`)
    }
    page.value = undefined
    void load()
  } catch {
    failed.value = 'mark'
  }
}

const count = computed(() => {
  if (failed.value || page.value?.reset) return { value: null, incomplete: true }
  if (!page.value) return null
  return { value: page.value.items.length, incomplete: page.value.has_more }
})
watch(count, (value) => emit('count', value), { immediate: true })

const summary = computed(() => {
  const { items = [], has_more: more = false } = page.value ?? {}
  const kinds = [...new Set(items.map(({ action }) => action))].map((action) =>
    t(`requests.hub.changed.${action}`, {
      count: items.filter((entry) => entry.action === action).length,
    }),
  )
  return t('requests.hub.changesOf', {
    count: more ? `${items.length}+` : items.length,
    kinds: kinds.join(', '),
  })
})
const failedWords = computed(() =>
  failed.value === 'mark' ? t('requests.hub.markFailed') : t('requests.hub.changesFailed'),
)
const markLabel = computed(() =>
  page.value?.has_more ? t('requests.hub.markNext') : t('requests.hub.markPage'),
)
const links = computed(() =>
  (page.value?.items ?? []).map((entry) => {
    const space_key = entry.reference.slice(0, entry.reference.lastIndexOf('-'))
    const target = {
      reference: entry.reference,
      space_ref: { data_scope_id: props.store, space_key },
      writable: true,
    }
    const route = historyEventRoute(target, entry.event_id)
    return {
      ...entry,
      route,
      href: serializePlatformRoute(route),
      date: moment(entry.at),
    }
  }),
)
watch(
  address,
  () => {
    page.value = undefined
    void load()
  },
  { immediate: true },
)
onBeforeUnmount(() => request?.abort())
defineExpose({
  refresh() {
    if (!pending.value) void load()
  },
})
</script>

<template>
  <section
    ref="root"
    tabindex="-1"
    class="space-changes"
    :aria-label="t('requests.hub.changes')"
    :aria-busy="pending"
  >
    <ResultNotice
      v-if="failed"
      @retry="load"
    >
      {{ failedWords }}
    </ResultNotice>
    <WaitPlace
      v-else
      form="rows"
      :waiting="!page"
      announced
    >
      <ResultNotice
        v-if="page?.reset"
        :action="t('requests.hub.changesRestart')"
        @retry="mark"
      >
        {{ t('requests.hub.changesMoved') }}
      </ResultNotice>
      <p
        v-else-if="!page?.items.length"
        role="status"
      >
        {{ t('requests.hub.noChanges') }}
      </p>
      <template v-else>
        <VDisclosure v-model:open="expanded">
          <template #summary>{{ summary }}</template>
          <ul class="change-list">
            <li
              v-for="entry in links"
              :key="entry.event_id"
            >
              <a
                :href="entry.href"
                @click="takeLinkPress($event) && emit('open', entry.route)"
                @auxclick="takeLinkPress($event) && emit('open', entry.route)"
              >
                {{ entry.reference }} · {{ t(`requests.hub.event.${entry.action}`) }}
              </a>
              · <time :datetime="entry.at">{{ entry.date }}</time>
            </li>
          </ul>
        </VDisclosure>
        <VButton
          size="compact"
          :disabled="pending"
          @click="mark"
          >{{ markLabel }}</VButton
        >
      </template>
    </WaitPlace>
  </section>
</template>

<style scoped>
.space-changes {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  justify-items: start;
}

.change-list {
  margin: 0;
}
</style>
