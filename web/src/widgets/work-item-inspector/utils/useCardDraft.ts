/**
 * A text of the card that outlives the card: kept for this tab when the person leaves it and says
 * to, and at every reload, and brought back when the same item opens again.
 *
 * The one way a comment, an outcome and the replies are kept. Each names what it holds as fields of
 * text and how it takes them back; an empty bag starts it afresh for another item. What is sent or
 * cleared is no draft, so the kept copy goes with it. Losing the right to write for a while neither
 * drops the text nor reads an older copy over it.
 */
import { watch } from 'vue'

import { useTabDraft } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

export function useCardDraft(
  field: 'comment' | 'outcome' | 'reply',
  item: () => string,
  draft: {
    dirty: () => boolean
    fields: () => Record<string, string>
    restore: (kept: Record<string, string>) => void
  },
) {
  const saved = useTabDraft(item, field)
  useDraftSource(field, draft.dirty, {
    save: () => saved.write(draft.fields()),
    forget: saved.forget,
  })
  let from = { item: item(), key: saved.key() }
  draft.restore(saved.read())
  watch([item, saved.key], ([id, key]) => {
    if (id === from.item && (!key || key === from.key)) return
    from = { item: id, key }
    draft.restore(saved.read())
  })
  watch(draft.dirty, (dirty) => {
    if (!dirty) saved.forget()
  })
  return { read: saved.read, write: saved.write }
}
