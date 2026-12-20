<script setup lang="ts">
/** An explicit, per-space reading position. Opening the dialog never moves it. */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ResultNotice from '@/features/session-open/ResultNotice.vue'
import { useResultFocus } from '@/features/session-open/useResultFocus.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { fetchSpaceChanges, historyEventRoute } from '@/shared/api/turnResultApi.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ scope: QuestionScope }>()
const emit = defineEmits<{ open: [route: PlatformRoute] }>()
const { t, d } = useI18n()
useResultFocus((panel) => panel.querySelector<HTMLElement>('button[aria-expanded]'))
const page = ref<Awaited<ReturnType<typeof fetchSpaceChanges>>>()
const first = ref(false)
const failed = ref(false)
const visible = ref(false)
const pending = ref(false)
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
  failed.value = false
  try {
    loadedAt = localStorage.getItem(address.value)
    const { after, anchor } = position(loadedAt)
    const result = await fetchSpaceChanges(props.scope, after, next.signal, anchor)
    if (next.signal.aborted) return
    first.value = after === null
    page.value = result
  } catch {
    if (!next.signal.aborted) failed.value = true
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
    failed.value = true
  }
}

function close() {
  request?.abort()
  visible.value = false
  page.value = undefined
  failed.value = false
  pending.value = false
}
function toggle() {
  if (visible.value) close()
  else {
    visible.value = true
    void load()
  }
}
const markLabel = computed(() => {
  if (first.value) return t('requests.hub.startHere')
  return page.value?.has_more ? t('requests.hub.markNext') : t('requests.hub.markPage')
})
const links = computed(() => {
  const space = props.scope.space
  if (!space) return []
  return (page.value?.items ?? []).map((entry) => {
    const target = { reference: entry.reference, space_ref: space, writable: true }
    const route = historyEventRoute(target, entry.event_id)
    return {
      ...entry,
      route,
      href: serializePlatformRoute(route),
      date: d(new Date(entry.at), 'activity'),
    }
  })
})
watch(address, close, { flush: 'sync' })
onBeforeUnmount(close)
defineExpose({
  refresh() {
    if (visible.value && !pending.value) void load()
  },
})
</script>

<template>
  <section
    ref="root"
    class="space-changes"
    :class="{ expanded: visible }"
    :aria-label="t('requests.hub.changes')"
  >
    <VButton
      size="compact"
      :aria-expanded="visible"
      @click="toggle"
      >{{ t('requests.hub.changes') }}</VButton
    >
    <template v-if="visible">
      <p
        v-if="pending"
        role="status"
      >
        {{ t('requests.hub.changesLoading') }}
      </p>
      <ResultNotice
        v-else-if="failed"
        @retry="load"
      >
        {{ t('requests.hub.changesFailed') }}
      </ResultNotice>
      <ResultNotice
        v-else-if="page?.reset"
        :action="t('requests.hub.changesRestart')"
        @retry="mark"
      >
        {{ t('requests.hub.changesMoved') }}
      </ResultNotice>
      <template v-else-if="page">
        <p v-if="first">{{ t('requests.hub.baseline') }}</p>
        <p
          v-else-if="!page.items.length"
          role="status"
        >
          {{ t('requests.hub.noChanges') }}
        </p>
        <ul v-else>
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
            <time :datetime="entry.at">{{ entry.date }}</time>
          </li>
        </ul>
        <VButton
          v-if="first || page.items.length"
          size="compact"
          :disabled="pending"
          @click="mark"
          >{{ markLabel }}</VButton
        >
      </template>
    </template>
  </section>
</template>

<style scoped>
.space-changes {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  justify-items: start;

  &.expanded {
    padding-block-end: var(--space-3);
    border-block-end: 1px solid var(--color-rule);
  }
}
</style>
