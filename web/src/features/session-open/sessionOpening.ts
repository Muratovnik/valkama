import { provideOpenPanel } from '@/features/session-open/openPress.ts'
import { useSessionPreview } from '@/features/session-open/sessionPreview.ts'

/**
 * What the shell gives everything that opens a conversation: where a press says what came of it,
 * the one panel a press can go on in, and the card a conversation's name brings up.
 */
import { provideNotice } from '@/shared/lib/notice.ts'
import type { SayNotice } from '@/shared/lib/notice.ts'

export function provideSessionOpening(say: SayNotice) {
  provideNotice(say)
  provideOpenPanel()
  return useSessionPreview()
}
