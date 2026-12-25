/** What a part of a page says to the shell's corner, taken in the shell's place, for `mount`. */
import { NOTICE } from '@/shared/lib/notice.ts'
import type { NoticeAction, NoticeKind } from '@/shared/lib/notice.ts'

export function noticesSaid() {
  const said: { kind: NoticeKind; message: string; action?: NoticeAction }[] = []
  const say = (message: string, kind: NoticeKind, action?: NoticeAction) =>
    said.push({ message, kind, action })
  return { said, provide: { [NOTICE as symbol]: say } }
}
