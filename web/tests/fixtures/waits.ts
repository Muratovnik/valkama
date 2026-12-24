/** What a wait puts before the eye, whichever component of `shared/ui/wait` draws it. */

/** The outline once it is painted; one that only holds its place carries no mark. */
export const WAIT_MARK = '[data-part="wait-mark"]'

/** Whether a wait is on screen inside `drawn`, not only holding its place there. */
export const waitSeen = (drawn: { find: (selector: string) => { exists: () => boolean } }) =>
  drawn.find(WAIT_MARK).exists()
