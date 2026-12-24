<script setup lang="ts">
/**
 * What the layout worker is doing and what the field could not read, said at the end of the
 * camera's strip.
 *
 * The strip is as tall as its buttons whether or not anything is said in it, so
 * nothing said here moves the field. It used to be a paragraph above the
 * field, and the worker lays the graph out again on every refresh, so every
 * refresh pushed the drawing down by a line and pulled it back when the new
 * layout landed — about 43px, several times a minute on a live space.
 *
 * Work in the background shows nothing at first. Over a drawing the new layout
 * usually lands within a few hundred milliseconds, and a word that lives that
 * long is a flicker; only a layout that is still running after
 * `RELAYOUT_NOTICE_DELAY_MS` says so. With nothing drawn yet there is nothing
 * to keep, and the word comes after the shorter delay every first load takes.
 * Once said, the word stays as long as any wait's does (`loadingPresence`), so a
 * layout that lands just after it does not flash it. A failure is news either way
 * and is said at once.
 *
 * With no news of the live work the field draws none, and the line says why in the words
 * the rail's list says it.
 *
 * The status line stands, empty, whenever nothing failed, and the word is written
 * into it when it is said: a status region drawn together with its words is not
 * reliably announced.
 *
 * A link whose far end lies in a space the read could not read is not drawn, and that is said
 * here by the space's key where the link names it (`unread`): a fact about the field, which no
 * one looks for behind the key.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { LOADING_DELAY_MS, useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  /** Whether a drawing is on the field, which a background layout must leave alone. */
  drawn: boolean
  failed: boolean
  pending: boolean
  /** The live work on the field is out of date, so none is drawn. */
  liveLost?: boolean
  /** The spaces whose links the read could not read, by key; `''` for one nothing names. */
  unread?: readonly string[]
}>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()

const unreadWords = computed(() =>
  (props.unread ?? [])
    .map((key) => (key ? t('graph.frame.unread', { key }) : t('graph.frame.unreadUnnamed')))
    .join(' · '),
)
/** What stands while no layout is said: why no work is marked first, then the links left out. */
const aside = computed(() =>
  [props.liveLost ? t('liveWork.stale') : '', unreadWords.value].filter(Boolean).join(' · '),
)
/** An attribute that is absent, rather than empty, while every link was read. */
const unreadMark = computed(() => (unreadWords.value ? '' : undefined))

/**
 * How long a layout over an existing drawing runs before the strip says so.
 *
 * A space of a few hundred items, or a chain of as many members, lays out
 * again in 260-370ms, so 600ms stays silent for every ordinary refresh and
 * still speaks well before the one-second mark, past which a person stops
 * reading a pause as the system working.
 */
const RELAYOUT_NOTICE_DELAY_MS = 600

const { shown: noticed } = useLoadingPresence(() => props.pending, {
  delay: () => (props.drawn ? RELAYOUT_NOTICE_DELAY_MS : LOADING_DELAY_MS),
})
</script>

<template>
  <div
    v-if="failed"
    class="graph-layout-status"
    role="alert"
  >
    <span
      v-tooltip.clipped="t('graph.layoutFailed')"
      class="graph-layout-status-text one-line"
      >{{ t('graph.layoutFailed') }}</span
    >
    <VButton
      size="inline"
      @click="emit('retry')"
      >{{ t('platform.actions.retry') }}</VButton
    >
  </div>
  <p
    v-else
    class="graph-layout-status"
    role="status"
  >
    <span
      v-if="noticed"
      v-tooltip.clipped="t('graph.layoutLoading')"
      class="graph-layout-status-text one-line"
      >{{ t('graph.layoutLoading') }}</span
    >
    <span
      v-else-if="aside"
      v-tooltip.clipped="aside"
      class="graph-layout-status-text one-line"
      :data-unread-links="unreadMark"
      >{{ aside }}</span
    >
  </p>
</template>

<style scoped>
.graph-layout-status {
  display: flex;
  flex: 0 1 auto;
  gap: var(--space-3);
  align-items: center;
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
