/**
 * The records of texts on other items that named this one, as the quiet lines its
 * discussion shows (`InspectorMentionLine`) and the words its history gives a mention.
 *
 * The read brings the newest records, oldest first, and how many there are in all; a
 * record says where the words stand (`in`), on which item (`from`), when, who wrote them
 * and how they start (`quote`). A reply is a comment to the server, and so here. Once the
 * item the words stood on is deleted, `from` and `quote` are null: the record says only
 * that a deleted item named this one, and leads nowhere.
 */
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { itemTextKey } from '@/shared/lib/sentPlace.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

export type MentionRecord = NonNullable<WorkItem['mentions']>[number]

/** Where the words stand: a kind of text on another item, or an item no longer there. */
type MentionPlace = MentionRecord['in'] | 'deleted'

export interface MentionLine {
  at: string
  author: string
  byPerson: boolean
  /** The comment the words stand in; null for a description's or an outcome's. */
  comment: number | null
  /** The item the words stand on; null once it is deleted. */
  from: string | null
  /** The conversation the words were written from, where a confirmed call wrote them. */
  identity: MentionRecord['author_session'] | null
  key: string
  place: MentionPlace
  /** Their first words, without their markup; empty where there are none to show. */
  quote: string
  delivery?: MentionRecord['delivery']
}

function placeOf(record: MentionRecord): MentionPlace {
  return record.from === null ? 'deleted' : record.in
}

/**
 * One line for each record the read brought, in the read's order. A comment names an item
 * once, but a description saved again names it again with no comment of its own, so a key
 * that is taken already gets the record's place in the list after it.
 */
export function mentionLines(records: readonly MentionRecord[]): MentionLine[] {
  const taken = new Set<string>()
  return records.map((record, index) => {
    const base = `mention-${record.in}-${record.comment_id ?? ''}-${record.at}`
    const key = taken.has(base) ? `${base}-${index}` : base
    taken.add(key)
    return {
      key,
      ...(record.delivery ? { delivery: record.delivery } : {}),
      at: record.at,
      comment: record.comment_id ?? null,
      place: placeOf(record),
      from: record.from,
      quote: record.quote === null ? '' : plainText(record.quote),
      author: record.author,
      byPerson: record.by_person === true,
      identity: record.by_person ? null : record.author_session,
    }
  })
}

/** How many records are older than those the read brought: none when it brought them all. */
export function olderMentions(item: Pick<WorkItem, 'mentions' | 'mentions_total'>): number {
  const sent = item.mentions?.length ?? 0
  return Math.max(0, (item.mentions_total ?? sent) - sent)
}

/** The item's number as a Markdown link to the very text that names this one, where it has a place. */
function placeLinked({ comment, from, place }: Pick<MentionLine, 'comment' | 'from' | 'place'>) {
  if (from === null) return ''
  if (comment !== null) return `[${from}](/open/${itemTextKey(from, comment)})`
  return place === 'description' ? `[${from}](/open/${itemTextKey(from)})` : from
}

/** The line's words: where it was mentioned and from which item, the number the way there. */
export function mentionWhere(
  line: Pick<MentionLine, 'comment' | 'from' | 'place'>,
  t: Translate,
): string {
  return t(`mentions.line.${line.place}`, { from: placeLinked(line) })
}

/**
 * The words of a `mentioned` history row whose detail is a comment's id: where it was
 * said and from which item, when a loaded record has that comment. A mention in a
 * description is recorded by its item's id, which no record carries, and one older than
 * the records the read brought is not among them; both say nothing beyond the row's title.
 */
export function mentionHistoryWords(
  detail: string,
  records: readonly MentionRecord[],
  t: Translate,
): string {
  const id = /^\d+$/u.test(detail.trim()) ? Number(detail.trim()) : null
  const record = id === null ? undefined : records.find((entry) => entry.comment_id === id)
  return record ? t(`mentions.history.${placeOf(record)}`, { from: record.from ?? '' }) : ''
}
