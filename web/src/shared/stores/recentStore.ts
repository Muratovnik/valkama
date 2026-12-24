import { defineStore } from 'pinia'
import { computed } from 'vue'

import { useStorage } from '@vueuse/core'

import { z } from '@/shared/api/contract.ts'

const STORAGE_KEY = 'valkama-recent'
const KEPT = 20

const text = z.string()
const at = z.number().int().nonnegative()
const taskSchema = z.strictObject({
  kind: z.literal('task'),
  data_scope_id: text.min(1),
  space_key: text.min(1),
  reference: text.min(1),
  title: text,
  at,
})
const conversationSchema = z.strictObject({
  kind: z.literal('conversation'),
  session_id: text.min(1),
  client: text.min(1).optional(),
  title: text,
  at,
})
const entrySchema = z.discriminatedUnion('kind', [taskSchema, conversationSchema])
type Entry = z.infer<typeof entrySchema>
/** What was opened, without the time, which the store writes. */
export type Opened =
  Omit<z.infer<typeof taskSchema>, 'at'> | Omit<z.infer<typeof conversationSchema>, 'at'>

const keyOf = (entry: Opened) =>
  entry.kind === 'task'
    ? `task ${entry.data_scope_id} ${entry.reference}`
    : `conversation ${entry.session_id}`

/**
 * The tasks and conversations opened last, kept by the app on this device as its tabs are: what
 * they are, the name they had and when. A task's name is refreshed whenever it is opened again;
 * a conversation is named afresh by whoever draws it. An entry this build cannot read is left out.
 */
export const useRecentStore = defineStore('recent', () => {
  const stored = useStorage<unknown[]>(
    STORAGE_KEY,
    [],
    typeof localStorage === 'undefined' ? undefined : localStorage,
    {
      writeDefaults: false,
      onError() {
        // Storage that refuses the write keeps the list for as long as the page.
      },
    },
  )
  const entries = computed<Entry[]>(() =>
    (Array.isArray(stored.value) ? stored.value : []).flatMap((entry) => {
      const read = entrySchema.safeParse(entry)
      return read.success ? [read.data] : []
    }),
  )
  function note(opened: Opened) {
    const key = keyOf(opened)
    const others = entries.value.filter((entry) => keyOf(entry) !== key)
    const known = entries.value.find((entry) => keyOf(entry) === key)
    const title = opened.title || known?.title || ''
    stored.value = [{ ...opened, title, at: Date.now() }, ...others].slice(0, KEPT)
  }
  return { entries, note }
})
