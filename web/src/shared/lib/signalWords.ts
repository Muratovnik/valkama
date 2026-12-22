import type { SessionSignal } from '@/shared/api/sessionTranscriptApi.ts'
import { agoWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'

/**
 * When a session or a subagent last wrote to its journal and with what, as every surface says
 * it: «последний сигнал 2 мин назад · Bash». `now` is the shared minute clock, so the words
 * move once a minute. Empty while no journal answered.
 */
export function signalWords(
  t: (key: string, values?: Record<string, unknown>) => string,
  signal: SessionSignal | null,
  now: number,
): string {
  if (!signal?.at) return ''
  const ago = agoWords(Date.parse(signal.at), now, spanWordsOf(t))
  return [t('liveWork.lastSignal', { ago }), signal.tool].filter(Boolean).join(' · ')
}
