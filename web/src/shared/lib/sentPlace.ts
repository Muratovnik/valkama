/**
 * The passage of a work item a link sent the reader to, between the press on the link and the
 * card that draws the passage: the two know nothing of each other. The link leaves the place
 * here, and the text it names takes it once it is drawn. One reader looks at one window, so
 * there is one such place; one nobody took within a few seconds is forgotten, or a card opened
 * later for another reason would jump.
 */
import { shallowRef } from 'vue'

import { placeLink, splitPlace, writePlace } from '@/shared/lib/textPlace.ts'
import type { TextPlace } from '@/shared/lib/textPlace.ts'

const WAITS_MS = 15_000

interface SentPlace {
  at: number
  /** The text of the card, as `itemTextKey` names it. */
  key: string
  place: TextPlace | null
}

const sent = shallowRef<SentPlace | null>(null)

/** A text of a work item: its description, or one comment, by the comment's id. */
export const itemTextKey = (reference: string, comment?: number) =>
  comment === undefined ? `${reference}#description` : `${reference}#comment-${comment}`

/** A Markdown link to a passage of a work item's text, as a comment and a person's message take it. */
export function itemPlaceLink(
  key: string,
  place: TextPlace,
  text: string,
  t: (key: string, named: { reference: string }) => string,
): string {
  const [reference = '', part] = key.split('#')
  const named = part === 'description' ? 'description' : 'commentOf'
  const where = t(`textPlace.${named}`, { reference })
  return placeLink(where, text, `/open/${key}${writePlace(place)}`)
}

/** What a followed address of a work item asks to show in its card, if it names a text of it. */
export function sendToPlace(reference: string, address: string): void {
  const at = address.indexOf('#')
  if (at === -1) return
  const { anchor, place } = splitPlace(address.slice(at))
  if (/^#(?:description|comment-\d+)$/u.test(anchor))
    sent.value = { at: Date.now(), key: `${reference}${anchor}`, place }
}

/** The place waiting for a text, left where it is; reading it follows the next press. */
export function placeFor(key: string): SentPlace | null {
  const waiting = sent.value
  return waiting?.key === key && Date.now() - waiting.at < WAITS_MS ? waiting : null
}

export function takePlace(taken: SentPlace): void {
  if (sent.value === taken) sent.value = null
}
