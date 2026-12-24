import { computed, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type { TranscriptEntry } from '@/shared/api/sessionTranscriptApi.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

interface Place {
  group: boolean
  id: string
  offset: number
}

/**
 * The menu of places in one conversation, and `visit` for any of its loaded entries. There is one
 * way back per conversation, even after earlier pages have shifted the rows down.
 */
export function useTranscriptJumps(
  feed: Readonly<Ref<HTMLElement | null>>,
  entries: Readonly<Ref<TranscriptEntry[]>>,
  t: (key: string) => string,
  reading: (box: HTMLElement) => { offset: number; row: HTMLElement } | null,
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
    const entry = rows.find(
      (element) =>
        element.dataset.transcriptEntry === id || element.dataset.transcriptResult === id,
    )
    if (!entry) return
    const summary = entry.closest<HTMLElement>('[data-transcript-group]')
    const folded = Boolean(entry.closest('[hidden]'))
    const row = summary && (folded || (back && place.value?.group)) ? summary : entry
    const top = box.getBoundingClientRect().top
    if (!place.value && !back) {
      const first = reading(box)
      const group = first?.row.dataset.transcriptGroup
      const current = group ?? first?.row.dataset.transcriptEntry
      if (first && current)
        place.value = { id: current, offset: first.offset, group: Boolean(group) }
    }
    const offset = back && (!folded || place.value?.group) ? place.value?.offset : undefined
    box.scrollTop +=
      row.getBoundingClientRect().top -
      top -
      (offset ?? Number.parseFloat(getComputedStyle(box).paddingTop))
    moveFocus(row, { preventScroll: true })
    if (back) place.value = null
  }

  const menu = computed<MenuEntry[]>(() => {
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
  return { menu, visit }
}
