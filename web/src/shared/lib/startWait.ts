/**
 * An accepted goal that waits for the person's word to start. The service keeps the wait as a
 * question on the goal with one answer, known by the id of its field, which it reserves. The goal's
 * card says the wait beside its state and ends it there, so while it stands it is no question among
 * those to answer; once ended, it stands in the discussion as the record of who started the work.
 */

/** The field only that question has. */
export const START_WAIT_FIELD = 'start_on_word'

export const isStartWait = (request: { fields?: readonly { id: string }[] }): boolean =>
  request.fields?.some(({ id }) => id === START_WAIT_FIELD) ?? false
