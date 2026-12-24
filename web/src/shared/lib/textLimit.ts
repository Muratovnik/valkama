/**
 * How long a text may be, measured as the server measures it: in Unicode code points, as
 * Python's `len` counts. A string's `length` and the browser's own `maxlength` count UTF-16
 * units, in which a character outside the first plane takes two, so a text the server takes
 * was cut in the field or refused on reading.
 *
 * A field shows a text over its limit whole and says why it cannot go (`VTextInput`,
 * `MarkdownEditor`); the host that sends it asks `overLimit` too and sends nothing until it fits.
 */

/** The server's bounds on what a person types, with the names `server/planning` gives them. */
export const TEXT_LIMITS = {
  /** `model.MAX_TITLE`: a task, a part split off it, a space's name. */
  title: 200,
  /** `model.MAX_DESCRIPTION`. */
  description: 20_000,
  /** `service.COMMENT_LIMIT`; a question, a text answer and its comment are bounded alike. */
  comment: 8000,
  /** `request_model.MAX_FIELD_NOTE`. */
  fieldNote: 2000,
  /** `model.SUMMARY_LIMIT`, for each part of an outcome. */
  outcome: 4000,
  /** `service.PUT_OFF_REASON_LIMIT`; the other reasons a person gives keep to it too. */
  reason: 400,
  /** `service.MAX_QUERY`. */
  query: 200,
  /** The words the owner's answers are searched by (`requests.list_page`). */
  decision: 160,
} as const

export const codePoints = (text: string) => Array.from(text).length

/** Whether a text is longer than the limit. One that fits in units fits in code points. */
export const overLimit = (text: string, limit: number) =>
  text.length > limit && (text.length > 2 * limit || codePoints(text) > limit)
