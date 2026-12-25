/**
 * What a person knows a conversation by, once for every screen that names one.
 *
 * A surface holds a session's id; its name is the title its client gave it, which the server reads
 * from the client's own record. The ids a screen draws in one pass are asked for in one read and
 * the answers are kept for the page, so a second place that names the same conversation draws it
 * whole at once. A name can change, since a client names a conversation after its first message,
 * so one drawn again a minute later is asked for again while the known name stands.
 *
 * With no title a conversation is told by where it ran and when it began; its id is no name, and
 * stands on its card alone (`SessionCard`). A subagent goes by what it was started for wherever a
 * record names it: signed in one place by its conversation and in another by a word of its own, one
 * agent read as three.
 */
import { inject, shallowReactive } from 'vue'
import type { InjectionKey } from 'vue'
import { useI18n } from 'vue-i18n'

import { until } from '@vueuse/core'

import { fetchSessionNames, NAMED_AT_ONCE } from '@/shared/api/sessionNamesApi.ts'
import type { NamedSession } from '@/shared/api/sessionNamesApi.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { actorName, actorSession } from '@/shared/lib/actor.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'

/** How long an answer stands before a new drawing of its name asks again. */
const FRESH_MS = 60_000
/** The longest an answer that names sessions is held for their names. */
const NAMED_WITHIN_MS = 1000
/** How a record signs a subagent: `claude agent a1b2c3 (session …)`. */
const SUBAGENT = / agent ([\w.:-]+)$/u
/** The id a subagent's own record stands under, whose title is what it was started for. */
const agentRecord = (session: string, agent: string) => (agent ? `${session}:${agent}` : session)

/** Whether what is drawn here comes from this computer's own store, whose sessions it knows. */
export const SESSION_SCOPE: InjectionKey<() => boolean> = Symbol('session-scope')

/** By id: what the server answered, or null for a session it has no record of. */
const known = shallowReactive(new Map<string, NamedSession | null>())
const askedAt = new Map<string, number>()
/** Those whose last read failed: nothing is known of them, and nothing is on its way. */
const unread = shallowReactive(new Set<string>())
let waiting = new Set<string>()

async function read(ids: string[]) {
  let found: Map<string, NamedSession>
  try {
    const sessions = await fetchSessionNames(ids)
    found = new Map(sessions.map((one) => [one.session_id, one]))
  } catch {
    // Not knowing is no answer: the words of the record stand, and the next drawing asks again.
    for (const id of ids) {
      askedAt.delete(id)
      unread.add(id)
    }
    return
  }
  for (const id of ids) {
    unread.delete(id)
    const next = found.get(id) ?? null
    if (!known.has(id) || JSON.stringify(known.get(id)) !== JSON.stringify(next))
      known.set(id, next)
  }
}

function askWaiting() {
  const ids = [...waiting]
  waiting = new Set()
  for (let at = 0; at < ids.length; at += NAMED_AT_ONCE)
    void read(ids.slice(at, at + NAMED_AT_ONCE))
}

/** The session as the server knows it; undefined until it has answered. Asks as it is drawn. */
export function knownSession(id: string): NamedSession | null | undefined {
  const now = Date.now()
  if (id && now - (askedAt.get(id) ?? -Infinity) >= FRESH_MS) {
    askedAt.set(id, now)
    if (!waiting.size) queueMicrotask(askWaiting)
    waiting.add(id)
  }
  return known.get(id)
}

/**
 * Resolves once the names of these sessions are in hand, for an answer that tells many of them
 * apart to be drawn with them: a name that followed it turned «Session» into itself before the
 * eyes, in a legend, a table and a tile at once. A read that failed, or lasts, holds nothing.
 */
export async function sessionNamesInHand(ids: Iterable<string>) {
  const asked = [...new Set(ids)].filter((id) => id && knownSession(id) === undefined)
  if (!asked.length) return
  await until(() => asked.every((id) => known.has(id) || unread.has(id))).toBe(true, {
    timeout: NAMED_WITHIN_MS,
  })
}

/**
 * A holder where no words can be composed, as in a facet's hint: its conversation's title, or the
 * name the record was signed with.
 */
export function holderTitle(raw: string): string {
  const [name, session] = [actorName(raw), actorSession(raw)]
  const agent = SUBAGENT.exec(name)?.[1]
  const own = agent && knownSession(agentRecord(session, agent))?.title
  return own || knownSession(session)?.title || name.replace(SUBAGENT, '')
}

/**
 * Where a conversation ran, for the line under its name. One without a title goes by its folder
 * already, so the line does not say it again.
 */
export function ranIn({ folder, title }: { folder: string; title: string | null }): string {
  return title ? folder : ''
}

/** The words a conversation and a holder go by. */
export function useSessionNames() {
  const { t } = useI18n()
  const moment = useMoment()
  const local = inject(SESSION_SCOPE, () => true)

  /** The conversation's name; empty while nothing is known of it, and for another store's. */
  function nameOf(id: string): string {
    const session = id && local() ? knownSession(id) : null
    if (!session) return ''
    if (session.title) return session.title
    const client =
      session.client === 'other' ? t('session.plain') : t(`workItem.facet.client.${session.client}`)
    return `${session.folder || client} · ${moment(session.started_at)}`
  }

  /** Whether a name is asked for and not answered yet: the conversation's, or its subagent's. */
  function awaited(session: string, agent = ''): boolean {
    const id = agentRecord(session, agent)
    return Boolean(session) && local() && knownSession(id) === undefined && !unread.has(id)
  }

  /**
   * What a record is signed with on the screen: its conversation's name, or what its subagent was
   * started for, one nobody named as one of the conversation; and with nothing known of the
   * conversation the words the record was signed with (`SessionLink`). What the person at this
   * window signed is theirs: «You».
   */
  function signature(session: string, agent: string, signed = ''): string {
    if (!session && isWebAuthor(signed)) return t('requests.you')
    const own = session && agent && local() && knownSession(agentRecord(session, agent))?.title
    if (own) return own
    const conversation = nameOf(session) || signed
    return agent
      ? [t('transcript.subagent'), conversation].filter(Boolean).join(' · ')
      : conversation
  }

  /** A holder in words, by the signature of its record; one who is no session by its own name. */
  function holderName(raw: string): string {
    const name = actorName(raw)
    const agent = SUBAGENT.exec(name)?.[1] ?? ''
    return signature(actorSession(raw), agent, name.replace(SUBAGENT, ''))
  }

  /** The same inside a sentence, where «you» is no first word. */
  const holderInLine = (raw: string) => (isWebAuthor(raw) ? t('threads.you') : holderName(raw))

  return { awaited, holderInLine, holderName, nameOf, signature }
}
