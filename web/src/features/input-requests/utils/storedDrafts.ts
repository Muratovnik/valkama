/** A question's draft as the window keeps it over a refresh, on a card and in the queue alike. */
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import { strictObject, z } from '@/shared/api/contract.ts'

const field = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u)
/** Whole at any length: one over its limit is kept for the person to shorten. */
const text = z.string()
const pending = strictObject({
  note: text,
  comments: z.record(field, text),
  answers: z.record(field, z.union([text, z.boolean(), z.array(z.string().max(64)).max(20)])),
  changing: z.null(),
})

/** The draft's text for the storage; null for one it does not keep, a change of a given answer. */
export const storedDraft = (draft: RequestDraft) =>
  pending.safeParse(draft).success ? JSON.stringify(draft) : null

/** Every word of a draft whose question, with the names of its fields, is no longer there. */
export function draftText({ answers, comments, note }: RequestDraft): string {
  return [...Object.values(answers), ...Object.values(comments), note]
    .flatMap((value) => (typeof value === 'string' && value.trim() ? [value.trim()] : []))
    .join('\n\n')
}

export function readStoredDraft(source: string | undefined): RequestDraft | null {
  if (!source) return null
  try {
    return pending.safeParse(JSON.parse(source)).data ?? null
  } catch {
    // Corrupt tab state must never prevent opening the original question.
    return null
  }
}
