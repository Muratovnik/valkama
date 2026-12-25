import { computed, ref, watch } from 'vue'

import { useEventListener } from '@vueuse/core'

import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import {
  draftText,
  readStoredDraft,
  storedDraft,
} from '@/features/input-requests/utils/storedDrafts.ts'
import { hasDraft } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import { fetchInputRequest, isGone } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { planningTargetSchema } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { draftSlot } from '@/shared/lib/draftSlot.ts'

const slot = draftSlot(() => 'valkama:draft:1:requests')

/** The task and the id that a question's identity names (`requestIdentity`). */
function named(identity: string): { id: string; target: PlanningTarget } | null {
  try {
    const [target, , id] = JSON.parse(identity) as [string, string, string]
    const [data_scope_id, space_key, reference] = JSON.parse(target) as string[]
    const space_ref = { data_scope_id, space_key }
    return { id, target: planningTargetSchema.parse({ space_ref, reference, writable: true }) }
  } catch {
    return null
  }
}

/**
 * The drafts of «Needs my answer», by their question's identity, as a card keeps its own: in this
 * window's storage over a refresh, which first asks before it leaves them (`dirty`).
 *
 * A question answered elsewhere while the page was away is in no list any more, and what was
 * written in it would be said nowhere. So after each read of the list (`read`) the question of
 * every draft that no reader knows (`known`) is asked for on its own and handed back (`bring`). A
 * read that fails is tried again after the next one. A question that is gone leaves its draft in
 * `lost`, until the person deletes it (`drop`). One that comes back under another identity, its
 * task merged into another, takes its draft along.
 */
export function useInboxDrafts(host: {
  bring: (entry: InputRequestEntry) => void
  known: () => readonly InputRequestEntry[]
  /** What the last reads of the lists brought; null while one has yet to answer. */
  read: () => readonly unknown[] | null
}) {
  const drafts = ref<Record<string, RequestDraft>>({})
  for (const [key, source] of Object.entries(slot.read())) {
    const draft = readStoredDraft(source)
    if (draft) drafts.value[key] = draft
  }

  const known = computed(
    () => new Map(host.known().map((entry) => [requestIdentity(entry), entry.request])),
  )
  const held = computed(() =>
    Object.entries(drafts.value).filter(([key, draft]) => {
      const request = known.value.get(key)
      return request ? holdsDraft(request, draft) : hasDraft(draft)
    }),
  )
  const dirty = computed(() => held.value.length > 0)

  const gone = ref(new Set<string>())
  const lost = computed(() =>
    held.value.flatMap(([key, draft]) =>
      gone.value.has(key) && !known.value.has(key) ? [{ key, text: draftText(draft) }] : [],
    ),
  )
  /** What comes back puts a lost draft where it was. */
  function drop(key: string) {
    const draft = drafts.value[key]
    delete drafts.value[key]
    gone.value.delete(key)
    return () => {
      drafts.value[key] ??= draft
      gone.value.add(key)
    }
  }
  /** A choice alone is no one's words, and with its question gone it says nothing. */
  function lose(key: string) {
    const draft = drafts.value[key]
    if (draft && draftText(draft)) gone.value.add(key)
    else drop(key)
  }

  const asking = new Set<string>()
  async function ask(key: string) {
    const question = named(key)
    if (!question || asking.has(key)) return
    asking.add(key)
    try {
      const entry = await fetchInputRequest(question.target, question.id)
      const now = requestIdentity(entry)
      const draft = drafts.value[key]
      if (now !== key && draft) {
        // Both hold something: neither is written over, and the older one is said as it is.
        if (hasDraft(drafts.value[now])) {
          lose(key)
          return
        }
        drafts.value[now] = draft
        drop(key)
      }
      host.bring(entry)
    } catch (error) {
      if (isGone(error)) lose(key)
    } finally {
      asking.delete(key)
    }
  }
  /** The drafts whose question no reader knows, each to be asked for. */
  const strays = computed(() =>
    held.value.map(([key]) => key).filter((key) => !known.value.has(key) && !gone.value.has(key)),
  )
  // A question can leave a reader between two reads of the list too, its task merged away.
  watch([host.read, () => JSON.stringify(strays.value)], ([read]) => {
    if (read) for (const key of strays.value) void ask(key)
  })

  function save() {
    const texts = held.value.flatMap(([key, draft]) => {
      const text = storedDraft(draft)
      return text ? [[key, text] as const] : []
    })
    slot.write(Object.fromEntries(texts))
  }
  useEventListener(window, 'pagehide', save)
  useEventListener(
    () => (dirty.value ? window : null),
    'beforeunload',
    (event: BeforeUnloadEvent) => {
      event.preventDefault()
      // Chromium before 119 asks only when this is set.
      event.returnValue = ''
      save()
    },
  )
  return { dirty, drafts, drop, lost }
}
