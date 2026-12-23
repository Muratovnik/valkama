/**
 * Whom a text on a card was meant to reach, so that a delivery nothing confirms is told apart
 * from a text that was meant for nobody.
 *
 * The server keeps a receipt only for what a hook or a queue did, so no receipt says either
 * "not confirmed" or "nobody to tell". The difference is in the card: a person's words, and a
 * comment that waits for a reply, are meant for the session that held the task when they were
 * written and for every task they name, and an answer for the session that asked. Anything
 * else, such as one agent's note to whoever reads it, gets no line.
 */
import type { NoticeReceipt, WorkItem } from '@/shared/api/planningModel.ts'
import type { SessionAuthor } from '@/shared/api/sessionAuthorModel.ts'
import { actorName } from '@/shared/lib/actor.ts'

export interface NoticeRecipient {
  /** Who holds or asked, and the session; both empty for a task the text names. */
  name: string
  /** The task the text was told on. */
  reference: string
  /** The same session wrote later in the thread, which confirms no delivery by itself. */
  replied: boolean
  session: string
}

type HeldItem = Pick<WorkItem, 'claim' | 'open' | 'reference'>
type Entry = Pick<
  WorkItem['comments'][number],
  'at' | 'author_session' | 'awaits_reply' | 'by_person' | 'delivery' | 'mentions'
>

/** A comment keeps whole seconds and a claim milliseconds, so they compare by the second. */
const second = (at: string) => Math.floor(Date.parse(at) / 1000)

/** The session that holds the task and already held it at that moment. */
function holderAt({ claim, reference }: HeldItem, at: string | null): NoticeRecipient[] {
  if (!claim?.session_id || !claim.acquired_at || !at) return []
  if (second(claim.acquired_at) > second(at)) return []
  return [{ reference, name: actorName(claim.holder), session: claim.session_id, replied: false }]
}

const reached = (receipts: readonly NoticeReceipt[] | undefined, session: string) =>
  receipts?.some((receipt) => receipt.session === session) === true

/** The recipients of a comment or a reply that no receipt names; `later` is what follows it. */
export function unconfirmedRecipients(
  item: HeldItem,
  entry: Entry,
  later: readonly Entry[] = [],
): NoticeRecipient[] {
  if (!item.open || !(entry.by_person === true || entry.awaits_reply)) return []
  const holder = holderAt(item, entry.at)
    .filter(({ session }) => session !== entry.author_session?.session_id)
    .filter(({ session }) => !reached(entry.delivery, session))
    .map((recipient) => ({
      ...recipient,
      replied: later.some((reply) => reply.author_session?.session_id === recipient.session),
    }))
  const named = (entry.mentions ?? [])
    .filter((reference) => !entry.delivery?.some((receipt) => receipt.reference === reference))
    .map((reference) => ({ reference, name: '', session: '', replied: false }))
  return [...holder, ...named]
}

/** The holder of the task a person named in a text on another one, when no receipt names it. */
export function unconfirmedMention(
  item: HeldItem,
  line: { at: string; byPerson: boolean; delivery?: NoticeReceipt[] },
): NoticeRecipient[] {
  return item.open && line.byPerson
    ? holderAt(item, line.at).filter(({ session }) => !reached(line.delivery, session))
    : []
}

/** The session that asked a question a person answered, when no receipt names it. */
export function unconfirmedAsker(request: {
  by_person: boolean | null
  reference: string
  author_session?: SessionAuthor | null
  delivery?: NoticeReceipt[]
}): NoticeRecipient[] {
  const { author_session: asker, by_person: person, delivery, reference } = request
  return person !== true || !asker || reached(delivery, asker.session_id)
    ? []
    : [{ reference, name: asker.client, session: asker.session_id, replied: false }]
}
