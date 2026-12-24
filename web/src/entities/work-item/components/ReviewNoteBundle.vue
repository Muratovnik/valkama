<script setup lang="ts">
/** The remarks chosen for a return, or those the review thread already carries. */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { patchLines } from '@/entities/work-item/utils/reviewLines.ts'
import type { ReviewNote } from '@/entities/work-item/utils/reviewNotes.ts'

import { fetchCommitPatch } from '@/shared/api/api.ts'
import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{ rows: ReviewNote[]; draft?: boolean; target?: PlanningTarget }>()
const emit = defineEmits<{ remove: [index: number] }>()
const { t } = useI18n()
const attachment = (project: string, commit: string) => JSON.stringify([project, commit])
const current = ref<Set<string> | null>(null)
async function attachments(target: PlanningTarget) {
  const item = await fetchWorkItem(target.reference, target.space_ref)
  const linked = new Set(
    (item.commits ?? []).flatMap((commit) =>
      commit.repository ? [attachment(commit.repository, commit.hash)] : [],
    ),
  )
  return { linked, id: item.work_item_id }
}
watch(
  () =>
    [
      props.target?.reference,
      props.target?.space_ref.data_scope_id,
      props.target?.space_ref.space_key,
    ].join('/'),
  async (_, __, onCleanup) => {
    const target = props.target
    current.value = null
    if (!target) return
    let alive = true
    onCleanup(() => {
      alive = false
    })
    try {
      const found = await attachments(target)
      if (alive) current.value = found.linked
    } catch {
      /* Source access is rechecked on open. */
    }
  },
  { immediate: true },
)
const currentKnown = computed(() => current.value !== null)
const opened = ref(-1)
const excerpt = ref('')
const loading = ref(false)
const missing = ref(false)
let reading: AbortController | null = null
onBeforeUnmount(() => reading?.abort())
async function show(note: ReviewNote, index: number) {
  reading?.abort()
  const close = opened.value === index
  opened.value = close ? -1 : index
  excerpt.value = ''
  missing.value = false
  loading.value = !close
  if (close) return
  const handle = new AbortController()
  reading = handle
  try {
    const found = props.target ? await attachments(props.target) : null
    if (handle.signal.aborted) return
    current.value = found?.linked ?? null
    if (!found?.linked.has(attachment(note.project, note.commit))) {
      missing.value = true
      return
    }
    const patch = await fetchCommitPatch(
      { repository: note.project, hash: note.commit, file: note.path, item: found.id },
      handle.signal,
    )
    if (handle.signal.aborted) return
    const code = patchLines(patch.patch).filter((row) => {
      const n = row[note.side]
      return n !== undefined && n >= note.start && n <= note.end
    })
    const original = code.map((row) => row.text.slice(1)).join('\n')
    if (
      patch.binary ||
      patch.truncated ||
      code.length !== note.end - note.start + 1 ||
      (note.quote !== undefined && note.quote !== original)
    )
      missing.value = true
    else excerpt.value = original
  } catch {
    if (!handle.signal.aborted) missing.value = true
  } finally {
    if (!handle.signal.aborted) loading.value = false
  }
}
const linesOf = ({ end, start }: ReviewNote) => (start === end ? `${start}` : `${start}–${end}`)
const revisionFor = (row: ReviewNote) => (row.side === 'old' ? row.base : row.commit).slice(0, 12)
const historical = (row: ReviewNote) =>
  currentKnown.value && !current.value?.has(attachment(row.project, row.commit))
const expanded = (index: number) => opened.value === index
/** A commit no longer attached has nothing to show; the button pressed to learn that keeps focus. */
const canOpen = (row: ReviewNote, index: number) => !historical(row) || expanded(index)
</script>

<template>
  <ol class="review-bundle">
    <li
      v-for="(row, index) in props.rows"
      :key="index"
    >
      <span
        >{{ row.project }} · {{ row.path }} · {{ t(`reviewLines.${row.side}`) }}
        {{ linesOf(row) }} · <code>{{ revisionFor(row) }}</code></span
      >
      <RichText :source="row.comment" />
      <pre
        v-if="row.quote !== undefined"
        class="lines"
        >{{ row.quote }}</pre>
      <p
        v-if="historical(row)"
        class="message"
      >
        {{ t('reviewLines.historical') }}
      </p>
      <div class="presses">
        <VButton
          v-if="canOpen(row, index)"
          size="compact"
          :aria-expanded="expanded(index)"
          @click="show(row, index)"
          >{{ t('reviewLines.open') }}</VButton
        >
        <VButton
          v-if="draft"
          size="compact"
          data-note-off
          @click="emit('remove', index)"
          >{{ t('reviewLines.remove') }}</VButton
        >
      </div>
      <template v-if="opened === index">
        <WaitPlace
          :waiting="loading"
          announced
        >
          <p
            v-if="missing"
            class="message"
            role="status"
          >
            {{ t('reviewLines.unavailable') }}
          </p>
          <pre
            v-else
            class="lines"
            >{{ excerpt }}</pre>
        </WaitPlace>
      </template>
    </li>
  </ol>
</template>

<style scoped>
.review-bundle {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.presses {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-1);
}

.message {
  margin: 0;
}

/* The file's own lines, as they stand in it. */
.lines {
  margin: 0;
  font: var(--font-code);
  white-space: pre-wrap;
}
</style>
