import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { readStoredDraft, storedDraft } from '@/features/input-requests/utils/storedDrafts.ts'
import { hasDraft } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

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
 * written in it would be said nowhere, so each such question is read again (`bring`).
 */
export function useInboxDrafts(
  entries: Readonly<Ref<readonly InputRequestEntry[]>>,
  bring: (target: PlanningTarget, id: string) => Promise<unknown>,
) {
  const drafts = ref<Record<string, RequestDraft>>({})
  const left = new Set<string>()
  for (const [key, source] of Object.entries(slot.read())) {
    const draft = readStoredDraft(source)
    if (!draft) continue
    drafts.value[key] = draft
    left.add(key)
  }

  const held = computed(() => {
    const known = new Map(entries.value.map((entry) => [requestIdentity(entry), entry.request]))
    return Object.entries(drafts.value).filter(([key, draft]) => {
      const request = known.get(key)
      return request ? holdsDraft(request, draft) : hasDraft(draft)
    })
  })
  const dirty = computed(() => held.value.length > 0)

  watch(entries, (listed) => {
    const here = new Set(listed.map((entry) => requestIdentity(entry)))
    for (const key of left) {
      const question = here.has(key) ? null : named(key)
      left.delete(key)
      // Unread, its draft stays where it is and goes on being kept.
      if (question) bring(question.target, question.id).catch(() => {})
    }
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
  return { dirty, drafts }
}
