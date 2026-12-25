/**
 * What a press took away, said with the way back beside it.
 *
 * A thing the reader made and one press removes, a saved view, an order set by hand, a draft,
 * a link, is not asked about first: a question before every press teaches the reader to answer it
 * unread, and a press made by mistake is seen only once it has done its work. The notice stays
 * until the reader answers it or the next one comes (`useShellNotice`). What cannot be put back
 * as it was asks first instead (`ConfirmStrip`).
 */
import { useI18n } from 'vue-i18n'

import { useNotice } from '@/shared/lib/notice.ts'

/** `undo` puts back what `message` says is gone. */
export function useUndoNotice() {
  const say = useNotice()
  const { t } = useI18n()
  return (message: string, undo: () => void) =>
    say(message, 'done', { label: t('notice.undo'), run: undo })
}
