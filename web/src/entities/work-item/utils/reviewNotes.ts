import { shallowReactive } from 'vue'

import { z } from '@/shared/api/contract.ts'

const hash = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u)
const line = z.number().int().min(1).max(2_147_483_647)
const noteSchema = z
  .object({
    project: z.string().min(1).max(128),
    commit: hash,
    base: z.union([hash, z.literal('')]),
    path: z.string().min(1).max(2048),
    side: z.enum(['old', 'new']),
    start: line,
    end: line,
    comment: z.string().trim().min(1).max(1200),
    quote: z.string().max(1200).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.end >= value.start &&
      value.end - value.start < 12 &&
      (value.side !== 'old' || Boolean(value.base)),
  )
const listSchema = z.array(noteSchema).min(1).max(12)
export type ReviewNote = z.infer<typeof noteSchema>

/*
 * This tab's drafts, cached here and kept in `sessionStorage` directly rather than through
 * VueUse's `useStorage`: no other window shares a tab's session storage, so there is nothing
 * to keep in step, and the schema above already reads what storage holds.
 */
const bags = shallowReactive(new Map<string, ReviewNote[]>())
const sending = shallowReactive(new Map<string, { batch: ReviewNote[]; request: string }>())
const empty: ReviewNote[] = []
const marker = '~~~valkama-review-v1\n'
const storeKey = (key: string) => `valkama:review-notes:${key}`
export const noteKey = (space: string, item: string) => JSON.stringify([space, item])

/** A single fenced JSON line keeps paths, remarks and an explicitly chosen quote literal in older clients. */
export function withNotes(note: string, rows: ReviewNote[]) {
  return [note.trim(), `${marker + JSON.stringify(rows)}\n~~~`].filter(Boolean).join('\n\n')
}

export function readNotes(text: string) {
  const index = text.lastIndexOf(marker)
  if (index < 0 || (index > 0 && !text.slice(0, index).endsWith('\n\n')) || !text.endsWith('\n~~~'))
    return null
  try {
    const result = listSchema.safeParse(JSON.parse(text.slice(index + marker.length, -4)))
    return result.success ? { text: text.slice(0, index).trimEnd(), rows: result.data } : null
  } catch {
    return null
  }
}

export function notesFor(key: string) {
  const existing = bags.get(key)
  if (existing) return existing
  let rows = empty
  try {
    const value = sessionStorage.getItem(storeKey(key))
    if (value) rows = listSchema.parse(JSON.parse(value))
  } catch {
    /* A missing browser store leaves this tab's in-memory drafts available. */
  }
  bags.set(key, rows)
  return rows
}

function keep(key: string, rows: ReviewNote[]) {
  bags.set(key, rows)
  sending.delete(key)
  try {
    if (rows.length) sessionStorage.setItem(storeKey(key), JSON.stringify(rows))
    else sessionStorage.removeItem(storeKey(key))
  } catch {
    /* The same open tab still owns the draft. */
  }
}

export function addNote(key: string, note: ReviewNote) {
  const rows = [...notesFor(key), note]
  if (!listSchema.safeParse(rows).success || withNotes('', rows).length > 8000) return false
  keep(key, rows)
  return true
}
export function removeNote(key: string, index: number) {
  keep(
    key,
    notesFor(key).filter((_, at) => at !== index),
  )
}
export function includeNotes(key: string, request: string, include: boolean) {
  if (include) sending.set(key, { request, batch: notesFor(key) })
  else sending.delete(key)
}
export function notesToSend(key: string, request: string) {
  const saved = sending.get(key)
  return saved?.request === request ? saved.batch : null
}
export function sentNotes(key: string, sent: ReviewNote[]) {
  const left = notesFor(key).filter((row) => !sent.includes(row))
  keep(key, left)
}
