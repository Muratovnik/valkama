/** What a conversation's card says of it, in words. */
import { useI18n } from 'vue-i18n'

import { knownSession, useSessionNames } from '@/shared/lib/sessionNames.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'

export function useSessionFacts() {
  const { t } = useI18n()
  const moment = useMoment()
  const { nameOf, signature } = useSessionNames()
  return ({ agent_id, client = '', sessionTitle, session_id }: TranscriptSelection) => {
    const session = knownSession(session_id)
    const conversation = nameOf(session_id)
    const family = session?.client ?? sessionFamilyOf(client)
    const title = agent_id
      ? sessionTitle || signature(session_id, agent_id)
      : conversation || t('session.plain')
    const facts = [
      title.includes(conversation) ? '' : conversation,
      family === 'other' ? '' : t(`workItem.facet.client.${family}`),
      session?.folder,
      session ? t('session.since', { date: moment(session.started_at) }) : '',
    ]
    /** Whether the title is the conversation's own, and not the plain word for one. */
    const known = Boolean(conversation || (agent_id && sessionTitle))
    return { facts: facts.filter(Boolean).join(' · '), family, known, title }
  }
}
