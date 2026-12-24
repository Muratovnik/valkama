'use strict'

// How many questions wait for the owner, as the icon by the clock says it. The number is the
// server's own (`waiting.count` of the read of every space's questions), the one the side
// panel and the window's title show; nothing is counted here.

/** One question is the least the read brings, and the number covers them all. */
const WAITING_PATH = '/api/modules/planning/requests?scope_kind=global&status=pending&limit=1'

const WORDS = { en: 'Waiting for your answer', ru: 'Ждут вашего ответа' }

/**
 * The number out of the listener's answer, or null when it gives none. `more` is a number that
 * may be short: a store or the sessions waiting in their client could not be read.
 */
function waitingOf(answer) {
  const count = answer?.waiting?.count
  if (!Number.isInteger(count) || count < 0) return null
  const unread = answer.coverage?.some(({ status }) => status === 'unavailable') ?? false
  return { count, more: unread || answer.waiting.sessions === null }
}

/**
 * The line of the hint and of the menu, by the rule of the window's title (`waitingMark`):
 * empty where nothing waits, and "?" for a number not read, which an empty line would call none.
 */
function waitingLine(waiting, locale) {
  if (waiting?.count === 0) return ''
  const mark = waiting ? `${waiting.count}${waiting.more ? '+' : ''}` : '?'
  return `${WORDS[locale]}: ${mark}`
}

module.exports = { WAITING_PATH, waitingLine, waitingOf }
