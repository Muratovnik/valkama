import { computed, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type { TranscriptEntry } from '@/shared/api/sessionTranscriptApi.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

interface Place {
  id: string
  offset: number
}

/** One way back per conversation, even after earlier pages have shifted the rows down. */
export function useTranscriptJumps(
  feed: Readonly<Ref<HTMLElement | null>>,
  entries: Readonly<Ref<TranscriptEntry[]>>,
  t: (key: string) => string,
) {
  const place = shallowRef<Place | null>(null)
  // A reset or a new live window can retire the saved row. Never substitute a different entry.
  watch(entries, (rows) => {
    const saved = place.value
    if (saved && !rows.some((entry) => entry.id === saved.id)) place.value = null
  })

  function visit(id: string, back = false) {
    const box = feed.value
    if (!box || !box.clientHeight) return
    const rows = [...box.querySelectorAll<HTMLElement>('[data-transcript-entry]')]
    const row = rows.find(
      (element) =>
        element.dataset.transcriptEntry === id || element.dataset.transcriptResult === id,
    )
    if (!row) return
    const top = box.getBoundingClientRect().top
    if (!place.value && !back) {
      const first = rows.find((element) => element.getBoundingClientRect().bottom > top)
      const current = first?.dataset.transcriptEntry
      if (first && current)
        place.value = { id: current, offset: first.getBoundingClientRect().top - top }
    }
    const offset = back ? place.value?.offset : undefined
    box.scrollTop +=
      row.getBoundingClientRect().top -
      top -
      (offset ?? Number.parseFloat(getComputedStyle(box).paddingTop))
    moveFocus(row, { preventScroll: true })
    if (back) place.value = null
  }

  return computed<MenuEntry[]>(() => {
    const rows = entries.value
    if (rows.length < 2) return []
    let user: string | undefined
    let assistant: string | undefined
    let error: string | undefined
    for (const row of rows) {
      if (row.kind === 'user') user = row.id
      if (row.kind === 'assistant') assistant = row.id
      if ((row.kind === 'tool' || row.kind === 'result') && row.status === 'error') error = row.id
    }
    if (!user && !assistant && !error && !place.value) return []
    const action = (key: string, id: string | undefined): MenuEntry => ({
      kind: 'action',
      key,
      label: t(`transcript.${key}`),
      disabled: !id,
      opens: true,
      select: () => {
        if (id) visit(id, key === 'returnToReading')
      },
    })
    return [
      { kind: 'note', key: 'scope', label: t('transcript.loadedOnly') },
      action('lastUser', user),
      action('lastAssistant', assistant),
      action('lastError', error),
      action('returnToReading', place.value?.id),
    ]
  })
}
