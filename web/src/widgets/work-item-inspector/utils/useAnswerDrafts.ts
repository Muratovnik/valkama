/** Recover pending form inputs only for the exact question. A restored choice sends nothing. */
import { ref, watch } from 'vue'

import { useTabDraft } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { EMPTY_DRAFT, hasDraft } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import { strictObject, z } from '@/shared/api/contract.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

const field = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u)
/** Whole at any length: one over its limit is kept for the person to shorten. */
const text = z.string()
const pending = strictObject({
  note: text,
  comments: z.record(field, text),
  answers: z.record(field, z.union([text, z.boolean(), z.array(z.string().max(64)).max(20)])),
  changing: z.null(),
})

export function useAnswerDrafts(item: () => string, questions: () => readonly InputRequestEntry[]) {
  const saved = useTabDraft(item, 'answer')
  const drafts = ref<Record<string, RequestDraft>>({})
  const draftFor = (entry: InputRequestEntry) => drafts.value[requestIdentity(entry)] ?? EMPTY_DRAFT
  const changed = () => questions().filter((entry) => holdsDraft(entry.request, draftFor(entry)))
  const store = () => {
    const values: Record<string, string> = {}
    for (const entry of changed()) {
      const draft = draftFor(entry)
      if (entry.request.status !== 'pending' || !pending.safeParse(draft).success) return false
      values[requestIdentity(entry)] = JSON.stringify(draft)
    }
    return saved.write(values)
  }
  useDraftSource('answer', () => changed().length > 0, { save: store, forget: saved.forget })

  watch(
    [saved.key, questions],
    ([key, entries], old) => {
      if (old?.[0] !== key) drafts.value = {}
      const cached = saved.read()
      let removed = false
      for (const entry of entries) {
        const id = requestIdentity(entry)
        if (!cached[id]) continue
        if (entry.request.status !== 'pending') {
          delete cached[id]
          removed = true
          continue
        }
        if (drafts.value[id]) continue
        try {
          const value = pending.safeParse(JSON.parse(cached[id]))
          if (value.success) drafts.value[id] = value.data
        } catch {
          // Corrupt tab state must never prevent opening the original question.
        }
      }
      if (removed) saved.write(cached)
    },
    { immediate: true },
  )

  function keepDraft(entry: InputRequestEntry | null, draft: RequestDraft) {
    if (!entry) return
    const id = requestIdentity(entry)
    drafts.value[id] = draft
    if (!hasDraft(draft)) {
      const previous = saved.read()
      delete previous[id]
      saved.write(previous)
    }
  }
  return { draftFor, keepDraft }
}
